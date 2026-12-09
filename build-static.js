// Builds a static, no-backend copy of the page that replays the recorded live run.
import fs from 'node:fs';
const run = JSON.parse(fs.readFileSync('runs/recorded.json', 'utf8'));
let html = fs.readFileSync('public/index.html', 'utf8');
const data = `<script>window.STATIC=1;window.RECORDED=${JSON.stringify(run).replace(/</g, '\\u003c')};</script>`;
const marker = '<script>\nconst $ =';
if (!html.includes(marker)) throw new Error('script marker not found');
html = html.replace(marker, `${data}\n${marker}`);
html = html.replace("if (new URLSearchParams(location.search).get('autoplay') === '1') $('replay').click();", "$('replay').click();");
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/prototype.html', html);
console.log('dist/prototype.html', html.length, 'bytes; replays', run.run_id, run.model, run.events.length, 'events');
