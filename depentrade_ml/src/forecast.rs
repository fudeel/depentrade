use crate::{
    calendar::{closing_time, is_session, next_session},
    data::{Dataset, current, file_hash, json},
    features::{Builder, Panel, cutoff},
    train::{Fitted, MODEL_FILES, PATH_TARGET, RECIPE, Report, TARGET},
};
use anyhow::{Context, Result, ensure};
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use chrono_tz::America::New_York;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

/// The examined company's id from the workspace universe ("nvidia" when absent).
pub fn root_id(home: &Path) -> String {
    #[derive(Deserialize)]
    struct Root {
        root: String,
    }
    json::<Root>(&home.join("universe.json"))
        .map(|r| r.root)
        .unwrap_or_else(|_| "nvidia".into())
}

pub fn unavailable(root: &str, target: &str, session: NaiveDate, reason: &str) -> Value {
    json!({"company_id":root,"target":target,"as_of":session,"result":{"status":"unavailable","reason":reason}})
}

fn read_archive(path: &Path) -> Result<Option<Value>> {
    match fs::File::open(path) {
        Ok(file) => Ok(Some(serde_json::from_reader(file)?)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| path.display().to_string()),
    }
}
pub fn session_archive_dir(home: &Path) -> PathBuf {
    home.join("forecasts")
}
pub fn path_archive_dir(home: &Path) -> PathBuf {
    home.join("forecasts").join("paths")
}
pub fn archived(home: &Path, session: NaiveDate) -> Result<Option<Value>> {
    read_archive(&session_archive_dir(home).join(format!("{session}.json")))
}
pub fn archived_path(home: &Path, session: NaiveDate) -> Result<Option<Value>> {
    read_archive(&path_archive_dir(home).join(format!("{session}.json")))
}
/// Writes once. A second issuance for the same session returns the first one.
fn archive(dir: &Path, session: NaiveDate, value: Value) -> Result<Value> {
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(&mut tmp, &value)?;
    tmp.write_all(b"\n")?;
    tmp.as_file().sync_all()?;
    let path = dir.join(format!("{session}.json"));
    match tmp.persist_noclobber(&path) {
        Ok(_) => Ok(value),
        Err(e) if e.error.kind() == ErrorKind::AlreadyExists => {
            read_archive(&path)?.context("missing concurrent forecast")
        }
        Err(e) => Err(e.into()),
    }
}

fn compatible(home: &Path, m: &Fitted, data: &Dataset) -> Result<bool> {
    if m.snapshot == data.manifest.snapshot {
        return Ok(true);
    }
    let dirname = home.join("data");
    let prior = dirname.join(&m.snapshot);
    if !prior.is_dir()
        || file_hash(&prior, &["universe.json"])?
            != file_hash(&dirname.join(&data.manifest.snapshot), &["universe.json"])?
    {
        return Ok(false);
    }
    let original = Dataset::from_dir(&prior)?;
    // A vendor rebase changes the units of the level model. Verify overlap on a known
    // pre-training close for every listed security before using a newer data vintage.
    for (id, old) in &original.bars {
        let Some(reference) = old.iter().rev().find(|r| r.date <= m.trained_through) else {
            continue;
        };
        let Some(new) = data.bars.get(id) else {
            return Ok(false);
        };
        let Ok(i) = new.binary_search_by_key(&reference.date, |b| b.date) else {
            return Ok(false);
        };
        if (new[i].close / reference.close - 1.).abs() > 1e-6 {
            return Ok(false);
        }
    }
    Ok(true)
}

pub struct Active {
    pub dir: PathBuf,
    pub version: String,
    pub fitted: Fitted,
    pub report: Report,
}

/// The active model bundle, or `None` when there is none or it predates this recipe.
pub fn active_model(home: &Path) -> Result<Option<Active>> {
    let models = home.join("models");
    if !models.join("current.json").is_file() {
        return Ok(None);
    }
    load_model(&current(&models)?)
}

/// A verified model bundle, or `None` when it predates this recipe.
pub fn load_model(dir: &Path) -> Result<Option<Active>> {
    let dir = dir.to_path_buf();
    #[derive(Deserialize)]
    struct Head {
        recipe: Option<String>,
    }
    let head: Head = json(&dir.join("model.json"))?;
    if head.recipe.as_deref() != Some(RECIPE) {
        return Ok(None);
    }
    let version = file_hash(&dir, MODEL_FILES)?;
    ensure!(dir.ends_with(&version), "model bundle checksum mismatch");
    Ok(Some(Active {
        fitted: json(&dir.join("model.json"))?,
        report: json(&dir.join("report.json"))?,
        dir,
        version,
    }))
}

/// Why the active model cannot score `panel.next`, if it cannot.
pub fn model_problem(
    home: &Path,
    active: Option<&Active>,
    data: &Dataset,
    panel: &Panel,
) -> Result<Option<&'static str>> {
    let Some(a) = active else {
        return Ok(Some("no_compatible_model"));
    };
    let m = &a.fitted;
    if m.trained_through > panel.next.previous_session {
        return Ok(Some("model_newer_than_inputs"));
    }
    if m.features != panel.columns {
        return Ok(Some("feature_layout_changed"));
    }
    if fs::read(a.dir.join("security-history.csv"))? != crate::data::SECURITY_HISTORY {
        return Ok(Some("security_history_changed"));
    }
    if !compatible(home, m, data)? {
        return Ok(Some("price_basis_changed"));
    }
    Ok(None)
}

/// The `n`-th session counting `first` as 1.
pub fn nth_session(first: NaiveDate, n: usize) -> NaiveDate {
    (1..n).fold(first, |d, _| next_session(d))
}

fn issue(
    data: &Dataset,
    panel: &Panel,
    active: &Active,
    session: NaiveDate,
    now: DateTime<Utc>,
) -> Result<(Value, Value)> {
    let m = &active.fitted;
    let report = &active.report;
    let input = &panel.next;
    let predicted = m.primary_model().predict(input);
    let direct = m.supplier_price.predict(input);
    let anchored = m.supplier_return.predict(input);
    ensure!(
        [predicted, direct, anchored]
            .iter()
            .all(|v| v.is_finite() && *v > 0.),
        "invalid forecast"
    );
    let cut = cutoff(session);
    let open = New_York
        .from_local_datetime(&session.and_hms_opt(9, 30, 0).unwrap())
        .single()
        .context("invalid market open")?
        .to_utc();
    let timing = if now < open {
        "before_us_open"
    } else {
        "during_us_session_using_preopen_inputs"
    };
    // Effect of each supplier: the forecast minus the forecast with that supplier's data
    // removed (its own signals at training means, graph aggregates recomputed without it).
    let builder = Builder::new(data)?;
    let routes = data.graph.example_routes();
    let mut effects: Vec<(&str, f64)> = builder
        .supplier_ids()
        .into_iter()
        .map(|id| {
            let without = builder.input(input.index, input.session, &BTreeSet::from([id]));
            (id, predicted - m.primary_model().predict(&without))
        })
        .collect();
    effects.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
    let drivers: Vec<_> = effects
        .iter()
        .take(5)
        .map(|(id, effect)| json!({"company_id":id,"price_effect_vs_training_mean_usd":effect,"example_route":routes.get(*id)}))
        .collect();
    let [low, high] = m.interval_relative_residuals;
    let root = &data.graph.root;
    let compat = json!({
        "company_id":root,"target":TARGET,"as_of":session,"cutoff_utc":cut,"issued_at":now,
        "issue_timing":timing,
        "result":{"status":"available","currency":"USD","session":session,"expected_close_usd":predicted,
            "supplier_only_estimate_usd":direct,"supplier_return_estimate_usd":anchored,
            "previous_session":input.previous_session,"previous_close_usd":input.previous_close,
            "empirical_interval_80_usd":[predicted*(1.+low),predicted*(1.+high)],
            "listed_suppliers_available":input.fresh_listings,"same_session_asian_closes":input.same_day_asia,
            "selected_model":m.primary,"model_version":active.version,"model_recipe":RECIPE,
            "trained_through":m.trained_through,
            "training_snapshot":m.snapshot,"input_snapshot":data.manifest.snapshot,"graph_reviewed":data.graph.reviewed_on,
            "largest_supplier_effects":drivers,
            "holdout":{"supplier_return":report.supplier_return,"supplier_only":report.supplier_price,
                "previous_close":report.last_close,"interval_coverage":report.observed_interval_coverage}}
    });
    let mut path = Vec::new();
    for hm in &m.horizons {
        let price = hm.model.predict(input);
        ensure!(
            price.is_finite() && price > 0.,
            "invalid forecast for horizon {}",
            hm.horizon
        );
        let [lo, hi] = hm.interval_relative_residuals;
        path.push(json!({
            "horizon":hm.horizon,"session":nth_session(session, hm.horizon),
            "expected_close_usd":price,"expected_return":price/input.previous_close-1.,
            "empirical_interval_80_usd":[price*(1.+lo),price*(1.+hi)],
            "feature_set":hm.selected.feature_set,"uses_sentiment":hm.selected.uses_sentiment,
            "shrink":hm.selected.shrink,"holdout":hm.holdout,
        }));
    }
    let path = json!({
        "company_id":root,"target":PATH_TARGET,"as_of":session,"cutoff_utc":cut,"issued_at":now,
        "issue_timing":timing,
        "result":{"status":"available","currency":"USD",
            "previous_session":input.previous_session,"previous_close_usd":input.previous_close,
            "model_version":active.version,"model_recipe":RECIPE,"trained_through":m.trained_through,
            "training_snapshot":m.snapshot,"input_snapshot":data.manifest.snapshot,
            "graph_reviewed":data.graph.reviewed_on,
            "listed_suppliers_available":input.fresh_listings,"same_session_asian_closes":input.same_day_asia,
            "sentiment_items":{"suppliers":input.supplier_sentiment_items,"root":input.root_sentiment_items},
            "path":path,"largest_supplier_effects":drivers}
    });
    Ok((compat, path))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Want {
    Session,
    Path,
}

/// Issues (or replays) the next-session forecast. The response contract is unchanged
/// from v1 because the Next.js app parses it strictly.
pub fn predict(home: &Path, requested: Option<NaiveDate>, now: DateTime<Utc>) -> Result<Value> {
    serve(home, requested, now, Want::Session)
}

/// Issues (or replays) the forecast path: one close per horizon, all from the same cutoff.
pub fn predict_path(
    home: &Path,
    requested: Option<NaiveDate>,
    now: DateTime<Utc>,
) -> Result<Value> {
    serve(home, requested, now, Want::Path)
}

/// The path entry for `target`, when the path covers it.
pub fn path_entry(path: &Value, target: NaiveDate) -> Option<&Value> {
    path["result"]["path"]
        .as_array()?
        .iter()
        .find(|e| e["session"].as_str() == Some(&target.to_string()))
}

fn serve(
    home: &Path,
    requested: Option<NaiveDate>,
    now: DateTime<Utc>,
    want: Want,
) -> Result<Value> {
    let root = root_id(home);
    let target = if want == Want::Session {
        TARGET
    } else {
        PATH_TARGET
    };
    let replay = |s| {
        if want == Want::Session {
            archived(home, s)
        } else {
            archived_path(home, s)
        }
    };
    if let Some(session) = requested {
        if let Some(value) = replay(session)? {
            return Ok(value);
        }
        if session != now.date_naive() {
            return Ok(unavailable(&root, target, session, "no_issued_forecast"));
        }
        // Weekends and exchange holidays never get a forecast. Answer before loading
        // the dataset so clients can tell this apart from data that has not arrived yet.
        if !is_session(session) {
            return Ok(unavailable(&root, target, session, "no_trading_session"));
        }
    }
    let data = Dataset::load(home)?;
    let panel = Panel::build(&data, 1)?;
    let input = &panel.next;
    let session = requested.unwrap_or(input.session);
    if let Some(value) = replay(session)? {
        return Ok(value);
    }
    let cut = cutoff(session);
    if session != input.session
        || now < cut
        || data.manifest.through < session
        || data.manifest.retrieved_at < cut
    {
        return Ok(unavailable(
            &root,
            target,
            session,
            "waiting_for_session_data",
        ));
    }
    if now >= closing_time(session) {
        return Ok(unavailable(&root, target, session, "session_closed"));
    }
    if input.fresh_listings * 5 < panel.listed_suppliers * 4 {
        return Ok(unavailable(
            &root,
            target,
            session,
            "insufficient_supplier_coverage",
        ));
    }
    let active = active_model(home)?;
    if model_problem(home, active.as_ref(), &data, &panel)?.is_some() {
        return Ok(unavailable(&root, target, session, "refit_required"));
    }
    let active = active.expect("checked above");
    let (compat, path) = issue(&data, &panel, &active, session, now)?;
    let path = archive(&path_archive_dir(home), session, path)?;
    let compat = archive(&session_archive_dir(home), session, compat)?;
    Ok(if want == Want::Session { compat } else { path })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_issuance_survives_retries_and_past_dates_never_fit_on_future_data() {
        let home = tempfile::tempdir().unwrap();
        let day = "2026-01-02".parse().unwrap();
        let dir = session_archive_dir(home.path());
        assert_eq!(archive(&dir, day, json!({"price":4})).unwrap()["price"], 4);
        assert_eq!(
            archive(&dir, day, json!({"price":999})).unwrap()["price"],
            4
        );
        let now = "2026-02-01T10:00:00Z".parse().unwrap();
        assert_eq!(predict(home.path(), Some(day), now).unwrap()["price"], 4);
        let absent = predict(home.path(), Some("2026-01-05".parse().unwrap()), now).unwrap();
        assert_eq!(absent["result"]["reason"], "no_issued_forecast");
        // Paths have their own archive.
        let path = predict_path(home.path(), Some(day), now).unwrap();
        assert_eq!(path["result"]["reason"], "no_issued_forecast");
        assert_eq!(path["target"], PATH_TARGET);
        archive(
            &path_archive_dir(home.path()),
            day,
            json!({"result":{"path":[{"session":"2026-01-05","x":1}]}}),
        )
        .unwrap();
        let path = predict_path(home.path(), Some(day), now).unwrap();
        assert_eq!(
            path_entry(&path, "2026-01-05".parse().unwrap()).unwrap()["x"],
            1
        );
    }
    #[test]
    fn todays_weekend_or_holiday_is_not_a_session_and_needs_no_dataset() {
        let home = tempfile::tempdir().unwrap();
        for (day, now) in [
            ("2026-11-28", "2026-11-28T12:00:00Z"), // Saturday
            ("2026-11-26", "2026-11-26T12:00:00Z"), // Thanksgiving
        ] {
            let session: NaiveDate = day.parse().unwrap();
            let value = predict(home.path(), Some(session), now.parse().unwrap()).unwrap();
            assert_eq!(value["result"]["reason"], "no_trading_session");
            assert_eq!(value["as_of"], day);
        }
    }
    #[test]
    fn nth_session_skips_weekends_and_holidays() {
        let d = |s: &str| s.parse::<NaiveDate>().unwrap();
        assert_eq!(nth_session(d("2026-11-25"), 1), d("2026-11-25"));
        assert_eq!(nth_session(d("2026-11-25"), 2), d("2026-11-27"));
        assert_eq!(nth_session(d("2026-11-25"), 3), d("2026-11-30"));
    }
}
