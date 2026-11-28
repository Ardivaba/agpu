// human.mjs: a take's input as a person would give it. The pointer travels on eased, slightly bowed paths whose
// length follows Fitts's law, lands a few pixels off, overshoots a long reach and corrects; a click comes a beat
// after arriving and is held a tenth of a second; a gun is fired in bursts while the aim trails its target.
// Everything is drawn from a seeded generator, so a take is the same every time.
//
//   const h = human(30, 7);
//   h.wait(0.8).move(1541, 575).click().move(135, 880).click();
//   run.input = h.text();
export function human(fps, seed = 1) {
  let state = seed >>> 0;
  const rnd = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
  const between = (a, b) => a + (b - a) * rnd();
  const frames = seconds => Math.max(1, Math.round(seconds * fps));
  let f = 2, x = 960, y = 600, held = false;
  const events = [];
  const put = () => events.push(`${f}:p:${x.toFixed(1)}:${y.toFixed(1)}`);
  const api = {
    get frame() { return f; },
    get seconds() { return f / fps; },
    start(px, py) { x = px; y = py; put(); return api; },
    until(frame) { f = Math.max(f, frame); return api; },
    wait(seconds) { f += frames(seconds); return api; },
    move(tx, ty, { spread = 5, slow = 1 } = {}) {
      tx += between(-spread, spread); ty += between(-spread, spread);
      const dx = tx - x, dy = ty - y, far = Math.hypot(dx, dy);
      if (far < 1) return api;
      const n = Math.max(2, frames((0.16 + 0.12 * Math.log2(far / 30 + 1)) * between(0.9, 1.2) * slow));
      const past = far > 260 ? between(4, 12) : 0, ux = dx / far, uy = dy / far, bow = far * between(-0.07, 0.07), x0 = x, y0 = y;
      for (let k = 1; k <= n; k++) {
        const u = k / n, eased = u * u * u * (10 - 15 * u + 6 * u * u), arc = Math.sin(Math.PI * u) * bow;
        x = x0 + (dx + ux * past) * eased - uy * arc + between(-0.6, 0.6);
        y = y0 + (dy + uy * past) * eased + ux * arc + between(-0.6, 0.6);
        f++; put();
      }
      if (past) {
        const m = Math.max(2, frames(between(0.08, 0.14))), x1 = x, y1 = y;
        for (let k = 1; k <= m; k++) { const u = k / m, eased = u * u * (3 - 2 * u); x = x1 + (tx - x1) * eased; y = y1 + (ty - y1) * eased; f++; put(); }
      }
      return api;
    },
    press() { if (!held) { events.push(`${f}:1000:DOWN`); held = true; } return api; },
    release() { if (held) { events.push(`${f}:1000:UP`); held = false; } return api; },
    click() { api.wait(between(0.1, 0.22)).press(); f += Math.max(2, frames(between(0.07, 0.12))); return api.release().wait(between(0.2, 0.42)); },
    key(code) { events.push(`${f}:${code}:DOWN`); f += Math.max(2, frames(between(0.06, 0.1))); events.push(`${f}:${code}:UP`); return api.wait(between(0.15, 0.3)); },
    // follow [[seconds from now, x, y], ...], firing in bursts; the aim lags and wanders a little
    fight(points, { burst = [0.8, 1.5], rest = [0.22, 0.5], lag = 0.22, wander = 7 } = {}) {
      const f0 = f, last = points[points.length - 1][0], n = frames(last);
      let flip = f0 + frames(between(0.15, 0.35)), phase = between(0, 6);
      for (let k = 1; k <= n; k++) {
        const t = k / fps;
        let i = 0;
        while (i < points.length - 2 && points[i + 1][0] < t) i++;
        const a = points[i], b = points[Math.min(i + 1, points.length - 1)], u = Math.max(0, Math.min(1, (t - a[0]) / Math.max(b[0] - a[0], 1e-3))), eased = u * u * (3 - 2 * u);
        const tx = a[1] + (b[1] - a[1]) * eased + Math.sin(t * 1.9 + phase) * wander, ty = a[2] + (b[2] - a[2]) * eased + Math.cos(t * 1.3 + phase) * wander * 0.6;
        x += (tx - x) * lag + between(-0.8, 0.8); y += (ty - y) * lag + between(-0.8, 0.8);
        f = f0 + k; put();
        if (f >= flip) { if (held) { api.release(); flip = f + frames(between(rest[0], rest[1])); } else { api.press(); flip = f + frames(between(burst[0], burst[1])); } }
      }
      return api.release();
    },
    text() { return events.join(';'); },
  };
  return api;
}
