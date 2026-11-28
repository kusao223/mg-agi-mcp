'use strict';
// MG AGI self-upgrade. Resolves the newest published tag and reinstalls globally.
const { spawnSync } = require('node:child_process');

const REPO = 'kusao223/mg-agi-mcp';
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

function parse(tag) {
  const m = TAG.exec(tag);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

async function latestTag() {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${REPO}/tags?per_page=100`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MG-AGI-upgrade' },
    });
  } catch (e) {
    throw new Error('cannot reach GitHub: ' + e.message);
  }
  if (!res.ok) throw new Error('GitHub returned HTTP ' + res.status + ' while listing tags');
  const tags = await res.json();
  if (!Array.isArray(tags)) throw new Error('unexpected tag listing');
  const versions = tags.map(t => t && t.name).filter(n => typeof n === 'string' && TAG.test(n));
  if (!versions.length) throw new Error('no published version tags found');
  versions.sort((a, b) => compare(parse(b), parse(a)));
  return versions[0];
}

module.exports = async function upgrade(argv) {
  const checkOnly = argv.includes('--check');
  const current = 'v' + require('../package.json').version;
  console.log('MG AGI: installed  ' + current);
  let latest;
  try {
    latest = await latestTag();
  } catch (e) {
    console.error('MG AGI: ' + e.message);
    return 1;
  }
  console.log('MG AGI: available  ' + latest);
  if (compare(parse(latest), parse(current)) <= 0) {
    console.log('MG AGI: already up to date.');
    return 0;
  }
  if (checkOnly) {
    console.log('MG AGI: an update is available. Run: mgagi-upgrade');
    return 0;
  }
  // latest is validated against TAG above, so it is safe inside the shell command.
  const install = `npm install -g "github:${REPO}#${latest}"`;
  console.log('MG AGI: ' + install);
  if (spawnSync(install, { stdio: 'inherit', shell: true }).status !== 0) {
    console.error('MG AGI: npm install failed. Run the command above manually.');
    return 1;
  }
  console.log('MG AGI: preparing dependencies (mgagi setup)');
  if (spawnSync('mgagi setup', { stdio: 'inherit', shell: true }).status !== 0) {
    console.error('MG AGI: could not run "mgagi setup" automatically. Run it yourself.');
    return 1;
  }
  console.log('MG AGI: upgraded to ' + latest + '. The device registration is kept.');
  return 0;
};
