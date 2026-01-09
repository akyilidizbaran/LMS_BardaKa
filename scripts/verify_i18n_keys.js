/**
 * verify_i18n_keys.js
 * Verifies that all locale files have the exact same keys as Reference (en).
 */

const fs = require('fs');
const path = require('path');

const FRONTEND_LOCALES = path.join(__dirname, '../frontend/src/locales');
const LOCALES = ['en', 'tr', 'de'];

function getKeys(obj, prefix = '') {
    let keys = [];
    for (const key in obj) {
        if (typeof obj[key] === 'object' && obj[key] !== null) {
            keys = keys.concat(getKeys(obj[key], `${prefix}${key}.`));
        } else {
            keys.push(`${prefix}${key}`);
        }
    }
    return keys.sort();
}

function main() {
    console.log('=== Verifying i18n Keys ===');

    // Read EN as reference
    const enPath = path.join(FRONTEND_LOCALES, 'en.json');
    if (!fs.existsSync(enPath)) {
        console.error('Reference locale (en.json) not found!');
        process.exit(1);
    }
    const enContent = JSON.parse(fs.readFileSync(enPath, 'utf8'));
    const enKeys = getKeys(enContent);
    console.log(`Reference (EN) has ${enKeys.length} keys.`);

    let failed = false;

    for (const loc of LOCALES) {
        if (loc === 'en') continue;
        const p = path.join(FRONTEND_LOCALES, `${loc}.json`);
        if (!fs.existsSync(p)) {
            console.error(`Missing locale file: ${loc}.json`);
            failed = true;
            continue;
        }

        try {
            const content = JSON.parse(fs.readFileSync(p, 'utf8'));
            const keys = getKeys(content);

            // Check missing
            const missing = enKeys.filter(k => !keys.includes(k));
            if (missing.length > 0) {
                console.error(`[${loc}] Missing keys:`, missing);
                failed = true;
            }

            // Check extra
            const extra = keys.filter(k => !enKeys.includes(k));
            if (extra.length > 0) {
                console.warn(`[${loc}] Extra keys (warning only):`, extra);
            }

            if (missing.length === 0) {
                console.log(`[${loc}] Keys match EN (${keys.length} keys). ✓`);
            }

        } catch (e) {
            console.error(`Error parsing ${loc}.json:`, e.message);
            failed = true;
        }
    }

    if (failed) {
        console.error('Verification FAILED.');
        process.exit(1);
    } else {
        console.log('Verification PASSED.');
    }
}

main();
