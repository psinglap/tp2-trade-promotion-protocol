// The shared record: one BigQuery dataset both agents read and write.
// Offline mode keeps the same rules in memory (testing only). Every job is traced.
import { BigQuery } from '@google-cloud/bigquery';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ONLINE, PROJECT, DATASET } from '../config.js';
import { trace } from './trace.js';

const SCHEMAS = {
  sales_daily: [
    { name: 'date', type: 'DATE' }, { name: 'store', type: 'STRING' }, { name: 'store_group', type: 'STRING' },
    { name: 'sku', type: 'STRING' }, { name: 'units', type: 'INT64' }
  ],
  deals: [
    { name: 'run_id', type: 'STRING' }, { name: 'deal_id', type: 'STRING' }, { name: 'brand', type: 'STRING' },
    { name: 'retailer', type: 'STRING' }, { name: 'skus', type: 'STRING', mode: 'REPEATED' }, { name: 'stores', type: 'STRING', mode: 'REPEATED' },
    { name: 'start_date', type: 'DATE' }, { name: 'end_date', type: 'DATE' }, { name: 'discount_per_unit', type: 'FLOAT64' },
    { name: 'budget_cap', type: 'FLOAT64' }, { name: 'display_fee', type: 'FLOAT64' }, { name: 'proof_required', type: 'STRING' },
    { name: 'agreed_at', type: 'TIMESTAMP' }
  ],
  claims: [
    { name: 'run_id', type: 'STRING' }, { name: 'line_id', type: 'STRING' }, { name: 'store', type: 'STRING' },
    { name: 'sku', type: 'STRING' }, { name: 'period_start', type: 'DATE' }, { name: 'period_end', type: 'DATE' },
    { name: 'units', type: 'INT64' }, { name: 'amount', type: 'FLOAT64' }, { name: 'reason_code', type: 'STRING' }
  ],
  past_promotions: [
    { name: 'promo_id', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'had_end_cap', type: 'BOOL' },
    { name: 'discount_per_unit', type: 'FLOAT64' }, { name: 'units_expected', type: 'INT64' }, { name: 'units_sold', type: 'INT64' },
    { name: 'lift_pct', type: 'FLOAT64' }, { name: 'trade_spend', type: 'FLOAT64' }, { name: 'incremental_margin', type: 'FLOAT64' }, { name: 'roi_pct', type: 'FLOAT64' }
  ],
  promo_results: [
    { name: 'run_id', type: 'STRING' }, { name: 'deal_id', type: 'STRING' }, { name: 'stores', type: 'INT64' }, { name: 'discount_per_unit', type: 'FLOAT64' },
    { name: 'lift_pct', type: 'FLOAT64' }, { name: 'roi_pct', type: 'FLOAT64' }, { name: 'trade_spend', type: 'FLOAT64' }, { name: 'incremental_margin', type: 'FLOAT64' }, { name: 'learning', type: 'STRING' }
  ],
  messages: [
    { name: 'run_id', type: 'STRING' }, { name: 'seq', type: 'INT64' }, { name: 'ts', type: 'TIMESTAMP' },
    { name: 'sender', type: 'STRING' }, { name: 'receiver', type: 'STRING' }, { name: 'type', type: 'STRING' },
    { name: 'payload', type: 'STRING' }
  ]
};

const REASONS = {
  not_in_deal: 'Product is not in the agreed deal',
  store_not_in_deal: 'Store is not in the agreed deal',
  outside_window: 'Dates fall outside the agreed promotion window',
  duplicate: 'Duplicate of another claim line',
  over_scanned: 'Claims more units than were scanned',
  over_fee: 'Display fee above the agreed amount',
  over_cap: 'Exceeds the agreed budget cap'
};

export const bqUsage = { queries: 0, bytes: 0, loads: 0, rowsLoaded: 0 };
export function resetBqUsage() { Object.assign(bqUsage, { queries: 0, bytes: 0, loads: 0, rowsLoaded: 0 }); }

const bq = ONLINE ? new BigQuery({ projectId: PROJECT }) : null;
const T = (t) => `\`${DATASET}.${t}\``; // shown in the trace; project is the job's default
const FQ = (t) => `\`${PROJECT}.${DATASET}.${t}\``;
const mem = { sales_daily: [], deals: [], claims: [], messages: [], past_promotions: [], promo_results: [] };
const clean = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && v.value !== undefined ? v.value : v]));

// Run a query (online) or a JS stand-in (offline); trace the SQL either way.
async function query(label, agent, sql, params, offline) {
  const started = Date.now();
  let rows, bytes = 0, jobId = null;
  if (ONLINE) {
    const [job] = await bq.createQueryJob({ query: sql.replaceAll(new RegExp('`' + DATASET + '\\.(\\w+)`', 'g'), (_, t) => FQ(t)), params, location: 'US' });
    const [res] = await job.getQueryResults();
    const [meta] = await job.getMetadata();
    rows = res.map(clean);
    bytes = Number(meta.statistics?.totalBytesProcessed || 0);
    jobId = job.id;
    bqUsage.queries += 1; bqUsage.bytes += bytes;
  } else {
    rows = offline();
  }
  trace({ kind: 'bigquery', op: 'query', agent, label, sql: sql.trim().replace(/^ {6}/gm, ''), params, row_count: rows.length, rows_preview: rows.slice(0, 6), bytes, job_id: jobId, location: ONLINE ? 'US' : null, ms: Date.now() - started });
  return rows;
}

async function load(label, agent, table, rows, truncate = false) {
  if (!rows.length) return;
  const started = Date.now();
  let loadJob = null;
  if (ONLINE) {
    const file = path.join(os.tmpdir(), `${table}-${Date.now()}.json`);
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
    const [lj] = await bq.dataset(DATASET).table(table).load(file, {
      sourceFormat: 'NEWLINE_DELIMITED_JSON', schema: { fields: SCHEMAS[table] }, writeDisposition: truncate ? 'WRITE_TRUNCATE' : 'WRITE_APPEND'
    });
    fs.unlinkSync(file);
    loadJob = lj?.jobReference?.jobId || null;
  } else if (truncate) mem[table] = [...rows];
  else mem[table].push(...rows);
  bqUsage.loads += 1; bqUsage.rowsLoaded += rows.length;
  trace({ kind: 'bigquery', op: 'load', agent, label, table: `${DATASET}.${table}`, row_count: rows.length, rows_preview: rows.slice(0, 3), job_id: loadJob, location: ONLINE ? 'US' : null, ms: Date.now() - started });
}

// ---------------- shared API ----------------
export async function init(sales, past) {
  if (!ONLINE) { mem.sales_daily = sales; mem.past_promotions = past; return; }
  const ds = bq.dataset(DATASET);
  const [exists] = await ds.exists();
  if (!exists) await bq.createDataset(DATASET, { location: 'US' });
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    const [ok] = await ds.table(name).exists();
    if (!ok) await ds.createTable(name, { schema });
  }
  const [rows] = await bq.query({ query: `SELECT COUNT(*) n FROM ${FQ('sales_daily')}`, location: 'US' });
  if (Number(rows[0].n) !== sales.length) await load('Load Harbor Market store sales (sample data)', 'system', 'sales_daily', sales, true);
  const [pr] = await bq.query({ query: `SELECT COUNT(*) n FROM ${FQ('past_promotions')}`, location: 'US' });
  if (Number(pr[0].n) !== past.length) await load("Load last year's promotion results (sample data)", 'system', 'past_promotions', past, true);
}

/** Planning: average daily units per store over the 8 weeks before the promotion. */
export async function baseline(skus, from, to) {
  const weeks = Math.round((new Date(to) - new Date(from)) / 6048e5);
  return query(`Sales baseline for the planned products, last ${weeks} weeks`, 'brand', `
      SELECT sku,
             ROUND(AVG(units), 1) AS avg_daily_units_per_store,
             COUNT(DISTINCT store) AS stores
      FROM ${T('sales_daily')}
      WHERE store_group = 'candidate' AND sku IN UNNEST(@skus)
        AND date BETWEEN @from AND @to
      GROUP BY sku ORDER BY sku`, { skus, from, to }, () => {
    const agg = {};
    for (const s of mem.sales_daily) {
      if (s.store_group !== 'candidate' || !skus.includes(s.sku) || s.date < from || s.date > to) continue;
      agg[s.sku] ??= { sku: s.sku, sum: 0, n: 0, stores: new Set() };
      agg[s.sku].sum += s.units; agg[s.sku].n += 1; agg[s.sku].stores.add(s.store);
    }
    return Object.values(agg).sort((a, b) => a.sku.localeCompare(b.sku)).map((a) => ({ sku: a.sku, avg_daily_units_per_store: Math.round((a.sum / a.n) * 10) / 10, stores: a.stores.size }));
  });
}

/** Planning: what last year's promotion at this retailer actually returned, by store type. */
export async function pastPromotions() {
  return query("Last year's promotion at Harbor Market, by store", 'brand', `
      SELECT had_end_cap,
             COUNT(*) AS stores,
             ROUND(AVG(lift_pct), 1) AS avg_lift_pct,
             ROUND(SUM(trade_spend)) AS trade_spend,
             ROUND(SUM(incremental_margin)) AS incremental_margin,
             ROUND(100 * (SUM(incremental_margin) - SUM(trade_spend)) / SUM(trade_spend), 1) AS roi_pct,
             ARRAY_TO_STRING(ARRAY_AGG(store ORDER BY store), ',') AS store_list
      FROM ${T('past_promotions')}
      WHERE promo_id = @promo
      GROUP BY had_end_cap ORDER BY had_end_cap DESC`, { promo: 'NF-HM-2025-11' }, () => {
    const out = [];
    for (const e of [true, false]) {
      const g = mem.past_promotions.filter((x) => x.had_end_cap === e);
      const sp = g.reduce((a, x) => a + x.trade_spend, 0), im = g.reduce((a, x) => a + x.incremental_margin, 0);
      out.push({ had_end_cap: e, stores: g.length, avg_lift_pct: Math.round(g.reduce((a, x) => a + x.lift_pct, 0) / g.length * 10) / 10, trade_spend: Math.round(sp), incremental_margin: Math.round(im), roi_pct: Math.round((im - sp) / sp * 1000) / 10, store_list: g.map((x) => x.store).sort().join(',') });
    }
    return out;
  });
}

export async function saveResult(row) { await load('Write the result back so the next plan learns from it', 'brand', 'promo_results', [row]); }

export async function saveDeal(deal) { await load('Write the agreed deal to the shared record', 'brand', 'deals', [deal]); }

/** During the promotion: store scans that have landed on the shared record. */
export async function scansReceived(deal) {
  return query('Store scans received during the promotion', 'brand', `
      SELECT IF(store IN UNNEST(@stores), 'promoted', store_group) AS store_group,
             COUNT(*) AS scan_rows, SUM(units) AS units, COUNT(DISTINCT store) AS stores
      FROM ${T('sales_daily')}
      WHERE sku IN UNNEST(@skus) AND date BETWEEN @start AND @end
      GROUP BY 1 ORDER BY 1 DESC`, { skus: deal.skus, stores: deal.stores, start: deal.start_date, end: deal.end_date }, () => {
    const agg = {};
    for (const s of mem.sales_daily) {
      if (!deal.skus.includes(s.sku) || s.date < deal.start_date || s.date > deal.end_date) continue;
      const g = deal.stores.includes(s.store) ? 'promoted' : s.store_group;
      agg[g] ??= { store_group: g, scan_rows: 0, units: 0, stores: new Set() };
      agg[g].scan_rows += 1; agg[g].units += s.units; agg[g].stores.add(s.store);
    }
    return Object.values(agg).sort((a, b) => b.store_group.localeCompare(a.store_group)).map((a) => ({ ...a, stores: a.stores.size }));
  });
}

export async function saveClaim(runId, lines) {
  await load("Retailer's claim lines land on the shared record", 'retailer', 'claims', lines.map((l) => ({ run_id: runId, ...l })));
}

export async function saveMessages(runId, messages) {
  const rows = messages.map((m, i) => ({ run_id: runId, seq: i + 1, ts: m.ts, sender: m.from, receiver: m.to, type: m.type, payload: JSON.stringify(m.payload) }));
  await load('Archive every protocol message for audit', 'system', 'messages', rows);
}

/** Settle: check every claim line against the shared deal record and the store scans. */
export async function checkClaim(runId, deal) {
  const rows = await query('Check every claim line against the deal and the scans', 'brand', `
      WITH d AS (SELECT * FROM ${T('deals')} WHERE run_id = @run LIMIT 1),
      c AS (SELECT * FROM ${T('claims')} WHERE run_id = @run),
      ranked AS (
        SELECT c.*, ROW_NUMBER() OVER (
          PARTITION BY store, sku, period_start, period_end, CAST(ROUND(amount, 2) AS STRING)
          ORDER BY line_id) AS rn
        FROM c),
      scan AS (
        SELECT s.store, s.sku, SUM(s.units) AS units FROM ${T('sales_daily')} s, d
        WHERE s.date BETWEEN d.start_date AND d.end_date GROUP BY 1, 2)
      SELECT r.line_id, r.store, r.sku, CAST(r.period_start AS STRING) period_start,
             CAST(r.period_end AS STRING) period_end, r.units, r.amount, r.reason_code,
             IFNULL(scan.units, 0) AS scanned_units,
        CASE
          WHEN r.reason_code = 'DISPLAY-FEE' AND r.amount > d.display_fee THEN 'over_fee'
          WHEN r.reason_code = 'DISPLAY-FEE' THEN NULL
          WHEN r.sku NOT IN UNNEST(d.skus) THEN 'not_in_deal'
          WHEN r.store NOT IN UNNEST(d.stores) THEN 'store_not_in_deal'
          WHEN r.period_start < d.start_date OR r.period_end > d.end_date THEN 'outside_window'
          WHEN r.rn > 1 THEN 'duplicate'
          WHEN r.units > IFNULL(scan.units, 0) THEN 'over_scanned'
        END AS issue
      FROM ranked r CROSS JOIN d
      LEFT JOIN scan ON scan.store = r.store AND scan.sku = r.sku
      ORDER BY issue IS NULL, r.line_id`, { run: runId }, () => {
    const claims = mem.claims.filter((c) => c.run_id === runId);
    const scan = new Map();
    for (const s of mem.sales_daily) {
      if (s.date >= deal.start_date && s.date <= deal.end_date) scan.set(`${s.store}|${s.sku}`, (scan.get(`${s.store}|${s.sku}`) || 0) + s.units);
    }
    const seen = new Set();
    const out = claims.map((c) => {
      const key = [c.store, c.sku, c.period_start, c.period_end, c.amount].join('|');
      const scanned = scan.get(`${c.store}|${c.sku}`) || 0;
      let issue = null;
      if (c.reason_code === 'DISPLAY-FEE') issue = c.amount > deal.display_fee ? 'over_fee' : null;
      else if (!deal.skus.includes(c.sku)) issue = 'not_in_deal';
      else if (!deal.stores.includes(c.store)) issue = 'store_not_in_deal';
      else if (c.period_start < deal.start_date || c.period_end > deal.end_date) issue = 'outside_window';
      else if (seen.has(key)) issue = 'duplicate';
      else if (c.units > scanned) issue = 'over_scanned';
      seen.add(key);
      return { line_id: c.line_id, store: c.store, sku: c.sku, period_start: c.period_start, period_end: c.period_end, units: c.units, amount: c.amount, reason_code: c.reason_code, scanned_units: scanned, issue };
    });
    return out.sort((a, b) => (a.issue === null) - (b.issue === null) || a.line_id.localeCompare(b.line_id));
  });
  rows.sort((a, b) => a.line_id.localeCompare(b.line_id));
  let running = 0; // the budget cap applies to the approved total
  for (const r of rows) {
    r.amount = Number(r.amount);
    if (!r.issue) {
      if (running + r.amount > deal.budget_cap) r.issue = 'over_cap';
      else running += r.amount;
    }
    r.status = r.issue ? 'flagged' : 'approved';
    r.reason = r.issue ? REASONS[r.issue] : '';
  }
  return rows;
}

/** Measure: promoted vs control stores, scaled by the 8 weeks before the promotion. */
export async function measure(runId, deal, preFrom, preTo) {
  const groups = await query('Promoted vs control stores, before and during the promotion', 'brand', `
      WITH d AS (SELECT * FROM ${T('deals')} WHERE run_id = @run LIMIT 1)
      SELECT IF(s.store IN UNNEST(d.stores), 'promo', 'control') AS store_group,
             SUM(IF(s.date BETWEEN d.start_date AND d.end_date, s.units, 0)) AS units_during,
             SUM(IF(s.date BETWEEN @pre_from AND @pre_to, s.units, 0)) AS units_before,
             COUNT(DISTINCT s.store) AS stores
      FROM ${T('sales_daily')} s, d
      WHERE s.sku IN UNNEST(d.skus) AND (s.store IN UNNEST(d.stores) OR s.store_group = 'control')
      GROUP BY 1 ORDER BY 1 DESC`, { run: runId, pre_from: preFrom, pre_to: preTo }, () => {
    const agg = {};
    for (const s of mem.sales_daily) {
      if (!deal.skus.includes(s.sku)) continue;
      const g = deal.stores.includes(s.store) ? 'promo' : s.store_group === 'control' ? 'control' : null;
      if (!g) continue;
      agg[g] ??= { store_group: g, units_during: 0, units_before: 0, stores: new Set() };
      if (s.date >= deal.start_date && s.date <= deal.end_date) agg[g].units_during += s.units;
      if (s.date >= preFrom && s.date <= preTo) agg[g].units_before += s.units;
      agg[g].stores.add(s.store);
    }
    return Object.values(agg).sort((a, b) => b.store_group.localeCompare(a.store_group)).map((g) => ({ ...g, stores: g.stores.size }));
  });
  return Object.fromEntries(groups.map((x) => [x.store_group, { during: Number(x.units_during), before: Number(x.units_before), stores: Number(x.stores) }]));
}
