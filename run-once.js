// CLI: run the protocol once (manager approval is automatic) and print the trace.
// `--record` saves it as the replay run used by the web page and the deck.
import fs from 'node:fs';
import { runProtocol } from './protocol/run.js';

const icon = { phase: '══', chat: '💬', user: '👤', gemini: '✦ ', bigquery: '▦ ', a2a: '⇄ ' };
const r = await runProtocol({
  onEvent: (e) => {
    const t = (e.t_ms / 1000).toFixed(1).padStart(6);
    if (e.kind === 'phase') console.log(`\n${t}s ══ ${e.title.toUpperCase()}: ${e.detail}`);
    else if (e.kind === 'chat') console.log(`${t}s 💬 ${e.from}: ${e.text.slice(0, 140)}`);
    else if (e.kind === 'gemini') console.log(`${t}s ✦  Gemini [${e.agent}] ${e.purpose} -> ${e.call.name}(${JSON.stringify(e.call.args).slice(0, 90)}) ${e.tokens} tok ${e.ms}ms`);
    else if (e.kind === 'bigquery') console.log(`${t}s ▦  BigQuery ${e.op}: ${e.label} -> ${e.row_count} rows ${e.bytes ? (e.bytes / 1e3).toFixed(0) + ' KB' : ''} ${e.ms}ms`);
    else if (e.kind === 'a2a') console.log(`${t}s ⇄  ${e.message.type} ${e.message.from.split('/')[2]} -> ${e.message.to.split('/')[2]}`);
  }
});
fs.mkdirSync('runs', { recursive: true });
fs.writeFileSync('runs/last.json', JSON.stringify(r, null, 2));
if (process.argv.includes('--record')) fs.writeFileSync('runs/recorded.json', JSON.stringify(r, null, 2));
const { events, ...summary } = r;
console.log(JSON.stringify({ ...summary, deal: undefined }, null, 2));
