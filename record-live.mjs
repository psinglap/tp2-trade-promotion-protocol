// Records a LIVE end-to-end run in real time: starts the server, types the trade manager's
// request, clicks Approve when the draft appears, and records until the run is done.
// Usage: node record-live.mjs [--offline]   (saves dist/live-run.webm; with --record keeps the run as the replay)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const offline = process.argv.includes('--offline');
const PORT = 8090;
const env = { ...process.env, PORT: String(PORT) };
if (offline) { delete env.GOOGLE_CLOUD_PROJECT; delete env.GEMINI_API_KEY; }
const args = offline ? ['server.js'] : ['--env-file=.env', 'server.js'];
if (offline) env.GEMINI_API_KEY = '';
const srv = spawn('node', args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.on('data', (d) => { process.stdout.write('[server] ' + d); if (String(d).includes('trade-protocol on')) r(); }));
const out = 'dist/live-video'; fs.rmSync(out, { recursive: true, force: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
const page = await ctx.newPage();
await page.goto(`http://localhost:${PORT}/?launch=1&record=${process.argv.includes('--record') ? 1 : 0}`);
await page.waitForSelector('body[data-stage="1"]', { timeout: 120000 });
await page.waitForTimeout(1500);
const REQ = 'Plan a two-week $2-off promotion on our three oat cereals in all 20 Harbor Market stores, 2026-11-02 to 2026-11-15. Keep it under $1.5M, and tell me afterwards if it paid back.';
await page.click('#ask-in'); await page.type('#ask-in', REQ, { delay: 14 }); await page.waitForTimeout(500);
await page.click('#ask-go');
await page.waitForSelector('#approve[data-ready="1"]', { timeout: 300000 });
await page.waitForTimeout(4500);
await page.hover('#approve'); await page.waitForTimeout(400); await page.click('#approve');
await page.waitForSelector('body[data-done="1"]', { timeout: 600000 });
await page.waitForSelector('body[data-outro="1"]', { timeout: 60000 });
await page.waitForTimeout(1000);
await ctx.close(); await browser.close(); srv.kill();
const f = fs.readdirSync(out).find((x) => x.endsWith('.webm'));
fs.renameSync(`${out}/${f}`, 'dist/live-run.webm');
console.log('saved dist/live-run.webm');
