const path = require('path');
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

const createClient = () => wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_BASE
}));

const assertIncludes = (haystack, needle, label) => {
    if (!haystack.includes(needle)) {
        throw new Error(`Missing ${label || needle}`);
    }
};

const assertRegex = (haystack, regex, label) => {
    if (!regex.test(haystack)) {
        throw new Error(`Missing ${label || regex}`);
    }
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toUrlFilterRegex = (value) => {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('regex:')) {
        return trimmed.slice(6).trim();
    }
    return trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
};

const extractStartUrl = (xml) => {
    const match = xml.match(/<key>startURL<\/key>\s*<string>([^<]+)<\/string>/);
    if (!match) return null;
    return match[1].replace(/&amp;/g, '&');
};

const run = async () => {
    console.log('=== SEB Config v2 Verification ===');
    console.log(`API base: ${API_BASE}`);

    await axios.get(`${API_BASE}/health`);

    const adminClient = createClient();
    const instructorClient = createClient();
    const studentClient = createClient();

    const adminEmail = `seb_admin_${Date.now()}@example.com`;
    const instructorEmail = `seb_instructor_${Date.now()}@example.com`;
    const studentEmail = `seb_student_${Date.now()}@example.com`;
    const courseCode = `SEB-${Date.now()}`;

    await adminClient.post('/auth/dev-login', { email: adminEmail, role: 'admin' });
    const courseRes = await adminClient.post('/courses', { code: courseCode, title: 'SEB Config v2 Course' });
    const courseId = courseRes.data.id;

    await adminClient.post(`/courses/${courseId}/enroll`, { email: instructorEmail, roleInCourse: 'instructor' });
    await adminClient.post(`/courses/${courseId}/enroll`, { email: studentEmail, roleInCourse: 'student' });

    await instructorClient.post('/auth/dev-login', { email: instructorEmail, role: 'instructor' });
    await studentClient.post('/auth/dev-login', { email: studentEmail, role: 'student' });

    const browserExamKey = `bek-${Date.now()}`;
    const sebPolicy = {
        allowedUrls: ['https://lms.example.com/*', 'regex:^https://example.com/allowed'],
        blockedUrls: ['https://example.com/blocked/*'],
        allowClipboard: false,
        allowDevTools: false,
        allowPrintScreen: false,
        allowedApplications: ['SafeExamBrowser'],
        blockedApplications: ['chrome.exe'],
        browserExamKey
    };

    const examRes = await instructorClient.post('/exams', {
        courseId,
        title: 'SEB Config v2 Exam',
        description: 'Exam for SEB config v2 verification',
        sebRequired: true,
        sebPolicy
    });
    const examId = examRes.data.id;

    await instructorClient.patch(`/exams/${examId}`, { status: 'published' });

    const configRes = await studentClient.get(`/exams/${examId}/config.seb`, { responseType: 'text' });
    const xml = configRes.data;

    assertRegex(xml, /<key>URLFilterEnable<\/key>\s*<true\/>/, 'URLFilterEnable');
    assertRegex(xml, /<key>allowClipboard<\/key>\s*<false\/>/, 'allowClipboard');
    assertRegex(xml, /<key>allowDeveloperTools<\/key>\s*<false\/>/, 'allowDeveloperTools');
    assertRegex(xml, /<key>allowPrintScreen<\/key>\s*<false\/>/, 'allowPrintScreen');
    assertRegex(xml, /<key>allowScreenCapture<\/key>\s*<false\/>/, 'allowScreenCapture');
    assertRegex(xml, /<key>sendBrowserExamKey<\/key>\s*<true\/>/, 'sendBrowserExamKey');
    assertRegex(
        xml,
        new RegExp(`<key>browserExamKey<\\/key>\\s*<string>${escapeRegex(browserExamKey)}<\\/string>`),
        'browserExamKey'
    );

    const allowedRegex1 = toUrlFilterRegex(sebPolicy.allowedUrls[0]);
    const allowedRegex2 = toUrlFilterRegex(sebPolicy.allowedUrls[1]);
    const blockedRegex = toUrlFilterRegex(sebPolicy.blockedUrls[0]);

    assertIncludes(xml, allowedRegex1, 'allowed URL rule 1');
    assertIncludes(xml, allowedRegex2, 'allowed URL rule 2');
    assertIncludes(xml, blockedRegex, 'blocked URL rule');
    assertIncludes(xml, 'SafeExamBrowser', 'allowed application');
    assertIncludes(xml, 'chrome.exe', 'blocked application');

    let startErr = null;
    try {
        await studentClient.post(`/exams/${examId}/start`);
    } catch (err) {
        startErr = err;
    }
    if (!startErr || startErr.response?.status !== 403) {
        throw new Error('Expected 403 when starting exam without SEB UA.');
    }

    const startRes = await studentClient.post(
        `/exams/${examId}/start`,
        null,
        { headers: { 'User-Agent': 'SafeExamBrowser/3.0', 'x-safeexambrowser-browserexamkey': browserExamKey } }
    );
    if (![200, 201].includes(startRes.status)) {
        throw new Error(`Expected start to succeed with SEB UA, got ${startRes.status}`);
    }

    const startUrl = extractStartUrl(xml);
    if (!startUrl) {
        throw new Error('startURL not found in config.');
    }
    const token = new URL(startUrl).searchParams.get('sebToken');
    if (!token) {
        throw new Error('sebToken missing in startURL.');
    }

    const sebClient = createClient();
    const sebLogin = await sebClient.post('/auth/seb-login', { token });
    if (!sebLogin.data?.ok) {
        throw new Error('SEB login failed.');
    }

    const meRes = await sebClient.get('/auth/me');
    if (!meRes.data?.id || meRes.data?.email !== studentEmail) {
        throw new Error('SEB login did not authenticate expected user.');
    }

    console.log('SEB config v2 verified successfully.');
};

run().catch((err) => {
    console.error('Verification failed:', err.response?.data || err.message || err);
    process.exitCode = 1;
});
