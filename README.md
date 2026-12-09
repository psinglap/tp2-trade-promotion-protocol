# TP2: the Trade Promotion Protocol

**Agents that plan, agree, settle and learn from every trade promotion. Built on Gemini and BigQuery.**

TP2 is a working prototype. It runs one trade promotion end to end between a brand's AI agent and a retailer's AI agent. The two agents work from one shared record in BigQuery. A person approves the plan once; the agents do the rest.

> Concept prototype. It is not a Google product. The brand (Northfield Foods), the retailer (Harbor Market) and all the data are fictional.

## Links

| What | Link |
|---|---|
| Web page (start here) | https://psinglap.github.io/tp2-trade-promotion-protocol/ |
| Slides: the CPG white-space map and why TP2 | https://psinglap.github.io/tp2-trade-promotion-protocol/slides.html |
| Interactive demo (replays a real live run) | https://psinglap.github.io/tp2-trade-promotion-protocol/demo.html |
| Launch film (1:26, recorded from a live run) | https://psinglap.github.io/tp2-trade-promotion-protocol/media/tp2-launch.mp4 |

## The problem

CPG brands spend about 20% of sales on trade promotions: discounts, displays and feature ads paid to retailers. Most never learn which promotions paid back. Planning, negotiation, claims and measurement sit in different systems, and the brand and the retailer each keep their own numbers. The slides show big brands (P&G, PepsiCo, Unilever, Mondelez, Kraft Heinz, General Mills and Conagra) losing margin on promotions right now.

## What TP2 does in one run

| Step | What happens | Where |
|---|---|---|
| 1. Plan | The trade manager asks for last year's plan: $2 off in all 20 stores. The brand agent reads the sales baseline and last year's results from the shared record. Last year's plan returned **−51%**: only the 10 stores with end-of-aisle displays responded. The agent recommends **$1 off in those 10 stores**, forecast at +14%. | Gemini + BigQuery |
| — | The manager clicks **Approve**. This is the only human step. | Web page |
| 2. Agree | The brand agent proposes the deal over the protocol. The retailer agent counters on the display fee. They agree on **$40k**. The deal is written to the shared record. | TP2 messages |
| 3. Run | The promotion runs. Daily store scans from promoted stores and control stores land in BigQuery. | BigQuery |
| 4. Settle | The retailer agent submits a 60-line claim for $515,876. The brand agent checks every line in SQL against the deal and the scans. It approves **$425,591** and flags **$90,285**: wrong dates, products and stores outside the deal, and a duplicate line. | Gemini + BigQuery |
| 5. Measure and learn | Promoted stores are compared with control stores. ROI is **+19.8%** (vs −51.4% last year). The lesson is written back to the record, so the next plan starts from it. | BigQuery |

## Architecture

```
 Trade manager ──ask / approve──▶  Brand agent (Gemini)  ◀──TP2 messages──▶  Retailer agent (Gemini)
                                          │                                         │
                                          └──────────── shared record ──────────────┘
                                                     BigQuery dataset "tp2"
                       sales_daily · past_promotions · deals · claims · messages · promo_results
```

- **Agents** (`agents/`): each agent calls Gemini (`gemini-2.5-flash`) with forced function calling, so every move is a tool call.
  - **Brand agent tools:** `get_sales_baseline`, `review_past_promotions`, `draft_deal`, `counter_deal`, `accept_deal`, `check_claim_against_record`, `settle_claim`, `measure_promotion`, `report_roi`.
  - **Retailer agent tools:** `counter_deal`, `accept_deal`, `submit_claim`.
- **Protocol** (`protocol/run.js`): the five steps above.
  - **Messages:** `deal.propose`, `deal.counter`, `deal.accept`, `claim.submit`, `claim.settle`, `promo.result`. They are tagged `tp2/0.1 (on A2A)`.
  - **Guardrails:** the protocol enforces budget cap, discount, dates and maximum display fee, whatever the model proposes.
- **Shared record** (`protocol/store.js`): six BigQuery tables. Claim checks, baselines and the promoted-vs-control measurement are plain SQL, and every query is traced with its SQL, rows, bytes and job ID.
- **Sample data** (`data/seed.js`): 11,680 daily sales rows for 3 SKUs across 20 promoted and 20 control stores, last year's promotion, and claim lines with planted errors.
- **Web app** (`server.js`, `public/index.html`): Express. The run streams to the page as server-sent events.
  - **Front stage:** two mock company screens, the brand's trade-promotion tool and the retailer's supplier portal.
  - **Back stage:** "under the hood", showing the live SQL, Gemini tool calls and protocol messages.

## Run it

Requires Node 20 or later.

```bash
npm install
npm run run-once          # offline: in-memory data + scripted agents, no keys needed
npm start                 # web app on http://localhost:8080 (offline unless .env is set)
```

To run live on Gemini and BigQuery, copy `.env.example` to `.env` and fill in your own values. Never commit `.env`; it is git-ignored.

```
GOOGLE_CLOUD_PROJECT=your-gcp-project-id   # BigQuery sandbox works, no billing needed
GEMINI_API_KEY=...                         # Google AI Studio key (free tier), or set USE_VERTEX=1 to use Vertex AI
GEMINI_MODEL=gemini-2.5-flash
```

Authenticate BigQuery with `gcloud auth application-default login`. Then run:

```bash
npm start                         # open localhost:8080, type the request, click Approve
node --env-file=.env run-once.js --record   # CLI run; saves runs/recorded.json for the replay
node build-static.js              # builds dist/prototype.html, the no-backend replay (docs/demo.html)
```

The server allows 10 live runs an hour by default (`LIVE_RUNS_PER_HOUR`) and only one run at a time.

## How it was tested

| Test | How | Result |
|---|---|---|
| **Offline end to end** | `npm run run-once` with no keys: in-memory store, scripted agent moves, same protocol rules | All 5 steps complete in under a second. $90,285 of bad claim lines flagged in 4 groups; ROI +21.2%. |
| **Live end to end (CLI)** | `run-once.js` with a real Gemini key and a BigQuery sandbox project | 11 Gemini calls (5,964 tokens), 9 BigQuery jobs (5 queries, 4 loads), 7 protocol messages, in about 83 s. Saved as `runs/recorded.json`. |
| **Live end to end in the browser** | `record-live.mjs` / `record-film.mjs`: Playwright starts the server, types the manager's request, waits for the draft, clicks Approve and records until the run finishes. Page errors are logged. | Same results as the CLI run, recorded in real time. The launch film is cut from this run; only waits between steps were trimmed. |
| **Claim checks** | The seed plants bad lines in the retailer's claim. SQL in `store.checkClaim` must catch each one. | Caught all of them: dates outside the window (12 lines, $16,480), products not in the deal (10, $21,260), stores not in the deal (6, $37,412), and a duplicate (1, $15,133). |
| **Guardrails** | The model's proposals pass through `sanitize()`. The display fee is capped at the brand's limit ($40k) and the retailer floor is $30k. Negotiation closes after 3 rounds. | The recorded live run settled at $40k, inside both limits. An earlier version, before the agent read last year's results, ran the manager's plan as asked and measured ROI −83%; that is why the plan step was rebuilt. |
| **Measurement** | Promoted stores vs 20 control stores, scaled by the 8-week pre-period ratio | Lift 112%, incremental margin $509,790 on $425,591 paid → ROI +19.8%. The forecast was +14.3%. |
| **Free-tier resilience** | Gemini calls are paced (~6.5 s apart on a free key), with retry and backoff on 429/500/503 | Live runs completed with no rate-limit failures. Cost: $0 (BigQuery sandbox + Gemini free tier). |

What's real and what's mock-up:
- **Real:** the two Gemini agents, the protocol messages, the BigQuery shared record, the claim checks and the ROI measurement.
- **Mock-ups:** the Marketplace setup card and the two company screens.
- **Fictional:** the companies and the data.

## Repo layout

```
agents/      brand.js, retailer.js, llm.js (Gemini wrapper: forced tool calls, retry, pacing, offline fallback)
protocol/    run.js (the 5 steps), store.js (BigQuery shared record + SQL), trace.js
data/        seed.js (sample sales, last year's promotion, claim lines with planted errors)
public/      index.html (the product UI: front stage + under the hood)
runs/        recorded.json (the live run replayed by the demo)
docs/        GitHub Pages site: index.html, slides.html, demo.html, media/, logos/
record-*.mjs Playwright recorders for live runs and the launch film
audio/       score.py (original synthesized score), film_edit.py (ffmpeg edit of the film)
```

## Notes

- No API keys or credentials are in this repo. `.env` is git-ignored, and `.env.example` holds only placeholders.
- Company logos in the slides come from Wikimedia Commons and the companies' websites, and belong to their owners. The savings figures in the slides are estimates: trade spend ≈ 20% of sales (McKinsey), with 5–10% of it made to pay back. They are not company figures.
- The launch film's music is an original synthesized track (`audio/score.py`).
