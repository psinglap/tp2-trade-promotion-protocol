// One trace stream for the whole run: every user action, Gemini call, BigQuery job
// and protocol message is emitted here so the UI can show what is happening under the hood.
let sink = () => {};
let t0 = Date.now();
export function setTracer(fn) { sink = fn || (() => {}); t0 = Date.now(); }
export function trace(ev) { sink({ ts: new Date().toISOString(), t_ms: Date.now() - t0, ...ev }); }
