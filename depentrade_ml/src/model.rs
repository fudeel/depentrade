use crate::features::{Feature, Input, Observation};
use anyhow::{Context, Result, ensure};
use nalgebra::{DMatrix, DVector};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Family {
    SupplierReturn,
    SupplierPrice,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Model {
    pub family: Family,
    pub penalty: f64,
    pub intercept: f64,
    pub indices: Vec<usize>,
    pub means: Vec<f64>,
    pub scales: Vec<f64>,
    pub coefficients: Vec<f64>,
}

// Construct the standardized normal equations once per time window. Missing values
// receive the training mean. A feature unobserved (or constant) in training stays inert.
pub struct TrainingSystem {
    family: Family,
    indices: Vec<usize>,
    means: Vec<f64>,
    scales: Vec<f64>,
    gram: DMatrix<f64>,
    cross: DVector<f64>,
    intercept: f64,
    count: usize,
}
impl TrainingSystem {
    pub fn new(family: Family, columns: &[Feature], rows: &[Observation]) -> Result<Self> {
        ensure!(rows.len() >= 2, "insufficient training sessions");
        let indices: Vec<_> = (0..columns.len())
            .filter(|&j| family == Family::SupplierPrice || !columns[j].signal.starts_with("log_"))
            .collect();
        let mut means = vec![0.; indices.len()];
        let mut variance = vec![0.; indices.len()];
        let mut counts = vec![0usize; indices.len()];
        for r in rows {
            for (j, &k) in indices.iter().enumerate() {
                if let Some(v) = r.input.features[k] {
                    counts[j] += 1;
                    let delta = v - means[j];
                    means[j] += delta / counts[j] as f64;
                    variance[j] += delta * (v - means[j]);
                }
            }
        }
        let scales: Vec<_> = variance
            .iter()
            .zip(counts)
            .map(|(&v, n)| {
                if n < 2 {
                    0.0
                } else {
                    let s = (v / n as f64).sqrt();
                    if s > 1e-10 { s } else { 0.0 }
                }
            })
            .collect();
        let x = DMatrix::from_fn(rows.len(), indices.len(), |i, j| {
            standardized(rows[i].input.features[indices[j]], means[j], scales[j])
        });
        let mut y = DVector::from_iterator(
            rows.len(),
            rows.iter().map(|r| match family {
                Family::SupplierReturn => r.actual / r.input.previous_close - 1.,
                Family::SupplierPrice => r.actual.ln(),
            }),
        );
        let intercept = y.mean();
        y.add_scalar_mut(-intercept);
        Ok(Self {
            family,
            indices,
            means,
            scales,
            gram: x.tr_mul(&x),
            cross: x.tr_mul(&y),
            intercept,
            count: rows.len(),
        })
    }
    pub fn fit(&self, penalty: f64) -> Result<Model> {
        ensure!(penalty > 0. && penalty.is_finite(), "invalid ridge penalty");
        let mut gram = self.gram.clone();
        for j in 0..gram.ncols() {
            gram[(j, j)] += self.count as f64 * penalty;
        }
        let weights = gram
            .cholesky()
            .context("ridge factorization failed")?
            .solve(&self.cross);
        ensure!(
            weights.iter().all(|v| v.is_finite()),
            "invalid fitted coefficients"
        );
        Ok(Model {
            family: self.family,
            penalty,
            intercept: self.intercept,
            indices: self.indices.clone(),
            means: self.means.clone(),
            scales: self.scales.clone(),
            coefficients: weights.as_slice().to_vec(),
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
    pub fn to_price(&self, score: f64, previous: f64) -> f64 {
        match self.family {
            Family::SupplierReturn => previous * (1.0 + score),
            Family::SupplierPrice => score.exp(),
        }
    }
    pub fn predict(&self, input: &Input) -> f64 {
        let score = self.intercept + self.contributions(input).map(|(_, x)| x).sum::<f64>();
        self.to_price(score, input.previous_close)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn supplier_levels_are_independent_of_the_target_anchor_and_roundtrip() {
        let d = "2026-10-01".parse().unwrap();
        let cols = vec![
            Feature {
                company_id: "supplier".into(),
                signal: "log_close".into(),
                tier: 1,
            },
            Feature {
                company_id: "supplier".into(),
                signal: "return_1".into(),
                tier: 1,
            },
        ];
        let rows: Vec<_> = (1..30)
            .map(|i| {
                let x = i as f64 / 100.;
                Observation {
                    input: Input {
                        session: d,
                        previous_session: d,
                        previous_close: 80.,
                        features: vec![Some(x), None],
                        fresh_listings: 1,
                        same_day_asia: 1,
                    },
                    actual: 100. * x.exp(),
                }
            })
            .collect();
        let levels = TrainingSystem::new(Family::SupplierPrice, &cols, &rows)
            .unwrap()
            .fit(0.001)
            .unwrap();
        let anchored = TrainingSystem::new(Family::SupplierReturn, &cols, &rows)
            .unwrap()
            .fit(1.)
            .unwrap();
        let restored: Model =
            serde_json::from_slice(&serde_json::to_vec(&levels).unwrap()).unwrap();
        let mut input = rows[10].input.clone();
        let usd = levels.predict(&input);
        let reference = anchored.predict(&input);
        input.previous_close *= 2.;
        assert_eq!(restored.predict(&input), usd);
        assert_eq!(anchored.predict(&input), 2. * reference);
        input.features[1] = Some(999.);
        assert_eq!(restored.predict(&input), usd);
    }
}
