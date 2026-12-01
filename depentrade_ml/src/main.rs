mod calendar;
mod chart;
mod cycle;
mod data;
mod evaluate;
mod features;
mod forecast;
mod import;
mod model;
mod sentiment;
mod server;
mod train;
mod workspace;

use anyhow::{Context, Result, bail, ensure};
use chrono::{Days, NaiveDate, Utc};
use clap::{Parser, Subcommand};
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    version,
    about = "Forecast a company's closing prices from its supplier graph, prices and sentiment"
)]
struct Cli {
    #[arg(long, global = true, default_value = env!("CARGO_MANIFEST_DIR"))]
    workspace: PathBuf,
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    /// Download the full listed universe, import dated private-company disclosures and
    /// package the current sentiment store into a new dataset snapshot.
    Import {
        #[arg(long, default_value = "2014-01-01")]
        start: NaiveDate,
        #[arg(long)]
        through: Option<NaiveDate>,
    },
    /// Tune per horizon on earlier sessions, backtest later sessions, then fit on everything.
    Train {
        /// Dataset snapshot to train on (default: the active one).
        #[arg(long)]
        snapshot: Option<String>,
        /// Publish the model without making it the active one.
        #[arg(long)]
        no_activate: bool,
        /// Number of future sessions to model (1 = next session only).
        #[arg(long, default_value_t = train::DEFAULT_MAX_HORIZON)]
        max_horizon: usize,
        /// Let candidates keep the company's historical mean return (off by default).
        #[arg(long)]
        allow_drift: bool,
        /// Most recent sessions held out for reporting (63–1260).
        #[arg(long, default_value_t = train::DEFAULT_HOLDOUT)]
        holdout: usize,
        /// Train as if the data ended on this date (for replay tests with `evaluate --model`).
        #[arg(long)]
        through: Option<NaiveDate>,
    },
    /// Issue the pre-open forecast, or replay a previously issued session.
    Predict {
        /// Session the forecast was (or is) issued for.
        #[arg(long)]
        as_of: Option<NaiveDate>,
        /// Print every horizon (the forecast path) instead of the next session only.
        #[arg(long)]
        path: bool,
        /// Print the forecast for this future session (must be inside the path).
        #[arg(long)]
        target_date: Option<NaiveDate>,
    },
    /// Make a stored model or dataset snapshot the active one.
    Activate {
        #[arg(long, conflicts_with = "dataset", required_unless_present = "dataset")]
        model: Option<String>,
        #[arg(long)]
        dataset: Option<String>,
    },
    /// Collect and inspect sentiment about the companies in the graph.
    Sentiment {
        #[command(subcommand)]
        command: SentimentCommand,
    },
    /// Score archived forecasts and a frozen model's out-of-sample replay.
    Evaluate {
        /// Model to replay (default: the active model).
        #[arg(long)]
        model: Option<String>,
    },
    /// Daily routine: sentiment, import, evaluate, retrain if needed, issue the path.
    Cycle {
        #[arg(long, value_enum, default_value = "auto")]
        retrain: cycle::Retrain,
        #[arg(long, value_enum, value_delimiter = ',', default_values = ["yahoo-rss", "stocktwits", "gdelt"])]
        sources: Vec<sentiment::Source>,
        #[arg(long, default_value = "2014-01-01")]
        start: NaiveDate,
        #[arg(long, default_value_t = train::DEFAULT_MAX_HORIZON)]
        max_horizon: usize,
        /// Days of GDELT tone to request on each run.
        #[arg(long, default_value_t = 7)]
        gdelt_days: u64,
    },
    /// Serve dated forecasts to the Next.js server.
    Serve {
        #[arg(long, default_value = "127.0.0.1:8787")]
        bind: std::net::SocketAddr,
        /// Enable local dataset, training and evaluation endpoints for the operator console.
        #[arg(long)]
        console_api: bool,
    },
}
#[derive(Subcommand)]
enum SentimentCommand {
    /// Fetch from one source into the sentiment store.
    Fetch {
        #[arg(long, value_enum)]
        source: sentiment::Source,
        /// First day (GDELT only; default 90 days before `through`).
        #[arg(long)]
        start: Option<NaiveDate>,
        #[arg(long)]
        through: Option<NaiveDate>,
    },
    /// Import a CSV file (blogs, analyst targets, copy-trading exports). See `template`.
    Import { file: PathBuf },
    /// Publish a dataset snapshot with the active prices and the current sentiment store.
    Package,
    /// Per-company counts in the store.
    Status,
    /// Print a CSV template for `sentiment import`.
    Template,
}

fn print(value: &impl serde::Serialize) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(value)?);
    Ok(())
}
fn snapshot_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let home = &cli.workspace;
    let now = Utc::now();
    match cli.command {
        Command::Import { start, through } => {
            let dir = import::run(home, start, through.unwrap_or_else(|| now.date_naive()))?;
            println!("{}", dir.display());
        }
        Command::Train {
            snapshot,
            no_activate,
            max_horizon,
            allow_drift,
            holdout,
            through,
        } => {
            let mut data = match snapshot {
                Some(id) => {
                    ensure!(snapshot_id(&id), "invalid snapshot id");
                    data::Dataset::from_dir(&home.join("data").join(id))?
                }
                None => data::Dataset::load(home)?,
            };
            if let Some(through) = through {
                data.truncate(through);
            }
            let options = train::Options {
                activate: !no_activate,
                max_horizon,
                holdout,
                allow_drift,
            };
            let dir = train::run(home, &data, &options)?;
            println!("{}", dir.display());
        }
        Command::Predict {
            as_of,
            path,
            target_date,
        } => {
            if let Some(target) = target_date {
                let value = forecast::predict_path(home, as_of, now)?;
                if value["result"]["status"] != "available" {
                    return print(&value);
                }
                match forecast::path_entry(&value, target) {
                    Some(entry) => print(&serde_json::json!({
                        "as_of": value["as_of"], "issued_at": value["issued_at"],
                        "previous_close_usd": value["result"]["previous_close_usd"],
                        "model_version": value["result"]["model_version"], "forecast": entry})),
                    None => {
                        let sessions: Vec<_> = value["result"]["path"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|e| e["session"].as_str())
                            .collect();
                        bail!(
                            "{target} is outside the forecast path issued for {}: {}",
                            value["as_of"],
                            sessions.join(", ")
                        )
                    }
                }?;
            } else if path {
                print(&forecast::predict_path(home, as_of, now)?)?;
            } else {
                print(&forecast::predict(home, as_of, now)?)?;
            }
        }
        Command::Activate { model, dataset } => {
            let (dir, id) = match (model, dataset) {
                (Some(id), _) => (home.join("models"), id),
                (_, Some(id)) => (home.join("data"), id),
                _ => unreachable!(),
            };
            ensure!(snapshot_id(&id), "invalid id");
            let marker = if dir.ends_with("models") {
                "model.json"
            } else {
                "manifest.json"
            };
            ensure!(
                dir.join(&id).join(marker).is_file(),
                "{} not found",
                dir.join(&id).display()
            );
            if marker == "manifest.json" {
                data::Dataset::from_dir(&dir.join(&id))?;
            }
            data::write_json(&dir.join("current.json"), &id)?;
            println!("{}", dir.join(id).display());
        }
        Command::Sentiment { command } => match command {
            SentimentCommand::Fetch {
                source,
                start,
                through,
            } => {
                let through = through.unwrap_or_else(|| now.date_naive());
                let start = start.unwrap_or(through - Days::new(90));
                print(&sentiment::fetch(home, source, start, through, now)?)?;
            }
            SentimentCommand::Import { file } => {
                let reader =
                    std::fs::File::open(&file).with_context(|| file.display().to_string())?;
                print(&sentiment::import_csv(home, reader, now)?)?;
            }
            SentimentCommand::Package => {
                println!("{}", import::repackage(home, now)?.display());
            }
            SentimentCommand::Status => {
                let graph: data::Graph = data::json(&home.join("universe.json"))?;
                print(&sentiment::status(home, &graph)?)?;
            }
            SentimentCommand::Template => print!("{}", sentiment::template()),
        },
        Command::Evaluate { model } => print(&evaluate::run(home, now, model.as_deref())?)?,
        Command::Cycle {
            retrain,
            sources,
            start,
            max_horizon,
            gdelt_days,
        } => {
            let options = cycle::Options {
                retrain,
                sources,
                start,
                max_horizon,
                gdelt_days,
            };
            print(&cycle::run(home, &options, now)?)?;
        }
        Command::Serve { bind, console_api } => server::serve(home, bind, console_api)?,
    }
    Ok(())
}
