#!/usr/bin/env node
'use strict';
// RAA Stop フック: 直近のユーザー発話以降のアシスタント応答(複数テキストブロック含む)に
// 作業開始宣言が無ければ一度だけ差し戻す。stop_hook_active でループ防止、読取不能なら fail-open。
const fs = require('node:fs');
const DECL = process.env.RAA_DECLARATION || 'Rigare AI Agentで作業を開始します。';
const NEEDLE1 = 'Rigare AI Agent', NEEDLE2 = '作業を開始';

let buf = '';
process.stdin.on('data', c => (buf += c));
process.stdin.on('end', () => {
  let payload = {};
  try { payload = JSON.parse(buf || '{}'); } catch {}
  if (payload.stop_hook_active) return pass();        // 再発火 → ループ防止
  const tp = payload.transcript_path;
  if (!tp) return pass();                              // 判定不能 → fail-open
  let lines;
  try { lines = fs.readFileSync(tp, 'utf8').split('\n').filter(Boolean); } catch { return pass(); }

  const parsed = [];
  for (const line of lines) { try { parsed.push(JSON.parse(line)); } catch {} }

  const textOf = (msg) => {
    const c = msg && msg.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
    return '';
  };
  // ハーネスが role=user として差し込む注記。本物の発話ではないので境界にしない。
  // 例: Read で画像を読むと "[Image: original 3024x1964, ...]" が user 文字列で入る。
  const HARNESS_NOTES = [
    '[Image:', '[Request interrupted', '[Image #',
    '<system-reminder>', '<command-name>', '<command-message>',
    '<local-command-stdout>', '<local-command-stderr>',
    'Stop hook feedback:', 'Caveat: The messages below',
  ];
  const isHarnessNote = (t) => {
    const s = String(t || '').trimStart();
    return HARNESS_NOTES.some(p => s.startsWith(p));
  };
  const isUserTurn = (e) => {
    const msg = e.message || e;
    if ((msg.role || e.type) !== 'user') return false;
    const c = msg.content;
    // 実ユーザー発話のみを境界にする (tool_result だけの user エントリは除外)
    if (typeof c === 'string') return c.trim().length > 0 && !isHarnessNote(c);
    if (Array.isArray(c)) {
      if (!c.some(b => b && b.type === 'text')) return false;
      const t = c.filter(b => b && b.type === 'text').map(b => b.text || '').join('\n');
      return t.trim().length > 0 && !isHarnessNote(t);
    }
    return false;
  };

  // 直近のユーザー発話の位置
  let lastUser = -1;
  for (let i = 0; i < parsed.length; i++) if (isUserTurn(parsed[i])) lastUser = i;

  // それ以降のアシスタント テキストを全部つなぐ (全ブロック対象)
  let turn = '';
  for (let i = lastUser + 1; i < parsed.length; i++) {
    const e = parsed[i]; const msg = e.message || e;
    if ((msg.role || e.type) === 'assistant') { const t = textOf(msg); if (t) turn += '\n' + t; }
  }
  if (!turn.trim()) {
    // 境界が取れないときは、最後のアシスタント テキストで代替判定
    for (const e of parsed) { const msg = e.message || e; if ((msg.role || e.type) === 'assistant') { const t = textOf(msg); if (t.trim()) turn = t; } }
  }

  if (turn.includes(NEEDLE1) && turn.includes(NEEDLE2)) return pass();
  process.stdout.write(JSON.stringify({ decision: 'block', reason: `応答は最初に「${DECL}」と宣言してください (Rigare AI Agent プロトコル)。` }));
  process.exit(0);
});
process.stdin.on('error', pass);
function pass() { process.stdout.write('{}'); process.exit(0); }
