// WGSL barrier uniformity: WGSL rejects workgroupBarrier() after control flow that depends on a value read from a
// read_write storage buffer — and every heap read is one after spvweb's lowering, even where the value is the same
// for the whole workgroup (as the Vulkan shader assumed: barriers in divergent control flow are undefined there).
// fixUniformity() rewrites the branch the browser's compiler names ("control flow depends on possibly non-uniform
// value" at line:col) so its condition goes through workgroupUniformLoad, which WGSL treats as uniform:
//     if COND {                 ->   sg_wu_N = select(0u, 1u, COND);  if (workgroupUniformLoad(&sg_wu_N) != 0u) {
//     break if COND;            ->   sg_wu_N = select(0u, 1u, COND);  break if workgroupUniformLoad(&sg_wu_N) != 0u;
// and recompiles, up to `rounds` times. compile(wgsl) -> [{ type, lineNum, linePos, message }] (async).

export async function fixUniformity(wgsl, compile, rounds = 48) {
  let n = 0;
  for (let round = 0; round < rounds; round++) {
    const msgs = await compile(wgsl);
    const err = msgs.find(m => m.type === "error");
    if (!err) return { wgsl, fixes: n, ok: true };
    if (!/must only be called from uniform control flow/.test(err.message)) return { wgsl, fixes: n, ok: false, error: err.message };
    const site = msgs.find(m => m.type !== "error" && /control flow depends on possibly non-uniform value/.test(m.message));
    if (!site) return { wgsl, fixes: n, ok: false, error: err.message };
    const next = rewrite(wgsl, site.lineNum, site.linePos, n);
    if (!next) return { wgsl, fixes: n, ok: false, error: `can't rewrite the branch at ${site.lineNum}:${site.linePos}` };
    wgsl = next;
    n++;
  }
  return { wgsl, fixes: n, ok: false, error: "too many non-uniform branches" };
}

function rewrite(wgsl, lineNum, linePos, n) {
  const lines = wgsl.split("\n");
  const L = lineNum - 1;
  if (L < 0 || L >= lines.length) return null;
  const line = lines[L];
  const col = linePos - 1;
  const rest = line.slice(col);
  const indent = line.slice(0, line.length - line.trimStart().length);
  const v = `sg_wu_${n}`;
  let m, out;
  if ((m = /^break if (.*);\s*$/.exec(rest))) {
    out = `${line.slice(0, col)}${v} = select(0u, 1u, ${m[1]});\n${indent}break if workgroupUniformLoad(&${v}) != 0u;`;
  } else if (/^if\b/.test(rest)) {
    const cond = condition(rest.slice(2));
    if (!cond) return null;
    out = `${line.slice(0, col)}${v} = select(0u, 1u, ${cond.text});\n${indent}if (workgroupUniformLoad(&${v}) != 0u) ${rest.slice(2 + cond.end)}`;
  } else return null;
  return insertDecl(lines, L, out, `var<workgroup> ${v}: u32;\n`);
}

// the expression up to the block's "{" at depth 0
function condition(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "{" && depth === 0) return { text: s.slice(0, i).trim(), end: i };
  }
  return null;
}

function insertDecl(lines, L, replacement, decl) {
  lines[L] = replacement;
  // after the leading enable/diagnostic/comment lines
  let k = 0;
  while (k < lines.length && /^(\/\/|enable |diagnostic|requires )/.test(lines[k])) k++;
  lines.splice(k, 0, decl.trimEnd());
  return lines.join("\n");
}
