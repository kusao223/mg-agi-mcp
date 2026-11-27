#!/usr/bin/env node
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const home = path.join(os.homedir(), '.aimcp-npm', version);
const venv = path.join(home, 'venv');
const python = path.join(venv, 'bin', 'python');
const args = process.argv.slice(2);
function run(command, argv) {
  const result = spawnSync(command, argv, { stdio: 'inherit', shell: false });
  if (result.error) { console.error('AIMCP: ' + result.error.message); process.exit(1); }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (!args.length || args[0] === '--help') {
  console.log('AIMCP ' + version + '\n  aimcp setup   # Python 3.12 recommended; install dependencies in private venv\n  aimcp activate --server https://YOUR-HOST --email YOU@example.com\n  aimcp status | tools | mcp | verify | compare | subscription');
} else if (args[0] === '--version') {
  console.log(version);
} else if (args[0] === 'setup') {
  if (args.length !== 1) { console.error('Usage: aimcp setup'); process.exit(2); }
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.chmodSync(home, 0o700);
  if (!fs.existsSync(python)) run('python3', ['-m', 'venv', venv]);
  run(python, ['-m', 'pip', 'install', '-r', path.join(root, 'client', 'requirements.txt')]);
  console.log('AIMCP dependencies ready. Next: aimcp activate');
} else {
  if (!fs.existsSync(python)) { console.error('Run aimcp setup first.'); process.exit(1); }
  run(python, [path.join(root, 'client', 'mg_client.py'), ...args]);
}
