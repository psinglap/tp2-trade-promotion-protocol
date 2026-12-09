// One promotion on TP2, the Trade Promotion Protocol, end to end:
// manager asks -> brand agent reads the shared record (baseline + last year's results) -> recommends a better plan ->
// manager approves -> agents negotiate over the protocol -> deal on the shared record -> store scans land ->
// retailer agent claims -> brand agent checks every line in BigQuery -> settled -> measured vs control stores ->
// result written back to the shared record, so the next plan learns from it.
import crypto from 'node:crypto';
import * as brand from '../agents/brand.js';
import * as retailer from '../agents/retailer.js';
import { usage, resetUsage } from '../agents/llm.js';
import * as store from './store.js';
import { setTracer, trace } from './trace.js';
import { generateSales, generateClaimLines, generatePastPromotions } from '../data/seed.js';
import { SCENARIO, ONLINE, LLM_ONLINE, MODEL } from '../config.js';

const S = SCENARIO;
const BRAND = `agent://${S.brand.toLowerCase().replace(/\s+/g, '-')}/trade-promotion`;
const RETAILER = `agent://${S.retailer.toLowerCase().replace(/\s+/g, '-')}/supplier-funding`;
const round2 = (x) => Math.round(x * 100) / 100;
const money = (x) => '$' + Math.round(x).toLocaleString('en-US');
const avgMargin = S.skus.reduce((a, x) => a + x.margin, 0) / S.skus.length;
export const REQUEST = `Plan a two-week $2-off promotion on our three oat cereals in all 20 Harbor Market stores, ${S.window.start} to ${S.window.end}. Keep it under $1.5M, and tell me afterwards if it paid back.`;

// The protocol enforces the deal's guardrails, whatever the model proposes.
function sanitize(args, stores) {
  return {
    skus: S.skus.map((x) => x.sku), stores, start_date: S.window.start, end_date: S.window.end,
    discount_per_unit: 1, budget_cap: 600000,
    display_fee: Math.max(0, Math.min(Number(args.display_fee) || 0, 150000)),
    proof_required: 'store-level sales scans'
  };
}
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export async function runProtocol({ onEvent = () => {}, approve = async () => ({ approved: true }), request = REQUEST } = {}) {
  request = String(request || REQUEST).slice(0, 400);
  const t0 = Date.now();
  const events = [];
  setTracer((e) => { events.push(e); onEvent(e); });
  resetUsage(); store.resetBqUsage();
  const runId = `run-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const messages = [];
  const phase = (step, title, detail) => trace({ kind: 'phase', step, title, detail });
  const chat = (from, text, card) => trace({ kind: 'chat', from, text, card });
  const send = (from, to, type, payload, step) => {
    const m = { protocol: 'tp2/0.1 (on A2A)', ts: new Date().toISOString(), from, to, type, payload, step };
    messages.push(m); trace({ kind: 'a2a', message: m });
    return m;
  };

  const sales = generateSales();
  await store.init(sales, generatePastPromotions());

  // ---------- 1. PLAN ----------
  phase('plan', 'Plan', 'The manager asks; the brand agent reads the shared record and recommends a better plan');
  chat('user', request);
  const c1 = await brand.startPlanning(request);
  const skus = (c1.args.skus || []).filter((x) => S.skus.some((s) => s.sku === x));
  const base = await store.baseline(skus.length ? skus : S.skus.map((x) => x.sku), addDays(S.window.start, -56), addDays(S.window.start, -1));
  await brand.checkHistory(request, base);
  const hist = await store.pastPromotions();
  const hEnd = hist.find((h) => h.had_end_cap === true || h.had_end_cap === 'true') || hist[0];
  const lastSpend = hist.reduce((a, h) => a + Number(h.trade_spend), 0);
  const lastRoi = Math.round(((hist.reduce((a, h) => a + Number(h.incremental_margin), 0) - lastSpend) / lastSpend) * 1000) / 10;
  const stores = String(hEnd.store_list).split(',');
  const d1 = await brand.draftDeal(request, base, hist);
  let terms = sanitize({ display_fee: 0 }, stores);
  // forecast for the agent's plan, from the baseline and the agent's lift estimate (guard-railed)
  // forecast lift from the record: last year's end-cap lift, discounted because the price cut is half as deep
  const geminiLift = Number(d1.args.expected_lift_pct) || null;
  const liftPct = Math.round(Math.max(60, Math.min(0.85 * Number(hEnd.avg_lift_pct), 115)));
  const perStoreDay = base.reduce((a, r) => a + Number(r.avg_daily_units_per_store), 0);
  const baseUnits = perStoreDay * stores.length * 14;
  const feeAssumed = 35000;
  const fcCost = baseUnits * (1 + liftPct / 100) * terms.discount_per_unit + feeAssumed;
  const fcInc = baseUnits * (liftPct / 100) * avgMargin;
  const forecast = { roi_pct: Math.round(((fcInc - fcCost) / fcCost) * 1000) / 10, cost: Math.round(fcCost), lift_pct: liftPct, gemini_lift_estimate: geminiLift };
  const asked = { plan: '$2 off · all 20 stores', roi_pct: lastRoi, cost: Math.round(lastSpend) };
  chat('agent', d1.args.summary_for_manager, { type: 'deal-draft', terms, expected_lift_pct: liftPct, forecast, asked, history: hist, baseline: base });

  const ok = await approve(terms);
  chat('user', ok.note || 'Approved. Go with your plan.');
  trace({ kind: 'user', action: 'approved', terms });

  // ---------- 2. AGREE ----------
  phase('agree', 'Agree', 'Brand and retailer agents negotiate over TP2');
  send(BRAND, RETAILER, 'deal.propose', { ...terms, stores: `${stores.length} end-cap stores`, note: `Proposing $1 off ${terms.skus.join(', ')} in your ${stores.length} end-cap stores, ${terms.start_date} to ${terms.end_date}, settled on store scans.` }, 'agree');
  let lastNote = 'Initial proposal'; let agreed = false; let askedFee = 0;
  for (let round = 1; round <= 3 && !agreed; round++) {
    const r = await retailer.respond(terms, lastNote, round);
    if (r.name === 'accept_deal') { send(RETAILER, BRAND, 'deal.accept', { note: r.args.note }, 'agree'); agreed = true; break; }
    terms = sanitize({ display_fee: r.args.display_fee }, stores);
    askedFee = askedFee || terms.display_fee;
    send(RETAILER, BRAND, 'deal.counter', { display_fee: terms.display_fee, note: r.args.note }, 'agree');
    const b = await brand.respond(terms, r.args.note);
    if (b.name === 'accept_deal' && terms.display_fee <= S.limits.brandMaxDisplayFee) { send(BRAND, RETAILER, 'deal.accept', { note: b.args.note }, 'agree'); agreed = true; break; }
    terms = sanitize({ display_fee: Math.min(Number(b.args.display_fee) || 0, S.limits.brandMaxDisplayFee) }, stores);
    send(BRAND, RETAILER, 'deal.counter', { display_fee: terms.display_fee, note: b.args.note || `We can fund the end-caps at ${money(terms.display_fee)}.` }, 'agree');
    lastNote = b.args.note;
  }
  if (!agreed) send(BRAND, RETAILER, 'deal.accept', { note: 'Protocol closed negotiation on the last offer.' }, 'agree');
  const deal = { run_id: runId, deal_id: `DEAL-${runId.slice(4, 12)}`, brand: S.brand, retailer: S.retailer, ...terms, agreed_at: new Date().toISOString() };
  await store.saveDeal(deal);
  chat('agent', `Deal agreed with Harbor Market's agent.${askedFee ? ` They asked for ${money(askedFee)} for end-caps; we settled at ${money(deal.display_fee)}.` : ''} It is on the shared record, so both sides settle against the same terms.`, { type: 'deal', deal });

  // ---------- 3. RUN ----------
  phase('run', 'Run', `${deal.start_date} → ${deal.end_date}: store scans stream into BigQuery`);
  const scans = await store.scansReceived(deal);
  const promoScan = scans.find((x) => x.store_group === 'promoted') || {};
  chat('agent', `The promotion ran ${deal.start_date} to ${deal.end_date}. ${Number(promoScan.scan_rows || 0).toLocaleString('en-US')} daily store scans from the ${stores.length} promoted stores, plus the control stores, are on the shared record.`);

  // ---------- 4. SETTLE ----------
  phase('settle', 'Settle', 'The retailer agent claims; the brand agent checks every line in BigQuery');
  const lines = generateClaimLines(sales, deal);
  const claimTotal = round2(lines.reduce((a, l) => a + l.amount, 0));
  const c = await retailer.submitClaim(claimTotal, lines.length);
  await store.saveClaim(runId, lines);
  send(RETAILER, BRAND, 'claim.submit', { claim_total: claimTotal, lines: lines.length, note: c.args.note }, 'settle');
  const rv = await brand.reviewClaim(claimTotal, lines.length, c.args.note);
  const checked = await store.checkClaim(runId, deal);
  const approved = checked.filter((r) => r.status === 'approved');
  const flagged = checked.filter((r) => r.status === 'flagged');
  const approvedTotal = round2(approved.reduce((a, r) => a + r.amount, 0));
  const flaggedTotal = round2(flagged.reduce((a, r) => a + r.amount, 0));
  const groups = {};
  for (const f of flagged) {
    groups[f.reason] ??= { reason: f.reason, lines: 0, amount: 0 };
    groups[f.reason].lines += 1; groups[f.reason].amount = round2(groups[f.reason].amount + f.amount);
  }
  const summary = { claim_total: claimTotal, approved_total: approvedTotal, flagged_total: flaggedTotal, flagged_groups: Object.values(groups) };
  const st = await brand.settle(summary);
  send(BRAND, RETAILER, 'claim.settle', { approved_amount: approvedTotal, flagged_amount: flaggedTotal, explanation: st.args.explanation }, 'settle');
  chat('agent', `Harbor Market claimed ${money(claimTotal)}. I checked all ${lines.length} lines against the deal and the store scans: ${money(approvedTotal)} approved, ${money(flaggedTotal)} flagged and explained to their agent.`, { type: 'settlement', ...summary, checks: rv.args.checks });

  // ---------- 5. MEASURE + LEARN ----------
  phase('measure', 'Measure', 'Promoted vs control stores in BigQuery; the result is written back for the next plan');
  await brand.startMeasuring();
  const g = await store.measure(runId, deal, addDays(S.window.start, -56), addDays(S.window.start, -1));
  const expected = Math.round(g.control.during * (g.promo.before / g.control.before));
  const incremental = g.promo.during - expected;
  const incMargin = Math.round(incremental * avgMargin);
  const roi = {
    promoted_units: g.promo.during, units_expected_without_promotion: expected, incremental_units: incremental,
    lift_pct: Math.round((incremental / expected) * 1000) / 10, incremental_margin: incMargin, cost: Math.round(approvedTotal),
    roi_pct: Math.round(((incMargin - approvedTotal) / approvedTotal) * 1000) / 10,
    subsidised_share_pct: Math.round((expected / g.promo.during) * 1000) / 10
  };
  const rep = await brand.report(roi, forecast, lastRoi);
  await store.saveResult({ run_id: runId, deal_id: deal.deal_id, stores: stores.length, discount_per_unit: deal.discount_per_unit, lift_pct: roi.lift_pct, roi_pct: roi.roi_pct, trade_spend: roi.cost, incremental_margin: incMargin, learning: rep.args.learning });
  send(BRAND, RETAILER, 'promo.result', { lift_pct: roi.lift_pct, roi_pct: roi.roi_pct, note: 'Result shared on the record for the next joint plan.' }, 'measure');
  chat('agent', rep.args.verdict, { type: 'roi', roi, learning: rep.args.learning, forecast, last_year_roi_pct: lastRoi });

  await store.saveMessages(runId, messages);
  phase('done', 'Done', 'One promotion, planned to measured, on one shared record');

  const result = {
    run_id: runId, mode: ONLINE && LLM_ONLINE ? 'live' : 'offline',
    model: LLM_ONLINE ? [...usage.models].join(', ') || MODEL : 'scripted (offline test)',
    brand: S.brand, retailer: S.retailer, request, deal, asked, forecast, last_year_roi_pct: lastRoi,
    claim: { total: claimTotal, lines: lines.length },
    settlement: { approved_total: approvedTotal, flagged_total: flaggedTotal, flagged_groups: summary.flagged_groups },
    roi, verdict: rep.args.verdict, learning: rep.args.learning,
    usage: { gemini_calls: usage.geminiCalls, gemini_tokens: usage.tokens, bigquery_queries: store.bqUsage.queries, bigquery_bytes: store.bqUsage.bytes, bigquery_loads: store.bqUsage.loads, rows_loaded: store.bqUsage.rowsLoaded, sales_rows: sales.length, protocol_messages: messages.length },
    duration_ms: Date.now() - t0
  };
  trace({ kind: 'done', result });
  setTracer(null);
  return { ...result, events };
}
