// Device frames drawn around real recordings (never a picture of the game): HTML/CSS rendered to transparent PNGs, with
// the screen area left clear. Each frame returns { html, w, h, screen: { x, y, w, h, r } } in output pixels.
//
//   phone(kind, sw, sh)   kind "iphone" (Dynamic Island, titanium edge) or "android" (punch-hole camera), landscape
//   browser(sw, sh, url)  a Chrome window (dark), tab "Office Blast", the URL in the address bar
//   macwin(sw, sh, title) a macOS window (traffic lights, title)

export function phone(kind, sw, sh) {
	kind = kind.replace(/-.*/, "");
	const portrait = sh > sw, m = Math.min(sw, sh);   // m: the short side, which sizes the bezel, corners and camera
	const bez = Math.round(m * (kind === "iphone" ? 0.045 : 0.04)), edge = Math.round(m * 0.014);
	const r = Math.round(m * (kind === "iphone" ? 0.115 : 0.09));
	const w = sw + 2 * (bez + edge), h = sh + 2 * (bez + edge), ox = bez + edge, oy = bez + edge;
	const metal = kind === "iphone" ? ["#9a968f", "#4a4845", "#b3afa8", "#3d3b39", "#85817b"] : ["#4a4f56", "#1d2024", "#5a6068", "#16181b", "#3b3f45"];
	// Dynamic Island / punch-hole on the short edge that is "up" (top in portrait, left in landscape)
	const isl = [m * 0.3, m * 0.075], gap = m * 0.03;
	const cam = kind === "iphone"
		? (portrait ? `<rect x="${ox + sw / 2 - isl[0] / 2}" y="${oy + gap}" width="${isl[0]}" height="${isl[1]}" rx="${isl[1] / 2}" fill="#050505"/>`
			: `<rect x="${ox + gap}" y="${oy + sh / 2 - isl[0] / 2}" width="${isl[1]}" height="${isl[0]}" rx="${isl[1] / 2}" fill="#050505"/>`)
		: (portrait ? `<circle cx="${ox + sw / 2}" cy="${oy + m * 0.05}" r="${m * 0.024}" fill="#050505" stroke="#1b1e26" stroke-width="${m * 0.004}"/>`
			: `<circle cx="${ox + m * 0.05}" cy="${oy + sh / 2}" r="${m * 0.024}" fill="#050505" stroke="#1b1e26" stroke-width="${m * 0.004}"/>`);
	const html = `<svg width="${w}" height="${h}" style="position:absolute;left:0;top:0;overflow:visible">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${metal.map((c, i) => `<stop offset="${i / 4}" stop-color="${c}"/>`).join("")}</linearGradient>
    <mask id="m"><rect width="${w}" height="${h}" fill="#fff"/><rect x="${ox}" y="${oy}" width="${sw}" height="${sh}" rx="${r}" fill="#000"/></mask>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="${h * 0.025}" stdDeviation="${h * 0.03}" flood-color="#000" flood-opacity=".55"/></filter>
  </defs>
  <g mask="url(#m)">
    <rect x="0" y="0" width="${w}" height="${h}" rx="${r + bez + edge}" fill="url(#g)" filter="url(#sh)"/>
    <rect x="${edge}" y="${edge}" width="${w - 2 * edge}" height="${h - 2 * edge}" rx="${r + bez}" fill="#030303"/>
  </g>
  ${cam}
</svg>`;
	return { html, w, h, screen: { x: ox, y: oy, w: sw, h: sh, r } };
}

export function browser(sw, sh, url, tab = "Office Blast") {
	const s = sw / 1280;   // scale of the chrome's UI
	const tabs = Math.round(38 * s), bar = Math.round(40 * s), top = tabs + bar, r = Math.round(10 * s);
	const w = sw, h = sh + top;
	const html = `
<div style="position:absolute;left:0;top:0;width:${w}px;height:${h}px;border-radius:${r}px;overflow:hidden;background:#202124;box-shadow:0 ${20 * s}px ${60 * s}px rgba(0,0,0,.6);font-size:${13 * s}px;color:#e8eaed">
  <div style="position:absolute;left:${14 * s}px;top:${13 * s}px;display:flex;gap:${8 * s}px">${["#ff5f57", "#febc2e", "#28c840"].map(c => `<div style="width:${12 * s}px;height:${12 * s}px;border-radius:50%;background:${c}"></div>`).join("")}</div>
  <div style="position:absolute;left:${84 * s}px;top:${7 * s}px;height:${31 * s}px;width:${230 * s}px;background:#35363a;border-radius:${8 * s}px ${8 * s}px 0 0;display:flex;align-items:center;padding-left:${12 * s}px;gap:${8 * s}px">
    <div style="width:${14 * s}px;height:${14 * s}px;border-radius:${3 * s}px;background:#f4b400"></div><span>${tab}</span></div>
  <div style="position:absolute;left:0;top:${tabs}px;width:${w}px;height:${bar}px;background:#35363a;display:flex;align-items:center">
    <div style="margin-left:${16 * s}px;color:#9aa0a6;letter-spacing:${10 * s}px;font-size:${16 * s}px">&#8592;&#8594;&#8635;</div>
    <div style="margin-left:${12 * s}px;flex:1;margin-right:${16 * s}px;height:${28 * s}px;border-radius:${14 * s}px;background:#202124;display:flex;align-items:center;padding-left:${14 * s}px;font-size:${14 * s}px;color:#e8eaed">${url}</div>
  </div>
</div>
<div style="position:absolute;left:0;top:${top}px;width:${sw}px;height:${sh}px;background:transparent"></div>`;
	// the screen area must be transparent: draw the window as a frame with a hole (mask)
	const framed = `<div style="position:absolute;left:0;top:0;width:${w}px;height:${h}px;-webkit-mask:linear-gradient(#000,#000) top/100% ${top}px no-repeat">${html}</div>
<div style="position:absolute;left:0;top:0;width:${w}px;height:${h}px;border-radius:${r}px;box-shadow:0 ${20 * s}px ${60 * s}px rgba(0,0,0,.6);-webkit-mask:linear-gradient(#000,#000), linear-gradient(#000,#000) 0 ${top}px/100% ${sh}px no-repeat;-webkit-mask-composite:xor"></div>`;
	return { html: framed, w, h, screen: { x: 0, y: top, w: sw, h: sh, r: 0, br: r } };
}

export function macwin(sw, sh, title = "Office Blast") {
	const s = sw / 1280, top = Math.round(28 * s), r = Math.round(10 * s), w = sw, h = sh + top;
	const html = `<div style="position:absolute;left:0;top:0;width:${w}px;height:${top}px;border-radius:${r}px ${r}px 0 0;background:linear-gradient(#3a3a3c,#2c2c2e);color:#d0d0d0;font-size:${13 * s}px;display:flex;align-items:center;justify-content:center">
  <div style="position:absolute;left:${12 * s}px;top:${8 * s}px;display:flex;gap:${8 * s}px">${["#ff5f57", "#febc2e", "#28c840"].map(c => `<div style="width:${12 * s}px;height:${12 * s}px;border-radius:50%;background:${c}"></div>`).join("")}</div>${title}</div>`;
	return { html, w, h, screen: { x: 0, y: top, w: sw, h: sh, r: 0, br: r } };
}
