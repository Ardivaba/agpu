// Keep cold native shader compilation alive by default while exposing progress to a nonblocking runner.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

export async function runPlayer(player, args, { env, log, timeoutMs = 0, progressMs = 30000, onStart, onProgress } = {}) {
  const fd = fs.openSync(log, 'w'), started = Date.now();
  let child, heartbeat, deadline, error, timedOut = false;
  try {
    child = spawn(player, args, { windowsHide: true, stdio: ['ignore', fd, fd], env });
    const completion = new Promise(resolve => {
      child.once('error', value => { error = value.message; });
      child.once('close', (status, signal) => resolve({ status, signal, error, timedOut, pid: child.pid }));
    });
    onStart?.({ pid: child.pid, started, log });
    heartbeat = setInterval(() => {
      let latest = '';
      const reader = fs.openSync(log, 'r');
      try {
        const size = fs.fstatSync(reader).size, count = Math.min(size, 65536), data = Buffer.alloc(count);
        fs.readSync(reader, data, 0, count, size - count);
        latest = data.toString('utf8').trim().split(/\r?\n/).at(-1) || '';
      } finally { fs.closeSync(reader); }
      onProgress?.({ pid: child.pid, seconds: (Date.now() - started) / 1000, latest });
    }, progressMs);
    // An explicit deadline retains opt-in timeout behavior. Zero never interrupts an in-flight pipeline.
    if (timeoutMs > 0) deadline = setTimeout(() => {
      timedOut = true;
      error = 'Explicit --timeout-ms deadline reached (' + timeoutMs + ' ms).';
      child.kill();
    }, timeoutMs);
    return await completion;
  } finally {
    clearInterval(heartbeat); clearTimeout(deadline); fs.closeSync(fd);
  }
}
