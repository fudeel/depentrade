use crate::{
    data::{Dataset, current, file_hash, json},
    features::Panel,
    train::{Fitted, MODEL_FILES, Report, TARGET},
};
use anyhow::{Context, Result, ensure};
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use chrono_tz::America::New_York;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::{ErrorKind, Write},
    path::Path,
};

pub fn unavailable(session: NaiveDate, reason: &str) -> Value {
    json!({"company_id":"nvidia","target":TARGET,"as_of":session,"result":{"status":"unavailable","reason":reason}})
}
pub fn archived(home: &Path, session: NaiveDate) -> Result<Option<Value>> {
    let path = home.join("forecasts").join(format!("{session}.json"));
    match fs::File::open(&path) {
        Ok(file) => Ok(Some(serde_json::from_reader(file)?)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| path.display().to_string()),
    }
}
fn archive(home: &Path, session: NaiveDate, value: Value) -> Result<Value> {
    let dir = home.join("forecasts");
    fs::create_dir_all(&dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
    serde_json::to_writer_pretty(&mut tmp, &value)?;
    tmp.write_all(b"\n")?;
    tmp.as_file().sync_all()?;
    match tmp.persist_noclobber(dir.join(format!("{session}.json"))) {
        Ok(_) => Ok(value),
        Err(e) if e.error.kind() == ErrorKind::AlreadyExists => {
            archived(home, session)?.context("missing concurrent forecast")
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
    if file_hash(&prior, &["universe.json"])?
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
pub fn predict(home: &Path, requested: Option<NaiveDate>, now: DateTime<Utc>) -> Result<Value> {
    if let Some(session) = requested {
        if let Some(value) = archived(home, session)? {
            return Ok(value);
        }
        if session != now.date_naive() {
            return Ok(unavailable(session, "no_issued_forecast"));
        }
        // Weekends and exchange holidays never get a forecast. Answer before loading
        // the dataset so clients can tell this apart from data that has not arrived yet.
        if !crate::calendar::is_session(session) {
            return Ok(unavailable(session, "no_trading_session"));
        }
    }
    let data = Dataset::load(home)?;
    let panel = Panel::build(&data)?;
    let input = &panel.next;
    let session = requested.unwrap_or(input.session);
    if let Some(value) = archived(home, session)? {
        return Ok(value);
    }
    let cutoff = session.and_hms_opt(9, 0, 0).unwrap().and_utc();
    let open = New_York
        .from_local_datetime(&session.and_hms_opt(9, 30, 0).unwrap())
        .single()
        .context("invalid market open")?
        .to_utc();
    if session != input.session
        || now < cutoff
        || data.manifest.through < session
        || data.manifest.retrieved_at < cutoff
    {
        return Ok(unavailable(session, "waiting_for_session_data"));
    }
    if now >= crate::calendar::closing_time(session) {
        return Ok(unavailable(session, "session_closed"));
    }
    if input.fresh_listings * 5 < panel.listed_suppliers * 4 {
        return Ok(unavailable(session, "insufficient_supplier_coverage"));
    }
    let dir = current(&home.join("models"))?;
    let version = file_hash(&dir, MODEL_FILES)?;
    ensure!(dir.ends_with(&version), "model bundle checksum mismatch");
    let m: Fitted = json(&dir.join("model.json"))?;
    let report: Report = json(&dir.join("report.json"))?;
    if m.trained_through > input.previous_session
        || m.features != panel.columns
        || fs::read(dir.join("security-history.csv"))? != crate::data::SECURITY_HISTORY
        || !compatible(home, &m, &data)?
    {
        return Ok(unavailable(session, "refit_required"));
    }
    let predicted = m.primary_model().predict(input);
    let direct = m.supplier_price.predict(input);
    let anchored = m.supplier_return.predict(input);
    ensure!(
        [predicted, direct, anchored]
            .iter()
            .all(|v| v.is_finite() && *v > 0.),
        "invalid forecast"
    );
    let [low, high] = m.interval_relative_residuals;
    let routes = data.graph.example_routes();
    let mut contributions = BTreeMap::<&str, f64>::new();
    let mut score = m.primary_model().intercept;
    for (j, delta) in m.primary_model().contributions(input) {
        *contributions
            .entry(&panel.columns[j].company_id)
            .or_default() += delta;
        score += delta;
    }
    let mut effects: Vec<_> = contributions
        .into_iter()
        .map(|(id, delta)| {
            (
                id,
                predicted
                    - m.primary_model()
                        .to_price(score - delta, input.previous_close),
            )
        })
        .collect();
    effects.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
    let drivers:Vec<_>=effects.iter().take(5).map(|(id,effect)|json!({"company_id":id,"price_effect_vs_training_mean_usd":effect,"example_route":routes.get(*id)})).collect();
    let payload = json!({
        "company_id":data.graph.root,"target":TARGET,"as_of":session,"cutoff_utc":cutoff,"issued_at":now,
        "issue_timing":if now<open {"before_us_open"} else {"during_us_session_using_preopen_inputs"},
        "result":{"status":"available","currency":"USD","session":session,"expected_close_usd":predicted,
            "supplier_only_estimate_usd":direct,"supplier_return_estimate_usd":anchored,
            "previous_session":input.previous_session,"previous_close_usd":input.previous_close,
            "empirical_interval_80_usd":[predicted*(1.+low),predicted*(1.+high)],
            "listed_suppliers_available":input.fresh_listings,"same_session_asian_closes":input.same_day_asia,
            "selected_model":m.primary,"model_version":version,"trained_through":m.trained_through,
            "training_snapshot":m.snapshot,"input_snapshot":data.manifest.snapshot,"graph_reviewed":data.graph.reviewed_on,
            "largest_supplier_effects":drivers,
            "holdout":{"supplier_return":report.supplier_return,"supplier_only":report.supplier_price,
                "previous_close":report.last_close,"interval_coverage":report.observed_interval_coverage}}
    });
    archive(home, session, payload)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_issuance_survives_retries_and_past_dates_never_fit_on_future_data() {
        let home = tempfile::tempdir().unwrap();
        let day = "2026-01-02".parse().unwrap();
        assert_eq!(
            archive(home.path(), day, json!({"price":4})).unwrap()["price"],
            4
        );
        assert_eq!(
            archive(home.path(), day, json!({"price":999})).unwrap()["price"],
            4
        );
        let now = "2026-02-01T10:00:00Z".parse().unwrap();
        assert_eq!(predict(home.path(), Some(day), now).unwrap()["price"], 4);
        let absent = predict(home.path(), Some("2026-01-05".parse().unwrap()), now).unwrap();
        assert_eq!(absent["result"]["reason"], "no_issued_forecast");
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
}
