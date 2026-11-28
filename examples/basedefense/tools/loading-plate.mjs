// node examples/basedefense/tools/loading-plate.mjs
// The lettering of the loading screen (present.glsl), set in the game's own face by a headless browser:
// textures/loading.png, 2048x1024, twice the size the cover draws it at 1080p.
//   red    BASE      at (0, 0)      green  DEFENSE at (0, 284)
//   blue   COMPILING SHADERS at (0, 600)
//   white  0123456789/ in cells of 48x80 from (0, 700)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const cells = [...'0123456789/'].map((c, k) => `<span class="cell" style="left:${k * 48}px">${c}</span>`).join('');
const html = `<style>
@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); }
html, body { margin: 0; background: #000; width: 2048px; height: 1024px; overflow: hidden; }
span { position: absolute; font-family: A; white-space: nowrap; line-height: 1; }
.word { font-size: 294.4px; letter-spacing: 13.8px; }
.cell { top: 700px; width: 48px; height: 80px; font-size: 64px; line-height: 80px; text-align: center; color: #fff; }
</style>
<span class="word" id="base" style="left:0;top:0;color:#f00">BASE</span>
<span class="word" id="defense" style="left:0;top:284px;color:#0f0">DEFENSE</span>
<span id="label" style="left:0;top:600px;font-size:48px;letter-spacing:4px;color:#00f">COMPILING SHADERS</span>
${cells}`;

const browser = await launch({ width: 2048, height: 1024 });
const page = await browser.newPage();
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const sizes = await page.evaluate(() => Object.fromEntries(['base', 'defense', 'label'].map(id => [id, Math.ceil(document.getElementById(id).getBoundingClientRect().width)])));
await page.screenshot({ path: path.join(root, 'textures/loading.png') });
await browser.close();
console.log(`loading-plate: textures/loading.png ${JSON.stringify(sizes)}`);
