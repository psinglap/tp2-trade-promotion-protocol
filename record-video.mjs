// Records the replay of the recorded live run as a video (for the deck).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = 'dist/video';
fs.rmSync(out, { recursive: true, force: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
const page = await ctx.newPage();
await page.goto('file://' + process.cwd() + '/dist/prototype.html');
await page.waitForFunction(() => document.getElementById('runinfo').textContent.includes('s live'), null, { timeout: 300000 });
await page.waitForTimeout(4000);
await ctx.close(); await browser.close();
console.log(fs.readdirSync(out));
