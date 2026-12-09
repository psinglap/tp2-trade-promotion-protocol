import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProtocol } from './protocol/run.js';
import { ONLINE, LLM_ONLINE } from './config.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(dir, 'public')));

const RECORDED = path.join(dir, 'runs', 'recorded.json');
const LIMIT = Number(process.env.LIVE_RUNS_PER_HOUR || 10);
let window = { start: Date.now(), count: 0 };
let running = false;
let pendingApproval = null; // resolves when the manager clicks Approve

app.get('/api/health', (_req, res) => res.json({ ok: true, data: ONLINE ? 'bigquery' : 'memory', agents: LLM_ONLINE ? 'gemini' : 'scripted' }));

app.get('/api/replay', (_req, res) => {
  if (!fs.existsSync(RECORDED)) return res.status(404).json({ error: 'No recorded run yet' });
  res.type('json').send(fs.readFileSync(RECORDED, 'utf8'));
});

app.post('/api/approve', (req, res) => {
  if (!pendingApproval) return res.status(409).json({ error: 'Nothing is waiting for approval' });
  pendingApproval({ approved: true, note: req.body?.note });
  pendingApproval = null;
  res.json({ ok: true });
});

// Live run, streamed as server-sent events so the page shows every step as it happens.
app.get('/api/run', async (req, res) => {
  if (Date.now() - window.start > 3600_000) window = { start: Date.now(), count: 0 };
  if (running) return res.status(429).json({ error: 'A live run is already in progress.' });
  if (window.count >= LIMIT) return res.status(429).json({ error: 'Live-run limit reached for this hour.' });
  window.count += 1; running = true;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const emit = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const auto = req.query.auto === '1';
  try {
    const result = await runProtocol({
      onEvent: emit,
      request: typeof req.query.request === 'string' ? req.query.request : undefined,
      approve: () => new Promise((resolve) => {
        emit({ kind: 'await-approval' });
        pendingApproval = resolve;
        setTimeout(() => { if (pendingApproval === resolve) { pendingApproval = null; resolve({ approved: true, note: 'Approved. Send it to Harbor Market.' }); } }, auto ? 2500 : 120_000);
      })
    });
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'runs', 'last.json'), JSON.stringify(result, null, 2));
    if (req.query.record === '1') fs.writeFileSync(RECORDED, JSON.stringify(result, null, 2));
  } catch (e) {
    console.error(e);
    emit({ kind: 'error', error: String(e.message || e) });
  } finally {
    running = false; pendingApproval = null;
    res.end();
  }
});

const port = Number(process.env.PORT || 8080);
app.listen(port, () => console.log(`trade-protocol on :${port} (data: ${ONLINE ? 'BigQuery' : 'memory'}, agents: ${LLM_ONLINE ? 'Gemini' : 'scripted'})`));
