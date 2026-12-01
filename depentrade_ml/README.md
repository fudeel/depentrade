# Depentrade ML

This Rust application forecasts NVIDIA's regular-session closing price in USD from its supplier graph. It includes a market-data importer, two ridge regressions, walk-forward evaluation, supplier attribution, an immutable forecast archive and a read-only HTTP service.

## Run

Run these commands from `depentrade_ml`. The included snapshot and fitted models support offline training and inference. Cargo needs network access the first time it downloads the locked crates.

```sh
cargo test --locked
cargo run --release --locked -- predict --as-of 2026-12-01
cargo run --release --locked -- serve
```

To refresh the data and fit a new model, run the following in order. The default import starts on January 1, 2014 and runs through the current UTC date. The importer accepts explicit `--start YYYY-MM-DD` and `--through YYYY-MM-DD`.

```sh
cargo run --release --locked -- import
cargo run --release --locked -- train
cargo run --release --locked -- predict
```

`--workspace PATH` sets the directory containing the universe, private release inputs and data/model stores. It defaults to the crate directory. Each completed import or training run atomically publishes a content-addressed snapshot and updates its `current.json` pointer. Interrupted runs leave the previous snapshot available.

## Calling from Next.js

The company page calls the Rust server through `HttpPriceForecastService` (`core/infrastructure/forecast/`), wired in `core/container.ts`. Configure it with `DEPENTRADE_ML_URL` and, when the service requires one, `DEPENTRADE_ML_TOKEN` (see `.env.example` in the repository root). The price target is `next_session_close_usd`. The separate quarterly revenue target in the project's design document is a different research question.

```http
GET /v1/companies/nvidia/forecast?target=next_session_close_usd&as_of=2026-12-01
```

The `as_of` date identifies the target Nasdaq session. The price model's information cutoff is **09:00 UTC** that day. `issued_at` records when the service actually produced the estimate. A forecast may be issued after the U.S. open using the fixed pre-open inputs, until the scheduled U.S. close. The service reports the issue timing explicitly and replays the original archived response on subsequent reads.

| Response field | Meaning |
| --- | --- |
| `result.expected_close_usd` | Closing-price estimate from the model selected on the validation period |
| `result.supplier_only_estimate_usd` | Direct dollar estimate computed entirely from the dependency inputs |
| `result.supplier_return_estimate_usd` | Supplier-predicted return applied to the previous observed NVIDIA close |
| `result.empirical_interval_80_usd` | Price interval using the 10th and 90th percentiles of validation errors relative to predicted price |
| `result.largest_supplier_effects` | Largest changes to this forecast when one supplier's features are set to their training means, with an example path to NVIDIA |
| `result.holdout` | Measured price errors and interval coverage on subsequent sessions |
| `result.model_version`, `training_snapshot`, `input_snapshot` | Immutable identifiers for replay and audit |

A valid request for a date that is not a Nasdaq session, before the data cutoff, with insufficient coverage, an incompatible price basis, a closed issuance window or no archived historical forecast returns HTTP 200 with `result.status = unavailable` and a reason (`no_trading_session`, `waiting_for_session_data`, `insufficient_supplier_coverage`, `refit_required`, `session_closed`, `no_issued_forecast`). The historical evaluation is in `holdout.csv`. Invalid parameters return 400, an unknown company or route returns 404, and a storage failure returns 503. The default listener is `127.0.0.1:8787`. Set `DEPENTRADE_ML_TOKEN` to require a bearer credential. A non-loopback listener requires that credential.

## Data and cutoff

The included universe is the NVIDIA graph reviewed November 30, 2026. Its 67 capability edges connect all 42 suppliers to the root. The importer validates reachability and maps each primary listing to its exchange-specific symbol. The graph snapshot determines the research universe and supplies the paths displayed with each effect. Its historical membership is retrospective. [Universe](universe.json)

* **Listed securities.** The importer downloads Yahoo Finance daily OHLCV for NVIDIA and all 40 listed suppliers on their primary markets. The snapshot contains 127,504 bars. The price target and market features use the split-normalized close. Adjusted close, which also incorporates distributions, is retained as a separate field. Supplier returns use local currency. The manifest records symbol, currency, dates, source URL and row count for each company. [Price adjustment methodology](https://help.yahoo.com/kb/SLN28256.html)
* **Private suppliers.** Five ZEISS Semiconductor Manufacturing Technology segment disclosures and five TRUMPF group disclosures provide annual revenue and prior-year comparatives in EUR millions. These are reviewed source observations. The importer reads the dated records, and new annual releases can be appended with their issuer URLs. The features become eligible the day after publication. Earlier quarters have missing inputs. [Private release dataset and sources](private-releases.csv)
* **Timing.** By 09:00 UTC, the listed Japanese, Korean and Taiwanese markets have completed their regular sessions. European and U.S. securities contribute only earlier completed closes. The target day's NVIDIA price is reserved for the outcome. Missing supplier quotes can be carried across exchange holidays for up to seven calendar days. Values before listing, stale values and unavailable reports are represented as missing and imputed with training-period means. The published estimate requires at least 80% of listed suppliers to have recent closes. [Nasdaq calendar](https://www.nasdaqtrader.com/trader.aspx?id=Calendar)
* **Security changes.** Raw downloads retain the vendor's history. Modeling excludes predecessor histories before the documented operating-company transitions for ASE, Coherent, Linde and Vertiv. On refresh, a recent, previously observed completed bar can fill a temporarily missing vendor tail when symbol, currency and overlapping share basis match. Any recovered bars are recorded in the new manifest. [Security effective dates and sources](security-history.csv)

## What is learned

The **supplier-only price model** fits next-close log USD to supplier log price levels, one- and five-session log returns, and the private companies' log revenue and annual growth. NVIDIA prices are training labels. Its prediction equation uses supplier inputs alone.

The **supplier-return model** fits the next NVIDIA arithmetic return to supplier returns and the private companies' annual revenue growth. Multiplying the previous known NVIDIA close by one plus the predicted return converts the estimate into USD. This anchors the price level and makes the extra value supplied by dependencies measurable against carrying forward the previous close.

For each model, the trainer selects the ridge penalty from six fixed values by dollar mean absolute error across 378 chronological validation sessions. It locks that choice before scoring the last 504 sessions. Every 63 sessions it refits coefficients and scaling on the expanding history of resolved outcomes. The final fit uses all eligible resolved sessions. The interval calibration uses out-of-fold validation residuals. The report includes a paired approximate 95% interval for the mean error improvement using five-session Newey–West standard errors.

The company and tier attribution table measures the change in holdout error when a feature group is replaced by its training mean with the fitted coefficients fixed. Positive values mean that neutralizing the group made predictions worse. Shared industry and market moves can explain these associations. The backtest uses a modern supplier universe and vendor-adjusted history, and prospective forecast archives provide the independent test of future performance.

## Included run

| Forecast | Mean absolute error | Root mean squared error | Mean absolute percentage error |
| --- | ---: | ---: | ---: |
| Supplier returns applied to the previous NVIDIA close | $3.49 | $4.83 | 2.08% |
| Previous NVIDIA close | $3.57 | $4.99 | 2.14% |
| Historical NVIDIA drift | $3.58 | $5.01 | 2.14% |
| Supplier-only price | $37.28 | $48.06 | 20.07% |

The holdout runs from November 25, 2024 through November 30, 2026. The mean improvement over carrying forward the close was $0.075 per share, with an approximate 95% interval of −$0.059 to +$0.208. The nominal 80% forecast interval covered 84.9% of those sessions.

[Downloaded data manifest](data/e1f881c354f037a04a0d36e77f47448e7d54f17033743468fd252723f593c0fa/manifest.json) · [Evaluation report](models/cd7d315de2b705f698d8905231c14b45baf0c76de6c23182559043667151da5c/report.json) · [Expected and actual prices](models/cd7d315de2b705f698d8905231c14b45baf0c76de6c23182559043667151da5c/holdout.csv) · [Price chart](models/cd7d315de2b705f698d8905231c14b45baf0c76de6c23182559043667151da5c/backtest.svg) · [Supplier effects](models/cd7d315de2b705f698d8905231c14b45baf0c76de6c23182559043667151da5c/supplier-effects.csv) · [December 1 forecast](forecasts/2026-12-01.json)
