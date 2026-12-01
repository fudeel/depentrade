# Depentrade ML

This Rust application forecasts NVIDIA's regular-session closing price in USD from its supplier graph. It forecasts the next session and every session up to ten sessions ahead. Its inputs are supplier prices, graph-weighted supplier aggregates and point-in-time sentiment about those suppliers. It also includes a market-data importer, a sentiment store with fetchers and a CSV importer, a purged walk-forward backtest per horizon, continuous scoring of every issued forecast, an immutable forecast archive, a read-only HTTP service and an operator console.

The work log for this version, with what is done and what is open, is in [PLAN.md](PLAN.md).

## Run

Run these commands from `depentrade_ml`. Cargo needs network access the first time it downloads the locked crates.

```sh
cargo test --locked
cargo run --release --locked -- predict --path                     # today's path: next 10 sessions
cargo run --release --locked -- predict --target-date 2026-12-04   # one future session from today's path
cargo run --release --locked -- serve --console-api
```

### Daily routine

`cycle` runs the whole routine in one command:

1. Fetch sentiment.
2. Import prices, with sentiment included in the snapshot.
3. Score past forecasts.
4. Retrain when needed.
5. Issue today's path.

```sh
cargo run --release --locked -- cycle                 # --retrain auto (default) | always | never
```

Run it each trading day between **09:00 UTC** and the US close (21:00 UTC, 18:00 UTC on early-close days). Inputs for a session are fixed at 09:00 UTC that day: Asian closes from that day, European and US closes from the day before. A path issued on day D covers D and the next nine sessions.

`--retrain auto` retrains in any of these cases:

- there is no compatible model;
- the feature layout or price basis changed;
- more than 21 sessions have passed since training;
- the next-session scorecard is `degraded` or `miscalibrated`.

A retrained model becomes active only if it is not worse than the previous close on its own holdout. The only exception is when the current model cannot be used at all.

### Individual commands

| Command | What it does |
| --- | --- |
| `import [--start] [--through]` | Download prices (default from 2014-01-01 to today) and freeze the sentiment store into a new active snapshot |
| `train [--snapshot ID] [--no-activate] [--max-horizon 10] [--through DATE] [--allow-drift]` | Backtest every horizon, then publish a model. `--through` trains as if the data ended on that date |
| `activate --model ID` · `activate --dataset ID` | Switch the active model or dataset |
| `predict [--as-of DATE] [--path] [--target-date DATE]` | Issue or replay a forecast (next session, full path, or one session of the path) |
| `evaluate [--model ID]` | Score archived forecasts and replay a frozen model (default: active) on sessions after its training cutoff |
| `sentiment fetch --source gdelt\|yahoo-rss\|stocktwits [--start] [--through]` | Add items to the store |
| `sentiment import FILE.csv` · `sentiment template` | Import blogs, analyst targets or copy-trading exports |
| `sentiment package` | New snapshot with the active prices and the current store, without downloading prices |
| `sentiment status` | Items per company and channel |

`--workspace PATH` sets the directory containing the universe, sentiment sources and store, private release inputs and data/model stores. It defaults to the crate directory. Each completed import or training run atomically publishes a content-addressed snapshot and, unless `--no-activate`, updates its `current.json` pointer.

## Operator console

```sh
cargo run --release --locked -- serve --console-api   # Rust API on 127.0.0.1:8787
node web/server.mjs                                     # console on http://127.0.0.1:8788
```

| Tab | Use |
| --- | --- |
| Evaluation | Any stored model's holdout: next-session comparison, per-horizon table (selection, error vs previous close, v1-style replica, win rate, coverage, gain interval), chart per horizon, **Make active** |
| Forecasts | Issue or replay today's path and pick a target session; next-session forecasts and archives |
| Monitoring | Continuous backtest: health per source and horizon, latest scored forecasts, **Run evaluation**, **Run daily cycle** |
| Sentiment | Fetch from a source, upload a CSV (2 MB per file), download the template, package into a dataset, coverage per company |
| Datasets | Import, train (horizons, train-as-of date, activation, drift), switch the active dataset, latest job with its full result |

## Forecasting a future session

A forecast for session D uses only information available at 09:00 UTC on D. A forecast for "the session after tomorrow" is therefore horizon 3 of the path issued this morning. The service cannot issue on Saturday for Tuesday, because Tuesday's model needs Tuesday-morning inputs that do not exist yet.

```http
GET /v1/companies/nvidia/forecast/path?as_of=2026-12-01
```

`result.path[]` has one entry per horizon:

- `session`, `expected_close_usd`, `expected_return`
- `empirical_interval_80_usd`
- `feature_set`, `uses_sentiment`, `shrink`
- `holdout`: error vs previous close, win rate and coverage on the holdout

`shrink: 0` means the horizon falls back to the previous close (see below). Paths are archived once in `forecasts/paths/<as_of>.json`.

## Continuous evaluation

`evaluate` (also part of `cycle`) rebuilds `evaluation/scorecard.csv` and `evaluation/summary.json`. It scores three sources against the actual close once that close is in the active dataset:

| Source | Contents |
| --- | --- |
| `issued` | Next-session forecasts in `forecasts/<session>.json` |
| `issued_path` | Every horizon of the archived paths |
| `replay` | The frozen model applied to every session after its training cutoff, with no refitting. These are out-of-sample even on days when no forecast was issued |

Health per source and horizon:

| Health | Rule |
| --- | --- |
| `insufficient_data` | Fewer than 20 scored forecasts |
| `miscalibrated` | The 80% interval covered less than 60% of closes |
| `degraded` | Error more than 10% above the previous close's error |
| `watch` | Error above the previous close's error |
| `ok` | Otherwise |

To backtest on history, train a model as of a past date and replay it on everything that followed:

```sh
cargo run --release --locked -- train --through 2025-11-28 --no-activate
cargo run --release --locked -- evaluate --model <printed model id>
cargo run --release --locked -- evaluate          # restore the active model's scorecard
```

## Sentiment

The store is `sentiment/items.csv`. It is append-only and deduplicated by source and reference: a re-fetch never rewrites what was known earlier. Each row records:

- when the item became public (`published_at`)
- company, source and channel (`news`, `blog`, `social`, `copy_trading`, `analyst`, `other`)
- kind: `tone` in [−1, 1], or `target_price` in the listing currency
- the number of underlying items, and a reference

`import` and `sentiment package` freeze the store into the snapshot (`sentiment.csv`). Snapshots made before sentiment support still load.

| Source | What it provides | Notes |
| --- | --- | --- |
| GDELT DOC 2.0 (`gdelt`) | Daily news tone and article counts per company, published at the end of each UTC day | Paced to one request per 6 s. It throttles some addresses; the fetch stops early with a clear error when it does |
| Yahoo Finance RSS (`yahoo-rss`) | Latest headlines per symbol, scored with a small finance lexicon (`score_text`) | About 20 recent items per symbol, no history |
| StockTwits (`stocktwits`) | Authors' own Bullish/Bearish labels | Answered HTTP 403 to automated clients during development. The fetcher stops at the first refusal |
| CSV (`sentiment import`) | Blogs, analyst targets, copy-trading exports, anything else | See the template |

Per-company queries and symbols are in [sentiment-sources.json](sentiment-sources.json). Ambiguous names are disambiguated there, for example "Arm Holdings" and "Disco Corporation".

**CSV schema** (`sentiment template` prints an example):

```csv
published_at,company_id,source,channel,kind,value,items,reference,text
2026-11-30T14:00:00Z,tsmc,etoro-export,copy_trading,tone,0.42,1250,etoro-tsmc-2026-11-30,
2026-11-29,nvidia,broker-note,analyst,target_price,210,1,broker-nvda-2026-11-29,
```

- A bare date is admitted from the start of the next UTC day.
- An empty `value` on a tone row is scored from `text`.
- Copy-trading apps have no public sentiment API. Export their positioning and map it to tone, for example `2 × (share of investors buying − 0.5)`, with `items` = number of investors.

**How sentiment enters the model.** For each supplier, the trainer computes:

- news tone since the previous session's cutoff
- the change from its 30-day baseline
- a news-volume shock
- crowd tone (social and copy trading)
- target-price upside (90-day mean target vs current close)

These are averaged over suppliers with the same graph weights as prices. The examined company's own sentiment is a separate group. Sentiment feature sets compete only when at least 126 validation sessions contain supplier sentiment. Until then the report says how many there are. Once eligible, each horizon report shows the holdout error **without** sentiment next to the selected model, so its contribution is measured rather than assumed.

## Calling from Next.js

The company page calls the Rust server through `HttpPriceForecastService` (`core/infrastructure/forecast/`), wired in `core/container.ts`. Configure it with `DEPENTRADE_ML_URL` and, when the service requires one, `DEPENTRADE_ML_TOKEN` (see `.env.example` in the repository root). The next-session contract is unchanged:

```http
GET /v1/companies/nvidia/forecast?target=next_session_close_usd&as_of=2026-12-01
```

The `as_of` date identifies the target Nasdaq session. The price model's information cutoff is **09:00 UTC** that day. `issued_at` records when the service actually produced the estimate. A forecast may be issued after the U.S. open using the fixed pre-open inputs, until the scheduled U.S. close. The service reports the issue timing explicitly and replays the original archived response on subsequent reads.

| Response field | Meaning |
| --- | --- |
| `result.expected_close_usd` | Closing-price estimate from the model selected on the validation period |
| `result.supplier_only_estimate_usd` | Direct dollar estimate computed entirely from supplier price levels |
| `result.supplier_return_estimate_usd` | Next-session supplier model applied to the previous observed close |
| `result.empirical_interval_80_usd` | Price interval using the 10th and 90th percentiles of validation errors relative to predicted price |
| `result.largest_supplier_effects` | Largest changes to this forecast when one supplier's data is removed (its own signals at training means, graph aggregates recomputed without it), with an example path to NVIDIA |
| `result.holdout` | Measured price errors and interval coverage on subsequent sessions |
| `result.model_version`, `model_recipe`, `training_snapshot`, `input_snapshot` | Immutable identifiers for replay and audit |

A valid request for a date that is not a Nasdaq session returns HTTP 200 with `result.status = unavailable` and a reason. The same happens before the data cutoff, with insufficient coverage, with an incompatible model, after the issuance window closes, or when no forecast was archived. The reasons are `no_trading_session`, `waiting_for_session_data`, `insufficient_supplier_coverage`, `refit_required`, `session_closed` and `no_issued_forecast`. Models trained before v2 report `refit_required`; their archived forecasts still replay.

Other responses:

- Invalid parameters return 400.
- An unknown company or route returns 404.
- A storage failure returns 503.

The default listener is `127.0.0.1:8787`. Set `DEPENTRADE_ML_TOKEN` to require a bearer credential; a non-loopback listener requires it.

## Data and cutoff

The included universe is the NVIDIA graph reviewed November 30, 2026. Its 67 capability edges connect all 42 suppliers to the root, each with a criticality rating. The importer validates reachability and maps each primary listing to its exchange-specific symbol. The graph snapshot determines the research universe and supplies the paths displayed with each effect. Its historical membership is retrospective. [Universe](universe.json)

* **Listed securities.** The importer downloads Yahoo Finance daily OHLCV for NVIDIA and all 40 listed suppliers on their primary markets. The price target and market features use the split-normalized close. Adjusted close, which also incorporates distributions, is retained as a separate field. Supplier returns use local currency. The manifest records symbol, currency, dates, source URL and row count for each company. [Price adjustment methodology](https://help.yahoo.com/kb/SLN28256.html)
* **Private suppliers.** Five ZEISS Semiconductor Manufacturing Technology segment disclosures and five TRUMPF group disclosures provide annual revenue and prior-year comparatives in EUR millions. These are reviewed source observations. The importer reads the dated records, and new annual releases can be appended with their issuer URLs. The features become eligible the day after publication. Earlier quarters have missing inputs. [Private release dataset and sources](private-releases.csv)
* **Timing.**
  * By 09:00 UTC, the listed Japanese, Korean and Taiwanese markets have completed their regular sessions. European and U.S. securities contribute only earlier completed closes.
  * The target day's NVIDIA price is reserved for the outcome.
  * Missing supplier quotes can be carried across exchange holidays for up to seven calendar days.
  * Values before listing, stale values and unavailable reports are represented as missing and imputed with training-period means.
  * Sentiment items count only if published before the cutoff.
  * The published estimate requires at least 80% of listed suppliers to have recent closes. [Nasdaq calendar](https://www.nasdaqtrader.com/trader.aspx?id=Calendar)
* **Security changes.** Raw downloads retain the vendor's history. Modeling excludes predecessor histories before the documented operating-company transitions for ASE, Coherent, Linde and Vertiv. On refresh, a recent, previously observed completed bar can fill a temporarily missing vendor tail when symbol, currency and overlapping share basis match. Any recovered bars are recorded in the new manifest. [Security effective dates and sources](security-history.csv)

## What is learned

Every horizon h = 1…10 has its own direct model of the return from the previous close to the close h sessions later.

**Features, in groups:**

- per-supplier 1- and 5-session returns;
- private suppliers' revenue growth;
- **graph aggregates**, weighted by edge criticality divided by tier:
  - all-supplier return;
  - same-session Asian return (the overnight information);
  - tier-1 vs deeper tiers;
  - 5- and 20-session returns;
  - breadth and dispersion;
- the root's own recent returns and volatility, as an optional control;
- supplier sentiment, and root sentiment.

The supplier-only level model (supplier log prices) is kept for the published `supplier_only_estimate_usd`.

**Selection per horizon.** Each candidate combines a feature set, a recency half-life (none, 756 or 252 sessions), a ridge penalty (six values) and a shrink toward the previous close (0 to 1). Candidates are tuned walk-forward on every session from 2016 to the holdout, refitting every 63 sessions.

- **Selection metric.** Candidates are ranked by absolute error relative to the previous close. Dollar errors would let the last, highest-priced years dominate a history whose price rose about a hundredfold.
- **No company drift by default.** Candidates predict only what the features explain beyond the previous close. NVIDIA's own historical mean return is excluded, because a company is studied *because* it rose. `--allow-drift` re-enables it.
- **Significance gate.** A horizon deviates from the previous close only if its validation gain is significant: the lower bound of the Newey–West 95% interval must be above zero. Otherwise it falls back to the previous close (`fallback_to_last_close`, `shrink: 0`).
- **Purging.** A refit uses only rows whose label session has already closed.

The choice is locked before scoring the last 504 sessions (the holdout), with the same refit schedule. The final fit uses all resolved sessions. Intervals come from validation residuals.

Each horizon report also shows:

- the previous close and historical drift;
- a **v1-style replica**: per-supplier returns, no decay, penalty chosen on the original 378-session window;
- the best configuration without sentiment;
- the win rate and a paired Newey–West interval with lag 4 + h.

The supplier attribution table (`supplier-effects.csv`) measures the change in holdout error when one supplier's (or one tier's) data is removed, with the fitted coefficients fixed. Shared industry and market moves can explain these associations. The backtest uses a modern supplier universe and vendor-adjusted history, so the prospective scorecard is the independent test of future performance.

## Included run

The active model `24126cbc…` was trained on dataset `e1f881c3…`. The holdout runs from November 25, 2024 through November 30, 2026, the same window as the v1 model, so the comparison is like for like.

| Next-session forecast | Mean absolute error | Root mean squared error | Mean absolute percentage error |
| --- | ---: | ---: | ---: |
| **v2 selected model** (graph aggregates + root controls, half-life 252, shrink 0.75) | **$3.46** | **$4.79** | **2.06%** |
| v1 supplier returns (replica; matches the v1 report) | $3.49 | $4.83 | 2.08% |
| Previous NVIDIA close | $3.57 | $4.99 | 2.14% |
| Historical NVIDIA drift | $3.58 | $5.01 | 2.14% |
| Supplier-only price | $31.35 | $48.69 | 17.03% |

- **Gain over carrying the close forward:** v2 improves by $0.107 per share, with an approximate 95% interval of −$0.009 to +$0.223. v1 improved by $0.075, with an interval of −$0.059 to +$0.208.
- **Interval coverage:** the nominal 80% interval covered 83.1% of sessions.

| Horizon | Selection | MAE | Previous close | Gain (95% interval) |
| ---: | --- | ---: | ---: | --- |
| 1 | graph_root | $3.46 | $3.57 | +$0.11 (−$0.01 to +$0.22) |
| 2 | graph | $4.94 | $5.00 | +$0.06 (−$0.10 to +$0.22) |
| 3 | graph, shrink 0.5 | $6.26 | $6.23 | −$0.03 (−$0.16 to +$0.09) |
| 4–10 | previous close (gate) | $7.21–$10.19 | same | 0 |

**Frozen replay.** A model trained only on data through November 28, 2025, then scored without refitting on the 251 sessions since, had these error ratios vs the previous close:

| Horizon | Ratio |
| --- | ---: |
| 1 | 0.994 |
| 2 | 0.952 |
| 3 | 0.972 |
| 4–10 | 1.000 |

Its interval coverage was 82–90%.

**Read these results with care:**

- **The holdout was not untouched by design choices.** The scale-free selection metric, the no-drift default and the significance gate were added after a first v2 run lost to the previous close beyond three sessions. They are standard, principled choices, but because they were made after seeing holdout results, the scorecard of forecasts issued from now on is the clean test.
- **Sentiment has no measured contribution yet.** It had no historical coverage in this run, so it did not compete.

[Downloaded data manifest](data/e1f881c354f037a04a0d36e77f47448e7d54f17033743468fd252723f593c0fa/manifest.json) · [Evaluation report](models/24126cbcebbee3d1304067b682769c8515b6c4e6e330149aec5ffde3e079f84d/report.json) · [Next-session holdout](models/24126cbcebbee3d1304067b682769c8515b6c4e6e330149aec5ffde3e079f84d/holdout.csv) · [All horizons](models/24126cbcebbee3d1304067b682769c8515b6c4e6e330149aec5ffde3e079f84d/horizons.csv) · [Price chart](models/24126cbcebbee3d1304067b682769c8515b6c4e6e330149aec5ffde3e079f84d/backtest.svg) · [Supplier effects](models/24126cbcebbee3d1304067b682769c8515b6c4e6e330149aec5ffde3e079f84d/supplier-effects.csv) · [v1 model report](models/cd7d315de2b705f698d8905231c14b45baf0c76de6c23182559043667151da5c/report.json)
