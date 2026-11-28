// The loops project's sound (written by the tests instead of committed): 1 s of a 220 Hz sine at 0.5, mono 16-bit
// 48 kHz. 220 whole cycles, so it loops seamlessly.
import fs from "node:fs";

export function writeTone220(file) {
  const rate = 48000, n = rate, wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0, "latin1"); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVEfmt ", 8, "latin1");
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36, "latin1");
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(0.5 * 32767 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  fs.writeFileSync(file, wav);
}
