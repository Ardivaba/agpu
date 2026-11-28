// Read-only analysis of the native player's frame/GPU-ms/wall-ms timing format.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function hashFiles(files) {
  return Object.fromEntries([...files].sort().map(file => [path.resolve(file), hashFile(file)]));
}
export function summarizeText(text, { warmup = 240, expectedFrames } = {}) {
  if (!Number.isInteger(warmup) || warmup < 0) throw Error('Warmup must be a nonnegative frame count.');
  const lines = text.trim().split(/\r?\n/);
  const rows = lines.map((line, index) => {
    const row = line.trim().split(/\s+/).map(Number);
    if (row.length !== 3 || row.some(value => !Number.isFinite(value)) || row[0] !== index || row[1] < 0 || row[2] < 0)
      throw Error(`Invalid timing row ${index}: expected consecutive frame, finite GPU ms, finite wall ms.`);
    return row;
  });
  if (expectedFrames !== undefined && rows.length !== expectedFrames) throw Error(`Expected ${expectedFrames} rows, found ${rows.length}.`);
  if (rows.length <= warmup) throw Error('No measured frames remain after warmup.');
  const measured = rows.slice(warmup), limit = 1000 / 120;
  if (measured.some(row => row[1] <= 0 || row[2] <= 0)) throw Error('Warmed timing samples must be positive.');
  function stats(column) {
    const samples = measured.map(row => row[column]).sort((a, b) => a - b), n = samples.length;
    return {
      medianMs: n % 2 ? samples[(n - 1) / 2] : (samples[n / 2 - 1] + samples[n / 2]) * 0.5,
      p95Ms: samples[Math.ceil(n * 0.95) - 1], maxMs: samples[n - 1],
      overBudgetSamples: samples.filter(value => value > limit).length,
    };
  }
  const gpu = stats(1), wall = stats(2);
  return {
    frames: rows.length, warmup, measuredFrames: measured.length, gpu, wall,
    budget: { targetFps: 120, limitMs: limit, passed: gpu.overBudgetSamples === 0 && wall.overBudgetSamples === 0 },
    qualification: 'Only this observed warmed interval is tested. GPU samples report the latest completed frame; they can repeat. This is not a sustained or whole-game 120-FPS guarantee.',
  };
}
export function summarizeFile(file, options) {
  return { timingFile: path.resolve(file), timingSha256: hashFile(file), ...summarizeText(fs.readFileSync(file, 'utf8'), options) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Usage: node summarize-timing.mjs timings.txt [warmup=240]');
  console.log(JSON.stringify(summarizeFile(process.argv[2], { warmup: Number(process.argv[3] ?? 240) }), null, 2));
}
