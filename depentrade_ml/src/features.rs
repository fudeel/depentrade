use crate::{
    calendar::next_session,
    data::{Bar, Company, Dataset, Release},
    sentiment,
};
use anyhow::{Context, Result, ensure};
use chrono::{DateTime, Days, NaiveDate, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Which family of signals a column belongs to. Feature sets are unions of groups.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Group {
    /// Supplier log price levels and private log revenue (only the level model uses them).
    SupplierLevel,
    /// Per-supplier 1- and 5-session returns.
    Supplier,
    /// Private suppliers' annual revenue growth.
    Private,
    /// Criticality- and tier-weighted aggregates over the supplier graph.
    Graph,
    /// The examined company's own recent returns and volatility (optional controls).
    Root,
    /// News, blog, crowd and target-price signals aggregated over the supplier graph.
    SupplierSentiment,
    /// The same signals for the examined company itself.
    RootSentiment,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Feature {
    pub company_id: String,
    pub signal: String,
    pub tier: usize,
    pub group: Group,
}

#[derive(Clone, Debug)]
pub struct Input {
    pub session: NaiveDate,
    /// Index of `session` in the root's price history (its length for the next session).
    pub index: usize,
    pub previous_session: NaiveDate,
    pub previous_close: f64,
    pub features: Vec<Option<f64>>,
    pub fresh_listings: usize,
    pub same_day_asia: usize,
    /// Sentiment rows inside the recent window, for suppliers and for the root.
    pub supplier_sentiment_items: usize,
    pub root_sentiment_items: usize,
}

pub struct Observation {
    pub input: Input,
    /// Closes of `input.session` and the following consecutive sessions:
    /// `future[h - 1]` is the label for horizon h.
    pub future: Vec<(NaiveDate, f64)>,
}
impl Observation {
    pub fn actual(&self) -> f64 {
        self.future[0].1
    }
    pub fn label(&self, horizon: usize) -> Option<(NaiveDate, f64)> {
        self.future.get(horizon.checked_sub(1)?).copied()
    }
}

pub struct Panel {
    pub columns: Vec<Feature>,
    pub rows: Vec<Observation>,
    pub next: Input,
    pub listed_suppliers: usize,
}

pub fn cutoff(session: NaiveDate) -> DateTime<Utc> {
    session.and_hms_opt(9, 0, 0).unwrap().and_utc()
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

const GRAPH_SIGNALS: &[&str] = &[
    "return_1",
    "return_1_asia_same_session",
    "return_1_tier1",
    "return_1_tier2_plus",
    "return_5",
    "return_20",
    "breadth_1",
    "dispersion_1",
];
const ROOT_SIGNALS: &[&str] = &["return_1", "return_5", "volatility_20"];
const SENTIMENT_SIGNALS: &[&str] = &[
    "news_tone",
    "news_tone_change",
    "news_volume_shock",
    "crowd_tone",
    "target_upside",
];
/// Company id used for columns that summarise the whole supplier graph.
pub const GRAPH_ID: &str = "graph";

fn weighted_mean(values: impl IntoIterator<Item = (f64, f64)>) -> Option<f64> {
    let (mut sw, mut sx) = (0.0, 0.0);
    for (w, x) in values {
        if x.is_finite() && w > 0.0 {
            sw += w;
            sx += w * x;
        }
    }
    (sw > 0.0).then(|| sx / sw)
}

#[derive(Default, Clone, Copy)]
struct Sentiment {
    news: Option<(f64, f64)>,
    news_base: Option<(f64, f64)>,
    crowd: Option<(f64, f64)>,
    target: Option<f64>,
}

/// Builds point-in-time inputs. Shared by training, forecasting and attribution, which
/// rebuilds an input with one supplier (or tier) removed.
pub struct Builder<'a> {
    data: &'a Dataset,
    root: &'a [Bar],
    suppliers: Vec<&'a Company>,
    tiers: BTreeMap<String, usize>,
    weights: BTreeMap<String, f64>,
    index: sentiment::Index,
    pub columns: Vec<Feature>,
    pub listed_suppliers: usize,
}

impl<'a> Builder<'a> {
    pub fn new(data: &'a Dataset) -> Result<Self> {
        let tiers = data.graph.tiers()?;
        let weights = data.graph.supplier_weights()?;
        let root = data
            .bars
            .get(&data.graph.root)
            .context("missing target prices")?;
        let suppliers: Vec<_> = data
            .graph
            .companies
            .iter()
            .filter(|c| c.id != data.graph.root)
            .collect();
        let listed_suppliers = suppliers.iter().filter(|c| c.listing.is_some()).count();
        let mut columns = Vec::new();
        let mut push = |company_id: &str, signal: &str, tier: usize, group: Group| {
            columns.push(Feature {
                company_id: company_id.into(),
                signal: signal.into(),
                tier,
                group,
            })
        };
        for company in &suppliers {
            let tier = tiers[&company.id];
            if company.listing.is_some() {
                push(&company.id, "log_close", tier, Group::SupplierLevel);
                push(&company.id, "return_1", tier, Group::Supplier);
                push(&company.id, "return_5", tier, Group::Supplier);
            } else {
                push(&company.id, "log_revenue", tier, Group::SupplierLevel);
                push(&company.id, "revenue_yoy", tier, Group::Private);
            }
        }
        for s in GRAPH_SIGNALS {
            push(GRAPH_ID, s, 0, Group::Graph);
        }
        for s in ROOT_SIGNALS {
            push(&data.graph.root, s, 0, Group::Root);
        }
        for s in SENTIMENT_SIGNALS {
            push(GRAPH_ID, s, 0, Group::SupplierSentiment);
        }
        for s in SENTIMENT_SIGNALS {
            push(&data.graph.root, s, 0, Group::RootSentiment);
        }
        Ok(Self {
            data,
            root,
            suppliers,
            tiers,
            weights,
            index: sentiment::Index::new(&data.sentiment),
            columns,
            listed_suppliers,
        })
    }

    pub fn root(&self) -> &'a [Bar] {
        self.root
    }

    pub fn supplier_ids(&self) -> Vec<&'a str> {
        self.suppliers.iter().map(|c| c.id.as_str()).collect()
    }

    pub fn tier(&self, id: &str) -> usize {
        self.tiers.get(id).copied().unwrap_or(0)
    }

    fn sentiment(&self, company: &str, session: NaiveDate, previous: NaiveDate) -> Sentiment {
        let cut = cutoff(session);
        let recent = cutoff(previous).min(cut - TimeDelta::hours(24));
        let month = cut - TimeDelta::days(30);
        let crowd_from = recent.min(cut - TimeDelta::days(3));
        Sentiment {
            news: self.index.news(company, recent, cut),
            news_base: self.index.news(company, month, recent),
            crowd: self.index.crowd(company, crowd_from, cut),
            target: self.index.target(company, cut - TimeDelta::days(90), cut),
        }
    }

    /// Input for root index `i` (the session being forecast is `session`; `root[i - 1]` is
    /// the previous close). Suppliers in `exclude` are treated as having no data.
    pub fn input(&self, i: usize, session: NaiveDate, exclude: &BTreeSet<&str>) -> Input {
        let root = self.root;
        let prev = &root[i - 1];
        let week = root[i.saturating_sub(5)].date;
        let month = (i >= 20).then(|| root[i - 20].date);
        let mut features = Vec::with_capacity(self.columns.len());
        let (mut fresh_listings, mut same_day_asia) = (0, 0);
        // (weight, tier, asian same-session, return_1, return_5, return_20)
        let mut moves = Vec::new();
        for company in &self.suppliers {
            let skip = exclude.contains(company.id.as_str());
            if let Some(listing) = &company.listing {
                let history = &self.data.bars[&company.id];
                let asian = listing.asian_close();
                let current = if skip {
                    None
                } else {
                    last_bar(history, session, asian)
                };
                fresh_listings += usize::from(current.is_some());
                let same = asian && current.is_some_and(|b| b.date == session);
                same_day_asia += usize::from(same);
                let ret = |lookback: NaiveDate| {
                    current
                        .zip(last_bar(history, lookback, asian))
                        .map(|(b, a)| (b.close / a.close).ln())
                };
                let (r1, r5) = (ret(prev.date), ret(week));
                features.push(current.map(|b| b.close.ln()));
                features.push(r1);
                features.push(r5);
                if let Some(r1) = r1 {
                    moves.push((
                        self.weights.get(&company.id).copied().unwrap_or(0.5),
                        self.tiers[&company.id],
                        same,
                        r1,
                        r5,
                        month.and_then(ret),
                    ));
                }
            } else {
                let release = (!skip)
                    .then(|| self.data.releases.get(&company.id))
                    .flatten()
                    .and_then(|rs| last_release(rs, session));
                features.push(release.map(|r| r.revenue_eur_m.ln()));
                features.push(release.map(|r| r.revenue_eur_m / r.prior_eur_m - 1.0));
            }
        }
        // Graph aggregates.
        let mean1 = weighted_mean(moves.iter().map(|m| (m.0, m.3)));
        features.push(mean1);
        features.push(weighted_mean(
            moves.iter().filter(|m| m.2).map(|m| (m.0, m.3)),
        ));
        features.push(weighted_mean(
            moves.iter().filter(|m| m.1 == 1).map(|m| (m.0, m.3)),
        ));
        features.push(weighted_mean(
            moves.iter().filter(|m| m.1 >= 2).map(|m| (m.0, m.3)),
        ));
        features.push(weighted_mean(
            moves.iter().filter_map(|m| Some((m.0, m.4?))),
        ));
        features.push(weighted_mean(
            moves.iter().filter_map(|m| Some((m.0, m.5?))),
        ));
        features.push(weighted_mean(
            moves
                .iter()
                .map(|m| (m.0, if m.3 > 0.0 { 0.5 } else { -0.5 })),
        ));
        features.push(mean1.filter(|_| moves.len() >= 3).and_then(|mu| {
            weighted_mean(moves.iter().map(|m| (m.0, (m.3 - mu).powi(2)))).map(f64::sqrt)
        }));
        // Root controls use closes through the previous session only.
        let log_ret = |a: usize, b: usize| (root[a].close / root[b].close).ln();
        features.push((i >= 2).then(|| log_ret(i - 1, i - 2)));
        features.push((i >= 6).then(|| log_ret(i - 1, i - 6)));
        features.push((i >= 21).then(|| {
            let r: Vec<f64> = (i - 20..i).map(|k| log_ret(k, k - 1)).collect();
            let mu = r.iter().sum::<f64>() / r.len() as f64;
            (r.iter().map(|x| (x - mu).powi(2)).sum::<f64>() / r.len() as f64).sqrt()
        }));
        // Sentiment, aggregated over suppliers with the same weights as prices.
        let mut supplier_sentiment_items = 0usize;
        let mut rows = Vec::new();
        for company in &self.suppliers {
            if exclude.contains(company.id.as_str()) {
                continue;
            }
            let s = self.sentiment(&company.id, session, prev.date);
            supplier_sentiment_items += s.news.map_or(0, |n| n.0 as usize);
            supplier_sentiment_items += s.crowd.map_or(0, |n| n.0 as usize);
            let close = company.listing.as_ref().and_then(|l| {
                last_bar(&self.data.bars[&company.id], session, l.asian_close()).map(|b| b.close)
            });
            rows.push((
                self.weights.get(&company.id).copied().unwrap_or(0.5),
                s,
                close,
            ));
        }
        features.extend(sentiment_features(&rows, session, prev.date));
        let own = self.sentiment(&self.data.graph.root, session, prev.date);
        let root_sentiment_items =
            own.news.map_or(0, |n| n.0 as usize) + own.crowd.map_or(0, |n| n.0 as usize);
        features.extend(sentiment_features(
            &[(1.0, own, Some(prev.close))],
            session,
            prev.date,
        ));
        Input {
            session,
            index: i,
            previous_session: prev.date,
            previous_close: prev.close,
            features,
            fresh_listings,
            same_day_asia,
            supplier_sentiment_items,
            root_sentiment_items,
        }
    }
}

fn sentiment_features(
    rows: &[(f64, Sentiment, Option<f64>)],
    session: NaiveDate,
    previous: NaiveDate,
) -> [Option<f64>; 5] {
    let cut = cutoff(session);
    let recent_from = cutoff(previous).min(cut - TimeDelta::hours(24));
    let recent_days = ((cut - recent_from).num_hours() as f64 / 24.0).max(1.0);
    let base_days =
        ((recent_from - (cut - TimeDelta::days(30))).num_hours() as f64 / 24.0).max(1.0);
    [
        weighted_mean(rows.iter().filter_map(|(w, s, _)| Some((*w, s.news?.1)))),
        weighted_mean(
            rows.iter()
                .filter_map(|(w, s, _)| Some((*w, s.news?.1 - s.news_base?.1))),
        ),
        weighted_mean(rows.iter().filter_map(|(w, s, _)| {
            let base = s.news_base?.0;
            let recent = s.news.map_or(0.0, |n| n.0);
            Some((
                *w,
                (1.0 + recent / recent_days).ln() - (1.0 + base / base_days).ln(),
            ))
        })),
        weighted_mean(rows.iter().filter_map(|(w, s, _)| Some((*w, s.crowd?.1)))),
        weighted_mean(
            rows.iter()
                .filter_map(|(w, s, close)| Some((*w, (s.target? / (*close)?).ln()))),
        ),
    ]
}

impl Panel {
    /// Rows for every eligible session with labels for up to `max_horizon` consecutive
    /// sessions, plus the input for the next session after the data.
    pub fn build(data: &Dataset, max_horizon: usize) -> Result<Self> {
        ensure!(max_horizon >= 1, "the horizon must be at least one session");
        let builder = Builder::new(data)?;
        let root = builder.root();
        ensure!(root.len() >= 7, "need at least seven target sessions");
        let none = BTreeSet::new();
        let mut rows = Vec::new();
        for i in 5..root.len() {
            if next_session(root[i - 1].date) != root[i].date {
                continue;
            }
            let input = builder.input(i, root[i].date, &none);
            if input.fresh_listings * 5 < builder.listed_suppliers * 4 {
                continue;
            }
            let mut future = vec![(root[i].date, root[i].close)];
            for j in i + 1..(i + max_horizon).min(root.len()) {
                if next_session(root[j - 1].date) != root[j].date {
                    break;
                }
                future.push((root[j].date, root[j].close));
            }
            rows.push(Observation { input, future });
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
            "stale target history"
        );
        let next = builder.input(root.len(), next_session(last), &none);
        Ok(Self {
            columns: builder.columns.clone(),
            listed_suppliers: builder.listed_suppliers,
            rows,
            next,
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::data::{Graph, Manifest};
    use serde_json::json;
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
    /// A three-company dataset (root, western tier-1, eastern tier-2) on consecutive sessions.
    pub(crate) fn dataset(sessions: usize, close: impl Fn(&str, usize) -> f64) -> Dataset {
        let graph: Graph = serde_json::from_value(json!({
            "root":"nvidia","reviewed_on":"2026-11-30",
            "companies":[
                {"id":"nvidia","name":"Root","listing":{"symbol":"NVDA","exchange":"NASDAQ"}},
                {"id":"western","name":"Western","listing":{"symbol":"WEST","exchange":"NYSE"}},
                {"id":"eastern","name":"Eastern","listing":{"symbol":"1234","exchange":"TSE"}}
            ],
            "edges":[{"dependent":"nvidia","supplier":"western","capability":"memory","criticality":"critical"},
                     {"dependent":"western","supplier":"eastern","capability":"equipment","criticality":"high"}]
        }))
        .unwrap();
        let dates: Vec<_> =
            std::iter::successors(Some(d("2020-01-02")), |date| Some(next_session(*date)))
                .take(sessions)
                .collect();
        let mut bars = BTreeMap::new();
        for id in ["nvidia", "western", "eastern"] {
            let history = dates
                .iter()
                .enumerate()
                .map(|(i, date)| {
                    let mut b = bar(&date.to_string(), close(id, i));
                    b.company_id = id.into();
                    b
                })
                .collect();
            bars.insert(id.into(), history);
        }
        let manifest = Manifest {
            snapshot: String::new(),
            start: dates[0],
            through: *dates.last().unwrap(),
            retrieved_at: chrono::Utc::now(),
            graph_reviewed: graph.reviewed_on,
            edge_count: 2,
            coverage: Vec::new(),
            private_source: String::new(),
            recovered_tail_bars: BTreeMap::new(),
            recovered_from_snapshot: None,
            sentiment: None,
        };
        Dataset {
            graph,
            manifest,
            bars,
            releases: BTreeMap::new(),
            sentiment: Vec::new(),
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
        let mut data = dataset(40, |_, i| 100. + i as f64);
        let before = Panel::build(&data, 3).unwrap();
        let cutoff_day = before.rows[20].input.session;
        for (id, series) in &mut data.bars {
            for b in series {
                if b.date > cutoff_day || (id != "eastern" && b.date == cutoff_day) {
                    b.close *= 3.;
                }
            }
        }
        let after = Panel::build(&data, 3).unwrap();
        let find = |p: &Panel| {
            p.rows
                .iter()
                .position(|r| r.input.session == cutoff_day)
                .unwrap()
        };
        let (a, b) = (&before.rows[find(&before)], &after.rows[find(&after)]);
        assert_ne!(a.actual(), b.actual());
        assert_eq!(a.input.previous_close, b.input.previous_close);
        assert_eq!(a.input.features, b.input.features);
    }
    #[test]
    fn truncation_hides_later_prices_and_sentiment() {
        let mut data = dataset(40, |_, i| 100. + i as f64);
        let cut = data.bars["nvidia"][29].date;
        data.sentiment.push(sentiment::Item {
            published_at: cutoff(data.bars["nvidia"][35].date),
            company_id: "western".into(),
            source: "test".into(),
            channel: sentiment::Channel::News,
            kind: sentiment::Kind::Tone,
            value: 0.5,
            items: 1,
            reference: "late".into(),
            retrieved_at: cutoff(data.bars["nvidia"][35].date),
        });
        data.truncate(cut);
        assert!(data.bars.values().all(|s| s.last().unwrap().date == cut));
        assert_eq!(data.manifest.through, cut);
        assert!(data.sentiment.is_empty());
        let panel = Panel::build(&data, 2).unwrap();
        assert_eq!(panel.next.session, next_session(cut));
    }
    #[test]
    fn horizon_labels_follow_consecutive_sessions_and_stop_at_the_data_end() {
        let data = dataset(30, |_, i| 100. + i as f64);
        let panel = Panel::build(&data, 4).unwrap();
        let last = panel.rows.last().unwrap();
        assert_eq!(last.future.len(), 1);
        let r = &panel.rows[10];
        assert_eq!(r.future.len(), 4);
        assert_eq!(
            r.label(3).unwrap().0,
            next_session(next_session(r.input.session))
        );
        assert!(r.label(5).is_none());
    }
    #[test]
    fn sentiment_uses_only_items_before_the_cutoff_and_exclusion_removes_a_supplier() {
        let mut data = dataset(30, |_, i| 100. + i as f64);
        let panel = Panel::build(&data, 1).unwrap();
        let row = &panel.rows[20].input;
        let cut = cutoff(row.session);
        let item = |t: DateTime<Utc>, company: &str, v: f64, r: &str| sentiment::Item {
            published_at: t,
            company_id: company.into(),
            source: "test".into(),
            channel: sentiment::Channel::News,
            kind: sentiment::Kind::Tone,
            value: v,
            items: 1,
            reference: r.into(),
            retrieved_at: t,
        };
        data.sentiment = vec![
            item(cut - TimeDelta::hours(2), "eastern", 0.8, "a"),
            item(cut, "eastern", -1.0, "b"),
            item(cut - TimeDelta::hours(3), "western", 0.2, "c"),
        ];
        let builder = Builder::new(&data).unwrap();
        let col = builder
            .columns
            .iter()
            .position(|c| c.group == Group::SupplierSentiment && c.signal == "news_tone")
            .unwrap();
        let full = builder.input(row.index, row.session, &BTreeSet::new());
        // western weight 1 (critical, tier 1), eastern 0.375 (high, tier 2); the item at the
        // cutoff is excluded.
        let expected = (1.0 * 0.2 + 0.375 * 0.8) / 1.375;
        assert!((full.features[col].unwrap() - expected).abs() < 1e-12);
        let without = builder.input(row.index, row.session, &BTreeSet::from(["western"]));
        assert!((without.features[col].unwrap() - 0.8).abs() < 1e-12);
        assert_eq!(full.supplier_sentiment_items, 2);
    }
}
