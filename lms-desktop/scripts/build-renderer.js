const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..', '..');
const frontendDir = path.join(rootDir, 'frontend');
const rendererDir = path.join(__dirname, '..', 'renderer');
const apiBase = process.env.ELECTRON_API_BASE_URL
  || process.env.NEXT_PUBLIC_API_BASE
  || 'http://localhost:3000';

const npmExecPath = process.env.npm_execpath;
const npmCliPath = npmExecPath && fs.existsSync(npmExecPath)
  ? npmExecPath
  : path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

const useNodeForNpm = fs.existsSync(npmCliPath);
const buildCmd = useNodeForNpm ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
const buildArgs = useNodeForNpm ? [npmCliPath, 'run', 'build'] : ['run', 'build'];

const buildResult = spawnSync(buildCmd, buildArgs, {
  cwd: frontendDir,
  stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_API_BASE: apiBase }
});

if (buildResult.error) {
  console.error('Failed to run frontend build:', buildResult.error.message);
  process.exit(1);
}

if (buildResult.status !== 0) {
  process.exit(buildResult.status || 1);
}

const standaloneDir = path.join(frontendDir, '.next', 'standalone');
const staticDir = path.join(frontendDir, '.next', 'static');
const publicDir = path.join(frontendDir, 'public');

if (!fs.existsSync(standaloneDir)) {
  console.error('Missing Next standalone output. Set output: "standalone" in frontend/next.config.mjs.');
  process.exit(1);
}

fs.rmSync(rendererDir, { recursive: true, force: true });
fs.mkdirSync(rendererDir, { recursive: true });
fs.cpSync(standaloneDir, rendererDir, { recursive: true });

const targetStaticDir = path.join(rendererDir, '.next', 'static');
fs.mkdirSync(path.dirname(targetStaticDir), { recursive: true });
if (fs.existsSync(staticDir)) {
  fs.cpSync(staticDir, targetStaticDir, { recursive: true });
}

if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, path.join(rendererDir, 'public'), { recursive: true });
}

console.log('Renderer packaged at:', rendererDir);
