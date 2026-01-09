const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const mainPath = path.join(root, 'main.js');

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const errors = [];
const warnings = [];

const assert = (condition, message) => {
  if (!condition) errors.push(message);
};

const warn = (condition, message) => {
  if (!condition) warnings.push(message);
};

assert(pkg.scripts && pkg.scripts['dist:mac'], 'Missing script: dist:mac');
assert(pkg.dependencies && pkg.dependencies['electron-updater'], 'Missing dependency: electron-updater');
assert(pkg.dependencies && pkg.dependencies['electron-log'], 'Missing dependency: electron-log');

const build = pkg.build || {};
const mac = build.mac || {};
const macTargets = Array.isArray(mac.target) ? mac.target : [mac.target].filter(Boolean);
assert(macTargets.includes('dmg'), 'mac target must include dmg');
assert(macTargets.includes('zip'), 'mac target must include zip');

const macIcon = mac.icon ? path.join(root, mac.icon) : null;
warn(!mac.icon || fs.existsSync(macIcon), 'mac icon missing (build/icon.icns). Provide one for best results.');

const trayPng = path.join(root, 'build', 'tray.png');
const trayTemplate = path.join(root, 'build', 'trayTemplate.png');
warn(fs.existsSync(trayPng), 'tray.png not found (build/tray.png)');
warn(fs.existsSync(trayTemplate), 'trayTemplate.png not found (build/trayTemplate.png)');

const mainSource = fs.readFileSync(mainPath, 'utf8');
assert(mainSource.includes('autoUpdater'), 'main.js must reference autoUpdater');
assert(mainSource.includes('MINIMIZE_TO_TRAY'), 'main.js must include MINIMIZE_TO_TRAY handling');
assert(mainSource.includes('Tray'), 'main.js must include Tray integration');
assert(mainSource.includes('AUTO_UPDATE_URL'), 'main.js must reference AUTO_UPDATE_URL');

if (errors.length > 0) {
  console.error('Desktop boost verification failed:');
  errors.forEach((err) => console.error(`- ${err}`));
  process.exit(1);
}

console.log('Desktop boost verification passed.');
if (warnings.length > 0) {
  console.log('Warnings:');
  warnings.forEach((msg) => console.log(`- ${msg}`));
}
