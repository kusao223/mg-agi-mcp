#!/usr/bin/env node
'use strict';
// RAA UserPromptSubmit フック: 応答を「作業開始宣言」で始めるよう文脈に注入する。
// Claude Code は stdin に JSON を渡すが、本フックは中身に依存しない。
const DECL = process.env.RAA_DECLARATION || 'Rigare AI Agentで作業を開始します。';
let buf = '';
process.stdin.on('data', c => (buf += c));
process.stdin.on('end', () => {
  const out = {
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `この応答は、必ず最初の行に次の一文だけを書いて開始すること（前置き・記号・コードブロックを付けない）: ${DECL}`,
    },
  };
  process.stdout.write(JSON.stringify(out));
});
process.stdin.on('error', () => process.stdout.write('{}'));
