const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const { query } = require('../src/db');
const { hashPassword } = require('../src/services/passwordHasher');

const CONFIRM_VAR = process.env.CONFIRM_RESET_DEV_PASSWORDS;
const PASSWORD = process.env.DEV_DEFAULT_PASSWORD || '123456789';

if (CONFIRM_VAR !== 'true') {
  console.log('Set CONFIRM_RESET_DEV_PASSWORDS=true in your env before running this script.');
  process.exit(1);
}

const EMAIL_PATTERNS = [
  /^seb_(student|instructor)_\d+@example\.com$/,
  /^(student|instructor|admin|token)_\d+@example\.com$/,
  /^admin@lms\.local$/
];

const domainAllowed = (email) => /(@example\.com|@lms\.local)$/.test(email);

const matchesPattern = (email) => EMAIL_PATTERNS.some((regex) => regex.test(email));

const isDevFlagged = (user, flags) => {
  if (flags.has('is_dev') && user.is_dev) return true;
  if (flags.has('source') && user.source === 'dev') return true;
  if (flags.has('created_by') && user.created_by === 'dev_login') return true;
  return false;
};

const shouldReset = (user, columns) => {
  if (!user.email || !domainAllowed(user.email)) return false;
  if (matchesPattern(user.email)) return true;
  return isDevFlagged(user, columns);
};

const logSummary = (matched, updated) => {
  console.log(`Matched users: ${matched.length}`);
  console.log(`Updated passwords: ${updated.length}`);
  if (updated.length > 0) {
    const names = updated.slice(0, 20).map((row) => row.email);
    console.log(`Sample updated emails (${names.length}):`);
    names.forEach((email) => console.log(`  - ${email}`));
  }
};

(async () => {
  try {
    const columnsRes = await query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'users'
    `);
    const columns = new Set(columnsRes.rows.map((row) => row.column_name));

    const selectCols = ['id', 'email'];
    if (columns.has('is_dev')) selectCols.push('is_dev');
    if (columns.has('source')) selectCols.push('source');
    if (columns.has('created_by')) selectCols.push('created_by');

    const res = await query(`SELECT ${selectCols.join(', ')} FROM users`);
    const candidates = res.rows.filter((user) => shouldReset(user, columns));
    const updated = [];

    const hasUpdatedAt = columns.has('updated_at');

    for (const user of candidates) {
      const hashed = await hashPassword(PASSWORD);
      if (hasUpdatedAt) {
        await query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
          hashed,
          user.id
        ]);
      } else {
        await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashed, user.id]);
      }
      updated.push({ id: user.id, email: user.email });
    }

    logSummary(candidates, updated);
    process.exit(0);
  } catch (err) {
    console.error('Failed to reset dev passwords:', err);
    process.exit(1);
  }
})();
