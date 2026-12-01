//! Point-in-time sentiment about the companies in the dependency graph.
//!
//! Items come from news tone (GDELT), headlines (Yahoo Finance RSS, scored with a small
//! finance lexicon), trader posts with an explicit Bullish/Bearish label (StockTwits) and
//! CSV files for anything else (blogs, analyst targets, copy-trading exports). Every item
//! records when it became public. Features only use items published before a session's
//! 09:00 UTC cutoff, so a backtest never sees an item from its own future.
use crate::data::Graph;
use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, Days, NaiveDate, Utc};
use reqwest::{Url, blocking::Client};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

pub const STORE_DIR: &str = "sentiment";
pub const STORE_FILE: &str = "items.csv";
pub const SOURCES_FILE: &str = "sentiment-sources.json";
static STORE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    News,
    Blog,
    Social,
    CopyTrading,
    Analyst,
    Other,
}
impl Channel {
    /// Editorial coverage: news articles and blog posts.
    pub fn is_news(self) -> bool {
        matches!(self, Self::News | Self::Blog | Self::Other)
    }
    /// What traders say or do: social posts and copy-trading positioning.
    pub fn is_crowd(self) -> bool {
        matches!(self, Self::Social | Self::CopyTrading)
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::News => "news",
            Self::Blog => "blog",
            Self::Social => "social",
            Self::CopyTrading => "copy_trading",
            Self::Analyst => "analyst",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// Opinion score in [-1, 1].
    Tone,
    /// A price estimate in the listing's trading currency.
    TargetPrice,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub published_at: DateTime<Utc>,
    pub company_id: String,
    pub source: String,
    pub channel: Channel,
    pub kind: Kind,
    pub value: f64,
    /// Number of underlying articles, posts or estimates this row summarises.
    pub items: u32,
    pub reference: String,
    pub retrieved_at: DateTime<Utc>,
}

impl Item {
    fn check(&self, companies: &BTreeSet<&str>) -> Result<()> {
        ensure!(
            companies.contains(self.company_id.as_str()),
            "unknown company {}",
            self.company_id
        );
        ensure!(
            !self.source.trim().is_empty() && !self.reference.trim().is_empty(),
            "source and reference are required"
        );
        ensure!(self.items >= 1, "items must be at least 1");
        ensure!(
            self.published_at <= self.retrieved_at,
            "published after it was retrieved"
        );
        match self.kind {
            Kind::Tone => ensure!(
                self.value.is_finite() && (-1.0..=1.0).contains(&self.value),
                "tone must be between -1 and 1"
            ),
            Kind::TargetPrice => ensure!(
                self.value.is_finite() && self.value > 0.0,
                "target price must be positive"
            ),
        }
        Ok(())
    }
    fn key(&self) -> (String, String) {
        (self.source.clone(), self.reference.clone())
    }
}

// ---------------------------------------------------------------------------------------
// Store

pub fn store_path(home: &Path) -> PathBuf {
    home.join(STORE_DIR).join(STORE_FILE)
}

pub fn read_items(path: &Path) -> Result<Vec<Item>> {
    if !path.is_file() {
        return Ok(Vec::new());
    }
    csv::Reader::from_path(path)?
        .deserialize()
        .collect::<Result<Vec<Item>, _>>()
        .with_context(|| format!("reading {}", path.display()))
}

pub fn write_items(path: &Path, items: &[Item]) -> Result<()> {
    let parent = path.parent().context("missing parent directory")?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    {
        let mut w = csv::Writer::from_writer(&mut tmp);
        for item in items {
            w.serialize(item)?;
        }
        w.flush()?;
    }
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

pub fn load_store(home: &Path) -> Result<Vec<Item>> {
    read_items(&store_path(home))
}

#[derive(Debug, Default, Serialize)]
pub struct MergeReport {
    pub added: usize,
    pub duplicates: usize,
    pub total: usize,
}

/// Adds new items. The first copy of a (source, reference) pair wins, so a re-fetch can
/// never rewrite what was already known at an earlier time.
pub fn merge(home: &Path, graph: &Graph, incoming: Vec<Item>) -> Result<MergeReport> {
    let _guard = STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ids: BTreeSet<&str> = graph.companies.iter().map(|c| c.id.as_str()).collect();
    let mut items = load_store(home)?;
    let mut seen: BTreeSet<_> = items.iter().map(Item::key).collect();
    let mut report = MergeReport::default();
    for item in incoming {
        item.check(&ids)
            .with_context(|| format!("{} {}", item.source, item.reference))?;
        if seen.insert(item.key()) {
            items.push(item);
            report.added += 1;
        } else {
            report.duplicates += 1;
        }
    }
    items.sort_by(|a, b| {
        a.published_at
            .cmp(&b.published_at)
            .then_with(|| a.company_id.cmp(&b.company_id))
            .then_with(|| a.key().cmp(&b.key()))
    });
    report.total = items.len();
    if report.added > 0 {
        write_items(&store_path(home), &items)?;
    }
    Ok(report)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Coverage {
    pub items: usize,
    pub first: Option<DateTime<Utc>>,
    pub last: Option<DateTime<Utc>>,
    pub companies: usize,
    pub by_channel: BTreeMap<String, usize>,
    pub by_source: BTreeMap<String, usize>,
    pub packaged_at: Option<DateTime<Utc>>,
}

pub fn coverage(items: &[Item], packaged_at: Option<DateTime<Utc>>) -> Coverage {
    let mut c = Coverage {
        items: items.len(),
        packaged_at,
        ..Default::default()
    };
    let mut companies = BTreeSet::new();
    for i in items {
        c.first = Some(c.first.map_or(i.published_at, |f| f.min(i.published_at)));
        c.last = Some(c.last.map_or(i.published_at, |l| l.max(i.published_at)));
        companies.insert(&i.company_id);
        *c.by_channel.entry(i.channel.name().into()).or_default() += 1;
        *c.by_source.entry(i.source.clone()).or_default() += 1;
    }
    c.companies = companies.len();
    c
}

/// Per-company counts for the operator console.
pub fn status(home: &Path, graph: &Graph) -> Result<serde_json::Value> {
    let items = load_store(home)?;
    let tiers = graph.tiers()?;
    let sources = sources(home, graph)?;
    let mut rows = Vec::new();
    for c in &graph.companies {
        let mine: Vec<_> = items.iter().filter(|i| i.company_id == c.id).collect();
        let mut by_channel = BTreeMap::<&str, usize>::new();
        for i in &mine {
            *by_channel.entry(i.channel.name()).or_default() += 1;
        }
        let cfg = sources.get(&c.id).cloned().unwrap_or_default();
        rows.push(serde_json::json!({
            "company_id": c.id, "name": c.name, "tier": tiers[&c.id],
            "items": mine.len(), "by_channel": by_channel,
            "last": mine.iter().map(|i| i.published_at).max(),
            "news_query": cfg.news_query, "yahoo_symbols": cfg.yahoo_symbols,
            "stocktwits_symbols": cfg.stocktwits_symbols,
        }));
    }
    Ok(serde_json::json!({"coverage": coverage(&items, None), "companies": rows}))
}

// ---------------------------------------------------------------------------------------
// Headline scoring

const POSITIVE: &[&str] = &[
    "beat",
    "beats",
    "surge",
    "surges",
    "surged",
    "soar",
    "soars",
    "soared",
    "rally",
    "rallies",
    "rallied",
    "gain",
    "gains",
    "gained",
    "jump",
    "jumps",
    "jumped",
    "rise",
    "rises",
    "rising",
    "record",
    "strong",
    "stronger",
    "strength",
    "growth",
    "grow",
    "grows",
    "expand",
    "expands",
    "expansion",
    "upgrade",
    "upgraded",
    "upgrades",
    "outperform",
    "outperforms",
    "bullish",
    "boost",
    "boosts",
    "boosted",
    "profit",
    "profitable",
    "profits",
    "win",
    "wins",
    "won",
    "awarded",
    "raise",
    "raises",
    "raised",
    "exceed",
    "exceeds",
    "exceeded",
    "accelerate",
    "accelerates",
    "robust",
    "optimistic",
    "breakthrough",
    "partnership",
    "approved",
    "approval",
    "recover",
    "recovery",
    "rebound",
    "rebounds",
    "upside",
    "tops",
    "higher",
    "surpass",
    "surpasses",
    "momentum",
    "positive",
    "success",
    "successful",
    "secured",
    "booming",
    "boom",
    "buy",
    "overweight",
];
const NEGATIVE: &[&str] = &[
    "miss",
    "misses",
    "missed",
    "plunge",
    "plunges",
    "plunged",
    "fall",
    "falls",
    "fell",
    "drop",
    "drops",
    "dropped",
    "decline",
    "declines",
    "declined",
    "slump",
    "slumps",
    "slumped",
    "tumble",
    "tumbles",
    "tumbled",
    "sink",
    "sinks",
    "sank",
    "weak",
    "weaker",
    "weakness",
    "downgrade",
    "downgraded",
    "downgrades",
    "underperform",
    "bearish",
    "cut",
    "cuts",
    "lowered",
    "loss",
    "losses",
    "lawsuit",
    "sued",
    "probe",
    "investigation",
    "ban",
    "bans",
    "banned",
    "restriction",
    "restrictions",
    "sanction",
    "sanctions",
    "tariff",
    "tariffs",
    "shortage",
    "shortages",
    "delay",
    "delays",
    "delayed",
    "recall",
    "recalls",
    "fraud",
    "warn",
    "warns",
    "warning",
    "layoff",
    "layoffs",
    "halt",
    "halts",
    "halted",
    "disruption",
    "disrupted",
    "strike",
    "outage",
    "slowdown",
    "slows",
    "glut",
    "oversupply",
    "concern",
    "concerns",
    "fear",
    "fears",
    "selloff",
    "crash",
    "crashes",
    "negative",
    "fail",
    "fails",
    "failed",
    "failure",
    "bankruptcy",
    "default",
    "curb",
    "curbs",
    "antitrust",
    "fined",
    "underweight",
    "sell",
    "lower",
    "risk",
    "risks",
];
const NEGATIONS: &[&str] = &["not", "no", "never", "without", "despite", "fails", "lack"];

/// Lexicon score in [-1, 1]: (positive − negative) / (positive + negative), with a word
/// flipped when one of the three preceding words negates it. Text with no scored words is
/// neutral (0). This is a transparent baseline, not a language model.
pub fn score_text(text: &str) -> f64 {
    let words: Vec<String> = text
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .filter(|w| !w.is_empty())
        .map(|w| w.to_ascii_lowercase())
        .collect();
    let (mut pos, mut neg) = (0.0, 0.0);
    for (i, w) in words.iter().enumerate() {
        let polarity = if POSITIVE.contains(&w.as_str()) {
            1.0
        } else if NEGATIVE.contains(&w.as_str()) {
            -1.0
        } else {
            continue;
        };
        let negated = words[i.saturating_sub(3)..i]
            .iter()
            .any(|p| NEGATIONS.contains(&p.as_str()));
        if (polarity > 0.0) != negated {
            pos += 1.0;
        } else {
            neg += 1.0;
        }
    }
    if pos + neg == 0.0 {
        0.0
    } else {
        (pos - neg) / (pos + neg)
    }
}

// ---------------------------------------------------------------------------------------
// Source configuration

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CompanySources {
    #[serde(default)]
    pub news_query: Option<String>,
    #[serde(default)]
    pub yahoo_symbols: Vec<String>,
    #[serde(default)]
    pub stocktwits_symbols: Vec<String>,
}
#[derive(Deserialize)]
struct SourcesFile {
    companies: BTreeMap<String, CompanySources>,
}

/// Per-company queries and symbols. `sentiment-sources.json` overrides the defaults
/// derived from the universe (quoted company name, primary listing symbol).
pub fn sources(home: &Path, graph: &Graph) -> Result<BTreeMap<String, CompanySources>> {
    let path = home.join(SOURCES_FILE);
    let mut configured = if path.is_file() {
        crate::data::json::<SourcesFile>(&path)?.companies
    } else {
        BTreeMap::new()
    };
    let mut out = BTreeMap::new();
    for c in &graph.companies {
        let cfg = configured.remove(&c.id).unwrap_or_else(|| {
            let us = c
                .listing
                .as_ref()
                .filter(|l| matches!(l.exchange.as_str(), "NASDAQ" | "NYSE"))
                .map(|l| l.symbol.clone());
            CompanySources {
                news_query: Some(format!("\"{}\"", c.name)),
                yahoo_symbols: c
                    .listing
                    .as_ref()
                    .and_then(|l| l.provider_symbol().ok())
                    .into_iter()
                    .collect(),
                stocktwits_symbols: us.into_iter().collect(),
            }
        });
        out.insert(c.id.clone(), cfg);
    }
    ensure!(
        configured.is_empty(),
        "{SOURCES_FILE} names companies outside the universe: {:?}",
        configured.keys().collect::<Vec<_>>()
    );
    Ok(out)
}

// ---------------------------------------------------------------------------------------
// Fetchers

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum Source {
    Gdelt,
    YahooRss,
    Stocktwits,
}
impl Source {
    pub fn name(self) -> &'static str {
        match self {
            Self::Gdelt => "gdelt",
            Self::YahooRss => "yahoo-rss",
            Self::Stocktwits => "stocktwits",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct FetchReport {
    pub source: &'static str,
    pub requests: usize,
    pub fetched: usize,
    pub added: usize,
    pub duplicates: usize,
    pub total_in_store: usize,
    pub errors: Vec<String>,
}

struct Pacer {
    gap: Duration,
    last: Option<Instant>,
    requests: usize,
}
impl Pacer {
    fn new(gap: Duration) -> Self {
        Self {
            gap,
            last: None,
            requests: 0,
        }
    }
    fn get(&mut self, client: &Client, url: &Url) -> Result<String> {
        if let Some(last) = self.last {
            let since = last.elapsed();
            if since < self.gap {
                thread::sleep(self.gap - since);
            }
        }
        self.last = Some(Instant::now());
        self.requests += 1;
        let mut body = String::new();
        client
            .get(url.clone())
            .send()
            .and_then(|r| r.error_for_status())
            .with_context(|| format!("fetching {url}"))?
            .read_to_string(&mut body)?;
        Ok(body)
    }
}

fn client() -> Result<Client> {
    Ok(Client::builder()
        .user_agent("Mozilla/5.0 (compatible; Depentrade financial research)")
        .timeout(Duration::from_secs(40))
        .build()?)
}

pub fn fetch(
    home: &Path,
    source: Source,
    start: NaiveDate,
    through: NaiveDate,
    now: DateTime<Utc>,
) -> Result<FetchReport> {
    ensure!(start <= through, "start must not be after through");
    let graph: Graph = crate::data::json(&home.join("universe.json"))?;
    let config = sources(home, &graph)?;
    let client = client()?;
    let (items, requests, errors) = match source {
        Source::Gdelt => gdelt(&client, &config, start, through, now),
        Source::YahooRss => yahoo_rss(&client, &config, now),
        Source::Stocktwits => stocktwits(&client, &config, now),
    };
    let fetched = items.len();
    let merged = merge(home, &graph, items)?;
    Ok(FetchReport {
        source: source.name(),
        requests,
        fetched,
        added: merged.added,
        duplicates: merged.duplicates,
        total_in_store: merged.total,
        errors,
    })
}

#[derive(Deserialize)]
struct Timeline {
    #[serde(default)]
    timeline: Vec<TimelineSeries>,
}
#[derive(Deserialize)]
struct TimelineSeries {
    #[serde(default)]
    data: Vec<TimelinePoint>,
}
#[derive(Deserialize)]
struct TimelinePoint {
    date: String,
    value: f64,
}

fn gdelt_day(stamp: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(stamp.get(..8)?, "%Y%m%d").ok()
}

/// One GDELT DOC 2.0 timeline, aggregated to UTC days as (sum of values, bucket count).
fn gdelt_timeline(
    client: &Client,
    pacer: &mut Pacer,
    query: &str,
    mode: &str,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<BTreeMap<NaiveDate, (f64, usize)>> {
    let mut url = Url::parse("https://api.gdeltproject.org/api/v2/doc/doc")?;
    url.query_pairs_mut()
        .append_pair("query", query)
        .append_pair("mode", mode)
        .append_pair("format", "json")
        .append_pair("startdatetime", &from.format("%Y%m%d000000").to_string())
        .append_pair("enddatetime", &to.format("%Y%m%d235959").to_string());
    let mut last_error = None;
    for attempt in 0..3 {
        let body = match pacer.get(client, &url) {
            Ok(body) => body,
            Err(e) => {
                // 429 and dropped connections are how the service throttles. Back off.
                let throttled = e
                    .chain()
                    .filter_map(|c| c.downcast_ref::<reqwest::Error>())
                    .any(|r| {
                        r.status().is_some_and(|s| s.as_u16() == 429)
                            || r.is_connect()
                            || r.is_request()
                    });
                if !throttled {
                    return Err(e);
                }
                last_error = Some(format!("{e:#}").chars().take(160).collect());
                thread::sleep(Duration::from_secs(10 * (attempt + 1)));
                continue;
            }
        };
        let trimmed = body.trim_start();
        if trimmed.starts_with('{') {
            let parsed: Timeline =
                serde_json::from_str(trimmed).with_context(|| format!("GDELT {mode} response"))?;
            let mut days = BTreeMap::<NaiveDate, (f64, usize)>::new();
            for point in parsed.timeline.into_iter().flat_map(|s| s.data) {
                if let Some(day) = gdelt_day(&point.date)
                    && point.value.is_finite()
                {
                    let e = days.entry(day).or_default();
                    e.0 += point.value;
                    e.1 += 1;
                }
            }
            return Ok(days);
        }
        if trimmed.is_empty() {
            return Ok(BTreeMap::new());
        }
        last_error = Some(trimmed.chars().take(160).collect::<String>());
        // The service answers with plain text when throttled. Back off and retry.
        thread::sleep(Duration::from_secs(10 * (attempt + 1)));
    }
    bail!(
        "GDELT refused the request: {}",
        last_error.unwrap_or_default()
    )
}

fn gdelt(
    client: &Client,
    config: &BTreeMap<String, CompanySources>,
    start: NaiveDate,
    through: NaiveDate,
    now: DateTime<Utc>,
) -> (Vec<Item>, usize, Vec<String>) {
    let mut pacer = Pacer::new(Duration::from_secs(6));
    let mut items = Vec::new();
    let mut errors = Vec::new();
    // A day's aggregate is only complete once the UTC day has ended.
    let last_day = through.min(now.date_naive().pred_opt().unwrap_or(through));
    let mut consecutive_failures = 0;
    'companies: for (company, cfg) in config {
        let Some(query) = cfg.news_query.as_deref().filter(|q| !q.is_empty()) else {
            continue;
        };
        let mut from = start;
        while from <= last_day {
            let to = from
                .checked_add_days(Days::new(179))
                .unwrap_or(last_day)
                .min(last_day);
            let result = gdelt_timeline(client, &mut pacer, query, "timelinetone", from, to)
                .and_then(|tone| {
                    gdelt_timeline(client, &mut pacer, query, "timelinevolraw", from, to)
                        .map(|volume| (tone, volume))
                });
            match result {
                Ok((tone, volume)) => {
                    consecutive_failures = 0;
                    for (day, (sum, buckets)) in tone {
                        let articles = volume.get(&day).map_or(0.0, |v| v.0).round();
                        if buckets == 0 || articles < 1.0 {
                            continue;
                        }
                        let published =
                            (day + Days::new(1)).and_hms_opt(0, 0, 0).unwrap().and_utc();
                        items.push(Item {
                            published_at: published,
                            company_id: company.clone(),
                            source: "gdelt".into(),
                            channel: Channel::News,
                            kind: Kind::Tone,
                            // GDELT tone is roughly −10…+10. Scale it to the common range.
                            value: (sum / buckets as f64 / 10.0).clamp(-1.0, 1.0),
                            items: articles.min(u32::MAX as f64) as u32,
                            reference: format!("gdelt:{company}:{day}"),
                            retrieved_at: now,
                        });
                    }
                }
                Err(e) => {
                    errors.push(format!("{company} {from}…{to}: {e:#}"));
                    consecutive_failures += 1;
                    if consecutive_failures >= 2 {
                        // Still failing after back-off for two companies: later ones would too.
                        errors.push(
                            "stopped after two companies failed in a row: GDELT is throttling or unreachable; try again later".into(),
                        );
                        break 'companies;
                    }
                    break;
                }
            }
            from = to + Days::new(1);
        }
    }
    (items, pacer.requests, errors)
}

fn decode_entities(s: &str) -> String {
    let s = s
        .trim()
        .trim_start_matches("<![CDATA[")
        .trim_end_matches("]]>");
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn tag<'a>(block: &'a str, name: &str) -> Option<&'a str> {
    let open = format!("<{name}");
    let start = block.find(&open)?;
    let body_start = start + block[start..].find('>')? + 1;
    let close = format!("</{name}>");
    let end = body_start + block[body_start..].find(&close)?;
    Some(&block[body_start..end])
}

pub(crate) struct Headline {
    pub published: DateTime<Utc>,
    pub id: String,
    pub text: String,
}

pub(crate) fn parse_rss(xml: &str) -> Vec<Headline> {
    xml.split("<item>")
        .skip(1)
        .filter_map(|block| {
            let block = block.split("</item>").next()?;
            let published = DateTime::parse_from_rfc2822(tag(block, "pubDate")?.trim())
                .ok()?
                .with_timezone(&Utc);
            let title = decode_entities(tag(block, "title").unwrap_or_default());
            let description = decode_entities(tag(block, "description").unwrap_or_default());
            let id = tag(block, "guid")
                .or_else(|| tag(block, "link"))
                .map(decode_entities)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| title.clone());
            (!title.is_empty()).then(|| Headline {
                published,
                id,
                text: format!("{title}. {description}"),
            })
        })
        .collect()
}

fn yahoo_rss(
    client: &Client,
    config: &BTreeMap<String, CompanySources>,
    now: DateTime<Utc>,
) -> (Vec<Item>, usize, Vec<String>) {
    let mut pacer = Pacer::new(Duration::from_millis(1500));
    let (mut items, mut errors) = (Vec::new(), Vec::new());
    for (company, cfg) in config {
        for symbol in &cfg.yahoo_symbols {
            let mut url = Url::parse("https://feeds.finance.yahoo.com/rss/2.0/headline").unwrap();
            url.query_pairs_mut()
                .append_pair("s", symbol)
                .append_pair("region", "US")
                .append_pair("lang", "en-US");
            match pacer.get(client, &url) {
                Ok(xml) => {
                    for h in parse_rss(&xml).into_iter().filter(|h| h.published <= now) {
                        items.push(Item {
                            published_at: h.published,
                            company_id: company.clone(),
                            source: "yahoo-rss".into(),
                            channel: Channel::News,
                            kind: Kind::Tone,
                            value: score_text(&h.text),
                            items: 1,
                            reference: format!("{company}:{}", h.id),
                            retrieved_at: now,
                        });
                    }
                }
                Err(e) => errors.push(format!("{company} {symbol}: {e:#}")),
            }
        }
    }
    (items, pacer.requests, errors)
}

#[derive(Deserialize)]
struct Stream {
    #[serde(default)]
    messages: Vec<Message>,
}
#[derive(Deserialize)]
struct Message {
    id: u64,
    created_at: DateTime<Utc>,
    #[serde(default)]
    entities: Option<Entities>,
}
#[derive(Deserialize)]
struct Entities {
    #[serde(default)]
    sentiment: Option<Label>,
}
#[derive(Deserialize)]
struct Label {
    basic: String,
}

fn stocktwits(
    client: &Client,
    config: &BTreeMap<String, CompanySources>,
    now: DateTime<Utc>,
) -> (Vec<Item>, usize, Vec<String>) {
    let mut pacer = Pacer::new(Duration::from_secs(2));
    let (mut items, mut errors) = (Vec::new(), Vec::new());
    'companies: for (company, cfg) in config {
        for symbol in &cfg.stocktwits_symbols {
            let mut url = Url::parse("https://api.stocktwits.com/api/2/streams/symbol/").unwrap();
            url.path_segments_mut()
                .unwrap()
                .pop_if_empty()
                .push(&format!("{symbol}.json"));
            let parsed = pacer
                .get(client, &url)
                .and_then(|body| Ok(serde_json::from_str::<Stream>(&body)?));
            match parsed {
                Ok(stream) => {
                    for m in stream.messages {
                        // Only the author's own Bullish/Bearish label is used.
                        let value = match m
                            .entities
                            .and_then(|e| e.sentiment)
                            .map(|s| s.basic.to_ascii_lowercase())
                            .as_deref()
                        {
                            Some("bullish") => 1.0,
                            Some("bearish") => -1.0,
                            _ => continue,
                        };
                        if m.created_at > now {
                            continue;
                        }
                        items.push(Item {
                            published_at: m.created_at,
                            company_id: company.clone(),
                            source: "stocktwits".into(),
                            channel: Channel::Social,
                            kind: Kind::Tone,
                            value,
                            items: 1,
                            reference: format!("{company}:{}", m.id),
                            retrieved_at: now,
                        });
                    }
                }
                Err(e) => {
                    let forbidden = e
                        .chain()
                        .filter_map(|c| c.downcast_ref::<reqwest::Error>())
                        .any(|r| r.status().is_some_and(|s| s.as_u16() == 403));
                    if forbidden {
                        // The service blocks this client. Stop instead of retrying every symbol.
                        errors.push(
                            "StockTwits refused automated access (HTTP 403); no symbols fetched after the first refusal".into(),
                        );
                        break 'companies;
                    }
                    errors.push(format!("{company} {symbol}: {e:#}"));
                }
            }
        }
    }
    (items, pacer.requests, errors)
}

// ---------------------------------------------------------------------------------------
// CSV import (blogs, analyst targets, copy-trading exports, anything else)

#[derive(Deserialize)]
struct CsvRow {
    published_at: String,
    company_id: String,
    #[serde(default)]
    source: Option<String>,
    channel: Channel,
    kind: Kind,
    #[serde(default)]
    value: Option<f64>,
    #[serde(default)]
    items: Option<u32>,
    #[serde(default)]
    reference: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

fn parse_time(s: &str) -> Result<DateTime<Utc>> {
    let s = s.trim();
    if let Ok(t) = DateTime::parse_from_rfc3339(s) {
        return Ok(t.with_timezone(&Utc));
    }
    // A bare date has no time of day: admit it from the start of the next UTC day.
    let d = NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .with_context(|| format!("invalid published_at {s:?}"))?;
    Ok((d + Days::new(1)).and_hms_opt(0, 0, 0).unwrap().and_utc())
}

#[derive(Debug, Serialize)]
pub struct CsvReport {
    pub rows: usize,
    pub accepted: usize,
    pub added: usize,
    pub duplicates: usize,
    pub total_in_store: usize,
    pub rejected: Vec<String>,
}

pub fn parse_csv(
    input: impl Read,
    graph: &Graph,
    now: DateTime<Utc>,
) -> Result<(usize, Vec<Item>, Vec<String>)> {
    let ids: BTreeSet<&str> = graph.companies.iter().map(|c| c.id.as_str()).collect();
    let mut reader = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(input);
    let (mut rows, mut items, mut rejected) = (0, Vec::new(), Vec::new());
    for (n, record) in reader.deserialize::<CsvRow>().enumerate() {
        rows += 1;
        let line = n + 2;
        let parsed = record.map_err(anyhow::Error::from).and_then(|r| {
            let published_at = parse_time(&r.published_at)?;
            let value = match (r.value, r.kind, r.text.as_deref().filter(|t| !t.is_empty())) {
                (Some(v), _, _) => v,
                (None, Kind::Tone, Some(text)) => score_text(text),
                _ => bail!("value is required (or text, for tone rows)"),
            };
            let reference = r.reference.filter(|s| !s.is_empty()).unwrap_or_else(|| {
                let mut h = Sha256::new();
                h.update(format!(
                    "{}|{}|{:?}|{:?}|{}|{}",
                    published_at,
                    r.company_id,
                    r.channel,
                    r.kind,
                    value,
                    r.text.as_deref().unwrap_or("")
                ));
                format!("{:x}", h.finalize())[..20].to_string()
            });
            let item = Item {
                published_at,
                company_id: r.company_id,
                source: r
                    .source
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "csv".into()),
                channel: r.channel,
                kind: r.kind,
                value,
                items: r.items.unwrap_or(1),
                reference,
                retrieved_at: now,
            };
            item.check(&ids)?;
            Ok(item)
        });
        match parsed {
            Ok(item) => items.push(item),
            Err(e) => rejected.push(format!("line {line}: {e:#}")),
        }
    }
    Ok((rows, items, rejected))
}

pub fn import_csv(home: &Path, input: impl Read, now: DateTime<Utc>) -> Result<CsvReport> {
    let graph: Graph = crate::data::json(&home.join("universe.json"))?;
    let (rows, items, rejected) = parse_csv(input, &graph, now)?;
    ensure!(rows > 0, "the file has no data rows");
    let accepted = items.len();
    let merged = merge(home, &graph, items)?;
    Ok(CsvReport {
        rows,
        accepted,
        added: merged.added,
        duplicates: merged.duplicates,
        total_in_store: merged.total,
        rejected,
    })
}

// ---------------------------------------------------------------------------------------
// Point-in-time index used by the feature builder

#[derive(Default)]
struct Series {
    times: Vec<DateTime<Utc>>,
    // Prefix sums with a leading zero: Σ items and Σ value × items.
    count: Vec<f64>,
    weighted: Vec<f64>,
}
impl Series {
    fn push(&mut self, t: DateTime<Utc>, value: f64, items: f64) {
        if self.count.is_empty() {
            self.count.push(0.0);
            self.weighted.push(0.0);
        }
        self.times.push(t);
        self.count.push(self.count.last().unwrap() + items);
        self.weighted
            .push(self.weighted.last().unwrap() + value * items);
    }
    /// (items, items-weighted mean) of rows with from ≤ published_at < to.
    fn window(&self, from: DateTime<Utc>, to: DateTime<Utc>) -> Option<(f64, f64)> {
        if self.times.is_empty() || from >= to {
            return None;
        }
        let a = self.times.partition_point(|t| *t < from);
        let b = self.times.partition_point(|t| *t < to);
        let n = self.count[b] - self.count[a];
        (n > 0.0).then(|| (n, (self.weighted[b] - self.weighted[a]) / n))
    }
}

/// Tone and target series per company, split into editorial (news, blogs), crowd (social,
/// copy trading) and price targets.
#[derive(Default)]
pub struct Index {
    news: BTreeMap<String, Series>,
    crowd: BTreeMap<String, Series>,
    targets: BTreeMap<String, Series>,
}

impl Index {
    pub fn new(items: &[Item]) -> Self {
        let mut sorted: Vec<&Item> = items.iter().collect();
        sorted.sort_by_key(|i| i.published_at);
        let mut index = Self::default();
        for i in sorted {
            let book = match (i.kind, i.channel) {
                (Kind::TargetPrice, _) => &mut index.targets,
                (Kind::Tone, c) if c.is_crowd() => &mut index.crowd,
                (Kind::Tone, c) if c.is_news() => &mut index.news,
                // Analyst tone (ratings) counts as editorial coverage.
                (Kind::Tone, _) => &mut index.news,
            };
            book.entry(i.company_id.clone()).or_default().push(
                i.published_at,
                i.value,
                i.items as f64,
            );
        }
        index
    }
    pub fn news(
        &self,
        company: &str,
        from: DateTime<Utc>,
        to: DateTime<Utc>,
    ) -> Option<(f64, f64)> {
        self.news.get(company)?.window(from, to)
    }
    pub fn crowd(
        &self,
        company: &str,
        from: DateTime<Utc>,
        to: DateTime<Utc>,
    ) -> Option<(f64, f64)> {
        self.crowd.get(company)?.window(from, to)
    }
    pub fn target(&self, company: &str, from: DateTime<Utc>, to: DateTime<Utc>) -> Option<f64> {
        self.targets
            .get(company)?
            .window(from, to)
            .map(|(_, mean)| mean)
    }
}

/// Writes the CSV header and example rows used by the console's template download.
pub fn template() -> String {
    let mut out = Vec::new();
    writeln!(
        out,
        "published_at,company_id,source,channel,kind,value,items,reference,text\n\
         2026-11-30T14:00:00Z,tsmc,etoro-export,copy_trading,tone,0.42,1250,etoro-tsmc-2026-11-30,\n\
         2026-11-29,nvidia,broker-note,analyst,target_price,210,1,broker-nvda-2026-11-29,\n\
         2026-11-29T10:15:00Z,sk-hynix,blog,blog,tone,,1,https://example.com/post,\"SK hynix beats estimates on HBM demand\""
    )
    .unwrap();
    String::from_utf8(out).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn graph() -> Graph {
        serde_json::from_value(serde_json::json!({
            "root":"nvidia","reviewed_on":"2026-11-30",
            "companies":[{"id":"nvidia","name":"NVIDIA","listing":{"symbol":"NVDA","exchange":"NASDAQ"}},
                         {"id":"tsmc","name":"TSMC","listing":{"symbol":"2330","exchange":"TWSE"}}],
            "edges":[{"dependent":"nvidia","supplier":"tsmc","capability":"foundry"}]
        }))
        .unwrap()
    }
    #[test]
    fn lexicon_scores_direction_and_negation() {
        assert!(score_text("TSMC shares surge after record profit") > 0.9);
        assert!(score_text("Micron plunges on weak guidance") < -0.9);
        assert_eq!(score_text("Company holds annual meeting"), 0.0);
        assert!(score_text("Results did not beat estimates") < 0.0);
    }
    #[test]
    fn csv_rows_are_validated_scored_and_admitted_after_their_date() {
        let now: DateTime<Utc> = "2026-12-01T12:00:00Z".parse().unwrap();
        let csv = template()
            + "2026-11-30T00:00:00Z,unknown,x,news,tone,0.1,1,r1,\n\
               2026-11-30T00:00:00Z,tsmc,x,news,tone,4,1,r2,\n\
               2026-12-05T00:00:00Z,tsmc,x,news,tone,0.2,1,r3,\n";
        let (rows, items, rejected) = parse_csv(csv.as_bytes(), &graph(), now).unwrap();
        assert_eq!(rows, 6);
        // sk-hynix is not in this two-company graph; the other three rows are invalid too.
        assert_eq!(items.len(), 2);
        assert_eq!(rejected.len(), 4);
        let target = items.iter().find(|i| i.kind == Kind::TargetPrice).unwrap();
        assert_eq!(
            target.published_at.to_rfc3339(),
            "2026-11-30T00:00:00+00:00"
        );
    }
    #[test]
    fn store_keeps_the_first_copy_and_windows_exclude_the_cutoff() {
        let home = tempfile::tempdir().unwrap();
        let now: DateTime<Utc> = "2026-12-01T12:00:00Z".parse().unwrap();
        let item = |t: &str, v: f64, r: &str| Item {
            published_at: t.parse().unwrap(),
            company_id: "tsmc".into(),
            source: "test".into(),
            channel: Channel::News,
            kind: Kind::Tone,
            value: v,
            items: 2,
            reference: r.into(),
            retrieved_at: now,
        };
        let g = graph();
        let first = merge(
            home.path(),
            &g,
            vec![item("2026-11-30T08:00:00Z", 0.5, "a")],
        )
        .unwrap();
        assert_eq!(first.added, 1);
        let again = merge(
            home.path(),
            &g,
            vec![
                item("2026-11-30T08:00:00Z", -0.9, "a"),
                item("2026-12-01T09:00:00Z", -1.0, "b"),
            ],
        )
        .unwrap();
        assert_eq!((again.added, again.duplicates, again.total), (1, 1, 2));
        let index = Index::new(&load_store(home.path()).unwrap());
        let cutoff: DateTime<Utc> = "2026-12-01T09:00:00Z".parse().unwrap();
        let from: DateTime<Utc> = "2026-11-30T09:00:00Z".parse().unwrap();
        // The item stamped exactly at the cutoff is not yet admitted.
        assert!(index.news("tsmc", from, cutoff).is_none());
        let earlier: DateTime<Utc> = "2026-11-29T09:00:00Z".parse().unwrap();
        assert_eq!(index.news("tsmc", earlier, cutoff), Some((2.0, 0.5)));
    }
    #[test]
    fn coverage_counts_channels_sources_and_companies() {
        let now: DateTime<Utc> = "2026-12-01T12:00:00Z".parse().unwrap();
        let (_, items, _) = parse_csv(template().as_bytes(), &graph(), now).unwrap();
        let c = coverage(&items, Some(now));
        assert_eq!((c.items, c.companies), (2, 2));
        assert_eq!(c.by_channel["copy_trading"], 1);
        assert_eq!(c.by_source["broker-note"], 1);
        assert!(c.first < c.last);
    }
    #[test]
    fn rss_items_are_parsed_with_entities() {
        let xml = "<rss><channel><item><title>Nvidia &amp; TSMC rally</title><description><![CDATA[Strong demand]]></description>\
                   <guid isPermaLink=\"false\">abc</guid><pubDate>Tue, 01 Dec 2026 17:44:11 +0000</pubDate></item></channel></rss>";
        let items = parse_rss(xml);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "abc");
        assert!(items[0].text.starts_with("Nvidia & TSMC rally"));
        assert!(score_text(&items[0].text) > 0.0);
    }
}
