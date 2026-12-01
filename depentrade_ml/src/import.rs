use crate::data::*;
use anyhow::{Context, Result, ensure};
use chrono::{DateTime, Datelike, Days, NaiveDate, Utc};
use chrono_tz::Tz;
use flate2::{Compression, write::GzEncoder};
use reqwest::{Url, blocking::Client};
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    fs::{self, File},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

#[derive(Deserialize)]
struct Response {
    chart: Chart,
}
#[derive(Deserialize)]
struct Chart {
    result: Option<Vec<Series>>,
    error: Option<serde_json::Value>,
}
#[derive(Deserialize)]
struct Series {
    meta: Meta,
    timestamp: Vec<i64>,
    indicators: Indicators,
}
#[derive(Deserialize)]
struct Meta {
    symbol: String,
    currency: String,
    #[serde(rename = "exchangeTimezoneName")]
    timezone: String,
    #[serde(rename = "firstTradeDate")]
    first_trade: Option<i64>,
}
#[derive(Deserialize)]
struct Indicators {
    quote: Vec<Quotes>,
    #[serde(default)]
    adjclose: Vec<Adjusted>,
}
#[derive(Deserialize)]
struct Quotes {
    close: Vec<Option<f64>>,
    open: Vec<Option<f64>>,
    high: Vec<Option<f64>>,
    low: Vec<Option<f64>>,
    volume: Vec<Option<u64>>,
}
#[derive(Deserialize)]
struct Adjusted {
    adjclose: Vec<Option<f64>>,
}

fn download(client: &Client, url: &str) -> Result<Vec<u8>> {
    for attempt in 0..3 {
        match client
            .get(url)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes())
        {
            Ok(bytes) => return Ok(bytes.to_vec()),
            Err(error) => {
                let retry = error
                    .status()
                    .is_none_or(|s| s.is_server_error() || s.as_u16() == 429);
                if attempt == 2 || !retry {
                    return Err(error).with_context(|| format!("fetching {url}"));
                }
                thread::sleep(Duration::from_secs(2u64.pow(attempt + 1)));
            }
        }
    }
    unreachable!()
}

fn quotes(
    client: &Client,
    company: &Company,
    start: NaiveDate,
    end: NaiveDate,
    now: DateTime<Utc>,
) -> Result<(Vec<Bar>, String, String)> {
    let listing = company.listing.as_ref().context("missing listing")?;
    let symbol = listing.provider_symbol()?;
    let midnight = |date: NaiveDate| {
        date.and_hms_opt(0, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp()
            .to_string()
    };
    let mut url = Url::parse("https://query1.finance.yahoo.com/v8/finance/chart/")?;
    url.path_segments_mut()
        .unwrap()
        .pop_if_empty()
        .push(&symbol);
    url.query_pairs_mut()
        .append_pair("period1", &midnight(start - Days::new(1)))
        .append_pair("period2", &midnight(end + Days::new(1)))
        .append_pair("interval", "1d")
        .append_pair("events", "div,splits")
        .append_pair("includeAdjustedClose", "true");
    let body = match download(client, url.as_str()) {
        Ok(body) => body,
        Err(error) => {
            let status = error
                .downcast_ref::<reqwest::Error>()
                .and_then(|e| e.status())
                .map(|s| s.as_u16());
            if !matches!(status, Some(400 | 422)) {
                return Err(error);
            }
            // Distinguish a real pre-IPO window from an incorrect symbol or broken download.
            let mut probe = url.clone();
            probe.set_query(Some("range=5d&interval=1d"));
            let reply: Response = serde_json::from_slice(&download(client, probe.as_str())?)?;
            if let Some(s) = reply.chart.result.and_then(|rows| rows.into_iter().next())
                && s.meta.symbol.eq_ignore_ascii_case(&symbol)
                && let Some(first) = s
                    .meta
                    .first_trade
                    .and_then(|t| DateTime::from_timestamp(t, 0))
                && end
                    < first
                        .with_timezone(&s.meta.timezone.parse::<Tz>()?)
                        .date_naive()
            {
                return Ok((Vec::new(), s.meta.currency, url.to_string()));
            }
            return Err(error);
        }
    };
    let chart = serde_json::from_slice::<Response>(&body)?.chart;
    ensure!(
        chart.error.is_none(),
        "provider error for {symbol}: {:?}",
        chart.error
    );
    let s = chart
        .result
        .and_then(|rows| rows.into_iter().next())
        .context("no price series")?;
    ensure!(
        s.meta.symbol.eq_ignore_ascii_case(&symbol),
        "ticker mismatch for {symbol}"
    );
    let tz: Tz = s.meta.timezone.parse()?;
    let q = s.indicators.quote.first().context("missing OHLCV")?;
    ensure!(
        s.timestamp.len() == q.close.len(),
        "timestamp/close length mismatch for {symbol}"
    );
    let adjusted = s.indicators.adjclose.first();
    // Conservative UTC bounds for completed daily bars on the exchanges in the graph.
    let finished_hour = if listing.asian_close() {
        8
    } else if matches!(listing.exchange.as_str(), "NASDAQ" | "NYSE") {
        22
    } else {
        18
    };
    let mut rows = BTreeMap::new();
    for (i, ts) in s.timestamp.iter().enumerate() {
        let date = DateTime::from_timestamp(*ts, 0)
            .context("invalid quote time")?
            .with_timezone(&tz)
            .date_naive();
        if date < start
            || date > end
            || date.and_hms_opt(finished_hour, 0, 0).unwrap().and_utc() > now
        {
            continue;
        }
        let Some(close) = q.close[i] else { continue };
        ensure!(
            close.is_finite() && close > 0.0,
            "invalid {symbol} close on {date}"
        );
        let bar = Bar {
            company_id: company.id.clone(),
            date,
            close,
            open: q.open.get(i).copied().flatten(),
            high: q.high.get(i).copied().flatten(),
            low: q.low.get(i).copied().flatten(),
            volume: q.volume.get(i).copied().flatten(),
            adjusted_close: adjusted.and_then(|a| a.adjclose.get(i).copied().flatten()),
        };
        if let Some(old) = rows.insert(date, bar) {
            ensure!(old.close == close, "conflicting {symbol} bars on {date}");
        }
    }
    ensure!(
        !rows.is_empty(),
        "no completed {symbol} quotes in requested period"
    );
    Ok((
        rows.into_values().collect(),
        s.meta.currency,
        url.to_string(),
    ))
}
// The provider can temporarily replace a completed recent bar with null. Preserve its
// observed value only with a matching symbol, currency and overlapping share-price basis.
fn recover_tail(bars: &mut Vec<Bar>, old: &[Bar], end: NaiveDate) -> usize {
    let Some(last) = bars.last() else {
        return 0;
    };
    let Ok(i) = old.binary_search_by_key(&last.date, |r| r.date) else {
        return 0;
    };
    if (last.close / old[i].close - 1.).abs() > 1e-6 {
        return 0;
    }
    let count = bars.len();
    bars.extend(
        old[i + 1..]
            .iter()
            .take_while(|b| b.date <= end && (b.date - old[i].date).num_days() <= 10)
            .cloned(),
    );
    bars.len() - count
}

pub fn run(home: &Path, start: NaiveDate, end: NaiveDate) -> Result<PathBuf> {
    let now = Utc::now();
    ensure!(
        start < end && end <= now.date_naive() && start.year_ce().1 >= 1970,
        "invalid import dates"
    );
    let graph: Graph = json(&home.join("universe.json"))?;
    let tiers = graph.tiers()?;
    let dir = home.join("data");
    fs::create_dir_all(&dir)?;
    let prior = if dir.join("current.json").exists() {
        Some(Dataset::load(home)?)
    } else {
        None
    };
    let mut recovered = BTreeMap::new();
    let stage = tempfile::tempdir_in(&dir)?;
    let out = stage.path();
    fs::copy(home.join("universe.json"), out.join("universe.json"))?;
    let preopen_cutoff = end.and_hms_opt(9, 0, 0).unwrap().and_utc();
    write_json(
        &out.join("window.json"),
        &(start, end, now >= preopen_cutoff),
    )?;
    let client = Client::builder()
        .user_agent("Mozilla/5.0 (compatible; Depentrade financial research)")
        .timeout(Duration::from_secs(40))
        .build()?;
    let mut prices = csv::Writer::from_writer(GzEncoder::new(
        File::create(out.join("prices.csv.gz"))?,
        Compression::default(),
    ));
    let mut private = csv::Writer::from_path(out.join("private.csv"))?;
    let releases: Vec<Release> = csv::Reader::from_path(home.join("private-releases.csv"))?
        .deserialize()
        .collect::<Result<_, _>>()?;
    let mut coverage = Vec::new();
    for c in &graph.companies {
        let mut row = Coverage {
            company_id: c.id.clone(),
            name: c.name.clone(),
            tier: tiers[&c.id],
            symbol: None,
            currency: "EUR".into(),
            series: "annual_revenue_eur_m".into(),
            first: None,
            last: None,
            observations: 0,
            source: "private.csv".into(),
        };
        if let Some(listing) = &c.listing {
            let (mut bars, currency, url) =
                quotes(&client, c, start, end, now).with_context(|| c.name.clone())?;
            let symbol = listing.provider_symbol()?;
            if let Some(old) = &prior
                && old.manifest.coverage.iter().any(|r| {
                    r.company_id == c.id
                        && r.symbol.as_ref() == Some(&symbol)
                        && r.currency == currency
                })
                && let Some(history) = old.bars.get(&c.id)
            {
                let count = recover_tail(&mut bars, history, end);
                if count > 0 {
                    recovered.insert(c.id.clone(), count);
                }
            }
            if c.id == graph.root {
                ensure!(currency == "USD", "expected USD target");
            }
            row.symbol = Some(symbol);
            row.currency = currency;
            row.series = if bars.is_empty() {
                "not_yet_listed"
            } else {
                "daily_ohlcv"
            }
            .into();
            row.source = url;
            row.first = bars.first().map(|b| b.date);
            row.last = bars.last().map(|b| b.date);
            row.observations = bars.len();
            for bar in bars {
                prices.serialize(bar)?;
            }
        } else {
            let mut company_releases: Vec<_> =
                releases.iter().filter(|r| r.company_id == c.id).collect();
            company_releases.sort_by_key(|r| r.published);
            ensure!(
                !company_releases.is_empty(),
                "no operating-data mapping for private company {}",
                c.id
            );
            for r in company_releases.into_iter().filter(|r| r.published <= end) {
                ensure!(
                    r.period_end <= r.published
                        && r.revenue_eur_m.is_finite()
                        && r.revenue_eur_m > 0.
                        && r.prior_eur_m.is_finite()
                        && r.prior_eur_m > 0.
                        && r.url.starts_with("https://")
                        && row.last != Some(r.published),
                    "invalid private release for {}",
                    c.id
                );
                private.serialize(r)?;
                row.first.get_or_insert(r.published);
                row.last = Some(r.published);
                row.observations += 1;
            }
        }
        eprintln!("{:<24} {} {}", c.id, row.observations, row.series);
        coverage.push(row);
    }
    prices.into_inner()?.finish()?.sync_all()?;
    private.flush()?;
    drop(private);
    let sentiment = package_sentiment(home, out, now)?;
    let snapshot = file_hash(out, &snapshot_files(out))?;
    let manifest = Manifest {
        snapshot: snapshot.clone(),
        start,
        through: end,
        retrieved_at: now,
        graph_reviewed: graph.reviewed_on,
        edge_count: graph.edges.len(),
        coverage,
        recovered_from_snapshot: prior.as_ref().filter(|_|!recovered.is_empty()).map(|p|p.manifest.snapshot.clone()),
        recovered_tail_bars: recovered,
        sentiment,
        private_source: "Reviewed figures from the dated issuer releases cited in private.csv. ZEISS SMT segment and TRUMPF group annual sales in EUR millions.".into(),
    };
    write_json(&out.join("manifest.json"), &manifest)?;
    publish(stage, &dir, &snapshot)
}
/// Copies the sentiment store (items already public at `now`) into a staged snapshot.
fn package_sentiment(
    home: &Path,
    out: &Path,
    now: DateTime<Utc>,
) -> Result<Option<crate::sentiment::Coverage>> {
    let items: Vec<_> = crate::sentiment::load_store(home)?
        .into_iter()
        .filter(|i| i.published_at <= now)
        .collect();
    if items.is_empty() {
        return Ok(None);
    }
    crate::sentiment::write_items(&out.join(SENTIMENT_FILE), &items)?;
    Ok(Some(crate::sentiment::coverage(&items, Some(now))))
}

/// Publishes a new snapshot with the active snapshot's market data and the current
/// sentiment store, without downloading prices again.
pub fn repackage(home: &Path, now: DateTime<Utc>) -> Result<PathBuf> {
    let dir = home.join("data");
    let active = current(&dir)?;
    let data = Dataset::from_dir(&active)?;
    let stage = tempfile::tempdir_in(&dir)?;
    let out = stage.path();
    for name in DATA_FILES {
        fs::copy(active.join(name), out.join(name))?;
    }
    let mut manifest = data.manifest;
    manifest.sentiment = package_sentiment(home, out, now)?;
    let snapshot = file_hash(out, &snapshot_files(out))?;
    manifest.snapshot = snapshot.clone();
    write_json(&out.join("manifest.json"), &manifest)?;
    publish(stage, &dir, &snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_provider_tail_only_restored_on_matching_share_basis() {
        let b = |date: &str, close| Bar {
            company_id: "x".into(),
            date: date.parse().unwrap(),
            close,
            open: None,
            high: None,
            low: None,
            adjusted_close: None,
            volume: None,
        };
        let previous = [b("2026-11-30", 10.), b("2026-12-01", 11.)];
        let mut fresh = vec![previous[0].clone()];
        assert_eq!(recover_tail(&mut fresh, &previous, previous[1].date), 1);
        assert_eq!(fresh[1].close, 11.);
        let mut split = vec![b("2026-11-30", 5.)];
        assert_eq!(recover_tail(&mut split, &previous, previous[1].date), 0);
    }
}
