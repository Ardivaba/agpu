// A minimal .zip reader (stored and deflated entries, the central directory; no zip64, no encryption): enough for
// the archives asset sites hand out. Node's zlib does the inflating; no package needed.
import zlib from "node:zlib";

export type ZipEntry = { name: string; size: number; read: () => Buffer };

export function entries(zip: Buffer): ZipEntry[] {
  // the end of central directory record: signature 0x06054b50, within the last 64 KB + 22 bytes
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 65557); at--) {
    if (zip.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) throw new Error("not a zip archive (no central directory)");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const found: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("damaged zip central directory");
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28), extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if (name.endsWith("/")) continue;
    found.push({
      name, size,
      read: () => {
        if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`damaged zip entry ${name}`);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const data = zip.subarray(start, start + packed);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return zlib.inflateRawSync(data);
        throw new Error(`zip entry ${name}: compression method ${method} is not supported`);
      },
    });
  }
  return found;
}
