use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, NaiveDate, Utc};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    fs::{self, File},
    io::{BufReader, Write},
    path::{Path, PathBuf},
};
use tempfile::{NamedTempFile, TempDir};

#[derive(Deserialize)]
pub struct Graph {
    pub root: String,
    pub reviewed_on: NaiveDate,
    pub companies: Vec<Company>,
    pub edges: Vec<Edge>,
}

#[derive(Deserialize)]
pub struct Company {
    pub id: String,
    pub name: String,
    pub listing: Option<Listing>,
}
#[derive(Deserialize)]
pub struct Listing {
    pub exchange: String,
    pub symbol: String,
}
#[derive(Deserialize)]
pub struct Edge {
    pub dependent: String,
    pub supplier: String,
    pub capability: String,
    #[serde(default)]
    pub criticality: Option<String>,
}

impl Listing {
    pub fn provider_symbol(&self) -> Result<String> {
        let suffix = match self.exchange.as_str() {
            "NASDAQ" | "NYSE" => "",
            "TWSE" => ".TW",
            "TPEX" => ".TWO",
            "KRX" => ".KS",
            "TSE" => ".T",
            "XETRA" => ".DE",
            "EURONEXT_AMSTERDAM" => ".AS",
            "EURONEXT_PARIS" => ".PA",
            other => bail!("unsupported exchange {other}"),
        };
        Ok(format!("{}{suffix}", self.symbol))
    }

    pub fn asian_close(&self) -> bool {
        matches!(self.exchange.as_str(), "TWSE" | "TPEX" | "KRX" | "TSE")
    }
}

impl Graph {
    pub fn tiers(&self) -> Result<BTreeMap<String, usize>> {
        let ids: BTreeSet<_> = self.companies.iter().map(|c| &c.id).collect();
        ensure!(
            ids.len() == self.companies.len() && ids.contains(&self.root),
            "invalid graph companies"
        );
        let mut keys = BTreeSet::new();
        for e in &self.edges {
            ensure!(
                ids.contains(&e.supplier) && ids.contains(&e.dependent) && !e.capability.is_empty(),
                "invalid graph edge"
            );
            ensure!(
                keys.insert((&e.dependent, &e.supplier, &e.capability)),
                "duplicate graph edge"
            );
        }
        let mut tiers = BTreeMap::from([(self.root.clone(), 0)]);
        let mut queue = VecDeque::from([self.root.clone()]);
        while let Some(id) = queue.pop_front() {
            let next = tiers[&id] + 1;
            for edge in self.edges.iter().filter(|e| e.dependent == id) {
                if !tiers.contains_key(&edge.supplier) {
                    tiers.insert(edge.supplier.clone(), next);
                    queue.push_back(edge.supplier.clone());
                }
            }
        }
        ensure!(
            tiers.len() == ids.len(),
            "unreachable companies in research universe"
        );
        Ok(tiers)
    }
    /// Weight of each supplier in graph aggregates: the criticality of its strongest edge
    /// (critical 1, high 0.75, medium 0.5, low 0.25, unrated 0.5) divided by its tier.
    pub fn supplier_weights(&self) -> Result<BTreeMap<String, f64>> {
        let tiers = self.tiers()?;
        let mut weights = BTreeMap::new();
        for e in &self.edges {
            let w = match e.criticality.as_deref() {
                Some("critical") => 1.0,
                Some("high") => 0.75,
                Some("low") => 0.25,
                _ => 0.5,
            } / tiers[&e.supplier].max(1) as f64;
            let entry = weights.entry(e.supplier.clone()).or_insert(0.0_f64);
            *entry = entry.max(w);
        }
        Ok(weights)
    }
    /// One shortest, capability-labelled route from each supplier back to the root.
    pub fn example_routes(&self) -> BTreeMap<String, String> {
        let mut routes = BTreeMap::from([(self.root.clone(), self.root.clone())]);
        let mut queue = VecDeque::from([self.root.clone()]);
        while let Some(parent) = queue.pop_front() {
            for edge in self.edges.iter().filter(|e| e.dependent == parent) {
                if routes.contains_key(&edge.supplier) {
                    continue;
                }
                let route = format!(
                    "{} --[{}]--> {}",
                    edge.supplier, edge.capability, routes[&parent]
                );
                routes.insert(edge.supplier.clone(), route);
                queue.push_back(edge.supplier.clone());
            }
        }
        routes
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bar {
    pub company_id: String,
    pub date: NaiveDate,
    pub close: f64,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub adjusted_close: Option<f64>,
    pub volume: Option<u64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub company_id: String,
    pub published: NaiveDate,
    pub period_end: NaiveDate,
    pub revenue_eur_m: f64,
    pub prior_eur_m: f64,
    pub url: String,
}
#[derive(Serialize, Deserialize)]
pub struct Coverage {
    pub company_id: String,
    pub name: String,
    pub tier: usize,
    pub symbol: Option<String>,
    pub currency: String,
    pub series: String,
    pub first: Option<NaiveDate>,
    pub last: Option<NaiveDate>,
    pub observations: usize,
    pub source: String,
}
#[derive(Serialize, Deserialize)]
pub struct Manifest {
    pub snapshot: String,
    pub start: NaiveDate,
    pub through: NaiveDate,
    pub retrieved_at: DateTime<Utc>,
    pub graph_reviewed: NaiveDate,
    pub edge_count: usize,
    pub coverage: Vec<Coverage>,
    pub private_source: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub recovered_tail_bars: BTreeMap<String, usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovered_from_snapshot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sentiment: Option<crate::sentiment::Coverage>,
}
pub struct Dataset {
    pub graph: Graph,
    pub manifest: Manifest,
    pub bars: BTreeMap<String, Vec<Bar>>,
    pub releases: BTreeMap<String, Vec<Release>>,
    pub sentiment: Vec<crate::sentiment::Item>,
}
pub fn json<T: DeserializeOwned>(path: &Path) -> Result<T> {
    serde_json::from_reader(BufReader::new(
        File::open(path).with_context(|| path.display().to_string())?,
    ))
    .with_context(|| format!("reading {}", path.display()))
}
pub fn write_json(path: &Path, val: &impl Serialize) -> Result<()> {
    let mut tmp = NamedTempFile::new_in(path.parent().context("missing parent directory")?)?;
    serde_json::to_writer_pretty(&mut tmp, val)?;
    tmp.write_all(b"\n")?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}
pub fn file_hash(dir: &Path, names: &[&str]) -> Result<String> {
    let mut hash = Sha256::new();
    for name in names {
        let bytes = fs::read(dir.join(name))?;
        hash.update(name.as_bytes());
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(bytes);
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub const DATA_FILES: &[&str] = &[
    "universe.json",
    "prices.csv.gz",
    "private.csv",
    "window.json",
];
/// Optional snapshot file. Snapshots made before sentiment support do not have it.
pub const SENTIMENT_FILE: &str = "sentiment.csv";
pub fn snapshot_files(dir: &Path) -> Vec<&'static str> {
    let mut files = DATA_FILES.to_vec();
    if dir.join(SENTIMENT_FILE).is_file() {
        files.push(SENTIMENT_FILE);
    }
    files
}
pub const SECURITY_HISTORY: &[u8] = include_bytes!("../security-history.csv");
pub fn current(dir: &Path) -> Result<PathBuf> {
    let id: String = json(&dir.join("current.json"))?;
    ensure!(
        id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()),
        "invalid snapshot identifier"
    );
    Ok(dir.join(id))
}
pub fn publish(tmp: TempDir, dir: &Path, id: &str) -> Result<PathBuf> {
    publish_with(tmp, dir, id, true)
}
/// Moves a staged snapshot to its content address and, when `activate`, points
/// `current.json` at it.
pub fn publish_with(tmp: TempDir, dir: &Path, id: &str, activate: bool) -> Result<PathBuf> {
    let out = dir.join(id);
    if let Err(e) = fs::rename(tmp.path(), &out)
        && !out.is_dir()
    {
        return Err(e.into());
    }
    if activate {
        write_json(&dir.join("current.json"), &id)?;
    }
    Ok(out)
}
impl Dataset {
    /// Drops everything after `through`, as if the data had been downloaded that day.
    /// Used to train a model "in the past" and replay it on the sessions that followed.
    pub fn truncate(&mut self, through: NaiveDate) {
        for series in self.bars.values_mut() {
            series.retain(|b| b.date <= through);
        }
        for releases in self.releases.values_mut() {
            releases.retain(|r| r.published <= through);
        }
        let end = (through + chrono::Days::new(1))
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_utc();
        self.sentiment.retain(|i| i.published_at < end);
        self.manifest.through = self.manifest.through.min(through);
    }
    pub fn load(home: &Path) -> Result<Self> {
        let dir = current(&home.join("data"))?;
        Self::from_dir(&dir)
    }
    pub fn from_dir(dir: &Path) -> Result<Self> {
        let manifest: Manifest = json(&dir.join("manifest.json"))?;
        ensure!(
            file_hash(dir, &snapshot_files(dir))? == manifest.snapshot
                && dir.ends_with(&manifest.snapshot),
            "dataset checksum mismatch"
        );
        let graph: Graph = json(&dir.join("universe.json"))?;
        graph.tiers()?;
        let mut bars: BTreeMap<String, Vec<Bar>> = BTreeMap::new();
        let decoder = GzDecoder::new(File::open(dir.join("prices.csv.gz"))?);
        for record in csv::Reader::from_reader(decoder).deserialize::<Bar>() {
            let b = record?;
            let series = bars.entry(b.company_id.clone()).or_default();
            ensure!(
                b.close.is_finite()
                    && b.close > 0.0
                    && series.last().is_none_or(|last| last.date < b.date),
                "invalid price history"
            );
            series.push(b);
        }
        for item in &manifest.coverage {
            if item.series == "not_yet_listed" && item.observations == 0 {
                bars.entry(item.company_id.clone()).or_default();
            }
        }
        // Keep the full vendor download on disk. A renamed ticker or SPAC can otherwise
        // give a new operating entity years of someone else's security history.
        #[derive(Deserialize)]
        struct SecurityStart {
            company_id: String,
            first_eligible: NaiveDate,
        }
        for item in csv::Reader::from_reader(SECURITY_HISTORY).deserialize::<SecurityStart>() {
            let s = item?;
            if let Some(series) = bars.get_mut(&s.company_id) {
                let first = series.partition_point(|b| b.date < s.first_eligible);
                series.drain(..first);
            }
        }
        let mut releases: BTreeMap<String, Vec<Release>> = BTreeMap::new();
        for record in csv::Reader::from_path(dir.join("private.csv"))?.deserialize::<Release>() {
            let r = record?;
            releases.entry(r.company_id.clone()).or_default().push(r);
        }
        for rows in releases.values_mut() {
            rows.sort_by_key(|r| r.published);
        }
        for c in &graph.companies {
            if c.listing.is_some() {
                ensure!(bars.contains_key(&c.id), "missing listing {}", c.id);
            }
        }
        let ids: BTreeSet<&str> = graph.companies.iter().map(|c| c.id.as_str()).collect();
        let sentiment: Vec<_> = crate::sentiment::read_items(&dir.join(SENTIMENT_FILE))?
            .into_iter()
            .filter(|i| ids.contains(i.company_id.as_str()))
            .collect();
        Ok(Self {
            graph,
            manifest,
            bars,
            releases,
            sentiment,
        })
    }
}
