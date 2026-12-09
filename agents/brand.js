// Brand agent (Northfield Foods): works for the brand's trade-marketing manager.
// Gemini decides which tool to call; the tools run on BigQuery; Gemini reads the result.
import { Type } from '@google/genai';
import { act } from './llm.js';
import { SCENARIO } from '../config.js';

const S = SCENARIO;
const SYSTEM = `You are ${S.brand}'s ${S.product} agent: the brand's trade-promotion agent, working for its trade-marketing manager.
Your job is promotions that pay back. You plan from sales data and past promotion results on the shared record, negotiate with retailer agents over ${S.product}, the Trade Promotion Protocol, check retailer claims against the shared record before paying, and measure whether each promotion paid back.
Products: ${S.skus.map((x) => `${x.sku} ${x.name} (price $${x.price}, unit margin $${x.margin})`).join('; ')}.
Rules: never change products or dates the manager set. If the data shows the manager's request would lose money, recommend a better plan, with the numbers; the manager decides. You may pay an end-cap display fee of at most $${S.limits.brandMaxDisplayFee.toLocaleString('en-US')}; start by offering none.
Be concise and businesslike. Always act by calling exactly one tool.`;

const obj = (properties, required = Object.keys(properties)) => ({ type: Type.OBJECT, properties, required });
const str = (description) => ({ type: Type.STRING, description });
const num = (description) => ({ type: Type.NUMBER, description });

/** Step 1: the agent decides what data it needs to plan. */
export async function startPlanning(request) {
  return act({
    agent: 'brand', purpose: 'Decide what data is needed to plan', system: SYSTEM,
    prompt: `Your manager asked: "${request}"\nPromotion window: ${S.window.start} to ${S.window.end}. Before proposing anything, get the sales baseline you need.`,
    tools: [{ name: 'get_sales_baseline', description: 'Query BigQuery for average daily units per store over recent weeks, for given products at the retailer', parameters: obj({ skus: { type: Type.ARRAY, items: { type: Type.STRING } }, weeks: num('How many weeks of history') }) }],
    fallback: () => ({ name: 'get_sales_baseline', args: { skus: S.skus.map((x) => x.sku), weeks: 8 } })
  });
}

/** Step 2: the agent decides to look at what happened last time before drafting. */
export async function checkHistory(request, baselineRows) {
  return act({
    agent: 'brand', purpose: 'Decide to check past results before drafting', system: SYSTEM,
    prompt: `Your manager asked: "${request}"\nBaseline from BigQuery (units per store per day): ${JSON.stringify(baselineRows)}. A similar $2-off promotion ran at this retailer last November. Before drafting, check what it actually returned.`,
    tools: [{ name: 'review_past_promotions', description: 'Query the shared record for last year\'s promotion results at this retailer, by store', parameters: obj({ promo_id: str('Past promotion id'), question: str('What you want to learn') }) }],
    fallback: () => ({ name: 'review_past_promotions', args: { promo_id: 'NF-HM-2025-11', question: 'Did $2 off in all 20 stores pay back, and where did it work?' } })
  });
}

/** Step 3: draft a better plan than the request, and explain it to the manager. */
export async function draftDeal(request, baselineRows, history) {
  return act({
    agent: 'brand', purpose: 'Draft a better plan from the data', system: SYSTEM,
    prompt: `Your manager asked: "${request}"
Baseline (units per store per day): ${JSON.stringify(baselineRows)}.
Last year's $2-off promotion at Harbor Market, from BigQuery: ${JSON.stringify(history)}.
Draft the plan you recommend instead: same products and dates, $1.00 off per unit, only in the ${S.endCapStores.length} stores with end-cap display, proof = store-level scans. Estimate the lift in those stores at $1 off with an end-cap (last year end-cap stores lifted about ${history.find((h) => h.had_end_cap)?.avg_lift_pct ?? 115}% at $2 off; most of that came from the display). Write two short sentences for your manager: what last year's plan returned and why, and what you recommend instead.`,
    tools: [{ name: 'draft_deal', description: 'Draft the recommended deal for the manager to approve', parameters: obj({ discount_per_unit: num('$ off per unit'), store_selection: str('Which stores and why'), expected_lift_pct: num('Expected sales lift in the promoted stores, percent'), summary_for_manager: str('Two short sentences') }) }],
    fallback: () => ({ name: 'draft_deal', args: { discount_per_unit: 1, store_selection: 'the 10 end-cap stores', expected_lift_pct: 100, summary_for_manager: 'Last year $2 off in all 20 stores returned -51%: only the end-cap stores responded. I recommend $1 off in the 10 end-cap stores only.' } })
  });
}

export async function respond(current, counterNote) {
  return act({
    agent: 'brand', purpose: 'Answer the retailer agent\'s counter-offer', system: SYSTEM,
    prompt: `The retailer agent countered. Current terms: ${JSON.stringify(current)}. Their note: "${counterNote}". Accept, or counter with a different display fee within your limit.`,
    tools: [
      { name: 'accept_deal', description: 'Accept the current terms', parameters: obj({ note: str('Note to the retailer agent') }) },
      { name: 'counter_deal', description: 'Counter with a new display fee', parameters: obj({ display_fee: num('USD'), note: str('Note to the retailer agent') }) }
    ],
    fallback: () => (current.display_fee <= S.limits.brandMaxDisplayFee
      ? { name: 'accept_deal', args: { note: 'Agreed. End-caps in the 10 stores for the full window.' } }
      : { name: 'counter_deal', args: { display_fee: 35000, note: 'We can fund the 10 end-caps at $35,000.' } })
  });
}

/** Settle step 1: a claim arrived; the agent decides to verify it against the record. */
export async function reviewClaim(claimTotal, lines, note) {
  return act({
    agent: 'brand', purpose: 'Decide how to handle the incoming claim', system: SYSTEM,
    prompt: `Harbor Market's agent submitted a claim: ${lines} lines, $${claimTotal.toLocaleString('en-US')}. Their note: "${note}". Decide how to verify it before paying.`,
    tools: [{ name: 'check_claim_against_record', description: 'Run a BigQuery check of every claim line against the shared deal record and the store scans', parameters: obj({ checks: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'What to check' } }) }],
    fallback: () => ({ name: 'check_claim_against_record', args: { checks: ['products in deal', 'dates in window', 'duplicates', 'units vs scans', 'display fee', 'budget cap'] } })
  });
}

/** Settle step 2: explain the result to the retailer agent. */
export async function settle(summary) {
  return act({
    agent: 'brand', purpose: 'Settle the claim with the retailer agent', system: SYSTEM,
    prompt: `The BigQuery check of the claim returned: ${JSON.stringify(summary)}.
Send the settlement to the retailer agent: the approved amount exactly as given, and a short plain-English explanation of each flagged group.`,
    tools: [{ name: 'settle_claim', description: 'Approve the valid part of the claim and explain flagged lines', parameters: obj({ approved_amount: num('USD'), explanation: str('Short explanation for the retailer agent') }) }],
    fallback: () => ({ name: 'settle_claim', args: { approved_amount: summary.approved_total, explanation: summary.flagged_groups.map((g) => `${g.reason}: ${g.lines} line${g.lines === 1 ? '' : 's'}, $${Math.round(g.amount).toLocaleString('en-US')}`).join('; ') + '. Approving the rest; no deduction needed.' } })
  });
}

/** Measure step 1: the agent decides how to measure the result. */
export async function startMeasuring() {
  return act({
    agent: 'brand', purpose: 'Decide how to measure whether it paid back', system: SYSTEM,
    prompt: 'The promotion has been settled. Measure whether it paid back. Choose the comparison.',
    tools: [{ name: 'measure_promotion', description: 'Query BigQuery: compare promoted stores against control stores over the promotion dates, scaled by the 8 weeks before', parameters: obj({ comparison: str('e.g. promoted vs control stores') }) }],
    fallback: () => ({ name: 'measure_promotion', args: { comparison: 'promoted vs control stores, same products and dates' } })
  });
}

/** Measure step 2: verdict for the manager. */
export async function report(roi, forecast, lastYearRoi) {
  return act({
    agent: 'brand', purpose: 'Report the result to the manager', system: SYSTEM,
    prompt: `Measured results from BigQuery (promoted vs control stores): ${JSON.stringify(roi)}. You had forecast ROI ${forecast.roi_pct}% for your plan; last year's $2-off-everywhere promotion returned ${lastYearRoi}%.
Tell your manager whether it paid back, in three short sentences, comparing with last year. Then give one learning to carry into the next plan.`,
    tools: [{ name: 'report_roi', description: 'Report the promotion result to the manager', parameters: obj({ verdict: str('Three short sentences'), learning: str('One learning for the next plan') }) }],
    fallback: () => ({ name: 'report_roi', args: { verdict: `It paid back: ROI ${roi.roi_pct}% against ${lastYearRoi}% last year. Sales in the 10 end-cap stores rose ${roi.lift_pct}% at half the discount. We earned $${roi.incremental_margin.toLocaleString('en-US')} of extra margin on $${roi.cost.toLocaleString('en-US')} paid.`, learning: 'At this retailer the end-cap drives the lift, not the depth of discount.' } })
  });
}
