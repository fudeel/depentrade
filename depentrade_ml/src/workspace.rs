use crate::{data, features, import, train};
use anyhow::{Result, ensure};
use chrono::{NaiveDate, Utc};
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

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Import {
        start: NaiveDate,
        through: NaiveDate,
    },
    Train {
        snapshot: String,
    },
    Activate {
        snapshot: String,
    },
}

impl Action {
    fn valid(&self, home: &Path) -> bool {
        match self {
            Self::Import { start, through } => {
                start < through && *through <= Utc::now().date_naive()
            }
            Self::Train { snapshot } | Self::Activate { snapshot } => {
                snapshot_id(snapshot)
                    && home
                        .join("data")
                        .join(snapshot)
                        .join("manifest.json")
                        .is_file()
            }
        }
    }

    fn run(&self, home: &Path) -> Result<String> {
        let out = match self {
            Self::Import { start, through } => import::run(home, *start, *through)?,
            Self::Train { snapshot } => {
                let dataset = data::Dataset::from_dir(&home.join("data").join(snapshot))?;
                let panel = features::Panel::build(&dataset)?;
                train::run(home, &dataset, &panel)?
            }
            Self::Activate { snapshot } => {
                let dir = home.join("data");
                let dataset = data::Dataset::from_dir(&dir.join(snapshot))?;
                data::write_json(&dir.join("current.json"), &dataset.manifest.snapshot)?;
                dir.join(snapshot)
            }
        };
        Ok(out
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned())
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
                        Ok(id) => {
                            job["status"] = json!("succeeded");
                            job["output_snapshot"] = json!(id);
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
                let archive: Vec<_> = files(&home.join("forecasts"))?
                    .into_iter()
                    .rev()
                    .filter_map(|s| s.strip_suffix(".json")?.parse::<NaiveDate>().ok())
                    .collect();
                json!({"datasets":datasets,"active_dataset":pointer(&data_dir)?,
                       "active_model":pointer(&models)?,"archived_sessions":archive})
            }
            "/v1/workspace/job" => json!(*self.job.lock().unwrap()),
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
                        return Ok((200, json!({"report":report, "sessions":rows})));
                    }
                }
                return Ok((404, json!({"error":"workspace_resource_not_found"})));
            }
        };
        Ok((200, body))
    }
}
