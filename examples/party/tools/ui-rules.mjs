// node examples/party/tools/ui-rules.mjs [--fix]
// The interface's lettering has one scale and one face. This checks every rule of Code/*.css against it and, with
// --fix, snaps what strays: sizes to the scale, the face to Anton, the tracking to the size's own.
//   18 small print   24 labels   32 buttons and headings   44 figures and menu items   64 titles and the lift's number
// Anything larger is one of these, scaled where it is drawn (a storey's name, the countdown), or the title's plate.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const code = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'Code');
export const SCALE = [18, 24, 32, 44, 64];
export const TRACKING = { 18: 1, 24: 2, 32: 2, 44: 2, 64: 3 };
export const FACE = '"Anton-Regular"';
const snap = px => px >= 53 ? 64 : px >= 38 ? 44 : px >= 28 ? 32 : px >= 21 ? 24 : 18;
const fix = process.argv.includes('--fix');
let strays = 0, rules = 0;
for (const file of fs.readdirSync(code).filter(f => f.endsWith('.css'))) {
  const lines = fs.readFileSync(path.join(code, file), 'utf8').replace(/\r\n/g, '\n').split('\n').map(line => {
    if (/font-(size|family)|letter-spacing/.test(line) && !/^(\.[a-z0-9-]+) \{ (.*) \}$/.test(line)) { strays++; console.log(`${file}: a rule the checker cannot read (one class, one line): ${line.slice(0, 60)}`); return line; }
    const m = /^(\.[a-z0-9-]+) \{ (.*) \}$/.exec(line);
    if (!m || !/font-size:/.test(m[2])) return line;
    rules++;
    const props = m[2].split(';').map(p => p.trim()).filter(Boolean).map(p => { const k = p.indexOf(':'); return [p.slice(0, k).trim(), p.slice(k + 1).trim()]; });
    const get = k => (props.find(p => p[0] === k) || [])[1], set = (k, v) => { const at = props.findIndex(p => p[0] === k); if (at >= 0) props[at][1] = v; else props.push([k, v]); };
    const size = parseFloat(get('font-size')), want = snap(size);
    const wrong = size !== want || get('font-family') !== FACE || get('font-weight') !== '400' || get('letter-spacing') !== TRACKING[want] + 'px';
    if (!wrong) return line;
    strays++;
    if (!fix) { console.log(`${file}: ${m[1]} is ${size}px ${get('font-family') || 'the default face'}, tracking ${get('letter-spacing') || 'none'}: wants ${want}px ${FACE}, ${TRACKING[want]}px`); return line; }
    set('font-family', FACE); set('font-size', want + 'px'); set('font-weight', '400'); set('letter-spacing', TRACKING[want] + 'px');
    return `${m[1]} { ${props.map(p => `${p[0]}: ${p[1]}`).join('; ')}; }`;
  });
  if (fix) fs.writeFileSync(path.join(code, file), lines.join('\n'));
}
console.log(strays ? `${strays} rules ${fix ? 'set to' : 'off'} the scale` : `every rule is on the scale (${rules} rules with lettering)`);
if (strays && !fix) process.exit(1);
