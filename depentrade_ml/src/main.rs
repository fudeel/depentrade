mod calendar;
mod chart;
mod data;
mod features;
mod forecast;
mod import;
mod model;
mod server;
mod train;
mod workspace;

use anyhow::Result;
use chrono::{NaiveDate, Utc};
use clap::{Parser, Subcommand};
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    version,
    about = "Forecast NVIDIA's next closing price from its supplier graph"
)]
struct Cli {
    #[arg(long, global = true, default_value = env!("CARGO_MANIFEST_DIR"))]
    workspace: PathBuf,
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    /// Download the full listed universe and import dated private-company disclosures.
    Import {
        #[arg(long, default_value = "2014-01-01")]
        start: NaiveDate,
        #[arg(long)]
        through: Option<NaiveDate>,
    },
    /// Tune on earlier sessions, backtest later sessions, then fit both models to the full history.
    Train,
    /// Issue the next pre-open forecast, or replay a previously issued session.
    Predict {
        #[arg(long)]
        as_of: Option<NaiveDate>,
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
fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Import { start, through } => {
            let dir = import::run(
                &cli.workspace,
                start,
                through.unwrap_or_else(|| Utc::now().date_naive()),
            )?;
            println!("{}", dir.display());
        }
        Command::Train => {
            let data = data::Dataset::load(&cli.workspace)?;
            let panel = features::Panel::build(&data)?;
            let dir = train::run(&cli.workspace, &data, &panel)?;
            println!("{}", dir.display());
        }
        Command::Predict { as_of } => println!(
            "{}",
            serde_json::to_string_pretty(&forecast::predict(&cli.workspace, as_of, Utc::now())?)?
        ),
        Command::Serve { bind, console_api } => server::serve(&cli.workspace, bind, console_api)?,
    }
    Ok(())
}
