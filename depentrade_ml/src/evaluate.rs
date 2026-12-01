//! Continuous evaluation.
//!
//! Three kinds of forecasts are scored against the actual close once it is in the active
//! dataset:
//! * `issued`: next-session forecasts archived in `forecasts/<session>.json`;
//! * `issued_path`: every horizon of the paths archived in `forecasts/paths/`;
//! * `replay`: the active, frozen model applied to every session after its training
//!   cutoff. No refitting happens, so these are out-of-sample even when no forecast was
//!   issued on those days.
//!
//! Outputs are derived and rebuilt on every run: `evaluation/scorecard.csv` and
//! `evaluation/summary.json`.
use crate::{
    data::{Dataset, write_json},
    features::Panel,
    forecast::{Active, active_model, load_model, path_archive_dir, session_archive_dir},
};
use anyhow::Result;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

/// Minimum scored forecasts before a health verdict.
pub const MIN_SCORED: usize = 20;
/// Size of the "recent" window in the summary.
pub const RECENT: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Scored {
    pub kind: String,
    pub issue_session: NaiveDate,
    pub horizon: usize,
    pub target_session: NaiveDate,
    pub model_version: String,
    pub expected_usd: f64,
    pub previous_close_usd: f64,
    pub low_80_usd: f64,
    pub high_80_usd: f64,
    pub actual_usd: Option<f64>,
    pub abs_error_usd: Option<f64>,
    pub last_close_abs_error_usd: Option<f64>,
    pub inside_80: Option<bool>,
}

impl Scored {
    fn resolve(&mut self, closes: &BTreeMap<NaiveDate, f64>) {
        if let Some(&actual) = closes.get(&self.target_session) {
            self.actual_usd = Some(actual);
            self.abs_error_usd = Some((self.expected_usd - actual).abs());
            self.last_close_abs_error_usd = Some((self.previous_close_usd - actual).abs());
            self.inside_80 = Some((self.low_80_usd..=self.high_80_usd).contains(&actual));
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Window {
    pub sessions: usize,
    pub mae_usd: f64,
    pub last_close_mae_usd: f64,
    pub mae_ratio: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct GroupSummary {
    pub kind: String,
    pub horizon: usize,
    pub scored: usize,
    pub pending: usize,
    pub all: Option<Window>,
    pub recent: Option<Window>,
    pub win_rate_vs_last_close: Option<f64>,
    pub interval_coverage: Option<f64>,
    pub health: &'static str,
}

fn window(rows: &[&Scored]) -> Option<Window> {
    if rows.is_empty() {
        return None;
    }
    let n = rows.len() as f64;
    let mae = rows.iter().filter_map(|r| r.abs_error_usd).sum::<f64>() / n;
    let naive = rows
        .iter()
        .filter_map(|r| r.last_close_abs_error_usd)
        .sum::<f64>()
        / n;
    Some(Window {
        sessions: rows.len(),
        mae_usd: mae,
        last_close_mae_usd: naive,
        mae_ratio: if naive > 0.0 { mae / naive } else { f64::NAN },
    })
}

/// Health rules, applied to all scored forecasts of one kind and horizon:
/// fewer than 20 → `insufficient_data`; 80% interval coverage below 60% → `miscalibrated`;
/// error more than 10% above the previous-close baseline → `degraded`; above it → `watch`;
/// otherwise `ok`.
pub fn health(scored: usize, ratio: f64, coverage: f64) -> &'static str {
    if scored < MIN_SCORED {
        "insufficient_data"
    } else if coverage < 0.6 {
        "miscalibrated"
    } else if ratio > 1.10 {
        "degraded"
    } else if ratio > 1.0 {
        "watch"
    } else {
        "ok"
    }
}
fn severity(h: &str) -> u8 {
    match h {
        "degraded" => 4,
        "miscalibrated" => 3,
        "watch" => 2,
        "ok" => 1,
        _ => 0,
    }
}

pub fn summarize(rows: &[Scored]) -> (Vec<GroupSummary>, &'static str) {
    let mut groups: BTreeMap<(String, usize), Vec<&Scored>> = BTreeMap::new();
    for r in rows {
        groups
            .entry((r.kind.clone(), r.horizon))
            .or_default()
            .push(r);
    }
    let mut out = Vec::new();
    for ((kind, horizon), mut members) in groups {
        members.sort_by_key(|r| (r.target_session, r.issue_session));
        let done: Vec<&Scored> = members
            .iter()
            .copied()
            .filter(|r| r.actual_usd.is_some())
            .collect();
        let all = window(&done);
        let recent = window(&done[done.len().saturating_sub(RECENT)..]);
        let n = done.len() as f64;
        let wins = done
            .iter()
            .filter(|r| r.abs_error_usd < r.last_close_abs_error_usd)
            .count() as f64;
        let decided = done
            .iter()
            .filter(|r| r.abs_error_usd != r.last_close_abs_error_usd)
            .count() as f64;
        let inside = done.iter().filter(|r| r.inside_80 == Some(true)).count() as f64;
        let coverage = (!done.is_empty()).then(|| inside / n);
        out.push(GroupSummary {
            health: health(
                done.len(),
                all.as_ref().map_or(f64::NAN, |w| w.mae_ratio),
                coverage.unwrap_or(1.0),
            ),
            kind,
            horizon,
            scored: done.len(),
            pending: members.len() - done.len(),
            all,
            recent,
            win_rate_vs_last_close: (decided > 0.0).then(|| wins / decided),
            interval_coverage: coverage,
        });
    }
    let overall = out
        .iter()
        .map(|g| g.health)
        .max_by_key(|h| severity(h))
        .unwrap_or("insufficient_data");
    (out, overall)
}

fn archives(dir: &Path) -> Result<Vec<PathBuf>> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        other => other?,
    };
    let mut files = Vec::new();
    for entry in entries {
        let path = entry?.path();
        if path.extension().is_some_and(|e| e == "json") && path.is_file() {
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}

fn date(v: &Value) -> Option<NaiveDate> {
    v.as_str()?.parse().ok()
}
fn num(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

fn issued(home: &Path) -> Result<Vec<Scored>> {
    let mut rows = Vec::new();
    for file in archives(&session_archive_dir(home))? {
        let v: Value = serde_json::from_slice(&fs::read(&file)?)?;
        let r = &v["result"];
        if r["status"] != "available" {
            continue;
        }
        let (Some(issue), Some(target), Some(expected), Some(prev)) = (
            date(&v["as_of"]),
            date(&r["session"]),
            num(&r["expected_close_usd"]),
            num(&r["previous_close_usd"]),
        ) else {
            continue;
        };
        let band = &r["empirical_interval_80_usd"];
        rows.push(Scored {
            kind: "issued".into(),
            issue_session: issue,
            horizon: 1,
            target_session: target,
            model_version: r["model_version"].as_str().unwrap_or_default().into(),
            expected_usd: expected,
            previous_close_usd: prev,
            low_80_usd: num(&band[0]).unwrap_or(expected),
            high_80_usd: num(&band[1]).unwrap_or(expected),
            actual_usd: None,
            abs_error_usd: None,
            last_close_abs_error_usd: None,
            inside_80: None,
        });
    }
    for file in archives(&path_archive_dir(home))? {
        let v: Value = serde_json::from_slice(&fs::read(&file)?)?;
        let r = &v["result"];
        let (Some(issue), Some(prev)) = (date(&v["as_of"]), num(&r["previous_close_usd"])) else {
            continue;
        };
        for e in r["path"].as_array().into_iter().flatten() {
            let (Some(h), Some(target), Some(expected)) = (
                e["horizon"].as_u64(),
                date(&e["session"]),
                num(&e["expected_close_usd"]),
            ) else {
                continue;
            };
            let band = &e["empirical_interval_80_usd"];
            rows.push(Scored {
                kind: "issued_path".into(),
                issue_session: issue,
                horizon: h as usize,
                target_session: target,
                model_version: r["model_version"].as_str().unwrap_or_default().into(),
                expected_usd: expected,
                previous_close_usd: prev,
                low_80_usd: num(&band[0]).unwrap_or(expected),
                high_80_usd: num(&band[1]).unwrap_or(expected),
                actual_usd: None,
                abs_error_usd: None,
                last_close_abs_error_usd: None,
                inside_80: None,
            });
        }
    }
    Ok(rows)
}

/// A model (the active one by default), frozen, on every session after its training cutoff.
fn replay(home: &Path, data: &Dataset, model: Option<&str>) -> Result<(Vec<Scored>, Value)> {
    let active: Option<Active> = match model {
        Some(id) => {
            anyhow::ensure!(
                id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()),
                "invalid model id"
            );
            load_model(&home.join("models").join(id))?
        }
        None => active_model(home)?,
    };
    let Some(active) = active else {
        return Ok((Vec::new(), json!(null)));
    };
    let m = &active.fitted;
    let panel = Panel::build(data, m.max_horizon())?;
    if m.features != panel.columns {
        return Ok((
            Vec::new(),
            json!({"version":active.version,"note":"feature layout differs from the dataset"}),
        ));
    }
    let mut rows = Vec::new();
    for obs in panel
        .rows
        .iter()
        .filter(|r| r.input.session > m.trained_through)
    {
        for hm in &m.horizons {
            let p = hm.model.predict(&obs.input);
            let [lo, hi] = hm.interval_relative_residuals;
            let Some((target, _)) = obs.label(hm.horizon) else {
                continue;
            };
            rows.push(Scored {
                kind: "replay".into(),
                issue_session: obs.input.session,
                horizon: hm.horizon,
                target_session: target,
                model_version: active.version.clone(),
                expected_usd: p,
                previous_close_usd: obs.input.previous_close,
                low_80_usd: p * (1. + lo),
                high_80_usd: p * (1. + hi),
                actual_usd: None,
                abs_error_usd: None,
                last_close_abs_error_usd: None,
                inside_80: None,
            });
        }
    }
    let info = json!({"version":active.version,"trained_through":m.trained_through,
        "max_horizon":m.max_horizon(),"snapshot":m.snapshot});
    Ok((rows, info))
}

pub fn run(home: &Path, now: DateTime<Utc>, model: Option<&str>) -> Result<Value> {
    let data = Dataset::load(home)?;
    let closes: BTreeMap<NaiveDate, f64> = data.bars[&data.graph.root]
        .iter()
        .map(|b| (b.date, b.close))
        .collect();
    let mut rows = issued(home)?;
    let (replayed, model) = replay(home, &data, model)?;
    rows.extend(replayed);
    for r in &mut rows {
        r.resolve(&closes);
    }
    rows.sort_by(|a, b| {
        (&a.kind, a.horizon, a.issue_session).cmp(&(&b.kind, b.horizon, b.issue_session))
    });
    let (groups, overall) = summarize(&rows);
    let dir = home.join("evaluation");
    fs::create_dir_all(&dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
    {
        let mut w = csv::Writer::from_writer(&mut tmp);
        for r in &rows {
            w.serialize(r)?;
        }
        w.flush()?;
    }
    tmp.persist(dir.join("scorecard.csv"))?;
    let summary = json!({
        "generated_at": now,
        "dataset": data.manifest.snapshot,
        "data_through": closes.keys().last(),
        "active_model": model,
        "health": overall,
        "rules": "Per kind and horizon: <20 scored = insufficient_data; 80% interval coverage <60% = miscalibrated; MAE >110% of the previous-close MAE = degraded; >100% = watch; else ok.",
        "groups": groups,
    });
    write_json(&dir.join("summary.json"), &summary)?;
    Ok(summary)
}

/// Summary and the most recent scored rows, for the console.
pub fn read(home: &Path, limit: usize) -> Result<Value> {
    let dir = home.join("evaluation");
    if !dir.join("summary.json").is_file() {
        return Ok(json!({"summary": null, "rows": []}));
    }
    let summary: Value = crate::data::json(&dir.join("summary.json"))?;
    let mut rows: Vec<Scored> = csv::Reader::from_path(dir.join("scorecard.csv"))?
        .deserialize()
        .collect::<Result<_, _>>()?;
    rows.sort_by(|a, b| {
        b.target_session
            .cmp(&a.target_session)
            .then(a.horizon.cmp(&b.horizon))
    });
    rows.truncate(limit);
    Ok(json!({"summary": summary, "rows": rows}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(kind: &str, i: usize, expected: f64, actual: f64) -> Scored {
        let d = "2026-01-02".parse::<NaiveDate>().unwrap() + chrono::Days::new(i as u64);
        let mut r = Scored {
            kind: kind.into(),
            issue_session: d,
            horizon: 1,
            target_session: d,
            model_version: "m".into(),
            expected_usd: expected,
            previous_close_usd: 100.,
            low_80_usd: expected - 2.,
            high_80_usd: expected + 2.,
            actual_usd: None,
            abs_error_usd: None,
            last_close_abs_error_usd: None,
            inside_80: None,
        };
        r.resolve(&BTreeMap::from([(d, actual)]));
        r
    }
    #[test]
    fn health_reflects_the_previous_close_baseline_and_coverage() {
        let good: Vec<_> = (0..30).map(|i| row("replay", i, 101., 101.5)).collect();
        let (g, overall) = summarize(&good);
        assert_eq!((g[0].health, overall), ("ok", "ok"));
        assert_eq!(g[0].win_rate_vs_last_close, Some(1.0));
        let bad: Vec<_> = (0..30).map(|i| row("replay", i, 106., 101.)).collect();
        assert_eq!(summarize(&bad).0[0].health, "miscalibrated");
        let few: Vec<_> = (0..5).map(|i| row("issued", i, 106., 101.)).collect();
        assert_eq!(summarize(&few).0[0].health, "insufficient_data");
        let mut pending = row("issued", 0, 100., 100.);
        pending.target_session = "2030-01-01".parse().unwrap();
        pending.actual_usd = None;
        pending.abs_error_usd = None;
        assert_eq!(summarize(&[pending]).0[0].pending, 1);
    }
    #[test]
    fn worse_than_the_previous_close_is_degraded() {
        // Errors of 1.5 vs a baseline error of 1.0, with the actual inside the band.
        let rows: Vec<_> = (0..25).map(|i| row("replay", i, 102.5, 101.)).collect();
        assert_eq!(summarize(&rows).0[0].health, "degraded");
    }
}
