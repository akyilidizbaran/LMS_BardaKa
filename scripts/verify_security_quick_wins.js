const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const args = process.argv.slice(2);
const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : null;
};

const rootDir = path.join(__dirname, '..');

const loadEnv = () => {
    dotenv.config({ path: path.join(rootDir, 'secrets', 'oauth.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'app.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'integrations.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'minio.env') });
    if (process.env.NODE_ENV !== 'production') {
        dotenv.config({ path: path.join(rootDir, 'backend', '.env'), override: true });
    }
};

loadEnv();

const API_BASE = getArg('--api-base') || process.env.API_BASE_URL || 'http://localhost:3000/api';
const DEV_BYPASS = process.env.DEV_RATE_LIMIT_BYPASS === 'true';

const db = require('../backend/src/db');

const client = wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_BASE
}));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isApiAvailable = async () => {
    try {
        await axios.get(`${API_BASE}/health`);
        return true;
    } catch (err) {
        return false;
    }
};

const insertSignupToken = async (email) => {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const tokenId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await db.query(
        `INSERT INTO signup_tokens (id, email, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tokenId, email, tokenHash, expiresAt]
    );
    return { token, tokenId };
};

const getAuditCount = async ({ actionType, entityId = null, actorUserId = null, metaEmail = null }) => {
    const res = await db.query(
        `SELECT COUNT(*)::int as count
         FROM audit_logs
         WHERE action_type = $1
           AND ($2::text IS NULL OR entity_id = $2)
           AND ($3::text IS NULL OR actor_user_id = $3)
           AND ($4::text IS NULL OR meta->>'email' = $4)`,
        [actionType, entityId, actorUserId, metaEmail]
    );
    return res.rows[0]?.count || 0;
};

const waitForAudit = async (opts, timeoutMs = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const count = await getAuditCount(opts);
        if (count > 0) return count;
        await sleep(300);
    }
    throw new Error(`Timed out waiting for audit log ${opts.actionType}`);
};

const assertHeader = (headers, key) => {
    if (!headers[key]) {
        throw new Error(`Missing security header: ${key}`);
    }
};

const run = async () => {
    console.log('=== Security Quick Wins Verification ===');
    console.log(`API base: ${API_BASE}`);
    console.log(`Rate limit bypass: ${DEV_BYPASS ? 'on (skipping rate limit test)' : 'off'}`);

    const apiReady = await isApiAvailable();
    if (!apiReady) {
        throw new Error('API is not reachable. Start the backend and retry.');
    }

    // Helmet headers
    const healthRes = await axios.get(`${API_BASE}/health`);
    assertHeader(healthRes.headers, 'x-content-type-options');
    assertHeader(healthRes.headers, 'x-frame-options');
    assertHeader(healthRes.headers, 'referrer-policy');
    if (process.env.CSP_ENABLED === 'true') {
        const cspHeader = process.env.CSP_REPORT_ONLY === 'true'
            ? 'content-security-policy-report-only'
            : 'content-security-policy';
        assertHeader(healthRes.headers, cspHeader);
    }
    console.log('Security headers present.');

    const signupEmail = `sec_signup_${Date.now()}@example.com`;
    await axios.post(`${API_BASE}/auth/request-signup-link`, { email: signupEmail });
    await waitForAudit({ actionType: 'SIGNUP_LINK_REQUESTED', metaEmail: signupEmail });
    console.log('Signup link audit logged.');

    const regEmail = `sec_user_${Date.now()}@example.com`;
    const { token } = await insertSignupToken(regEmail);
    const password = 'TestPassw0rd!';

    const registerRes = await axios.post(`${API_BASE}/auth/register-with-token`, {
        token,
        name: 'Security User',
        password
    });
    if (!registerRes.data?.ok) {
        throw new Error('Register-with-token failed.');
    }

    const userRes = await db.query('SELECT id, password_hash FROM users WHERE email = $1', [regEmail]);
    const user = userRes.rows[0];
    if (!user?.password_hash) {
        throw new Error('password_hash not stored for new user.');
    }
    if (!user.password_hash.startsWith('$argon2') && !user.password_hash.startsWith('$2') && !user.password_hash.startsWith('scrypt$')) {
        throw new Error('password_hash does not look like argon2/bcrypt/scrypt.');
    }

    const loginRes = await axios.post(`${API_BASE}/auth/login`, { email: regEmail, password });
    if (!loginRes.data?.ok) {
        throw new Error('Login failed.');
    }
    await waitForAudit({ actionType: 'AUTH_LOGIN_SUCCESS', actorUserId: user.id });
    console.log('Login success audit logged.');

    await axios.post(`${API_BASE}/auth/login`, { email: regEmail, password: 'WrongPassw0rd!' })
        .catch(() => {});
    await waitForAudit({ actionType: 'AUTH_LOGIN_FAIL', actorUserId: user.id });
    console.log('Login fail audit logged.');

    if (!DEV_BYPASS) {
        let hit429 = false;
        for (let i = 0; i < 12; i += 1) {
            try {
                await axios.post(`${API_BASE}/auth/login`, { email: regEmail, password: 'WrongPassw0rd!' });
            } catch (err) {
                if (err.response?.status === 429) {
                    hit429 = true;
                    break;
                }
            }
        }
        if (!hit429) {
            throw new Error('Rate limiting did not trigger on repeated login attempts.');
        }
        console.log('Rate limiting triggered on repeated login attempts.');
    }

    console.log('Verification completed.');
};

run()
    .catch((err) => {
        console.error('Verification failed:', err.stack || err.message || err);
        process.exitCode = 1;
    })
    .finally(async () => {
        try {
            await db.pool.end();
        } catch (err) {
            // Ignore pool shutdown errors.
        }
    });
