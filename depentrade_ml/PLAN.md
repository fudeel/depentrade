# Depentrade ML improvement plan

This file is the shared work log for the `depentrade_ml` improvement project. Any agent or person continuing the work should read it first, then update it when a step changes state.

Legend: `[x]` done and verified · `[~]` in progress or partly done · `[ ]` not started.

## Goal

Forecast the examined company's closing price (NVIDIA in the included universe) for the next session **and for any session up to a fixed number of sessions ahead**. Inputs stay focused on the dependency (supplier) graph, now extended with news, blog, social and trader-estimate sentiment about those suppliers. Every model must be backtested before it is used, and every issued forecast must later be scored against the real close.

## Ground rules (do not break)

1. **No look-ahead.** Every input for session D must be known at the 09:00 UTC cutoff of D. Multi-day labels are purged from training until they are resolved.
2. **Backtest first.** A model is judged against carrying forward the previous close (the naive baseline), on held-out sessions it never trained or tuned on.
3. **Dependency focus.** New signals are computed per supplier and aggregated along the supplier graph (tier and edge criticality). Root-company signals are separate, optional controls.
4. **Archives are immutable.** An issued forecast is written once and replayed afterwards.
5. **Backward compatibility.** `GET /v1/companies/nvidia/forecast?target=next_session_close_usd&as_of=…` keeps its response contract, because the Next.js app parses it strictly (`core/infrastructure/forecast/ForecastResponseParser.ts`).
6. **Do not tune on the holdout.** The last 504 sessions are for reporting. Design changes after looking at it must be disclosed (see Status log, 2026-12-01).

## Steps

### Phase 0 — Groundwork
- [x] 0.1 Read the existing Rust program, the web console and the Next.js forecast contract.
- [x] 0.2 Check which free sentiment sources are reachable without keys (results in Phase 3 notes).
- [x] 0.3 Write this plan.

### Phase 1 — Continuous evaluation (`src/evaluate.rs`)
- [x] 1.1 `evaluate` scores every archived forecast (`forecasts/*.json`, `forecasts/paths/*.json`) once the actual close is in the active dataset.
- [x] 1.2 Replay monitor: a frozen model (active by default, any with `--model`) on every session after its training cutoff.
- [x] 1.3 Health per source and horizon: `ok`, `watch`, `degraded`, `miscalibrated`, `insufficient_data`.
- [x] 1.4 Outputs `evaluation/scorecard.csv`, `evaluation/summary.json`.
- [x] 1.5 `train --through DATE` to train "in the past" and replay forward. Verified: a model frozen on 2025-11-28 scored 251 later sessions with error ratios vs previous close of 0.994 (h1), 0.952 (h2), 0.972 (h3) and 1.000 (h4+).

### Phase 2 — Model improvements (`src/features.rs`, `src/model.rs`, `src/train.rs`)
- [x] 2.1 Direct models per horizon h = 1…H (default 10).
- [x] 2.2 Purged walk-forward (unit test `purged_walk_never_trains_on_unresolved_labels`).
- [x] 2.3 Graph aggregates weighted by criticality ÷ tier: all-supplier return, same-session Asian return, tier 1 vs deeper, 5/20-session returns, breadth, dispersion.
- [x] 2.4 Root controls: own 1/5-session returns, 20-session volatility.
- [x] 2.5 Weighted ridge with recency half-lives (none, 756, 252).
- [x] 2.6 Selection over feature set × half-life × penalty × drift × shrink, ranked by error relative to the previous close over all pre-holdout sessions from 2016.
- [x] 2.7 Significance gate: a horizon deviates from the previous close only if the Newey–West 95% lower bound of its validation gain is above zero.
- [x] 2.8 No company drift by default (`--allow-drift` opts in).
- [x] 2.9 Report v2 with per-horizon metrics, v1-style replica, without-sentiment ablation, sentiment eligibility note.
- [x] 2.10 v1 contract kept (`holdout.csv`, `report.json` fields, `selected_model` values).

### Phase 3 — Sentiment (`src/sentiment.rs`)
- [x] 3.1 Store `sentiment/items.csv`: append-only, first copy wins, point-in-time `published_at`.
- [x] 3.2 `sentiment-sources.json`: reviewed GDELT queries (ambiguous names disambiguated), Yahoo symbols (primary + ADR), StockTwits symbols (US tickers).
- [~] 3.3 Fetchers.
  - Yahoo RSS: works (697 headlines stored on 2026-12-01, all 44 feeds answered).
  - StockTwits: HTTP 403 for this client (bot protection). The fetcher stops at the first refusal. Do **not** try to bypass it; use CSV exports instead.
  - GDELT: **not verified.** Every request from this address returned the plain-text throttle notice, HTTP 429 or a dropped connection during the whole session. The fetcher backs off (10/20/30 s) and stops after two companies fail in a row (about 2 minutes worst case). Try again from another network or later.
- [x] 3.4 CSV importer (`sentiment import`, console upload, `sentiment template`).
- [x] 3.5 Snapshot packaging (`sentiment.csv`, optional) and `sentiment package`.
- [x] 3.6 Supplier and root sentiment features: news tone, tone change vs 30-day baseline, news-volume shock, crowd tone, target-price upside.
- [x] 3.7 Eligibility: sentiment sets compete only with ≥ 126 validation sessions of supplier sentiment.
- [ ] 3.8 Historical backfill so sentiment can become eligible sooner: `sentiment fetch --source gdelt --start 2016-01-01` (about 1,000 paced requests, roughly 2 hours) when GDELT is not throttling. Verify how far back the DOC API actually serves daily tone.

### Phase 4 — Forecasting any future session (`src/forecast.rs`)
- [x] 4.1 Path forecast h = 1…H from one 09:00 UTC cutoff.
- [x] 4.2 Archives: `forecasts/paths/<session>.json` plus the unchanged `forecasts/<session>.json`.
- [x] 4.3 `predict --path`, `predict --target-date`.
- [x] 4.4 `GET /v1/companies/{root}/forecast/path?as_of=…`. The company id now comes from `universe.json` (still `nvidia`).

### Phase 5 — Operating the model
- [x] 5.1 CLI: `train`, `activate`, `predict`, `sentiment *`, `evaluate`, `cycle`.
- [x] 5.2 `cycle --retrain auto|always|never` with a promotion gate.
- [x] 5.3 Console API: evaluation, sentiment status/template/upload, model list, new job actions.
- [x] 5.4 Web console: Evaluation (model picker, per-horizon table, horizon chart), Forecasts (path + target date), Monitoring, Sentiment, Datasets (train options).

### Phase 6 — Verification
- [x] 6.1 23 unit tests (`cargo test --locked`).
- [x] 6.5 `train --holdout N` (63–1260, default 504) so recently collected sentiment can reach validation sooner.
- [x] 6.2 v2 vs v1 on the same holdout: next-session MAE $3.46 vs $3.49 (previous close $3.57); gain over naive $0.107 (95% −0.009…0.223) vs $0.075 (−0.059…0.208).
- [x] 6.3 Console checked in the browser against the new API on ports 8797/8798 (`.claude/launch.json` entries `ml-serve-preview`, `ml-console-preview`).
- [x] 6.4 README rewritten for v2.

## Status log

- 2026-12-01 — Phase 0 done. Plan written.
- 2026-12-01 — Phases 1–4 implemented; unit tests pass.
- 2026-12-01 — First v2 run: next-session MAE $3.50 (no better than v1) and horizons ≥5 *significantly worse* than the previous close. Cause: selection on one 378-session block (2023–24) rewarded NVIDIA's drift, which did not continue. Changes made after seeing that holdout (disclosed in README): selection over all pre-holdout sessions with a scale-free metric, no company drift by default, significance gate. Result: next-session MAE $3.46; h2 slightly better than naive; h3 slightly worse (not significant); h4–10 fall back to the previous close.
- 2026-12-01 — Active model switched from v1 `cd7d315d…` to v2 (v1 cannot be served by the new code; it stays on disk). First v2 build `0355fcec…` issued the 2026-12-01 path; the final build `24126cbc…` (same numbers, configurable holdout) is active. Active dataset unchanged (`e1f881c3…`).
- 2026-12-01 — A path for session 2026-12-01 was issued at 18:25 UTC during console testing (`forecasts/paths/2026-12-01.json`). It is a valid pre-open forecast and will be scored once the 2026-12-01 close is imported.
- 2026-12-01 — Live fetch: Yahoo RSS ok (697 items), StockTwits 403, GDELT 429 on every request (an 8.7-minute run fetched nothing; the fetcher now stops early). 23 unit tests pass.

- 2026-12-01 — Final checks: `cargo fmt`, `cargo clippy` clean, 23 tests pass, retraining reproduces model `24126cbc…` byte for byte. `evaluation/` added to `.gitignore` (derived output). Nothing committed.
- 2026-12-01 — **Restart needed:** the servers already running on 8787/8788 (started 17:54 UTC from a Temp copy of the old binary) still run v1 code. With the v2 model active, that old binary answers 503 for new issuances (archived forecasts still replay). Restart `npm run ml:serve` and `npm run ml:console`.

## Open issues and ideas for later agents

- **Sentiment needs history.** RSS has no history, StockTwits is blocked and GDELT is intermittent. Until ≥ 126 validation sessions carry supplier sentiment, sentiment sets do not compete. Options: the GDELT backfill (3.8), or importing a historical news-sentiment dataset through the CSV importer.
- **Sentiment eligibility counts validation sessions only.** Validation starts in 2016, so recent-only sentiment will take months to reach 126 sessions *inside* validation, because the holdout (last 504 sessions) is excluded. Consider a dedicated rule: a forward-only A/B on the live scorecard (issue paths with and without sentiment and compare).
- **The lexicon is a transparent baseline**; Yahoo headlines average +0.37 tone. Features use aggregates and changes, so the level bias is absorbed. A better scorer (e.g. a finance-tuned model) can replace `score_text` behind the same interface.
- **Next.js** still shows only the next-session forecast. Showing the path requires reading `node_modules/next/dist/docs/` first (see `AGENTS.md`) and extending `ForecastResponseParser.ts` for `session_close_path_usd`.
- **Possible model work:** quantile intervals per horizon from holdout residuals; volatility-scaled intervals; per-supplier lead-lag (Asian supplier returns vs NVIDIA overnight gap).
