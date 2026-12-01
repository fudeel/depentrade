//! One command for the daily routine: collect sentiment, import prices, score past
//! forecasts, retrain when needed, and issue today's path.
use crate::{
    data::{Dataset, write_json},
    evaluate,
    features::Panel,
    forecast, import, sentiment, train,
};
use anyhow::Result;
use chrono::{DateTime, Days, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum Retrain {
    /// Retrain when the model is missing, incompatible, stale or degraded.
    Auto,
    Always,
    Never,
}

/// Sessions a model may age before `auto` retrains it.
pub const STALE_AFTER_SESSIONS: usize = 21;

pub struct Options {
    pub retrain: Retrain,
    pub sources: Vec<sentiment::Source>,
    pub start: NaiveDate,
    pub max_horizon: usize,
    pub gdelt_days: u64,
}

fn step(steps: &mut Vec<Value>, name: &str, result: Result<Value>) -> bool {
    match result {
        Ok(v) => {
            eprintln!("[cycle] {name}: ok");
            steps.push(json!({"step":name,"ok":true,"result":v}));
            true
        }
        Err(e) => {
            eprintln!("[cycle] {name}: {e:#}");
            steps.push(json!({"step":name,"ok":false,"error":format!("{e:#}")}));
            false
        }
    }
}

/// Reasons the active model should be replaced, given the active dataset.
pub fn retrain_reasons(home: &Path, summary: &Value) -> Result<Vec<String>> {
    let data = Dataset::load(home)?;
    let panel = Panel::build(&data, 1)?;
    let active = forecast::active_model(home)?;
    let mut reasons = Vec::new();
    if let Some(problem) = forecast::model_problem(home, active.as_ref(), &data, &panel)? {
        reasons.push(problem.to_string());
    }
    if let Some(a) = &active {
        let newer = panel
            .rows
            .iter()
            .filter(|r| r.input.session > a.fitted.trained_through)
            .count();
        if newer > STALE_AFTER_SESSIONS {
            reasons.push(format!(
                "{newer} sessions since training (limit {STALE_AFTER_SESSIONS})"
            ));
        }
    }
    for g in summary["groups"].as_array().into_iter().flatten() {
        let h = g["health"].as_str().unwrap_or_default();
        if g["horizon"] == 1 && matches!(h, "degraded" | "miscalibrated") {
            reasons.push(format!(
                "{} next-session forecasts are {h}",
                g["kind"].as_str().unwrap_or("")
            ));
        }
    }
    Ok(reasons)
}

pub fn run(home: &Path, options: &Options, now: DateTime<Utc>) -> Result<Value> {
    let today = now.date_naive();
    let mut steps = Vec::new();
    for &source in &options.sources {
        let start = if source == sentiment::Source::Gdelt {
            today - Days::new(options.gdelt_days.max(1))
        } else {
            today
        };
        step(
            &mut steps,
            &format!("fetch:{}", source.name()),
            sentiment::fetch(home, source, start, today, now).map(|r| json!(r)),
        );
    }
    let imported = step(
        &mut steps,
        "import",
        import::run(home, options.start, today)
            .map(|dir| json!(dir.file_name().map(|n| n.to_string_lossy().into_owned()))),
    );
    if !imported {
        // Without fresh prices, fall back to packaging the new sentiment with the last prices.
        step(
            &mut steps,
            "sentiment:package",
            import::repackage(home, now)
                .map(|dir| json!(dir.file_name().map(|n| n.to_string_lossy().into_owned()))),
        );
    }
    let mut summary = json!(null);
    if step(
        &mut steps,
        "evaluate",
        evaluate::run(home, now, None).map(|s| {
            summary = s.clone();
            json!({"health": s["health"]})
        }),
    ) {
        let reasons = retrain_reasons(home, &summary)
            .unwrap_or_else(|e| vec![format!("check failed: {e:#}")]);
        let retrain = match options.retrain {
            Retrain::Always => true,
            Retrain::Never => false,
            Retrain::Auto => !reasons.is_empty(),
        };
        steps.push(json!({"step":"retrain_decision","ok":true,"result":{"retrain":retrain,"reasons":reasons}}));
        if retrain {
            let trained = (|| -> Result<Value> {
                let data = Dataset::load(home)?;
                let unusable = {
                    let panel = Panel::build(&data, 1)?;
                    let active = forecast::active_model(home)?;
                    forecast::model_problem(home, active.as_ref(), &data, &panel)?.is_some()
                };
                let dir = train::run(
                    home,
                    &data,
                    &train::Options {
                        activate: false,
                        max_horizon: options.max_horizon,
                        ..Default::default()
                    },
                )?;
                let id = dir.file_name().unwrap().to_string_lossy().into_owned();
                let report: train::Report = crate::data::json(&dir.join("report.json"))?;
                let gain = report.primary_mae_improvement_vs_last_close_usd;
                // Promotion gate: the candidate must not lose to the previous close on its
                // own holdout, unless the current model cannot be used at all.
                let activate = gain >= 0.0 || unusable;
                if activate {
                    write_json(&home.join("models").join("current.json"), &id)?;
                }
                Ok(json!({"model":id,"activated":activate,
                    "holdout_mae_improvement_vs_last_close_usd":gain,
                    "reason": if gain >= 0.0 {"not worse than the previous close on the holdout"}
                              else if unusable {"activated despite losing to the previous close: the old model cannot be used"}
                              else {"kept the current model: the candidate lost to the previous close"}}))
            })();
            step(&mut steps, "train", trained);
        }
    }
    step(
        &mut steps,
        "forecast_path",
        forecast::predict_path(home, None, now).map(|v| {
            json!({"as_of": v["as_of"], "status": v["result"]["status"], "reason": v["result"]["reason"],
                   "horizons": v["result"]["path"].as_array().map(|p| p.len())})
        }),
    );
    // Sentiment sources are best effort; the core steps decide success.
    let ok = steps
        .iter()
        .filter(|s| !s["step"].as_str().unwrap_or_default().starts_with("fetch:"))
        .all(|s| s["ok"] == true);
    Ok(json!({"ok": ok, "finished_at": Utc::now(), "steps": steps}))
}
