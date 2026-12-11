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
const C = { dim: '\x1b[2m', cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m',
            red: '\x1b[31m', magenta: '\x1b[35m', blue: '\x1b[34m', off: '\x1b[0m' };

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
// RAA_STATUSLINE_SOLO=1 で CCAGI SDK を土台にせず、Rigare AI Agent 単独で描く。
// (顧客端末と同じ表示を手元で確認したいとき / CCAGI の情報を出したくないとき)
function soloMode() {
  return /^(1|true|yes|on)$/i.test(String(process.env.RAA_STATUSLINE_SOLO || '').trim());
}
function ccagiBinary() {
  if (soloMode()) return null;          // 単独表示 → CCAGI を呼ばない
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
// 端末情報の置き場所: 明示指定 > プロジェクトローカル > グローバル
function clientHome(dir) {
  const local = dir ? projectLocalHome(dir) : null;
  return process.env.MG_CLIENT_HOME || local || path.join(os.homedir(), '.raa-client');
}
function device(dir) {
  const local = dir ? projectLocalHome(dir) : null;
  const base = clientHome(dir);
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

// ---- メトリクス (CCAGI SDK が無い端末でも同等の情報を出すため) ----
// 全て Node 標準 + OS 標準コマンドのみ。ネットワークには出ない。
function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
// 値が大きいほど危険な指標の色 (使用率など)
function heat(pct, warn = 60, bad = 85) {
  if (pct === null) return C.dim;
  return pct >= bad ? C.red : pct >= warn ? C.yellow : C.green;
}
function payloadMetrics(payload) {
  let d = {};
  try { d = JSON.parse(payload) || {}; } catch { return []; }
  const out = [];
  const ctx = (d.context_window || {});
  const used = num(ctx.used_percentage);
  if (used !== null) out.push(`${heat(used, 70, 90)}CTX:${used}%${C.off}`);
  const cost = num((d.cost || {}).total_cost_usd);
  if (cost !== null) out.push(`${C.dim}$${cost.toFixed(2)}${C.off}`);
  const rl = ((d.rate_limits || {}).five_hour || {});
  const rate = num(rl.used_percentage);
  if (rate !== null) out.push(`${heat(rate, 60, 85)}Rate:${rate}%${C.off}`);
  return out;
}
// CPU 使用率: os.cpus() の積算 times を前回値と差分する (10 秒ごとに呼ばれる前提)
function cpuPercent() {
  try {
    const cpus = os.cpus();
    let idle = 0, total = 0;
    for (const c of cpus) {
      for (const k of Object.keys(c.times)) total += c.times[k];
      idle += c.times.idle;
    }
    const file = path.join(os.tmpdir(), 'raa-statusline-cpu.json');
    const prev = readJson(file);
    let pct = null;
    if (prev && typeof prev.total === 'number' && total > prev.total) {
      const dt = total - prev.total, di = idle - prev.idle;
      pct = Math.max(0, Math.min(100, Math.round((1 - di / dt) * 100)));
    }
    try { fs.writeFileSync(file, JSON.stringify({ idle, total })); } catch { /* 省略 */ }
    return pct;
  } catch { return null; }
}
// 使用中メモリ: 「空き」の定義が OS ごとに違うので、取れる範囲で実際に近い値を出す
function memory() {
  const totalB = os.totalmem();
  const GiB = 1024 ** 3;
  let availB = os.freemem();
  try {
    if (process.platform === 'darwin') {
      const r = spawnSync('vm_stat', [], { encoding: 'utf8', timeout: 1500 });
      if (r.status === 0) {
        const page = Number((r.stdout.match(/page size of (\d+)/) || [])[1]) || 4096;
        const get = (label) => Number((r.stdout.match(new RegExp(label + ':\\s+(\\d+)')) || [])[1]) || 0;
        availB = (get('Pages free') + get('Pages inactive') + get('Pages speculative')
                  + get('Pages purgeable')) * page;
      }
    } else if (process.platform === 'linux') {
      const mi = fs.readFileSync('/proc/meminfo', 'utf8');
      const kb = Number((mi.match(/MemAvailable:\s+(\d+)/) || [])[1]);
      if (kb) availB = kb * 1024;
    }
  } catch { /* os.freemem() のまま */ }
  const usedB = Math.max(0, totalB - availB);
  return { used: usedB / GiB, total: totalB / GiB, pct: Math.round((usedB / totalB) * 100) };
}
function diskFreeGiB(dir) {
  try { const s = fs.statfsSync(dir || os.homedir()); return (s.bavail * s.bsize) / 1024 ** 3; }
  catch { return null; }
}
// CPU 温度: 権限なしで取れる環境だけ。取れなければ出さない。
function tempC() {
  try {
    if (process.platform === 'linux') {
      for (const z of fs.readdirSync('/sys/class/thermal')) {
        if (!z.startsWith('thermal_zone')) continue;
        const v = Number(fs.readFileSync(`/sys/class/thermal/${z}/temp`, 'utf8').trim());
        if (v > 1000) return Math.round(v / 1000);
      }
    } else if (process.platform === 'darwin') {
      const r = spawnSync('osx-cpu-temp', [], { encoding: 'utf8', timeout: 1500 });
      if (r.status === 0) { const v = parseFloat(r.stdout); if (isFinite(v) && v > 0) return Math.round(v); }
    }
  } catch { /* 取れない */ }
  return null;
}
function systemLine(dir) {
  const parts = [];
  const cpu = cpuPercent();
  if (cpu !== null) parts.push(`${heat(cpu, 60, 85)}CPU:${cpu}%${C.off}`);
  const m = memory();
  parts.push(`${heat(m.pct, 70, 90)}RAM:${m.used.toFixed(1)}/${Math.round(m.total)}G${C.off}`);
  const d = diskFreeGiB(dir);
  if (d !== null) parts.push(`${d < 10 ? C.red : C.dim}DISK:${Math.round(d)}G${C.off}`);
  const t = tempC();
  if (t !== null) parts.push(`${heat(t, 75, 90)}${t}\u00b0C${C.off}`);
  return parts.length ? '\u{1f4bb} ' + parts.join(' ') : null;
}
// 契約プラン: ネットワークに出ず、クライアントが残したローカルの控えだけを読む
function planLabel(dir) {
  const base = clientHome(dir);
  const cfg = readJson(path.join(base, 'config.json')) || {};
  const cache = readJson(path.join(base, 'subscription.json')) || {};
  const plan = cache.plan || cfg.plan;
  return typeof plan === 'string' && /^[A-Za-z0-9 _-]{1,20}$/.test(plan) ? plan : null;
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
function sessionEffort(payload) {
  try { const d = JSON.parse(payload); return ((d || {}).effort || {}).level || null; } catch { return null; }
}
// CCAGI が無いときは MCP サーバー一覧を自前で描く (稼働=緑● / 停止=黄○)
function mcpSummary(dir) {
  const servers = mcpServers(dir);
  if (!servers.length) return `${C.dim}MCP (なし)${C.off}`;
  return `${C.dim}MCP${C.off} ` + servers.map(srv => {
    const up = mcpAlive(srv);
    return `${up ? C.green : C.yellow}${up ? '\u25cf' : '\u25cb'}${C.off}${C.dim}${srv.name}${C.off}`;
  }).join(' ');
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
    // CCAGI SDK が無い端末: Rigare AI Agent だけで同等の statusLine を描く
    const dir = sessionDir(payload);
    const sep = ` ${C.dim}│${C.off} `;
    const lines = [];

    // 1 行目: 思考設定 / 製品名 / モデル
    const eff = sessionEffort(payload);
    lines.push([
      eff ? `${C.dim}[${eff}]${C.off}` : null,
      `${C.magenta}\u25ca${C.off} ${C.dim}Rigare AI Agent${C.off}`,
      sessionModel(payload) ? `${C.blue}${sessionModel(payload)}${C.off}` : null,
    ].filter(Boolean).join(' '));

    // 2 行目: 契約プラン / 作業フォルダ
    const plan = planLabel(dir);
    const second = [
      plan ? `${C.green}\u25cf${C.off}${C.green}${plan}${C.off}` : null,
      dir ? `${C.cyan}${path.basename(dir)}${C.off}` : null,
    ].filter(Boolean);
    if (second.length) lines.push('  ' + second.join(sep));

    // 3 行目: MCP サーバー / 端末
    lines.push('\u{1f527} ' + mcpSummary(dir) + sep + seg);

    // 4 行目: セッションの指標 (文脈残量 / 費用 / レート)
    const pm = payloadMetrics(payload);
    if (pm.length) lines.push('  ' + pm.join(sep));

    // 5 行目: 計算機の状態
    const sys = systemLine(dir);
    if (sys) lines.push(sys);

    return lines.join('\n');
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
