// CPU-only process lifecycle checks; never starts the native player or takes the GPU lane.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runPlayer } from './player-process.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const out = fs.mkdtempSync(path.join(here, 'out/player-process-'));

test('default keeps slow startup alive and reports PID/progress', async () => {
  const beats = []; let pid;
  const result = await runPlayer(process.execPath,
    ['-e', 'console.log("compiling");setTimeout(()=>console.log("complete"),200)'], {
      log: path.join(out, 'normal.log'), progressMs: 30,
      onStart: info => { pid = info.pid; }, onProgress: info => beats.push(info),
    });
  assert.equal(result.status, 0); assert.equal(result.timedOut, false);
  assert.ok(Number.isInteger(pid) && pid > 0); assert.equal(result.pid, pid);
  assert.ok(beats.length >= 2 && beats.some(info => info.latest === 'compiling'));
  assert.match(fs.readFileSync(path.join(out, 'normal.log'), 'utf8'), /complete/);
});

test('an explicit deadline settles and identifies interruption', async () => {
  const result = await runPlayer(process.execPath, ['-e', 'setTimeout(()=>{},5000)'],
    { log: path.join(out, 'deadline.log'), timeoutMs: 50, progressMs: 20 });
  assert.equal(result.timedOut, true); assert.notEqual(result.status, 0);
  assert.match(result.error, /Explicit --timeout-ms deadline/);
});

test('missing executable settles without an orphan heartbeat', async () => {
  const result = await runPlayer(path.join(out, 'missing-executable'), [],
    { log: path.join(out, 'missing.log'), progressMs: 20 });
  assert.notEqual(result.status, 0); assert.match(result.error, /ENOENT/);
});
