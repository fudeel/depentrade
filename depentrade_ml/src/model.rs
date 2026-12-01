use crate::features::{Input, Observation};
use anyhow::{Context, Result, ensure};
use nalgebra::{DMatrix, DVector};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Family {
    /// Predicts the arithmetic return from the previous close to the horizon's close.
    SupplierReturn,
    /// Predicts the log closing price directly from supplier levels (next session only).
    SupplierPrice,
}

fn one() -> f64 {
    1.0
}
fn first() -> usize {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Model {
    pub family: Family,
    pub penalty: f64,
    pub intercept: f64,
    pub indices: Vec<usize>,
    pub means: Vec<f64>,
    pub scales: Vec<f64>,
    pub coefficients: Vec<f64>,
    /// Fraction of the predicted return that is applied (0 = carry the previous close).
    #[serde(default = "one")]
    pub shrink: f64,
    #[serde(default = "first")]
    pub horizon: usize,
    #[serde(default)]
    pub feature_set: String,
    #[serde(default)]
    pub half_life_sessions: Option<f64>,
}

/// The regression target for one observation and horizon.
pub fn target(family: Family, row: &Observation, horizon: usize) -> Option<f64> {
    let (_, close) = row.label(horizon)?;
    Some(match family {
        Family::SupplierReturn => close / row.input.previous_close - 1.,
        Family::SupplierPrice => close.ln(),
    })
}

/// Standardized, weighted normal equations for one training window and a superset of
/// columns. Any subset of those columns can then be fitted without rebuilding. Missing
/// values receive the (weighted) training mean, so a feature unobserved or constant in
/// training stays inert.
pub struct Design {
    family: Family,
    horizon: usize,
    half_life: Option<f64>,
    columns: Vec<usize>,
    means: Vec<f64>,
    scales: Vec<f64>,
    gram: DMatrix<f64>,
    cross: DVector<f64>,
    intercept: f64,
    weight_total: f64,
}

impl Design {
    /// `rows` must be in chronological order; the most recent row gets weight 1 before
    /// normalization when a half-life is given.
    pub fn new(
        family: Family,
        horizon: usize,
        columns: &[usize],
        rows: &[&Observation],
        half_life: Option<f64>,
    ) -> Result<Self> {
        let labelled: Vec<(&Observation, f64)> = rows
            .iter()
            .filter_map(|r| Some((*r, target(family, r, horizon)?)))
            .collect();
        let n = labelled.len();
        ensure!(n >= 2, "insufficient training sessions");
        let mut weights: Vec<f64> = (0..n)
            .map(|i| half_life.map_or(1.0, |h| 0.5f64.powf((n - 1 - i) as f64 / h)))
            .collect();
        let total: f64 = weights.iter().sum();
        for w in &mut weights {
            *w *= n as f64 / total;
        }
        let p = columns.len();
        let (mut means, mut scales) = (vec![0.; p], vec![0.; p]);
        for (j, &k) in columns.iter().enumerate() {
            let (mut sw, mut sx, mut count) = (0.0, 0.0, 0usize);
            for ((r, _), w) in labelled.iter().zip(&weights) {
                if let Some(v) = r.input.features[k] {
                    sw += w;
                    sx += w * v;
                    count += 1;
                }
            }
            if count < 2 || sw <= 0.0 {
                continue;
            }
            let mean = sx / sw;
            let var = labelled
                .iter()
                .zip(&weights)
                .filter_map(|((r, _), w)| r.input.features[k].map(|v| w * (v - mean).powi(2)))
                .sum::<f64>()
                / sw;
            means[j] = mean;
            let s = var.sqrt();
            scales[j] = if s > 1e-10 { s } else { 0.0 };
        }
        let root_w: Vec<f64> = weights.iter().map(|w| w.sqrt()).collect();
        let x = DMatrix::from_fn(n, p, |i, j| {
            root_w[i]
                * standardized(
                    labelled[i].0.input.features[columns[j]],
                    means[j],
                    scales[j],
                )
        });
        let intercept = labelled
            .iter()
            .zip(&weights)
            .map(|((_, y), w)| w * y)
            .sum::<f64>()
            / n as f64;
        let y = DVector::from_iterator(
            n,
            labelled
                .iter()
                .zip(&root_w)
                .map(|((_, y), w)| w * (y - intercept)),
        );
        Ok(Self {
            family,
            horizon,
            half_life,
            columns: columns.to_vec(),
            means,
            scales,
            gram: x.tr_mul(&x),
            cross: x.tr_mul(&y),
            intercept,
            weight_total: n as f64,
        })
    }

    /// Ridge fit on the columns at `subset` (positions in this design's column list).
    pub fn fit(
        &self,
        subset: &[usize],
        penalty: f64,
        shrink: f64,
        feature_set: &str,
    ) -> Result<Model> {
        ensure!(penalty > 0. && penalty.is_finite(), "invalid ridge penalty");
        let p = subset.len();
        let coefficients = if p == 0 {
            Vec::new()
        } else {
            let mut gram = DMatrix::from_fn(p, p, |a, b| self.gram[(subset[a], subset[b])]);
            for j in 0..p {
                gram[(j, j)] += self.weight_total * penalty;
            }
            let cross = DVector::from_fn(p, |a, _| self.cross[subset[a]]);
            let weights = gram
                .cholesky()
                .context("ridge factorization failed")?
                .solve(&cross);
            ensure!(
                weights.iter().all(|v| v.is_finite()),
                "invalid fitted coefficients"
            );
            weights.as_slice().to_vec()
        };
        Ok(Model {
            family: self.family,
            penalty,
            intercept: self.intercept,
            indices: subset.iter().map(|&j| self.columns[j]).collect(),
            means: subset.iter().map(|&j| self.means[j]).collect(),
            scales: subset.iter().map(|&j| self.scales[j]).collect(),
            coefficients,
            shrink,
            horizon: self.horizon,
            feature_set: feature_set.into(),
            half_life_sessions: self.half_life,
        })
    }
}

fn standardized(v: Option<f64>, mean: f64, scale: f64) -> f64 {
    if scale > 0. {
        v.map_or(0., |x| (x - mean) / scale)
    } else {
        0.
    }
}

/// Converts a model score to a price.
pub fn to_price(family: Family, shrink: f64, score: f64, previous: f64) -> f64 {
    match family {
        Family::SupplierReturn => previous * (1.0 + shrink * score),
        Family::SupplierPrice => score.exp(),
    }
}

impl Model {
    pub fn contributions<'a>(
        &'a self,
        input: &'a Input,
    ) -> impl Iterator<Item = (usize, f64)> + 'a {
        self.indices.iter().enumerate().map(move |(j, &k)| {
            (
                k,
                standardized(input.features[k], self.means[j], self.scales[j])
                    * self.coefficients[j],
            )
        })
    }
    /// Unshrunk return (or log price) predicted for `input`.
    pub fn score(&self, input: &Input) -> f64 {
        self.intercept + self.contributions(input).map(|(_, x)| x).sum::<f64>()
    }
    pub fn to_price(&self, score: f64, previous: f64) -> f64 {
        to_price(self.family, self.shrink, score, previous)
    }
    pub fn predict(&self, input: &Input) -> f64 {
        self.to_price(self.score(input), input.previous_close)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rows(n: usize, f: impl Fn(usize) -> (f64, f64)) -> Vec<Observation> {
        let d: chrono::NaiveDate = "2026-10-01".parse().unwrap();
        (0..n)
            .map(|i| {
                let (x, close) = f(i);
                Observation {
                    input: Input {
                        session: d,
                        index: i,
                        previous_session: d,
                        previous_close: 80.,
                        features: vec![Some(x), None],
                        fresh_listings: 1,
                        same_day_asia: 1,
                        supplier_sentiment_items: 0,
                        root_sentiment_items: 0,
                    },
                    future: vec![(d, close), (d, close * 2.)],
                }
            })
            .collect()
    }
    #[test]
    fn levels_ignore_the_anchor_and_return_models_scale_with_it() {
        let data = rows(30, |i| {
            let x = i as f64 / 100.;
            (x, 100. * x.exp())
        });
        let refs: Vec<_> = data.iter().collect();
        let levels = Design::new(Family::SupplierPrice, 1, &[0, 1], &refs, None)
            .unwrap()
            .fit(&[0, 1], 0.001, 1.0, "test")
            .unwrap();
        let anchored = Design::new(Family::SupplierReturn, 1, &[0, 1], &refs, None)
            .unwrap()
            .fit(&[0], 1., 1.0, "test")
            .unwrap();
        let restored: Model =
            serde_json::from_slice(&serde_json::to_vec(&levels).unwrap()).unwrap();
        let mut input = data[10].input.clone();
        let usd = levels.predict(&input);
        let reference = anchored.predict(&input);
        input.previous_close *= 2.;
        assert_eq!(restored.predict(&input), usd);
        assert_eq!(anchored.predict(&input), 2. * reference);
        input.features[1] = Some(999.);
        assert_eq!(restored.predict(&input), usd);
    }
    #[test]
    fn shrink_zero_is_the_previous_close_and_horizon_two_uses_its_own_label() {
        let data = rows(40, |i| (i as f64, 80. + i as f64));
        let refs: Vec<_> = data.iter().collect();
        let h1 = Design::new(Family::SupplierReturn, 1, &[0], &refs, None).unwrap();
        let h2 = Design::new(Family::SupplierReturn, 2, &[0], &refs, None).unwrap();
        let m0 = h1.fit(&[0], 0.01, 0.0, "x").unwrap();
        assert_eq!(m0.predict(&data[5].input), 80.);
        let (m1, m2) = (
            h1.fit(&[0], 1e-6, 1.0, "x").unwrap(),
            h2.fit(&[0], 1e-6, 1.0, "x").unwrap(),
        );
        let i = &data[20].input;
        assert!((m1.predict(i) - 100.).abs() < 0.05);
        assert!((m2.predict(i) - 200.).abs() < 0.1);
    }
    #[test]
    fn recency_weights_follow_the_recent_relationship() {
        // The slope flips halfway; a short half-life tracks the recent half.
        let data = rows(400, |i| {
            let x = ((i * 7919) % 97) as f64 / 97.0 - 0.5;
            let slope = if i < 200 { -0.02 } else { 0.02 };
            (x, 80. * (1. + slope * x))
        });
        let refs: Vec<_> = data.iter().collect();
        let flat = Design::new(Family::SupplierReturn, 1, &[0], &refs, None)
            .unwrap()
            .fit(&[0], 1e-6, 1.0, "x")
            .unwrap();
        let recent = Design::new(Family::SupplierReturn, 1, &[0], &refs, Some(20.))
            .unwrap()
            .fit(&[0], 1e-6, 1.0, "x")
            .unwrap();
        assert!(flat.coefficients[0].abs() < 0.002);
        assert!(recent.coefficients[0] > 0.004);
    }
}
