// One long recording with the same sound several times in it, and silence between: where each of them begins and ends, and which are no good.
// No files, no ffmpeg: samples in (left, right, left...; 48000 a second), places out. The numbers are those of whoever made Cinderdeep's sounds.
export const SR = 48000;
const FRAME = 240, dB = v => 20 * Math.log10(v + 1e-9), lin = v => 10 ** (v / 20);
const middle = l => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
/** the loudest sample of each 5 ms */
function outline(x) { const n = Math.floor(x.length / 2 / FRAME), e = new Float32Array(n); for (let i = 0; i < n; i++) { let p = 0; for (let k = i * FRAME * 2, z = k + FRAME * 2; k < z; k++) { const a = Math.abs(x[k]); if (a > p) p = a; } e[i] = p; } return e; }
/** stretches above a threshold, with at least `gap` frames of silence between two of them */
function stretches(e, over, gap) {
    const list = []; let from = -1, last = -1;
    for (let i = 0; i < e.length; i++) if (e[i] > over) { if (from < 0) from = i; else if (i - last > gap) { list.push([from, last + 1]); from = i; } last = i; }
    if (from >= 0) list.push([from, last + 1]); return list;
}
const topOf = (e, a, b) => { let p = 0; for (let i = a; i < b; i++) if (e[i] > p) p = e[i]; return p; };
/** how often it rises above half its own height: two sounds in one piece do it twice */
function rises(e, a, b) {
    const s = []; for (let i = a; i < b; i++) { let v = 0, n = 0; for (let k = i - 2; k <= i + 2; k++) if (k >= a && k < b) { v += e[k] * e[k]; n++; } s.push(Math.sqrt(v / n)); }
    const top = Math.max(...s, 1e-9); let up = false, n = 0; for (const v of s) { if (!up && v > top * .5) { up = true; n++; } else if (up && v < top * .16) up = false; } return n;
}
/** the same recording twice? 1: the very same, 0: nothing in common. Lined up by the best shift, up to 10 ms */
export function likeness(a, b) {
    const low = x => { const n = Math.min(Math.floor(x.length / 8), SR / 8), y = new Float32Array(n); for (let i = 0; i < n; i++) { let v = 0; for (let k = 0; k < 8; k++) v += x[i * 8 + k]; y[i] = v / 8; } return y; };
    const p = low(a), q = low(b), n = Math.min(p.length, q.length); let best = 0; if (n < 100 || Math.max(p.length, q.length) > n * 1.6) return 0;
    for (let d = -120; d <= 120; d++) { let pq = 0, pp = 0, qq = 0; for (let i = Math.max(0, -d); i < n && i + d < n; i++) { const u = p[i], v = q[i + d]; pq += u * v; pp += u * u; qq += v * v; } const c = pq / Math.sqrt(pp * qq + 1e-12); if (c > best) best = c; }
    return best;
}
/** a piece of the recording by itself; round: its end goes on at its beginning */
export function piece(x, from, to, round = false) {
    const n = x.length / 2, a = Math.max(0, Math.round(from * SR)), m = Math.max(0, Math.min(Math.round((to - from) * SR), round ? n : n - a)), y = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) { const k = round ? (a + i) % n : a + i; y[i * 2] = x[k * 2]; y[i * 2 + 1] = x[k * 2 + 1]; }
    const inn = Math.min(m, Math.round(SR * .003)), out = Math.min(m, Math.round(SR * .01));
    for (let i = 0; i < inn; i++) { y[i * 2] *= i / inn; y[i * 2 + 1] *= i / inn; }
    for (let i = 0; i < out; i++) { const k = m - 1 - i; y[k * 2] *= i / out; y[k * 2 + 1] *= i / out; }
    return y;
}
/**
 * Where the sounds lie: [{ from, to (seconds), good, why }]. round: the recording is a loop, so one may lie over its end. gap: how many milliseconds of silence part two of them.
 * What is no good is told, too, and why: a hand may still take it.
 */
export function cut(x, { round = false, gap = 120 } = {}) {
    const n = Math.floor(x.length / 2 / FRAME), one = outline(x), whole = topOf(one, 0, n); if (n < 8 || whole < .001) return [];
    const e = round ? Float32Array.from({ length: n * 2 }, (_, i) => one[i % n]) : one, wait = Math.max(2, Math.round(gap / 5));
    // silence is reckoned from how loud they are as a rule, not from the loudest: a quiet one would be lost beside it. And it lies above whatever hisses
    const hiss = [...one].sort((a, b) => a - b)[Math.floor(n / 10)], usual = middle(stretches(one, whole * lin(-26), wait).map(([a, b]) => topOf(one, a, b)));
    const over = Math.min(usual * lin(-14), Math.max(usual * lin(-40), hiss * lin(8)));
    let parts = stretches(e, over, wait);
    if (round) {      // begin in a silence, and go round once
        const first = parts.find(([a], i) => a > 0 && (i > 0 || a > wait)); if (!first) return [{ from: 0, to: +(n * FRAME / SR).toFixed(4), good: false, why: "no silence in it" }];
        parts = parts.filter(([a]) => a >= first[0] && a < first[0] + n);
    }
    const found = [];
    parts.forEach(([a, b], i) => {
        const before = i ? (parts[i - 1][1] + a) / 2 : round ? a - wait / 2 : 0, after = i + 1 < parts.length ? (b + parts[i + 1][0]) / 2 : round ? b + wait / 2 : n, top = topOf(e, a, b);
        // its beginning is judged strictly, its end generously, as long as nothing else has begun and it is more than the hiss
        let s = Math.max(0, Math.floor(before)), z = Math.min(e.length, Math.ceil(after)); const above = Math.min(hiss * lin(6), top * lin(-14)), quiet = Math.max(top * lin(-52), above), loud = Math.max(top * lin(-32), above); while (s < z - 1 && e[s] < loud) s++; while (z > s + 1 && e[z - 1] < quiet) z--;
        const from = Math.max(0, s * FRAME / SR - .003), to = Math.min(z * FRAME / SR + .01, round ? 1e9 : x.length / 2 / SR), y = piece(x, from, to, round);
        let hard = 0; for (const v of y) if (Math.abs(v) > .985) hard++;
        const why = to - from < .04 ? "too short" : hard > y.length * .001 ? "too loud, it crackles" : top < .02 && top < usual * lin(-20) ? "nearly silent" : top < hiss * lin(14) && parts.length > 1 ? "hardly louder than the hiss" : !round && z >= n - 1 && topOf(e, Math.max(s, z - 4), z) > top * .3 ? "cut off at the end" : rises(e, s, z) > 1 ? "two in one" : "";
        found.push({ from: +(from % (round ? n * FRAME / SR : 1e9)).toFixed(4), to: +(to - from + from % (round ? n * FRAME / SR : 1e9)).toFixed(4), good: !why, why, y });
    });
    for (let i = 0; i < found.length; i++) for (let k = 0; k < i && found[i].good; k++) if (found[k].good) { const c = likeness(found[k].y, found[i].y); if (c > .95) { found[i].good = false; found[i].why = `the same as ${k + 1}`; } else if (c > .8) found[i].why = `much like ${k + 1}`; }
    return found.map(({ y, ...f }) => f);
}
/** what is asked for, so that it comes in one go and can be cut */
export const inOneGo = (prompt, count) => `${["", "", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"][count] || count} separate takes of one single sound, one after the other, each a little different, with one second of complete silence between them: ${prompt.replace(/[.\s]+$/, "")}. Dry, close, no room, no background.`;
/** and how long that has to be: the sound, and the silence after it (30 s is the most one gets) */
export const lengthOf = (seconds, count) => Math.min(30, Math.max(1, +(count * (seconds + .9)).toFixed(1)));
