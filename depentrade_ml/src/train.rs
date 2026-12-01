//! Training and walk-forward backtest.
//!
//! For every horizon h (1 = the next session's close, h = the close h sessions after the
//! previous close) the trainer:
//! 1. searches feature set × recency half-life × ridge penalty × shrink on a validation
//!    block of 378 sessions, refitting every 63 sessions on purged history;
//! 2. locks that choice and scores the last 504 sessions the same way (the holdout), next
//!    to the previous-close baseline, a historical-drift baseline, a replica of the v1
//!    model and the best configuration without sentiment;
//! 3. fits the final model on every resolved session.
//!
//! "Purged" means a training row is used only after its label session has closed, so a
//! 5-session label never leaks into a refit made before that label was known.
use crate::{
    data::{Dataset, file_hash, publish_with, write_json},
    features::{Builder, Feature, Group, Observation, Panel},
    model::{Design, Family, Model, to_price},
};
use anyhow::{Result, ensure};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

const VALIDATION: usize = 378;
/// Selection uses every walk-forward session from this row up to the holdout. The v1
/// replica keeps v1's protocol (only the last `VALIDATION` sessions).
const FIRST_VALIDATION_ROW: usize = 504;
/// Default number of most recent sessions held out for reporting.
pub const DEFAULT_HOLDOUT: usize = 504;
const BLOCK: usize = 63;
const PENALTIES: [f64; 6] = [0.001, 0.01, 0.1, 1., 10., 100.];
const HALF_LIVES: [Option<f64>; 3] = [None, Some(756.), Some(252.)];
const SHRINKS: [f64; 5] = [0., 0.25, 0.5, 0.75, 1.];
/// Validation sessions with sentiment needed before sentiment feature sets compete.
pub const MIN_SENTIMENT_SESSIONS: usize = 126;
pub const DEFAULT_MAX_HORIZON: usize = 10;
pub const TARGET: &str = "next_session_close_usd";
pub const PATH_TARGET: &str = "session_close_path_usd";
pub const RECIPE: &str = "supplier-graph-sentiment-v2";
pub const MODEL_FILES: &[&str] = &[
    "model.json",
    "report.json",
    "holdout.csv",
    "horizons.csv",
    "supplier-effects.csv",
    "backtest.svg",
    "security-history.csv",
];

pub struct FeatureSet {
    pub name: &'static str,
    pub groups: &'static [Group],
}
impl FeatureSet {
    fn uses(&self, g: Group) -> bool {
        self.groups.contains(&g)
    }
    pub fn uses_sentiment(&self) -> bool {
        self.uses(Group::SupplierSentiment) || self.uses(Group::RootSentiment)
    }
}
use Group::*;
pub const RETURN_SETS: &[FeatureSet] = &[
    FeatureSet {
        name: "v1",
        groups: &[Supplier, Private],
    },
    FeatureSet {
        name: "graph",
        groups: &[Graph, Private],
    },
    FeatureSet {
        name: "graph_root",
        groups: &[Graph, Private, Root],
    },
    FeatureSet {
        name: "full",
        groups: &[Supplier, Private, Graph, Root],
    },
    FeatureSet {
        name: "graph+supplier_sentiment",
        groups: &[Graph, Private, SupplierSentiment],
    },
    FeatureSet {
        name: "graph_root+sentiment",
        groups: &[Graph, Private, Root, SupplierSentiment, RootSentiment],
    },
    FeatureSet {
        name: "full+supplier_sentiment",
        groups: &[Supplier, Private, Graph, Root, SupplierSentiment],
    },
    FeatureSet {
        name: "full+sentiment",
        groups: &[
            Supplier,
            Private,
            Graph,
            Root,
            SupplierSentiment,
            RootSentiment,
        ],
    },
];
const LEVEL_SET: FeatureSet = FeatureSet {
    name: "v1_level",
    groups: &[SupplierLevel, Supplier, Private],
};

#[derive(Serialize, Deserialize, Clone, Debug)]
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
        let n = self.n.max(1) as f64;
        Metrics {
            sessions: self.n,
            mae_usd: self.abs / n,
            rmse_usd: (self.squared / n).sqrt(),
            mape_percent: 100. * self.relative / n,
        }
    }
}

/// The configuration chosen on the validation block for one horizon.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Selected {
    pub feature_set: String,
    pub uses_sentiment: bool,
    /// Whether the model keeps its historical mean return (drift) or predicts only the
    /// deviation explained by the features.
    #[serde(default = "yes")]
    pub drift: bool,
    pub half_life_sessions: Option<f64>,
    pub penalty: f64,
    pub shrink: f64,
    pub validation_mae_usd: f64,
    pub validation_last_close_mae_usd: f64,
    /// Newey–West 95% interval of the validation gain over the previous close, in
    /// absolute error relative to the previous close (positive = better than naive).
    #[serde(default)]
    pub validation_relative_gain_95: [f64; 2],
    /// True when that gain was not significant and the horizon falls back to the
    /// previous close (shrink 0).
    #[serde(default)]
    pub fallback_to_last_close: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct HorizonSummary {
    pub sessions: usize,
    pub mae_usd: f64,
    pub last_close_mae_usd: f64,
    /// Share of non-tied sessions closer than the previous close (None if all tied).
    pub win_rate_vs_last_close: Option<f64>,
    pub interval_coverage: f64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct HorizonModel {
    pub horizon: usize,
    pub model: Model,
    pub interval_relative_residuals: [f64; 2],
    pub selected: Selected,
    pub holdout: HorizonSummary,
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
    pub horizons: Vec<HorizonModel>,
}
impl Fitted {
    pub fn primary_model(&self) -> &Model {
        if self.primary == Family::SupplierReturn {
            &self.supplier_return
        } else {
            &self.supplier_price
        }
    }
    pub fn max_horizon(&self) -> usize {
        self.horizons.len()
    }
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CandidateRow {
    pub feature_set: String,
    pub drift: bool,
    pub half_life_sessions: Option<f64>,
    pub penalty: f64,
    pub shrink: f64,
    pub validation_mae_usd: f64,
    /// The ranking metric: mean absolute error relative to the previous close.
    pub validation_relative_mae: f64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct HorizonReport {
    pub horizon: usize,
    pub sessions: usize,
    pub selected: Selected,
    pub model: Metrics,
    pub last_close: Metrics,
    pub historical_drift: Metrics,
    pub v1_style: Metrics,
    pub without_sentiment: Option<Metrics>,
    /// Share of non-tied sessions closer than the previous close (None if all tied).
    pub win_rate_vs_last_close: Option<f64>,
    pub interval_relative_residuals: [f64; 2],
    pub interval_coverage: f64,
    pub mae_improvement_vs_last_close_usd: f64,
    pub paired_improvement_95_interval_usd: [f64; 2],
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SentimentReport {
    pub items_in_snapshot: usize,
    pub minimum_sessions: usize,
    pub validation_sessions_with_supplier_sentiment: usize,
    pub validation_sessions_with_root_sentiment: usize,
    pub holdout_sessions_with_supplier_sentiment: usize,
    pub holdout_sessions_with_root_sentiment: usize,
    pub supplier_sets_eligible: bool,
    pub root_sets_eligible: bool,
    pub used_in_horizons: Vec<usize>,
    pub note: String,
}
#[derive(Serialize, Deserialize)]
pub struct Report {
    pub recipe: String,
    pub target: String,
    pub snapshot: String,
    pub graph_reviewed: NaiveDate,
    pub first_training_session: NaiveDate,
    pub validation_start: NaiveDate,
    pub validation_end: NaiveDate,
    pub holdout_start: NaiveDate,
    pub holdout_end: NaiveDate,
    pub refit_every_sessions: usize,
    pub validation_candidates: Vec<CandidateRow>,
    pub selected: Family,
    pub supplier_return: Metrics,
    pub supplier_price: Metrics,
    pub last_close: Metrics,
    pub historical_drift: Metrics,
    pub v1_style: Metrics,
    pub nominal_interval_coverage: f64,
    pub observed_interval_coverage: f64,
    pub primary_mae_improvement_vs_last_close_usd: f64,
    pub paired_mae_improvement_95_interval_usd: [f64; 2],
    pub max_horizon: usize,
    #[serde(default)]
    pub holdout_sessions: usize,
    #[serde(default)]
    pub allow_drift: bool,
    /// How candidates were ranked on the validation sessions.
    #[serde(default)]
    pub selection_metric: String,
    pub horizons: Vec<HorizonReport>,
    pub sentiment: SentimentReport,
}
/// One next-session holdout prediction (`holdout.csv`). Columns after `same_session_asian_closes`
/// are absent from models trained before v2.
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct ForecastRow {
    pub session: NaiveDate,
    pub previous_session: NaiveDate,
    pub fit_through: NaiveDate,
    pub actual_usd: f64,
    pub expected_usd: f64,
    pub supplier_only_usd: f64,
    pub supplier_return_usd: f64,
    pub previous_close_usd: f64,
    pub drift_usd: f64,
    pub low_80_usd: f64,
    pub high_80_usd: f64,
    pub available_listings: usize,
    pub same_session_asian_closes: usize,
    #[serde(default)]
    pub v1_style_usd: Option<f64>,
}
/// One holdout prediction for any horizon (`horizons.csv`).
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct HorizonRow {
    pub issue_session: NaiveDate,
    pub horizon: usize,
    pub target_session: NaiveDate,
    pub fit_through: NaiveDate,
    pub previous_close_usd: f64,
    pub actual_usd: f64,
    pub expected_usd: f64,
    pub low_80_usd: f64,
    pub high_80_usd: f64,
    pub v1_style_usd: f64,
    pub without_sentiment_usd: f64,
    pub drift_usd: f64,
}

// Paired absolute-error differences with a Newey-West variance. Overlapping multi-session
// labels make errors autocorrelated, so the lag grows with the horizon.
fn paired_interval(values: &[f64], lags: usize) -> [f64; 2] {
    let n = values.len() as f64;
    if values.len() < 2 {
        return [f64::NAN, f64::NAN];
    }
    let mean = values.iter().sum::<f64>() / n;
    let centered: Vec<_> = values.iter().map(|x| x - mean).collect();
    let mut long_run = centered.iter().map(|x| x * x).sum::<f64>() / n;
    for lag in 1..=lags.min(values.len() - 1) {
        let cov = centered[lag..]
            .iter()
            .zip(&centered)
            .map(|(a, b)| a * b)
            .sum::<f64>()
            / n;
        long_run += 2. * (1. - lag as f64 / (lags + 1) as f64) * cov;
    }
    let width = 1.96 * (long_run.max(0.) / n).sqrt();
    [mean - width, mean + width]
}
fn quantile(sorted: &[f64], q: f64) -> f64 {
    let idx = q * (sorted.len() - 1) as f64;
    let lo = idx.floor() as usize;
    sorted[lo] + (sorted[idx.ceil() as usize] - sorted[lo]) * (idx - lo as f64)
}

fn yes() -> bool {
    true
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Spec {
    set: usize,
    half_life: Option<f64>,
    penalty: f64,
    drift: bool,
}

/// Column positions per feature set, relative to `columns`.
struct Layout<'a> {
    family: Family,
    sets: &'a [FeatureSet],
    columns: Vec<usize>,
    subsets: Vec<Vec<usize>>,
}
impl<'a> Layout<'a> {
    fn new(family: Family, sets: &'a [FeatureSet], features: &[Feature]) -> Self {
        let columns: Vec<usize> = (0..features.len())
            .filter(|&k| sets.iter().any(|s| s.uses(features[k].group)))
            .collect();
        let subsets = sets
            .iter()
            .map(|s| {
                (0..columns.len())
                    .filter(|&j| s.uses(features[columns[j]].group))
                    .collect()
            })
            .collect();
        Self {
            family,
            sets,
            columns,
            subsets,
        }
    }
    fn fit(&self, design: &Design, spec: &Spec, shrink: f64) -> Result<Model> {
        let mut model = design.fit(
            &self.subsets[spec.set],
            spec.penalty,
            shrink,
            self.sets[spec.set].name,
        )?;
        if !spec.drift && self.family == Family::SupplierReturn {
            // Features are centred on the training window, so dropping the intercept
            // leaves a forecast of "previous close plus what the features explain".
            model.intercept = 0.0;
        }
        Ok(model)
    }
}

/// Walk-forward scores for rows in `start..end` with a horizon-h label.
struct Walk {
    rows: Vec<usize>,
    fit_through: Vec<NaiveDate>,
    drift: Vec<f64>,
    /// `scores[spec][k]` is the unshrunk score of spec for `rows[k]`.
    scores: Vec<Vec<f64>>,
    /// Fitted model of the first spec per block, and each row's block.
    models: Vec<Model>,
    block_of: Vec<usize>,
}

fn walk(
    panel: &Panel,
    layout: &Layout,
    h: usize,
    specs: &[Spec],
    start: usize,
    end: usize,
) -> Result<Walk> {
    let rows = &panel.rows;
    let mut w = Walk {
        rows: Vec::new(),
        fit_through: Vec::new(),
        drift: Vec::new(),
        scores: vec![Vec::new(); specs.len()],
        models: Vec::new(),
        block_of: Vec::new(),
    };
    let mut half_lives: Vec<Option<f64>> = Vec::new();
    for s in specs {
        if !half_lives.contains(&s.half_life) {
            half_lives.push(s.half_life);
        }
    }
    for block in (start..end).step_by(BLOCK) {
        let stop = (block + BLOCK).min(end);
        let targets: Vec<usize> = (block..stop)
            .filter(|&r| rows[r].label(h).is_some())
            .collect();
        if targets.is_empty() {
            continue;
        }
        let cut = rows[block].input.previous_session;
        let train: Vec<&Observation> = rows[..block]
            .iter()
            .filter(|r| r.label(h).is_some_and(|(d, _)| d <= cut))
            .collect();
        ensure!(train.len() >= 2, "insufficient purged history at {cut}");
        let through = train.last().unwrap().label(h).unwrap().0;
        let drift = train
            .iter()
            .filter_map(|r| crate::model::target(Family::SupplierReturn, r, h))
            .sum::<f64>()
            / train.len() as f64;
        let mut first_model = None;
        for hl in &half_lives {
            let design = Design::new(layout.family, h, &layout.columns, &train, *hl)?;
            for (si, spec) in specs.iter().enumerate().filter(|(_, s)| s.half_life == *hl) {
                let model = layout.fit(&design, spec, 1.0)?;
                for &r in &targets {
                    w.scores[si].push(model.score(&rows[r].input));
                }
                if si == 0 {
                    first_model = Some(model);
                }
            }
        }
        // Scores were appended per spec in a fixed row order, so they stay aligned.
        let block_index = w.models.len();
        w.models.push(first_model.expect("at least one spec"));
        for &r in &targets {
            w.rows.push(r);
            w.fit_through.push(through);
            w.drift.push(drift);
            w.block_of.push(block_index);
        }
    }
    Ok(w)
}

struct Choice {
    spec: Spec,
    shrink: f64,
    mae: f64,
    naive_mae: f64,
    residuals: Vec<f64>,
    gain_95: [f64; 2],
    fallback: bool,
}

/// Best allowed (spec, shrink) by mean absolute error over walk rows at or after `from_row`.
#[allow(clippy::too_many_arguments)]
fn choose(
    panel: &Panel,
    layout: &Layout,
    h: usize,
    w: &Walk,
    specs: &[Spec],
    allowed: impl Fn(&Spec) -> bool,
    shrinks: &[f64],
    from_row: usize,
    gate: bool,
) -> Option<Choice> {
    let rows = &panel.rows;
    let keep: Vec<usize> = (0..w.rows.len())
        .filter(|&k| w.rows[k] >= from_row)
        .collect();
    if keep.is_empty() {
        return None;
    }
    let n = keep.len() as f64;
    let naive_mae = keep
        .iter()
        .map(|&k| {
            let r = w.rows[k];
            (rows[r].label(h).unwrap().1 - rows[r].input.previous_close).abs()
        })
        .sum::<f64>()
        / n;
    // Rank by absolute error relative to the previous close. Dollar errors would let the
    // most recent, highest-priced years dominate a history whose price rose ~100-fold.
    let mut best: Option<(usize, f64, f64)> = None;
    for (si, _) in specs.iter().enumerate().filter(|(_, s)| allowed(s)) {
        for &s in shrinks {
            let loss = keep
                .iter()
                .map(|&k| {
                    let r = w.rows[k];
                    let prev = rows[r].input.previous_close;
                    let p = to_price(layout.family, s, w.scores[si][k], prev);
                    (rows[r].label(h).unwrap().1 - p).abs() / prev
                })
                .sum::<f64>()
                / n;
            if loss.is_finite() && best.is_none_or(|b| loss < b.2 - 1e-15) {
                best = Some((si, s, loss));
            }
        }
    }
    let (si, mut shrink, _) = best?;
    // Significance gate: deviate from the previous close only when the validation gain is
    // significant (lower bound of the Newey–West 95% interval above zero).
    let gains: Vec<f64> = keep
        .iter()
        .map(|&k| {
            let r = w.rows[k];
            let prev = rows[r].input.previous_close;
            let a = rows[r].label(h).unwrap().1;
            let p = to_price(layout.family, shrink, w.scores[si][k], prev);
            ((a - prev).abs() - (a - p).abs()) / prev
        })
        .collect();
    let gain_95 = paired_interval(&gains, 4 + h);
    // A NaN bound (too few sessions) also falls back.
    let fallback = gate && gain_95[0].partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater);
    if fallback {
        shrink = 0.0;
    }
    let mae = keep
        .iter()
        .map(|&k| {
            let r = w.rows[k];
            let p = to_price(
                layout.family,
                shrink,
                w.scores[si][k],
                rows[r].input.previous_close,
            );
            (rows[r].label(h).unwrap().1 - p).abs()
        })
        .sum::<f64>()
        / n;
    let residuals = keep
        .iter()
        .map(|&k| {
            let r = w.rows[k];
            let p = to_price(
                layout.family,
                shrink,
                w.scores[si][k],
                rows[r].input.previous_close,
            );
            rows[r].label(h).unwrap().1 / p - 1.
        })
        .collect();
    Some(Choice {
        spec: specs[si],
        shrink,
        mae,
        naive_mae,
        residuals,
        gain_95,
        fallback,
    })
}

fn band(residuals: &[f64]) -> [f64; 2] {
    let mut sorted = residuals.to_vec();
    sorted.sort_by(f64::total_cmp);
    [quantile(&sorted, 0.1), quantile(&sorted, 0.9)]
}

fn selected(layout: &Layout, c: &Choice) -> Selected {
    Selected {
        feature_set: layout.sets[c.spec.set].name.into(),
        uses_sentiment: layout.sets[c.spec.set].uses_sentiment(),
        drift: c.spec.drift,
        half_life_sessions: c.spec.half_life,
        penalty: c.spec.penalty,
        shrink: c.shrink,
        validation_mae_usd: c.mae,
        validation_last_close_mae_usd: c.naive_mae,
        validation_relative_gain_95: c.gain_95,
        fallback_to_last_close: c.fallback,
    }
}

pub struct Options {
    pub activate: bool,
    pub max_horizon: usize,
    /// Most recent sessions held out for reporting. Shorter holdouts let recently
    /// collected sentiment reach the validation sessions sooner.
    pub holdout: usize,
    /// Let candidates keep the company's own historical mean return. Off by default: a
    /// company is usually studied because it rose, so its past drift overstates the future.
    pub allow_drift: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            activate: true,
            max_horizon: DEFAULT_MAX_HORIZON,
            holdout: DEFAULT_HOLDOUT,
            allow_drift: false,
        }
    }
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

fn any_group(input: &crate::features::Input, features: &[Feature], g: Group) -> bool {
    features
        .iter()
        .zip(&input.features)
        .any(|(f, v)| f.group == g && v.is_some())
}

pub fn run(home: &Path, data: &Dataset, options: &Options) -> Result<PathBuf> {
    ensure!(
        (1..=60).contains(&options.max_horizon),
        "max horizon must be between 1 and 60 sessions"
    );
    ensure!(
        (63..=1260).contains(&options.holdout),
        "holdout must be between 63 and 1260 sessions"
    );
    let panel = Panel::build(data, options.max_horizon)?;
    let rows = &panel.rows;
    ensure!(
        rows.len() >= FIRST_VALIDATION_ROW + VALIDATION + options.holdout,
        "need at least {} eligible sessions for disjoint training, tuning and holdout",
        FIRST_VALIDATION_ROW + VALIDATION + options.holdout
    );
    let test = rows.len() - options.holdout;
    let val = test - VALIDATION;
    let cols = &panel.columns;

    // Sentiment eligibility: enough validation sessions must carry the signal.
    let count = |range: std::ops::Range<usize>, g| {
        rows[range]
            .iter()
            .filter(|r| any_group(&r.input, cols, g))
            .count()
    };
    let sentiment = {
        let v_sup = count(val..test, SupplierSentiment);
        let v_root = count(val..test, RootSentiment);
        SentimentReport {
            items_in_snapshot: data.sentiment.len(),
            minimum_sessions: MIN_SENTIMENT_SESSIONS,
            validation_sessions_with_supplier_sentiment: v_sup,
            validation_sessions_with_root_sentiment: v_root,
            holdout_sessions_with_supplier_sentiment: count(test..rows.len(), SupplierSentiment),
            holdout_sessions_with_root_sentiment: count(test..rows.len(), RootSentiment),
            supplier_sets_eligible: v_sup >= MIN_SENTIMENT_SESSIONS,
            root_sets_eligible: v_root >= MIN_SENTIMENT_SESSIONS,
            used_in_horizons: Vec::new(),
            note: String::new(),
        }
    };
    let eligible = |set: &FeatureSet| {
        (!set.uses(SupplierSentiment) || sentiment.supplier_sets_eligible)
            && (!set.uses(RootSentiment) || sentiment.root_sets_eligible)
    };
    let returns = Layout::new(Family::SupplierReturn, RETURN_SETS, cols);
    let levels = Layout::new(
        Family::SupplierPrice,
        std::slice::from_ref(&LEVEL_SET),
        cols,
    );
    let specs: Vec<Spec> = (0..RETURN_SETS.len())
        .filter(|&s| eligible(&RETURN_SETS[s]))
        .flat_map(|set| {
            HALF_LIVES.iter().flat_map(move |&half_life| {
                PENALTIES.iter().flat_map(move |&penalty| {
                    [false, true].map(|drift| Spec {
                        set,
                        half_life,
                        penalty,
                        drift,
                    })
                })
            })
        })
        .collect();
    let level_specs: Vec<Spec> = PENALTIES
        .iter()
        .map(|&penalty| Spec {
            set: 0,
            half_life: None,
            penalty,
            drift: true,
        })
        .collect();

    let mut horizon_models = Vec::new();
    let mut horizon_reports = Vec::new();
    let mut horizon_rows = Vec::new();
    let mut next_session_rows = Vec::new();
    let mut h1 = None;
    let mut first: Option<(Walk, Choice, [f64; 2])> = None;
    for h in 1..=options.max_horizon {
        let v = walk(&panel, &returns, h, &specs, FIRST_VALIDATION_ROW, test)?;
        let allow_drift = options.allow_drift;
        let chosen = choose(
            &panel,
            &returns,
            h,
            &v,
            &specs,
            |s| allow_drift || !s.drift,
            &SHRINKS,
            0,
            true,
        )
        .expect("validation candidates");
        let v1 = choose(
            &panel,
            &returns,
            h,
            &v,
            &specs,
            |s| s.set == 0 && s.half_life.is_none() && s.drift,
            &[1.0],
            val,
            false,
        )
        .expect("v1 candidates");
        let plain = choose(
            &panel,
            &returns,
            h,
            &v,
            &specs,
            |s| !RETURN_SETS[s.set].uses_sentiment() && (allow_drift || !s.drift),
            &SHRINKS,
            0,
            true,
        )
        .expect("candidates without sentiment");
        if h == 1 {
            let mut ranked: Vec<CandidateRow> = Vec::new();
            for (si, spec) in specs.iter().enumerate() {
                let n = v.rows.len() as f64;
                let (mut mae, mut relative) = (0.0, 0.0);
                for (&r, &score) in v.rows.iter().zip(&v.scores[si]) {
                    let prev = rows[r].input.previous_close;
                    let err = (rows[r].actual()
                        - to_price(Family::SupplierReturn, 1.0, score, prev))
                    .abs();
                    mae += err / n;
                    relative += err / prev / n;
                }
                ranked.push(CandidateRow {
                    feature_set: RETURN_SETS[spec.set].name.into(),
                    drift: spec.drift,
                    half_life_sessions: spec.half_life,
                    penalty: spec.penalty,
                    shrink: 1.0,
                    validation_mae_usd: mae,
                    validation_relative_mae: relative,
                });
            }
            ranked.sort_by(|a, b| {
                a.validation_relative_mae
                    .total_cmp(&b.validation_relative_mae)
            });
            ranked.truncate(12);
            h1 = Some(ranked);
        }
        let interval = band(&chosen.residuals);
        // Holdout: chosen, v1 replica and best-without-sentiment in one walk.
        let hold_specs = [chosen.spec, v1.spec, plain.spec];
        let shrinks = [chosen.shrink, 1.0, plain.shrink];
        let t = walk(&panel, &returns, h, &hold_specs, test, rows.len())?;
        let (mut model_e, mut naive_e, mut drift_e, mut v1_e, mut plain_e) = Default::default();
        let mut gains = Vec::new();
        let (mut inside, mut wins, mut ties) = (0usize, 0usize, 0usize);
        for (k, &r) in t.rows.iter().enumerate() {
            let row = &rows[r];
            let (target_session, actual) = row.label(h).unwrap();
            let prev = row.input.previous_close;
            let price =
                |i: usize| to_price(Family::SupplierReturn, shrinks[i], t.scores[i][k], prev);
            let (p, p_v1, p_plain) = (price(0), price(1), price(2));
            let drift = prev * (1. + t.drift[k]);
            Errors::add(&mut model_e, actual, p)?;
            Errors::add(&mut naive_e, actual, prev)?;
            Errors::add(&mut drift_e, actual, drift)?;
            Errors::add(&mut v1_e, actual, p_v1)?;
            Errors::add(&mut plain_e, actual, p_plain)?;
            gains.push((actual - prev).abs() - (actual - p).abs());
            wins += usize::from((actual - p).abs() < (actual - prev).abs());
            ties += usize::from((actual - p).abs() == (actual - prev).abs());
            let (low, high) = (p * (1. + interval[0]), p * (1. + interval[1]));
            inside += usize::from((low..=high).contains(&actual));
            horizon_rows.push(HorizonRow {
                issue_session: row.input.session,
                horizon: h,
                target_session,
                fit_through: t.fit_through[k],
                previous_close_usd: prev,
                actual_usd: actual,
                expected_usd: p,
                low_80_usd: low,
                high_80_usd: high,
                v1_style_usd: p_v1,
                without_sentiment_usd: p_plain,
                drift_usd: drift,
            });
        }
        let n = t.rows.len();
        ensure!(n > 0, "no holdout sessions for horizon {h}");
        let model_m: Metrics = Errors::metrics(&model_e);
        let naive_m = Errors::metrics(&naive_e);
        let uses_sentiment = RETURN_SETS[chosen.spec.set].uses_sentiment();
        let report = HorizonReport {
            horizon: h,
            sessions: n,
            selected: selected(&returns, &chosen),
            mae_improvement_vs_last_close_usd: naive_m.mae_usd - model_m.mae_usd,
            paired_improvement_95_interval_usd: paired_interval(&gains, 4 + h),
            model: model_m.clone(),
            last_close: naive_m.clone(),
            historical_drift: Errors::metrics(&drift_e),
            v1_style: Errors::metrics(&v1_e),
            without_sentiment: uses_sentiment.then(|| Errors::metrics(&plain_e)),
            win_rate_vs_last_close: (n > ties).then(|| wins as f64 / (n - ties) as f64),
            interval_relative_residuals: interval,
            interval_coverage: inside as f64 / n as f64,
        };
        // Final fit on every resolved session.
        let all: Vec<&Observation> = rows.iter().filter(|r| r.label(h).is_some()).collect();
        let design = Design::new(
            Family::SupplierReturn,
            h,
            &returns.columns,
            &all,
            chosen.spec.half_life,
        )?;
        let model = returns.fit(&design, &chosen.spec, chosen.shrink)?;
        horizon_models.push(HorizonModel {
            horizon: h,
            model,
            interval_relative_residuals: interval,
            selected: report.selected.clone(),
            holdout: HorizonSummary {
                sessions: n,
                mae_usd: model_m.mae_usd,
                last_close_mae_usd: naive_m.mae_usd,
                win_rate_vs_last_close: report.win_rate_vs_last_close,
                interval_coverage: report.interval_coverage,
            },
        });
        horizon_reports.push(report);
        if h == 1 {
            next_session_rows = t
                .rows
                .iter()
                .enumerate()
                .map(|(k, &r)| (r, k, t.block_of[k]))
                .collect::<Vec<_>>();
            first = Some((t, chosen, interval));
        }
    }
    let (t1, chosen1, interval1) = first.expect("horizon 1 is always trained");

    // Next-session price-level model (kept for the published supplier-only estimate).
    let lv = walk(&panel, &levels, 1, &level_specs, FIRST_VALIDATION_ROW, test)?;
    let level = choose(
        &panel,
        &levels,
        1,
        &lv,
        &level_specs,
        |_| true,
        &[1.0],
        0,
        false,
    )
    .expect("level");
    let selected_family = if chosen1.mae <= level.mae {
        Family::SupplierReturn
    } else {
        Family::SupplierPrice
    };
    let lt = walk(&panel, &levels, 1, &[level.spec], test, rows.len())?;
    ensure!(
        lt.rows == t1.rows,
        "holdout rows differ between model families"
    );
    let interval = if selected_family == Family::SupplierReturn {
        interval1
    } else {
        band(&level.residuals)
    };

    let dir = home.join("models");
    fs::create_dir_all(&dir)?;
    let stage = tempfile::tempdir_in(&dir)?;
    let out = stage.path();
    fs::write(
        out.join("security-history.csv"),
        crate::data::SECURITY_HISTORY,
    )?;

    // holdout.csv (next session) and attribution by leave-one-supplier-out.
    let builder = Builder::new(data)?;
    let suppliers = builder.supplier_ids();
    let tiers: BTreeSet<usize> = suppliers.iter().map(|s| builder.tier(s)).collect();
    let routes = data.graph.example_routes();
    let mut influences: BTreeMap<(String, String, usize), Influence> = BTreeMap::new();
    let mut writer = csv::Writer::from_path(out.join("holdout.csv"))?;
    let (mut ret_err, mut price_err, mut naive_err, mut drift_err, mut v1_err) = Default::default();
    let mut inside = 0usize;
    let mut gains = Vec::new();
    for &(r, k, block) in &next_session_rows {
        let row = &rows[r];
        let input = &row.input;
        let actual = row.actual();
        let prev = input.previous_close;
        let anchored = to_price(
            Family::SupplierReturn,
            chosen1.shrink,
            t1.scores[0][k],
            prev,
        );
        let absolute = to_price(Family::SupplierPrice, 1.0, lt.scores[0][k], prev);
        let replica = to_price(Family::SupplierReturn, 1.0, t1.scores[1][k], prev);
        let primary_model = if selected_family == Family::SupplierReturn {
            let mut m = t1.models[block].clone();
            m.shrink = chosen1.shrink;
            m
        } else {
            lt.models[lt.block_of[k]].clone()
        };
        let p = if selected_family == Family::SupplierReturn {
            anchored
        } else {
            absolute
        };
        let drift = prev * (1. + t1.drift[k]);
        Errors::add(&mut ret_err, actual, anchored)?;
        Errors::add(&mut price_err, actual, absolute)?;
        Errors::add(&mut naive_err, actual, prev)?;
        Errors::add(&mut drift_err, actual, drift)?;
        Errors::add(&mut v1_err, actual, replica)?;
        gains.push((actual - prev).abs() - (actual - p).abs());
        let (low, high) = (p * (1. + interval[0]), p * (1. + interval[1]));
        inside += usize::from((low..=high).contains(&actual));
        let mut book = |group: &str, id: String, tier: usize, exclude: BTreeSet<&str>| {
            let without =
                primary_model.predict(&builder.input(input.index, input.session, &exclude));
            let entry = influences.entry((group.into(), id, tier)).or_default();
            entry.extra_error += (without - actual).abs() - (p - actual).abs();
            entry.abs_change += (without - p).abs();
        };
        for s in &suppliers {
            book(
                "company",
                s.to_string(),
                builder.tier(s),
                BTreeSet::from([*s]),
            );
        }
        for &tier in &tiers {
            let members = suppliers
                .iter()
                .copied()
                .filter(|s| builder.tier(s) == tier)
                .collect();
            book("tier", tier.to_string(), tier, members);
        }
        writer.serialize(ForecastRow {
            session: input.session,
            previous_session: input.previous_session,
            fit_through: t1.fit_through[k],
            actual_usd: actual,
            expected_usd: p,
            supplier_only_usd: absolute,
            supplier_return_usd: anchored,
            previous_close_usd: prev,
            drift_usd: drift,
            low_80_usd: low,
            high_80_usd: high,
            available_listings: input.fresh_listings,
            same_session_asian_closes: input.same_day_asia,
            v1_style_usd: Some(replica),
        })?;
    }
    writer.flush()?;
    drop(writer);
    crate::chart::write(out)?;
    let n1 = next_session_rows.len() as f64;
    let mut effects: Vec<_> = influences
        .into_iter()
        .map(|((group, id, tier), v)| Attribution {
            example_route_to_nvidia: routes.get(&id).cloned(),
            group,
            id,
            tier,
            additional_mae_if_neutralized_usd: v.extra_error / n1,
            mean_absolute_price_effect_usd: v.abs_change / n1,
        })
        .collect();
    effects.sort_by(|a, b| {
        a.group.cmp(&b.group).then_with(|| {
            b.additional_mae_if_neutralized_usd
                .total_cmp(&a.additional_mae_if_neutralized_usd)
        })
    });
    let mut impact = csv::Writer::from_path(out.join("supplier-effects.csv"))?;
    for effect in effects {
        impact.serialize(effect)?;
    }
    impact.flush()?;
    drop(impact);
    let mut horizons_csv = csv::Writer::from_path(out.join("horizons.csv"))?;
    for row in &horizon_rows {
        horizons_csv.serialize(row)?;
    }
    horizons_csv.flush()?;
    drop(horizons_csv);

    // Final models.
    let all: Vec<&Observation> = rows.iter().collect();
    let level_design = Design::new(Family::SupplierPrice, 1, &levels.columns, &all, None)?;
    let supplier_price = levels.fit(&level_design, &level.spec, 1.0)?;
    let trained_through = rows.last().unwrap().input.session;
    let mut sentiment = sentiment;
    sentiment.used_in_horizons = horizon_reports
        .iter()
        .filter(|r| r.selected.uses_sentiment)
        .map(|r| r.horizon)
        .collect();
    sentiment.note = if !sentiment.supplier_sets_eligible {
        format!(
            "Sentiment feature sets did not compete: {} of the last {} validation sessions (just before the holdout) have supplier sentiment and {} are required. Keep collecting daily, or train with a shorter holdout so recent sessions count as validation; the trainer adds sentiment automatically once eligible.",
            sentiment.validation_sessions_with_supplier_sentiment,
            VALIDATION,
            MIN_SENTIMENT_SESSIONS
        )
    } else if sentiment.used_in_horizons.is_empty() {
        "Sentiment feature sets competed but none beat the price-only sets on validation.".into()
    } else {
        format!(
            "Sentiment was selected for horizons {:?}. Compare `without_sentiment` in each horizon report.",
            sentiment.used_in_horizons
        )
    };
    let fitted = Fitted {
        recipe: RECIPE.into(),
        snapshot: data.manifest.snapshot.clone(),
        trained_through,
        training_sessions: rows.len(),
        features: panel.columns.clone(),
        primary: selected_family,
        supplier_return: horizon_models[0].model.clone(),
        supplier_price,
        interval_relative_residuals: interval,
        horizons: horizon_models,
    };
    let primary_err = if selected_family == Family::SupplierReturn {
        &ret_err
    } else {
        &price_err
    };
    let report = Report {
        recipe: RECIPE.into(),
        target: TARGET.into(),
        snapshot: fitted.snapshot.clone(),
        graph_reviewed: data.graph.reviewed_on,
        first_training_session: rows[0].input.session,
        validation_start: rows[FIRST_VALIDATION_ROW].input.session,
        validation_end: rows[test - 1].input.session,
        holdout_start: rows[test].input.session,
        holdout_end: trained_through,
        refit_every_sessions: BLOCK,
        validation_candidates: h1.unwrap_or_default(),
        selected: selected_family,
        supplier_return: ret_err.metrics(),
        supplier_price: price_err.metrics(),
        last_close: naive_err.metrics(),
        historical_drift: drift_err.metrics(),
        v1_style: v1_err.metrics(),
        nominal_interval_coverage: 0.8,
        observed_interval_coverage: inside as f64 / n1,
        primary_mae_improvement_vs_last_close_usd: (naive_err.abs - primary_err.abs) / n1,
        paired_mae_improvement_95_interval_usd: paired_interval(&gains, 5),
        max_horizon: options.max_horizon,
        holdout_sessions: options.holdout,
        allow_drift: options.allow_drift,
        selection_metric: "mean absolute error relative to the previous close".into(),
        horizons: horizon_reports,
        sentiment,
    };
    write_json(&out.join("model.json"), &fitted)?;
    write_json(&out.join("report.json"), &report)?;
    let version = file_hash(out, MODEL_FILES)?;
    publish_with(stage, &dir, &version, options.activate)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn newey_west_interval_widens_with_more_lags_on_autocorrelated_gains() {
        let gains: Vec<f64> = (0..200).map(|i| ((i / 10) % 2) as f64 - 0.4).collect();
        let short = paired_interval(&gains, 1);
        let long = paired_interval(&gains, 10);
        assert!(long[1] - long[0] > short[1] - short[0]);
        assert!(short[0] < 0.1 && short[1] > 0.1);
    }
    #[test]
    fn purged_walk_never_trains_on_unresolved_labels() {
        let data = crate::features::tests::dataset(120, |id, i| {
            100. + i as f64 + if id == "eastern" { (i % 3) as f64 } else { 0. }
        });
        let panel = Panel::build(&data, 5).unwrap();
        let layout = Layout::new(Family::SupplierReturn, RETURN_SETS, &panel.columns);
        let spec = Spec {
            set: 1,
            half_life: None,
            penalty: 1.0,
            drift: true,
        };
        let w = walk(&panel, &layout, 5, &[spec], 60, 100).unwrap();
        for (k, &r) in w.rows.iter().enumerate() {
            // Every training label closed no later than the issue session's previous close.
            assert!(w.fit_through[k] <= panel.rows[r].input.previous_session);
        }
        assert!(!w.rows.is_empty());
    }
}
