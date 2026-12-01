use crate::{
    calendar::next_session,
    data::{Bar, Dataset, Release},
};
use anyhow::{Context, Result, ensure};
use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Feature {
    pub company_id: String,
    pub signal: String,
    pub tier: usize,
}
#[derive(Clone)]
pub struct Input {
    pub session: NaiveDate,
    pub previous_session: NaiveDate,
    pub previous_close: f64,
    pub features: Vec<Option<f64>>,
    pub fresh_listings: usize,
    pub same_day_asia: usize,
}
pub struct Observation {
    pub input: Input,
    pub actual: f64,
}
pub struct Panel {
    pub columns: Vec<Feature>,
    pub rows: Vec<Observation>,
    pub next: Input,
    pub listed_suppliers: usize,
}
pub fn last_bar(series: &[Bar], cutoff: NaiveDate, asian: bool) -> Option<&Bar> {
    // At 09:00 UTC Asian exchanges have closed. Europe and America still lack a final close.
    let end = if asian { cutoff } else { cutoff.pred_opt()? };
    let n = series.partition_point(|b| b.date <= end);
    series
        .get(n.checked_sub(1)?)
        .filter(|b| end.signed_duration_since(b.date).num_days() <= 7)
}
fn last_release(releases: &[Release], date: NaiveDate) -> Option<&Release> {
    // Publication dates have no intraday time. Admit them from the following UTC day.
    let n = releases.partition_point(|r| r.published < date);
    releases
        .get(n.checked_sub(1)?)
        .filter(|r| date.signed_duration_since(r.published).num_days() <= 550)
}
impl Panel {
    pub fn build(data: &Dataset) -> Result<Self> {
        let tiers = data.graph.tiers()?;
        let root = data
            .bars
            .get(&data.graph.root)
            .context("missing target prices")?;
        ensure!(root.len() >= 7, "need at least seven target sessions");
        let suppliers: Vec<_> = data
            .graph
            .companies
            .iter()
            .filter(|c| c.id != data.graph.root)
            .collect();
        let listed_suppliers = suppliers.iter().filter(|c| c.listing.is_some()).count();
        let mut columns = Vec::new();
        for company in &suppliers {
            let names: &[&str] = if company.listing.is_some() {
                &["log_close", "return_1", "return_5"]
            } else {
                &["log_revenue", "revenue_yoy"]
            };
            for name in names {
                columns.push(Feature {
                    company_id: company.id.clone(),
                    signal: (*name).into(),
                    tier: tiers[&company.id],
                });
            }
        }
        let make_input = |i: usize, session: NaiveDate| {
            let prev = &root[i - 1];
            let week = root[i - 5].date;
            let mut features = Vec::with_capacity(columns.len());
            let (mut fresh_listings, mut same_day_asia) = (0, 0);
            for company in &suppliers {
                if let Some(listing) = &company.listing {
                    let history = &data.bars[&company.id];
                    let asian = listing.asian_close();
                    let current = last_bar(history, session, asian);
                    fresh_listings += usize::from(current.is_some());
                    same_day_asia +=
                        usize::from(asian && current.is_some_and(|b| b.date == session));
                    features.push(current.map(|b| b.close.ln()));
                    for lookback in [prev.date, week] {
                        features.push(
                            current
                                .zip(last_bar(history, lookback, asian))
                                .map(|(b, a)| (b.close / a.close).ln()),
                        );
                    }
                } else {
                    let release = data
                        .releases
                        .get(&company.id)
                        .and_then(|rs| last_release(rs, session));
                    features.push(release.map(|r| r.revenue_eur_m.ln()));
                    features.push(release.map(|r| r.revenue_eur_m / r.prior_eur_m - 1.0));
                }
            }
            Input {
                session,
                previous_session: prev.date,
                previous_close: prev.close,
                features,
                fresh_listings,
                same_day_asia,
            }
        };
        let mut rows = Vec::new();
        for i in 5..root.len() {
            if next_session(root[i - 1].date) != root[i].date {
                continue;
            }
            let input = make_input(i, root[i].date);
            if input.fresh_listings * 5 >= listed_suppliers * 4 {
                rows.push(Observation {
                    input,
                    actual: root[i].close,
                });
            }
        }
        let last = root.last().unwrap().date;
        ensure!(
            last <= data.manifest.through
                && last
                    >= data
                        .manifest
                        .through
                        .checked_sub_days(Days::new(10))
                        .unwrap_or(last),
            "stale NVDA history"
        );
        let next = make_input(root.len(), next_session(last));
        Ok(Self {
            columns,
            rows,
            next,
            listed_suppliers,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }
    fn bar(date: &str, close: f64) -> Bar {
        Bar {
            company_id: "supplier".into(),
            date: d(date),
            close,
            open: None,
            high: None,
            low: None,
            adjusted_close: None,
            volume: None,
        }
    }
    #[test]
    fn cutoff_excludes_target_day_western_bars_and_future_asian_bars() {
        let rows = [
            bar("2026-11-27", 100.),
            bar("2026-11-30", 110.),
            bar("2026-12-01", 8000.),
            bar("2026-12-02", 1.),
        ];
        assert_eq!(last_bar(&rows, d("2026-12-01"), false).unwrap().close, 110.);
        assert_eq!(last_bar(&rows, d("2026-12-01"), true).unwrap().close, 8000.);
        assert!(last_bar(&rows, d("2026-11-20"), true).is_none());
        assert!(last_bar(&rows, d("2026-12-19"), false).is_none());
    }
    #[test]
    fn private_signal_enters_after_publication_and_expires() {
        let r = Release {
            company_id: "private".into(),
            published: d("2025-12-18"),
            period_end: d("2025-09-30"),
            revenue_eur_m: 5055.,
            prior_eur_m: 4122.,
            url: String::new(),
        };
        assert!(last_release(std::slice::from_ref(&r), d("2025-12-18")).is_none());
        assert_eq!(
            last_release(std::slice::from_ref(&r), d("2025-12-19"))
                .unwrap()
                .revenue_eur_m,
            5055.
        );
        assert!(last_release(&[r], d("2028-01-01")).is_none());
    }
    #[test]
    fn changing_the_target_and_unavailable_market_closes_leaves_its_inputs_identical() {
        use crate::data::{Graph, Manifest};
        use serde_json::json;
        use std::collections::BTreeMap;
        let graph: Graph = serde_json::from_value(json!({
            "root":"nvidia","reviewed_on":"2026-11-30",
            "companies":[
                {"id":"nvidia","name":"Root","listing":{"symbol":"NVDA","exchange":"NASDAQ"}},
                {"id":"western","name":"Western","listing":{"symbol":"WEST","exchange":"NYSE"}},
                {"id":"eastern","name":"Eastern","listing":{"symbol":"1234","exchange":"TSE"}}
            ],
            "edges":[{"dependent":"nvidia","supplier":"western","capability":"memory"},
                     {"dependent":"western","supplier":"eastern","capability":"equipment"}]
        }))
        .unwrap();
        let dates: Vec<_> =
            std::iter::successors(Some(d("2026-10-01")), |date| Some(next_session(*date)))
                .take(15)
                .collect();
        let cutoff = dates[9];
        let mut bars = BTreeMap::new();
        for id in ["nvidia", "western", "eastern"] {
            let history = dates
                .iter()
                .enumerate()
                .map(|(i, date)| {
                    let mut b = bar(&date.to_string(), 100. + i as f64);
                    b.company_id = id.into();
                    b
                })
                .collect();
            bars.insert(id.into(), history);
        }
        let manifest = Manifest {
            snapshot: String::new(),
            start: dates[0],
            through: dates[14],
            retrieved_at: chrono::Utc::now(),
            graph_reviewed: graph.reviewed_on,
            edge_count: 2,
            coverage: Vec::new(),
            private_source: String::new(),
            recovered_tail_bars: BTreeMap::new(),
            recovered_from_snapshot: None,
        };
        let mut data = Dataset {
            graph,
            manifest,
            bars,
            releases: BTreeMap::new(),
        };
        let before = Panel::build(&data).unwrap();
        for (id, series) in &mut data.bars {
            for b in series {
                if b.date > cutoff || (id != "eastern" && b.date == cutoff) {
                    b.close *= 3.;
                }
            }
        }
        let after = Panel::build(&data).unwrap();
        let a = before
            .rows
            .iter()
            .find(|r| r.input.session == cutoff)
            .unwrap();
        let b = after
            .rows
            .iter()
            .find(|r| r.input.session == cutoff)
            .unwrap();
        assert_ne!(a.actual, b.actual);
        assert_eq!(a.input.previous_close, b.input.previous_close);
        assert_eq!(a.input.features, b.input.features);
    }
}
