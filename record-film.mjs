// Records the launch film from a LIVE run: launch scenes, then the trade manager's request typed into the
// product, Approve clicked, everything else live on Gemini + BigQuery, then the closing scenes.
// Saves dist/film-raw.webm and dist/film-cues.json (timestamps used to trim waiting time in the edit).
// Usage: node record-film.mjs [--offline]
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const offline = process.argv.includes('--offline');
const PORT = 8091;
const env = { ...process.env, PORT: String(PORT) };
if (offline) { delete env.GOOGLE_CLOUD_PROJECT; env.GEMINI_API_KEY = ''; }
const srv = spawn('node', offline ? ['server.js'] : ['--env-file=.env', 'server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.on('data', (d) => { process.stdout.write('[server] ' + d); if (String(d).includes('trade-protocol on')) r(); }));
process.on('exit', () => srv.kill());
const out = 'dist/film-video'; fs.rmSync(out, { recursive: true, force: true });
process.on('unhandledRejection', (e) => { console.log('[recorder error]', e.message); srv.kill(); process.exit(1); });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, recordVideo: { dir: out, size: { width: 1440, height: 810 } } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
const t0 = Date.now();
await page.goto(`http://localhost:${PORT}/?film=1&launch=1&record=${offline ? 0 : 1}`);
await page.waitForSelector('body[data-stage="1"]', { timeout: 120000 });
await page.waitForTimeout(900);
const REQ = 'Plan a two-week $2-off promotion on our three oat cereals in all 20 Harbor Market stores, Nov 2 to 15. Keep it under $1.5M, and tell me afterwards if it paid back.';
await page.click('#ask-in'); await page.type('#ask-in', REQ, { delay: 12 }); await page.waitForTimeout(400);
await page.evaluate(() => (window.cues ||= []).push({ name: 'typed', t: Date.now(), hold: 0.8 }));
await page.click('#ask-go');
await page.waitForSelector('#approve[data-ready="1"]', { timeout: 300000 });
await page.waitForTimeout(3800);
await page.evaluate(() => { const b = document.getElementById('approve'); b.style.boxShadow = '0 0 0 6px #a8c7fa'; b.style.transform = 'scale(.96)'; });
await page.waitForTimeout(450);
await page.evaluate(() => { const b = document.getElementById('approve'); b.style.transform = ''; b.click(); });
await page.waitForSelector('body[data-done="1"]', { timeout: 600000 });
await page.waitForSelector('body[data-outro="1"]', { timeout: 90000 });
await page.waitForTimeout(600);
const cues = await page.evaluate(() => window.cues || []);
await ctx.close(); await browser.close(); srv.kill();
const f = fs.readdirSync(out).find((x) => x.endsWith('.webm'));
fs.renameSync(`${out}/${f}`, 'dist/film-raw.webm');
fs.writeFileSync('dist/film-cues.json', JSON.stringify(cues.map((c) => ({ ...c, t: (c.t - t0) / 1000 })), null, 1));
console.log('saved dist/film-raw.webm +', cues.length, 'cues');
