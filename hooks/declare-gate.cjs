#!/usr/bin/env node
'use strict';
// RAA Stop フック: 直近のアシスタント応答に作業開始宣言が無ければ一度だけ差し戻す。
// 無限ループは Claude Code の stop_hook_active で防ぐ (再発火時は素通り)。
const fs = require('node:fs');
const DECL = process.env.RAA_DECLARATION || 'Rigare AI Agentで作業を開始します。';
// 宣言の核 (句読点ゆらぎを吸収): 「Rigare AI Agent」と「作業を開始」を両方含めば可
const NEEDLE1 = 'Rigare AI Agent', NEEDLE2 = '作業を開始';

let buf = '';
process.stdin.on('data', c => (buf += c));
process.stdin.on('end', () => {
  let payload = {};
  try { payload = JSON.parse(buf || '{}'); } catch {}
  // 既に一度差し戻している (再発火) ならループ防止で通す
  if (payload.stop_hook_active) return pass();
  const tp = payload.transcript_path;
  if (!tp) return pass();                       // 判定不能 → fail-open
  let lastText = '';
  try {
    const lines = fs.readFileSync(tp, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let e; try { e = JSON.parse(line); } catch { continue; }
      const msg = e.message || e;
      const role = msg.role || e.type;
      if (role !== 'assistant') continue;
      const content = msg.content;
      let text = '';
      if (typeof content === 'string') text = content;
      else if (Array.isArray(content)) text = content.filter(b => b && b.type === 'text').map(b => b.text).join('\n');
      if (text.trim()) lastText = text;        // 最後の assistant テキストを採用
    }
  } catch { return pass(); }                     // 読めなければ通す
  if (lastText.includes(NEEDLE1) && lastText.includes(NEEDLE2)) return pass();
  // 差し戻し: 宣言を入れて再度応答させる
  process.stdout.write(JSON.stringify({ decision: 'block', reason: `応答は最初に「${DECL}」と宣言してください (Rigare AI Agent プロトコル)。` }));
  process.exit(0);
});
process.stdin.on('error', pass);
function pass() { process.stdout.write('{}'); process.exit(0); }
