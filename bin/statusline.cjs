#!/usr/bin/env node
'use strict';
/**
 * Rigare AI Agent statusLine — Windows / macOS / Linux 共通。
 *
 * Claude Code の statusLine から呼ばれ、標準入力でセッション情報の JSON を受け取る。
 *
 *  - CCAGI SDK が入っていれば、その出力の「MCP」行に Rigare AI Agent の版数を足す
 *  - 入っていなければ、Rigare AI Agent だけの statusLine を自前で描く
 *
 * ネットワークには一切出ない (ローカルのファイルを読むだけ)。
 * 何が失敗しても statusLine を壊さないよう、全て握りつぶして素の出力を返す。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IS_WIN = process.platform === 'win32';
const C = { dim: '\x1b[2m', cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m', off: '\x1b[0m' };

// ---- 小道具 ----
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function which(name) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* 次へ */ }
    }
  }
  return null;
}

// ---- このスクリプトが属するパッケージ ----
const PKG_ROOT = path.resolve(__dirname, '..');
const PKG = readJson(path.join(PKG_ROOT, 'package.json')) || {};
// ソースチェックアウトなら .git がある = 開発機。その親を「このプロジェクト」とみなす。
const IS_CHECKOUT = fs.existsSync(path.join(PKG_ROOT, '.git'));
const PROJECT_ROOT = IS_CHECKOUT ? path.dirname(PKG_ROOT) : null;

// ---- CCAGI SDK (あれば土台として使う) ----
function ccagiBinary() {
  const candidates = [
    process.env.CCAGI_SDK_BIN,
    path.join(os.homedir(), '.ccagi', 'bin', IS_WIN ? 'ccagi-sdk.exe' : 'ccagi-sdk'),
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.statSync(c).isFile()) return c; } catch { /* 次へ */ } }
  return which('ccagi-sdk');
}
function ccagiOutput(payload) {
  const bin = ccagiBinary();
  if (!bin) return '';
  try {
    const r = spawnSync(bin, ['statusline', ...process.argv.slice(2)],
      { input: payload, encoding: 'utf8', timeout: 10000 });
    return r.stdout || '';
  } catch { return ''; }
}

// ---- Rigare AI Agent の情報 ----
function tagPending() {
  if (!IS_CHECKOUT || !PKG.version) return false;
  try {
    const r = spawnSync('git', ['-C', PKG_ROOT, 'tag', '--list', 'v' + PKG.version],
      { encoding: 'utf8', timeout: 3000 });
    return r.status === 0 && !String(r.stdout).trim();
  } catch { return false; }
}
function projectLocalHome(dir) {
  let d = dir;
  for (let i = 0; i < 12 && d; i++) {
    const cand = path.join(d, '.raa-runtime', '.raa-client');
    try { if (fs.statSync(path.join(cand, 'config.json')).isFile()) return cand; } catch { /* 次 */ }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return null;
}
function device(dir) {
  const local = dir ? projectLocalHome(dir) : null;
  const base = process.env.MG_CLIENT_HOME || local || path.join(os.homedir(), '.raa-client');
  const scope = !process.env.MG_CLIENT_HOME && local ? 'local' : 'global';
  const cfg = readJson(path.join(base, 'config.json'));
  if (!cfg) return { ok: false, label: '未登録', scope };
  let host = '';
  try { host = new URL(cfg.server).host; } catch { /* 省略 */ }
  return { ok: true, label: host || '登録済', scope };
}
function segment(dir) {
  if (!PKG.version) return null;
  const star = tagPending() ? C.yellow + '*' + C.off : '';
  const d = device(dir);
  const scope = d.scope === 'local' ? `${C.dim}(local)${C.off}` : '';
  const state = d.ok ? `${C.green}●${C.off}${C.dim}${d.label}${C.off}${scope}`
                     : `${C.yellow}○${C.off}${C.dim}${d.label}${C.off}`;
  return `${C.dim}Rigare AI Agent${C.off} ${C.cyan}v${PKG.version}${C.off}${star} ${state}`;
}

// ---- CCAGI の MCP 表示を実測で補正 ----
// CCAGI SDK は .mcp.json の "command" だけで pgrep する。venv の python は
// 実行時に実体パス (Framework Python) へ置き換わるため、動いていても未検出になる。
// さらにサーバー名を 4 文字 + "…" に切り詰める。両方ここで直す。
function mcpServersAt(start) {
  let d = start;
  for (let i = 0; i < 12 && d; i++) {
    const j = readJson(path.join(d, '.mcp.json'));
    if (j && j.mcpServers) {
      return Object.entries(j.mcpServers).map(([name, v]) => ({
        name, command: String((v || {}).command || ''),
        args: Array.isArray((v || {}).args) ? (v || {}).args.map(String) : [],
      }));
    }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return [];
}
// CCAGI SDK は実行時 cwd の .mcp.json を読む。payload の dir と食い違うことが
// あるので両方から集め、cwd 側を優先する (同名は cwd 側を採用)。
function mcpServers(dir) {
  const out = [];
  for (const start of [process.cwd(), dir].filter(Boolean)) {
    for (const s of mcpServersAt(start)) {
      if (!out.some(x => x.name === s.name)) out.push(s);
    }
  }
  return out;
}
function mcpAlive(srv) {
  // args (スクリプトのフルパス等) は実行中のコマンドラインに必ず残る
  const probes = [...srv.args, srv.command].filter(a => a && a.length > 8);
  for (const probe of probes) {
    try {
      const r = spawnSync('pgrep', ['-f', probe], { encoding: 'utf8', timeout: 2000 });
      if (r.status === 0 && String(r.stdout).trim()) return true;
    } catch { /* 次の probe へ */ }
  }
  return false;
}
function fixMcpLine(line, dir) {
  const servers = mcpServers(dir);
  if (!servers.length) return line;
  // <色>●<reset><色><名前(切り詰め済みのことがある)><reset>
  const re = /\u001b\[[0-9;]*m([●○])\u001b\[0m\u001b\[[0-9;]*m([0-9A-Za-z_.-]+)(…?)\u001b\[0m/g;
  return line.replace(re, (m, mark, head, cut) => {
    const srv = servers.find(s => s.name === head)
             || (cut ? servers.find(s => s.name.startsWith(head)) : null);
    if (!srv) return m;
    const up = mcpAlive(srv);
    return (up ? C.green : C.yellow) + (up ? '●' : '○') + C.off
         + C.dim + srv.name + C.off;
  });
}

// ---- 入力 ----
function sessionDir(payload) {
  try {
    const d = JSON.parse(payload);
    if (d && typeof d === 'object') return (d.workspace || {}).current_dir || d.cwd || null;
  } catch { /* 省略 */ }
  return null;
}
function sessionModel(payload) {
  try {
    const d = JSON.parse(payload);
    return ((d || {}).model || {}).display_name || null;
  } catch { return null; }
}
function insideProject(dir) {
  if (!PROJECT_ROOT) return true;           // 配布版 (チェックアウトでない) は常に表示
  try {
    const here = fs.realpathSync(dir || process.cwd());
    const root = fs.realpathSync(PROJECT_ROOT);
    return here === root || here.startsWith(root + path.sep);
  } catch { return false; }
}

function main(payload) {
  const base = ccagiOutput(payload);
  const seg = segment(sessionDir(payload));
  if (!seg) return base;                                    // 版数が読めない
  if (base && !insideProject(sessionDir(payload))) return base;  // 別プロジェクトでは足さない

  if (!base) {
    // CCAGI SDK が無い端末: Rigare AI Agent だけの statusLine を描く
    const dir = sessionDir(payload);
    const head = [dir ? `${C.cyan}${path.basename(dir)}${C.off}` : null,
                  sessionModel(payload) ? `${C.dim}${sessionModel(payload)}${C.off}` : null]
      .filter(Boolean).join(` ${C.dim}│${C.off} `);
    return (head ? head + '\n' : '') + '🔧 ' + seg;
  }
  const lines = base.split('\n');
  const i = lines.findIndex(l => l.includes('MCP'));
  if (i >= 0) lines[i] = fixMcpLine(lines[i], sessionDir(payload)).replace(/\s+$/, '')
    + ` ${C.dim}·${C.off} ` + seg;
  else lines.push('  ' + seg);
  return lines.join('\n');
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => { try { process.stdout.write(main(input)); } catch { /* 無音 */ } });
process.stdin.on('error', () => { try { process.stdout.write(main('')); } catch { /* 無音 */ } });
