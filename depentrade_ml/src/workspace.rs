use crate::{cycle, data, evaluate, import, sentiment, train};
use anyhow::{Result, ensure};
use chrono::{Days, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::ErrorKind,
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Default)]
pub struct Workspace {
    job: Arc<Mutex<Option<Value>>>,
}

fn snapshot_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn files(dir: &Path) -> Result<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        other => other?,
    };
    let mut names = Vec::new();
    for entry in entries {
        names.push(entry?.file_name().to_string_lossy().into_owned());
    }
    names.sort();
    Ok(names)
}

fn pointer(dir: &Path) -> Result<Option<String>> {
    if !dir.join("current.json").try_exists()? {
        return Ok(None);
    }
    let id: String = data::json(&dir.join("current.json"))?;
    ensure!(snapshot_id(&id), "invalid current snapshot");
    Ok(Some(id))
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Import {
        start: NaiveDate,
        through: NaiveDate,
    },
    Train {
        snapshot: String,
        #[serde(default = "yes")]
        activate: bool,
        #[serde(default)]
        max_horizon: Option<usize>,
        #[serde(default)]
        allow_drift: bool,
        #[serde(default)]
        holdout: Option<usize>,
        #[serde(default)]
        through: Option<NaiveDate>,
    },
    Activate {
        snapshot: String,
    },
    ActivateModel {
        model: String,
    },
    SentimentFetch {
        source: sentiment::Source,
        #[serde(default)]
        start: Option<NaiveDate>,
        #[serde(default)]
        through: Option<NaiveDate>,
    },
    SentimentPackage,
    Evaluate {
        #[serde(default)]
        model: Option<String>,
    },
    Cycle {
        #[serde(default)]
        retrain: Option<cycle::Retrain>,
    },
}

impl Action {
    fn valid(&self, home: &Path) -> bool {
        let today = Utc::now().date_naive();
        match self {
            Self::Import { start, through } => start < through && *through <= today,
            Self::Train {
                snapshot,
                max_horizon,
                holdout,
                ..
            } => {
                snapshot_id(snapshot)
                    && max_horizon.is_none_or(|h| (1..=60).contains(&h))
                    && holdout.is_none_or(|h| (63..=1260).contains(&h))
                    && home
                        .join("data")
                        .join(snapshot)
                        .join("manifest.json")
                        .is_file()
            }
            Self::Activate { snapshot } => {
                snapshot_id(snapshot)
                    && home
                        .join("data")
                        .join(snapshot)
                        .join("manifest.json")
                        .is_file()
            }
            Self::ActivateModel { model } => {
                snapshot_id(model) && home.join("models").join(model).join("model.json").is_file()
            }
            Self::SentimentFetch { start, through, .. } => {
                let through = through.unwrap_or(today);
                through <= today && start.is_none_or(|s| s <= through)
            }
            Self::Evaluate { model } => model.as_ref().is_none_or(|m| {
                snapshot_id(m) && home.join("models").join(m).join("model.json").is_file()
            }),
            Self::SentimentPackage | Self::Cycle { .. } => true,
        }
    }

    fn run(&self, home: &Path) -> Result<Value> {
        let now = Utc::now();
        let id = |p: std::path::PathBuf| {
            p.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        };
        Ok(match self {
            Self::Import { start, through } => {
                json!({"id": id(import::run(home, *start, *through)?)})
            }
            Self::Train {
                snapshot,
                activate,
                max_horizon,
                allow_drift,
                holdout,
                through,
            } => {
                let mut dataset = data::Dataset::from_dir(&home.join("data").join(snapshot))?;
                if let Some(through) = through {
                    dataset.truncate(*through);
                }
                let options = train::Options {
                    activate: *activate,
                    max_horizon: max_horizon.unwrap_or(train::DEFAULT_MAX_HORIZON),
                    allow_drift: *allow_drift,
                    holdout: holdout.unwrap_or(train::DEFAULT_HOLDOUT),
                };
                json!({"id": id(train::run(home, &dataset, &options)?), "activated": activate})
            }
            Self::Activate { snapshot } => {
                let dir = home.join("data");
                let dataset = data::Dataset::from_dir(&dir.join(snapshot))?;
                data::write_json(&dir.join("current.json"), &dataset.manifest.snapshot)?;
                json!({"id": snapshot})
            }
            Self::ActivateModel { model } => {
                data::write_json(&home.join("models").join("current.json"), model)?;
                json!({"id": model})
            }
            Self::SentimentFetch {
                source,
                start,
                through,
            } => {
                let through = through.unwrap_or(now.date_naive());
                let start = start.unwrap_or(through - Days::new(90));
                json!(sentiment::fetch(home, *source, start, through, now)?)
            }
            Self::SentimentPackage => json!({"id": id(import::repackage(home, now)?)}),
            Self::Evaluate { model } => {
                let s = evaluate::run(home, now, model.as_deref())?;
                json!({"health": s["health"]})
            }
            Self::Cycle { retrain } => {
                let options = cycle::Options {
                    retrain: retrain.unwrap_or(cycle::Retrain::Auto),
                    sources: vec![
                        sentiment::Source::YahooRss,
                        sentiment::Source::Stocktwits,
                        sentiment::Source::Gdelt,
                    ],
                    start: "2014-01-01".parse().unwrap(),
                    max_horizon: train::DEFAULT_MAX_HORIZON,
                    gdelt_days: 7,
                };
                cycle::run(home, &options, now)?
            }
        })
    }
}

impl Workspace {
    pub fn start(&self, home: &Path, body: &[u8]) -> Result<(u16, Value)> {
        let Ok(action) = serde_json::from_slice::<Action>(body) else {
            return Ok((400, json!({"error":"invalid_action"})));
        };
        if !action.valid(home) {
            return Ok((400, json!({"error":"invalid_dates_or_snapshot"})));
        }
        let mut current = self.job.lock().unwrap();
        if current
            .as_ref()
            .is_some_and(|job| job["status"] == "running")
        {
            return Ok((409, json!({"error":"job_already_running"})));
        }
        let request: Value = serde_json::from_slice(body)?;
        let job = json!({"request":request,"status":"running","started_at":Utc::now()});
        let state = Arc::clone(&self.job);
        let home = home.to_owned();
        std::thread::Builder::new()
            .name("workspace-job".into())
            .spawn(move || {
                let result = std::panic::catch_unwind(|| action.run(&home))
                    .unwrap_or_else(|_| Err(anyhow::anyhow!("worker interrupted")));
                let mut slot = state.lock().unwrap();
                if let Some(job) = slot.as_mut() {
                    job["finished_at"] = json!(Utc::now());
                    match result {
                        Ok(value) => {
                            job["status"] = json!("succeeded");
                            if let Some(id) = value["id"].as_str() {
                                job["output_snapshot"] = json!(id);
                            }
                            job["result"] = value;
                        }
                        Err(e) => {
                            job["status"] = json!("failed");
                            job["error"] = json!(format!("{e:#}"));
                        }
                    }
                }
            })?;
        *current = Some(job.clone());
        Ok((202, job))
    }

    pub fn read(&self, home: &Path, path: &str) -> Result<(u16, Value)> {
        let data_dir = home.join("data");
        let models = home.join("models");
        let body = match path {
            "/v1/workspace" => {
                let datasets: Vec<_> = files(&data_dir)?
                    .into_iter()
                    .filter(|s| snapshot_id(s))
                    .collect();
                let model_ids: Vec<_> = files(&models)?
                    .into_iter()
                    .filter(|s| snapshot_id(s) && models.join(s).join("model.json").is_file())
                    .collect();
                let archive: Vec<_> = files(&home.join("forecasts"))?
                    .into_iter()
                    .rev()
                    .filter_map(|s| s.strip_suffix(".json")?.parse::<NaiveDate>().ok())
                    .collect();
                let paths: Vec<_> = files(&home.join("forecasts").join("paths"))?
                    .into_iter()
                    .rev()
                    .filter_map(|s| s.strip_suffix(".json")?.parse::<NaiveDate>().ok())
                    .collect();
                json!({"root": crate::forecast::root_id(home),
                       "datasets":datasets,"active_dataset":pointer(&data_dir)?,
                       "models":model_ids,"active_model":pointer(&models)?,
                       "archived_sessions":archive,"archived_paths":paths,
                       "sentiment_items": sentiment::load_store(home)?.len()})
            }
            "/v1/workspace/job" => json!(*self.job.lock().unwrap()),
            "/v1/workspace/evaluation" => evaluate::read(home, 400)?,
            "/v1/workspace/sentiment" => {
                let graph: data::Graph = data::json(&home.join("universe.json"))?;
                sentiment::status(home, &graph)?
            }
            "/v1/workspace/sentiment/template" => json!({"csv": sentiment::template()}),
            _ => {
                if let Some(id) = path
                    .strip_prefix("/v1/workspace/datasets/")
                    .filter(|s| snapshot_id(s))
                {
                    let file = data_dir.join(id).join("manifest.json");
                    if file.is_file() {
                        return Ok((200, data::json(&file)?));
                    }
                }
                if let Some(id) = path
                    .strip_prefix("/v1/workspace/models/")
                    .filter(|s| snapshot_id(s))
                {
                    let dir = models.join(id);
                    if dir.is_dir() {
                        let report: Value = data::json(&dir.join("report.json"))?;
                        let rows = csv::Reader::from_path(dir.join("holdout.csv"))?
                            .deserialize::<train::ForecastRow>()
                            .collect::<Result<Vec<_>, _>>()?;
                        let horizons = if dir.join("horizons.csv").is_file() {
                            csv::Reader::from_path(dir.join("horizons.csv"))?
                                .deserialize::<train::HorizonRow>()
                                .collect::<Result<Vec<_>, _>>()?
                        } else {
                            Vec::new()
                        };
                        return Ok((
                            200,
                            json!({"report":report, "sessions":rows, "horizons":horizons}),
                        ));
                    }
                }
                return Ok((404, json!({"error":"workspace_resource_not_found"})));
            }
        };
        Ok((200, body))
    }
}
