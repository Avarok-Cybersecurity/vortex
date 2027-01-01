// Run by check-install.mjs inside a project that has just installed the package:
// node install-probe.cjs <alone|tested|other> <package>
const assert = require('node:assert/strict');
const { isMainThread } = require('node:worker_threads');

module.exports = ({ a, b }) => a + b;

async function main ([kind, name]) {
  const Pool = require(name);
  const sum = async (options) => {
    const pool = new Pool({ filename: __filename, maxThreads: 1, ...options });
    const result = await pool.run({ a: 4, b: 6 });
    await pool.close();
    return result;
  };
  for (const core of ['js', 'rust']) assert.equal(await sum({ core }), 10);
  if (kind !== 'alone') {
    assert.equal(await sum({ niceIncrement: 1 }), 10);
    console.log('the pool runs, and niceIncrement works');
    return;
  }
  let message;
  try { await sum({ niceIncrement: 1 }); } catch (error) { message = error.message; }
  assert.match(message, /niceIncrement needs the package .*\(npm install --save-exact /);
  console.log(`the pool runs; niceIncrement says: ${message}`);
}

if (isMainThread) main(process.argv.slice(2)).catch((error) => { console.error(error); process.exitCode = 1; });
