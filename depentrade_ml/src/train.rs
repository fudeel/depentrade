use crate::{
    data::{Dataset, file_hash, publish, write_json},
    features::{Feature, Observation, Panel},
    model::{Family, Model, TrainingSystem},
};
use anyhow::{Result, ensure};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

const VALIDATION: usize = 378;
const HOLDOUT: usize = 504;
const BLOCK: usize = 63;
const PENALTIES: [f64; 6] = [0.001, 0.01, 0.1, 1., 10., 100.];
pub const TARGET: &str = "next_session_close_usd";
pub const MODEL_FILES: &[&str] = &[
    "model.json",
    "report.json",
    "holdout.csv",
    "supplier-effects.csv",
    "backtest.svg",
    "security-history.csv",
];

#[derive(Serialize, Deserialize)]
pub struct Metrics {
    pub sessions: usize,
    pub mae_usd: f64,
    pub rmse_usd: f64,
    pub mape_percent: f64,
}
#[derive(Default)]
struct Errors {
    n: usize,
    abs: f64,
    squared: f64,
    relative: f64,
}
impl Errors {
    fn add(&mut self, actual: f64, p: f64) -> Result<()> {
        ensure!(p.is_finite() && p > 0., "invalid predicted price {p}");
        let err = (p - actual).abs();
        self.n += 1;
        self.abs += err;
        self.squared += err * err;
        self.relative += err / actual;
        Ok(())
    }
    fn metrics(&self) -> Metrics {
        let n = self.n as f64;
        Metrics {
            sessions: self.n,
            mae_usd: self.abs / n,
            rmse_usd: (self.squared / n).sqrt(),
            mape_percent: 100. * self.relative / n,
        }
    }
}
#[derive(Serialize, Deserialize)]
pub struct Candidate {
    pub family: Family,
    pub penalty: f64,
    pub validation: Metrics,
}
struct Selection {
    candidate: Candidate,
    residuals: Vec<f64>,
}
fn select(family: Family, panel: &Panel, start: usize, end: usize) -> Result<Selection> {
    let mut scores: Vec<_> = PENALTIES
        .iter()
        .map(|_| (Errors::default(), Vec::new()))
        .collect();
    for i in (start..end).step_by(BLOCK) {
        let system = TrainingSystem::new(family, &panel.columns, &panel.rows[..i])?;
        for (&penalty, (errors, residuals)) in PENALTIES.iter().zip(&mut scores) {
            let m = system.fit(penalty)?;
            for r in &panel.rows[i..(i + BLOCK).min(end)] {
                let p = m.predict(&r.input);
                errors.add(r.actual, p)?;
                residuals.push(r.actual / p - 1.);
            }
        }
    }
    let best = scores
        .iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| a.0.abs.total_cmp(&b.0.abs))
        .unwrap()
        .0;
    let (errors, residuals) = scores.swap_remove(best);
    Ok(Selection {
        candidate: Candidate {
            family,
            penalty: PENALTIES[best],
            validation: errors.metrics(),
        },
        residuals,
    })
}
fn quantile(sorted: &[f64], q: f64) -> f64 {
    let idx = q * (sorted.len() - 1) as f64;
    let lo = idx.floor() as usize;
    sorted[lo] + (sorted[idx.ceil() as usize] - sorted[lo]) * (idx - lo as f64)
}
#[derive(Serialize, Deserialize)]
pub struct Fitted {
    pub recipe: String,
    pub snapshot: String,
    pub trained_through: NaiveDate,
    pub training_sessions: usize,
    pub features: Vec<Feature>,
    pub primary: Family,
    pub supplier_return: Model,
    pub supplier_price: Model,
    pub interval_relative_residuals: [f64; 2],
}
impl Fitted {
    pub fn primary_model(&self) -> &Model {
        if self.primary == Family::SupplierReturn {
            &self.supplier_return
        } else {
            &self.supplier_price
        }
    }
}
#[derive(Serialize, Deserialize)]
pub struct Report {
    pub target: String,
    pub snapshot: String,
    pub graph_reviewed: NaiveDate,
    pub first_training_session: NaiveDate,
    pub validation_start: NaiveDate,
    pub validation_end: NaiveDate,
    pub holdout_start: NaiveDate,
    pub holdout_end: NaiveDate,
    pub refit_every_sessions: usize,
    pub validation_candidates: Vec<Candidate>,
    pub selected: Family,
    pub supplier_return: Metrics,
    pub supplier_price: Metrics,
    pub last_close: Metrics,
    pub historical_drift: Metrics,
    pub nominal_interval_coverage: f64,
    pub observed_interval_coverage: f64,
    pub primary_mae_improvement_vs_last_close_usd: f64,
    pub paired_mae_improvement_95_interval_usd: [f64; 2],
}
#[derive(Serialize, Deserialize)]
pub(crate) struct ForecastRow {
    pub session: NaiveDate,
    previous_session: NaiveDate,
    fit_through: NaiveDate,
    pub actual_usd: f64,
    pub expected_usd: f64,
    pub supplier_only_usd: f64,
    supplier_return_usd: f64,
    pub previous_close_usd: f64,
    drift_usd: f64,
    low_80_usd: f64,
    high_80_usd: f64,
    available_listings: usize,
    same_session_asian_closes: usize,
}
// Paired daily absolute-error differences, with a five-session Newey-West variance.
// The interval measures sampling uncertainty on this fixed, retrospective supplier universe.
fn paired_interval(values: &[f64]) -> [f64; 2] {
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    let centered: Vec<_> = values.iter().map(|x| x - mean).collect();
    let mut long_run = centered.iter().map(|x| x * x).sum::<f64>() / n;
    for lag in 1..=5 {
        let cov = centered[lag..]
            .iter()
            .zip(&centered)
            .map(|(a, b)| a * b)
            .sum::<f64>()
            / n;
        long_run += 2. * (1. - lag as f64 / 6.) * cov;
    }
    let width = 1.96 * (long_run.max(0.) / n).sqrt();
    [mean - width, mean + width]
}
#[derive(Default)]
struct Influence {
    extra_error: f64,
    abs_change: f64,
}
#[derive(Serialize)]
struct Attribution {
    group: String,
    id: String,
    tier: usize,
    example_route_to_nvidia: Option<String>,
    additional_mae_if_neutralized_usd: f64,
    mean_absolute_price_effect_usd: f64,
}
fn attribution(
    book: &mut BTreeMap<(String, String, usize), Influence>,
    m: &Model,
    cols: &[Feature],
    row: &Observation,
    p: f64,
) {
    let mut grouped: BTreeMap<_, f64> = BTreeMap::new();
    let mut score = m.intercept;
    for (j, delta) in m.contributions(&row.input) {
        score += delta;
        let col = &cols[j];
        *grouped
            .entry(("company".to_string(), col.company_id.clone(), col.tier))
            .or_default() += delta;
        *grouped
            .entry(("tier".to_string(), col.tier.to_string(), col.tier))
            .or_default() += delta;
    }
    for (key, contribution) in grouped {
        let without = m.to_price(score - contribution, row.input.previous_close);
        let entry = book.entry(key).or_default();
        entry.extra_error += (without - row.actual).abs() - (p - row.actual).abs();
        entry.abs_change += (without - p).abs();
    }
}
pub fn run(home: &Path, data: &Dataset, panel: &Panel) -> Result<PathBuf> {
    let rows = &panel.rows;
    ensure!(
        rows.len() >= 504 + VALIDATION + HOLDOUT,
        "need at least {} eligible sessions for disjoint training, tuning and holdout",
        504 + VALIDATION + HOLDOUT
    );
    let test = rows.len() - HOLDOUT;
    let val = test - VALIDATION;
    let ret = select(Family::SupplierReturn, panel, val, test)?;
    let level = select(Family::SupplierPrice, panel, val, test)?;
    let winner = if ret.candidate.validation.mae_usd <= level.candidate.validation.mae_usd {
        &ret
    } else {
        &level
    };
    let selected = winner.candidate.family;
    let mut residuals = winner.residuals.clone();
    residuals.sort_by(f64::total_cmp);
    let band = [quantile(&residuals, 0.1), quantile(&residuals, 0.9)];
    let fit =
        |family, lambda, n| TrainingSystem::new(family, &panel.columns, &rows[..n])?.fit(lambda);
    let dir = home.join("models");
    fs::create_dir_all(&dir)?;
    let stage = tempfile::tempdir_in(&dir)?;
    let out = stage.path();
    fs::write(
        out.join("security-history.csv"),
        crate::data::SECURITY_HISTORY,
    )?;
    let mut predictions = csv::Writer::from_path(out.join("holdout.csv"))?;
    let mut influences = BTreeMap::new();
    let [mut ret_err, mut price_err, mut naive_err, mut drift_err] =
        std::array::from_fn(|_| Errors::default());
    let mut inside = 0usize;
    let mut paired_gains = Vec::with_capacity(HOLDOUT);
    for i in (test..rows.len()).step_by(BLOCK) {
        let rmodel = fit(Family::SupplierReturn, ret.candidate.penalty, i)?;
        let pmodel = fit(Family::SupplierPrice, level.candidate.penalty, i)?;
        let primary = if selected == Family::SupplierReturn {
            &rmodel
        } else {
            &pmodel
        };
        for row in &rows[i..(i + BLOCK).min(rows.len())] {
            let input = &row.input;
            let anchored = rmodel.predict(input);
            let absolute = pmodel.predict(input);
            let p = if selected == Family::SupplierReturn {
                anchored
            } else {
                absolute
            };
            let drift = input.previous_close * (1. + rmodel.intercept);
            ret_err.add(row.actual, anchored)?;
            price_err.add(row.actual, absolute)?;
            naive_err.add(row.actual, input.previous_close)?;
            drift_err.add(row.actual, drift)?;
            paired_gains.push((row.actual - input.previous_close).abs() - (row.actual - p).abs());
            let (low, high) = (p * (1. + band[0]), p * (1. + band[1]));
            inside += usize::from((low..=high).contains(&row.actual));
            attribution(&mut influences, primary, &panel.columns, row, p);
            predictions.serialize(ForecastRow {
                session: input.session,
                previous_session: input.previous_session,
                fit_through: rows[i - 1].input.session,
                actual_usd: row.actual,
                expected_usd: p,
                supplier_only_usd: absolute,
                supplier_return_usd: anchored,
                previous_close_usd: input.previous_close,
                drift_usd: drift,
                low_80_usd: low,
                high_80_usd: high,
                available_listings: input.fresh_listings,
                same_session_asian_closes: input.same_day_asia,
            })?;
        }
    }
    predictions.flush()?;
    drop(predictions);
    crate::chart::write(out)?;
    let mut impact = csv::Writer::from_path(out.join("supplier-effects.csv"))?;
    let routes = data.graph.example_routes();
    let mut effects: Vec<_> = influences
        .into_iter()
        .map(|((group, id, tier), v)| Attribution {
            example_route_to_nvidia: routes.get(&id).cloned(),
            group,
            id,
            tier,
            additional_mae_if_neutralized_usd: v.extra_error / HOLDOUT as f64,
            mean_absolute_price_effect_usd: v.abs_change / HOLDOUT as f64,
        })
        .collect();
    effects.sort_by(|a, b| {
        a.group.cmp(&b.group).then_with(|| {
            b.additional_mae_if_neutralized_usd
                .total_cmp(&a.additional_mae_if_neutralized_usd)
        })
    });
    for effect in effects {
        impact.serialize(effect)?;
    }
    impact.flush()?;
    drop(impact);
    let fitted = Fitted {
        recipe: "supplier-ridge-preopen-v1".into(),
        snapshot: data.manifest.snapshot.clone(),
        trained_through: rows.last().unwrap().input.session,
        training_sessions: rows.len(),
        features: panel.columns.clone(),
        primary: selected,
        supplier_return: fit(Family::SupplierReturn, ret.candidate.penalty, rows.len())?,
        supplier_price: fit(Family::SupplierPrice, level.candidate.penalty, rows.len())?,
        interval_relative_residuals: band,
    };
    let primary_err = if selected == Family::SupplierReturn {
        &ret_err
    } else {
        &price_err
    };
    let report = Report {
        target: TARGET.into(),
        snapshot: fitted.snapshot.clone(),
        graph_reviewed: data.graph.reviewed_on,
        first_training_session: rows[0].input.session,
        validation_start: rows[val].input.session,
        validation_end: rows[test - 1].input.session,
        holdout_start: rows[test].input.session,
        holdout_end: fitted.trained_through,
        refit_every_sessions: BLOCK,
        validation_candidates: vec![ret.candidate, level.candidate],
        selected,
        supplier_return: ret_err.metrics(),
        supplier_price: price_err.metrics(),
        last_close: naive_err.metrics(),
        historical_drift: drift_err.metrics(),
        nominal_interval_coverage: 0.8,
        observed_interval_coverage: inside as f64 / HOLDOUT as f64,
        primary_mae_improvement_vs_last_close_usd: (naive_err.abs - primary_err.abs)
            / HOLDOUT as f64,
        paired_mae_improvement_95_interval_usd: paired_interval(&paired_gains),
    };
    write_json(&out.join("model.json"), &fitted)?;
    write_json(&out.join("report.json"), &report)?;
    let version = file_hash(out, MODEL_FILES)?;
    publish(stage, &dir, &version)
}
