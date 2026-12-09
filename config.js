// Runtime configuration. With no GOOGLE_CLOUD_PROJECT set, the app runs in
// "offline" mode: in-memory data and scripted agent moves, for local testing only.
export const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || '';
export const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';
export const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
export const DATASET = process.env.BQ_DATASET || 'tp2';
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
// Data online = BigQuery (sandbox, no billing). Agents online = Gemini via AI Studio key (free tier) or Vertex AI.
export const ONLINE = Boolean(PROJECT);
export const LLM_ONLINE = Boolean(GEMINI_API_KEY) || Boolean(process.env.USE_VERTEX && PROJECT);

// Fixed scenario (fictional companies, sample data).
export const SCENARIO = {
  product: 'TP2',
  brand: 'Northfield Foods',
  retailer: 'Harbor Market',
  skus: [
    { sku: 'NF-101', name: 'Northfield Oat Crunch 500g', price: 5.49, margin: 2.6 },
    { sku: 'NF-102', name: 'Northfield Honey Oats 500g', price: 5.49, margin: 2.6 },
    { sku: 'NF-103', name: 'Northfield Granola Bites 300g', price: 4.99, margin: 2.3 }
  ],
  offSkuForBadClaim: { sku: 'NF-900', name: 'Northfield Rice Puffs 400g' },
  window: { start: '2026-11-02', end: '2026-11-15' },
  history: { start: '2026-09-07', end: '2026-11-01' },
  lastYear: { promo_id: 'NF-HM-2025-11', start: '2025-11-03', end: '2025-11-16', discount: 2 },
  // stores with end-cap display space: last year's promotion only worked here
  endCapStores: ['HM-002', 'HM-003', 'HM-005', 'HM-007', 'HM-008', 'HM-011', 'HM-013', 'HM-014', 'HM-017', 'HM-019'],
  candidateStores: 20,
  controlStores: 20,
  limits: { brandMaxDisplayFee: 40000, retailerAsk: 60000, retailerFloor: 30000 }
};
