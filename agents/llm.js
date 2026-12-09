// Thin wrapper over Gemini with forced function calling: the agent must act by choosing one tool.
// In offline mode a scripted fallback stands in for the model (testing only).
import { GoogleGenAI } from '@google/genai';
import { LLM_ONLINE, GEMINI_API_KEY, PROJECT, LOCATION, MODEL } from '../config.js';
import { trace } from '../protocol/trace.js';

const ai = !LLM_ONLINE ? null
  : GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : new GoogleGenAI({ vertexai: true, project: PROJECT, location: LOCATION });

export const usage = { geminiCalls: 0, tokens: 0, models: new Set() };
export function resetUsage() { usage.geminiCalls = 0; usage.tokens = 0; usage.models = new Set(); }

// Free-tier Gemini can return 503/429 under load: retry with backoff, then fall back to other Flash models.
const FALLBACK_MODELS = [MODEL, 'gemini-2.5-flash'].filter((m, i, a) => a.indexOf(m) === i);
// Free-tier keys allow ~10 requests a minute: keep calls spaced so a run never hits the limit.
const MIN_GAP_MS = Number(process.env.GEMINI_MIN_GAP_MS ?? (GEMINI_API_KEY ? 6500 : 0));
let lastCall = 0;
async function pace() {
  const wait = lastCall + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}
async function withRetry(fn) {
  let last;
  for (const model of FALLBACK_MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await pace(); const r = await fn(model); usage.models.add(model); r.requestedModel = model; return r; }
      catch (e) {
        last = e;
        const code = e.status || 0;
        if (code === 404) break; // model not available on this key: try the next one
        if (![429, 500, 503].includes(code)) throw e;
        await new Promise((r) => setTimeout(r, (code === 429 ? 15000 : 2000) * 2 ** attempt));
      }
    }
  }
  throw last;
}

/**
 * Ask an agent to act by calling exactly one of its tools.
 * @returns {Promise<{name:string,args:object}>}
 */
export async function act({ agent = 'brand', purpose = '', system, prompt, tools, fallback }) {
  const started = Date.now();
  const offered = tools.map((t) => t.name);
  if (!LLM_ONLINE) {
    const out = fallback();
    trace({ kind: 'gemini', agent, purpose, model: 'scripted (offline)', prompt, tools: offered, call: out, tokens: 0, ms: 0 });
    return out;
  }
  const res = await withRetry((model) => ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      systemInstruction: system,
      temperature: 0.3,
      tools: [{ functionDeclarations: tools }],
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: tools.map((t) => t.name) } }
    }
  }));
  usage.geminiCalls += 1;
  const tokens = res.usageMetadata?.totalTokenCount || 0;
  usage.tokens += tokens;
  const call = res.functionCalls?.[0];
  if (!call) throw new Error('Gemini returned no tool call');
  const out = { name: call.name, args: call.args || {} };
  trace({ kind: 'gemini', agent, purpose, model: res.requestedModel || MODEL, served_by: res.modelVersion, prompt, tools: offered, call: out, tokens, ms: Date.now() - started });
  return out;
}
