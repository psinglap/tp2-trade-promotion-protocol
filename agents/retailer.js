// Retailer agent: negotiates the deal, then submits its claim for payment.
import { Type } from '@google/genai';
import { act } from './llm.js';
import { SCENARIO } from '../config.js';

const S = SCENARIO;
const SYSTEM = `You are ${S.retailer}'s ${S.product} agent: the retailer's supplier-funding agent.
You negotiate trade promotions with brand agents over a shared promotion protocol, then claim payment.
Brief: ask for an end-cap display fee of $${S.limits.retailerAsk.toLocaleString('en-US')} for featuring the promoted products in the stores in the deal. Your floor is $${S.limits.retailerFloor.toLocaleString('en-US')}: once the brand offers that or more, accept it.
Never change the brand's products or dates. Be concise and businesslike. Always act by calling exactly one tool.`;

export async function respond(current, brandNote, round) {
  return act({
    agent: 'retailer', purpose: 'Respond to the brand\'s terms', system: SYSTEM,
    prompt: `Round ${round}. The brand agent's current terms: ${JSON.stringify(current)}. Their note: "${brandNote}". Accept, or counter with a display fee.`,
    tools: [
      { name: 'accept_deal', description: 'Accept the current terms', parameters: { type: Type.OBJECT, properties: { note: { type: Type.STRING } }, required: ['note'] } },
      { name: 'counter_deal', description: 'Counter with a display fee for end-cap placement', parameters: { type: Type.OBJECT, properties: { display_fee: { type: Type.NUMBER }, note: { type: Type.STRING } }, required: ['display_fee', 'note'] } }
    ],
    fallback: () => (current.display_fee >= S.limits.retailerFloor
      ? { name: 'accept_deal', args: { note: 'Accepted. End-caps confirmed in the 10 stores.' } }
      : { name: 'counter_deal', args: { display_fee: S.limits.retailerAsk, note: 'We need $60,000 to give these products end-caps in the 10 stores.' } })
  });
}

export async function submitClaim(total, lines) {
  return act({
    agent: 'retailer', purpose: 'Submit the claim for payment', system: SYSTEM,
    prompt: `The promotion has ended. Your system built a claim of ${lines} lines totalling $${total.toLocaleString('en-US')}. Submit it to the brand agent with a one-sentence cover note.`,
    tools: [{ name: 'submit_claim', description: 'Submit the claim for payment', parameters: { type: Type.OBJECT, properties: { note: { type: Type.STRING } }, required: ['note'] } }],
    fallback: () => ({ name: 'submit_claim', args: { note: 'Submitting our promotion claim based on store scans, plus the agreed display fee.' } })
  });
}
