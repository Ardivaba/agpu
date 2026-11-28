// SPIR-V module reader/writer for spvweb: instructions as { op, a } (a = operand words, without the first word),
// id positions from the generated grammar.
import { ops, enumParams } from "./grammar.js";

export function parse(words) {
  if (words[0] !== 0x07230203) throw new Error("not SPIR-V (magic)");
  const header = Array.from(words.subarray(0, 5));
  const insts = [];
  for (let i = 5; i < words.length;) {
    const w0 = words[i], op = w0 & 0xffff, len = w0 >>> 16;
    if (!len || i + len > words.length) throw new Error(`bad instruction at word ${i}`);
    insts.push({ op, a: Array.from(words.subarray(i + 1, i + len)) });
    i += len;
  }
  return { header, insts };
}

export function write(mod) {
  let n = 5;
  for (const ins of mod.insts) n += 1 + ins.a.length;
  const out = new Uint32Array(n);
  out.set(mod.header, 0);
  let i = 5;
  for (const ins of mod.insts) {
    out[i++] = ((ins.a.length + 1) << 16) | ins.op;
    for (const w of ins.a) out[i++] = w >>> 0;
  }
  return out;
}

function stringWords(a, i) {
  // a literal string: words until one with a zero byte
  let k = i;
  while (k < a.length) {
    const w = a[k++];
    if ((w & 0xff) === 0 || (w & 0xff00) === 0 || (w & 0xff0000) === 0 || (w & 0xff000000) === 0) break;
  }
  return k - i;
}

export function readString(a, i) {
  const bytes = [];
  for (let k = i; k < a.length; k++) {
    const w = a[k];
    for (let s = 0; s < 32; s += 8) {
      const b = (w >>> s) & 0xff;
      if (!b) return new TextDecoder().decode(new Uint8Array(bytes));
      bytes.push(b);
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

export function encodeString(s) {
  const b = new TextEncoder().encode(s);
  const words = new Array(Math.floor(b.length / 4) + 1).fill(0);
  for (let i = 0; i < b.length; i++) words[i >> 2] |= b[i] << ((i & 3) * 8);
  return words;
}

// { type, result, refs: [operand indices that are ids] } (indices into ins.a); cached on the instruction.
export function idInfo(ins) {
  if (ins._ids) return ins._ids;
  const g = ops[ins.op];
  const info = { type: -1, result: -1, refs: [] };
  if (!g) throw new Error(`unknown opcode ${ins.op}`);
  const a = ins.a;
  let i = 0;
  const one = (c) => {
    if (i >= a.length) return false;
    switch (c[0]) {
      case "T": info.type = i++; break;
      case "R": info.result = i++; break;
      case "I": info.refs.push(i++); break;
      case "L": i++; break;
      case "S": i += stringWords(a, i); break;
      case "C": i = a.length; break;
      case "P": info.refs.push(i); i += 2; break;
      case "Q": i++; info.refs.push(i++); break;
      case "D": info.refs.push(i, i + 1); i += 2; break;
      case "E": {
        const kind = c.slice(2), v = a[i++];
        const params = enumParams[kind] && enumParams[kind][v];
        if (params) for (const p of params) one(p);
        break;
      }
      case "B": {
        const kind = c.slice(2), mask = a[i++];
        const table = enumParams[kind];
        if (table) for (let bit = 0; bit < 32; bit++) {
          const v = (1 << bit) >>> 0;
          if ((mask & v) && table[v]) for (const p of table[v]) one(p);
        }
        break;
      }
      default: throw new Error(`operand code ${c}`);
    }
    return true;
  };
  for (const raw of g[1]) {
    const q = raw[raw.length - 1];
    const c = q === "?" || q === "*" ? raw.slice(0, -1) : raw;
    if (q === "*") { while (i < a.length) one(c); }
    else if (q === "?") { if (i < a.length) one(c); }
    else one(c);
  }
  ins._ids = info;
  return info;
}

export function opName(op) { return ops[op] ? ops[op][0] : `Op${op}`; }
