// Renders HTML to transparent PNGs with headless Chrome (puppeteer-core from tools/web), for captions, labels, device
// frames and cards. One browser for many pictures:
//   const o = await overlays(); await o.png(html, w, h, out); await o.close();
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../web/package.json"));
const puppeteer = require("puppeteer-core");
const CHROME = process.env.SGPU_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export const FONT_CSS = `
@font-face { font-family: Anton; src: url(file://${path.resolve(process.env.HOME, "workspace/office-blast/fonts/Anton-Regular.ttf")}); }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { background: transparent; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif; }
`;

export async function overlays() {
	const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio", "--hide-scrollbars", "--allow-file-access-from-files", "--force-color-profile=srgb"] });
	const page = await browser.newPage();
	return {
		async png(html, w, h, out) {
			await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
			const file = out.replace(/\.png$/, ".html");
			fs.mkdirSync(path.dirname(out), { recursive: true });
			fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><style>${FONT_CSS}</style></head><body>${html}</body></html>`);
			await page.goto("file://" + file, { waitUntil: "load" });
			await page.evaluate(() => document.fonts.ready);
			await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
			return out;
		},
		close: () => browser.close(),
	};
}
