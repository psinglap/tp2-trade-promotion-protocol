// Deterministic sample data (fictional companies):
// - last year's promotion results by store ($2 off in all 20 stores): it lost money except where stores had end-caps
// - daily store sales: 8 weeks before, the 2 promotion weeks, 3 days after; 20 candidate stores + 20 control stores
//   (this year's promotion runs in the 10 end-cap stores at $1 off)
// - the retailer's claim lines, with classic errors
import { SCENARIO as S } from '../config.js';

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function days(start, end) {
  const out = [];
  for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}
const candidates = () => Array.from({ length: S.candidateStores }, (_, i) => `HM-${String(i + 1).padStart(3, '0')}`);
const controls = () => Array.from({ length: S.controlStores }, (_, i) => `HM-${String(101 + i).padStart(3, '0')}`);
const avgMargin = S.skus.reduce((a, x) => a + x.margin, 0) / S.skus.length;
const BASE = 430;

function storeSizes() {
  const r = rng(7); const m = {};
  for (const st of [...candidates(), ...controls()]) m[st] = 0.8 + r() * 0.4;
  return m;
}

export function generatePastPromotions() {
  const r = rng(2025); const size = storeSizes();
  return candidates().map((store) => {
    const endCap = S.endCapStores.includes(store);
    const lift = endCap ? 1.08 + r() * 0.16 : 0.08 + r() * 0.08;
    const expected = Math.round(BASE * size[store] * S.skus.length * 14);
    const units = Math.round(expected * (1 + lift));
    const incr = units - expected;
    const spend = units * S.lastYear.discount;
    const incMargin = Math.round(incr * avgMargin);
    return {
      promo_id: S.lastYear.promo_id, store, had_end_cap: endCap, discount_per_unit: S.lastYear.discount,
      units_expected: expected, units_sold: units, lift_pct: Math.round(lift * 1000) / 10,
      trade_spend: spend, incremental_margin: incMargin, roi_pct: Math.round(((incMargin - spend) / spend) * 1000) / 10
    };
  });
}

export function generateSales() {
  const r = rng(42); const size = storeSizes();
  const promoDays = days(S.window.start, S.window.end);
  const all = [...days(S.history.start, S.history.end), ...promoDays, ...days('2026-11-16', '2026-11-18')];
  const rows = [];
  const stores = [...candidates().map((s) => ({ store: s, group: 'candidate' })), ...controls().map((s) => ({ store: s, group: 'control' }))];
  for (const st of stores) {
    const promoted = S.endCapStores.includes(st.store);
    const lift = promoted ? 1.02 + r() * 0.16 : 0; // $1 off + end-cap display
    for (const day of all) {
      const on = promoted && promoDays.includes(day);
      for (const s of S.skus) rows.push({ date: day, store: st.store, store_group: st.group, sku: s.sku, units: Math.round(BASE * size[st.store] * (0.9 + r() * 0.2) * (on ? 1 + lift : 1)) });
      rows.push({ date: day, store: st.store, store_group: st.group, sku: S.offSkuForBadClaim.sku, units: Math.round(150 * size[st.store] * (0.9 + r() * 0.2)) });
    }
  }
  return rows;
}

// The retailer's system builds its claim from its own scans, with four classic errors.
export function generateClaimLines(sales, deal) {
  const lines = []; let n = 1;
  const id = () => `CL-${String(n++).padStart(4, '0')}`;
  const sum = (store, sku, from, to) => sales.filter((x) => x.store === store && x.sku === sku && x.date >= from && x.date <= to).reduce((a, x) => a + x.units, 0);
  const line = (store, sku, from, to, units) => lines.push({ line_id: id(), store, sku, period_start: from, period_end: to, units, amount: +(units * deal.discount_per_unit).toFixed(2), reason_code: 'TPR-SCAN' });
  for (const store of deal.stores) {
    for (const sku of [...deal.skus, S.offSkuForBadClaim.sku]) {
      line(store, sku, deal.start_date, deal.end_date, sum(store, sku, deal.start_date, deal.end_date)); // off-SKU line = error
      if (sku !== S.offSkuForBadClaim.sku && ['HM-002', 'HM-005', 'HM-011', 'HM-017'].includes(store)) line(store, sku, '2026-11-16', '2026-11-18', sum(store, sku, '2026-11-16', '2026-11-18')); // after the deal ended
    }
  }
  for (const store of ['HM-001', 'HM-004']) for (const sku of deal.skus) line(store, sku, deal.start_date, deal.end_date, sum(store, sku, deal.start_date, deal.end_date)); // stores not in the deal
  const dup = lines.find((l) => l.sku === deal.skus[0] && l.period_start === deal.start_date && deal.stores.includes(l.store));
  lines.push({ ...dup, line_id: id() });
  if (deal.display_fee > 0) lines.push({ line_id: id(), store: 'ALL', sku: 'DISPLAY', period_start: deal.start_date, period_end: deal.end_date, units: 0, amount: deal.display_fee, reason_code: 'DISPLAY-FEE' });
  return lines;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const p = generatePastPromotions(); const spend = p.reduce((a, x) => a + x.trade_spend, 0), inc = p.reduce((a, x) => a + x.incremental_margin, 0);
  console.log('last year ROI', ((inc - spend) / spend * 100).toFixed(1), 'sales rows', generateSales().length);
}
