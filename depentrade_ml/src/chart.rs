use crate::train::ForecastRow;
use anyhow::Result;
use plotters::prelude::*;
use std::path::Path;

pub fn write(dir: &Path) -> Result<()> {
    let rows: Vec<ForecastRow> = csv::Reader::from_path(dir.join("holdout.csv"))?
        .deserialize()
        .collect::<Result<_, _>>()?;
    let last = rows.len() - 1;
    let file = dir.join("backtest.svg");
    let root = SVGBackend::new(&file, (1080, 660)).into_drawing_area();
    root.fill(&WHITE)?;
    let (upper, lower) = root.split_vertically(405);
    let peak = rows
        .iter()
        .flat_map(|r| [r.actual_usd, r.expected_usd, r.supplier_only_usd])
        .fold(0., f64::max);
    let date = |x: &usize| rows[(*x).min(last)].session.format("%b %Y").to_string();
    let mut plot = ChartBuilder::on(&upper)
        .margin(18)
        .x_label_area_size(32)
        .y_label_area_size(58)
        .caption(
            "NVIDIA closing price on held-out sessions",
            ("sans-serif", 24),
        )
        .build_cartesian_2d(0usize..last, 0f64..peak * 1.05)?;
    plot.configure_mesh()
        .x_labels(8)
        .x_label_formatter(&date)
        .y_desc("USD per share")
        .light_line_style(RGBColor(235, 238, 240))
        .draw()?;
    type Series = (&'static str, RGBColor, fn(&ForecastRow) -> f64);
    let series: [Series; 3] = [
        ("Suppliers alone", RGBColor(175, 99, 53), |r| {
            r.supplier_only_usd
        }),
        ("Observed close", RGBColor(28, 38, 64), |r| r.actual_usd),
        ("Selected forecast", RGBColor(26, 146, 153), |r| {
            r.expected_usd
        }),
    ];
    for (name, color, value) in series {
        plot.draw_series(LineSeries::new(
            rows.iter().enumerate().map(|(i, r)| (i, value(r))),
            color.stroke_width(2),
        ))?
        .label(name)
        .legend(move |(x, y)| PathElement::new([(x, y), (x + 18, y)], color.stroke_width(3)));
    }
    plot.configure_series_labels()
        .position(SeriesLabelPosition::UpperLeft)
        .background_style(WHITE.mix(0.92))
        .draw()?;
    let mut total = 0.;
    let saved: Vec<_> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            total +=
                (r.previous_close_usd - r.actual_usd).abs() - (r.expected_usd - r.actual_usd).abs();
            (i, total)
        })
        .collect();
    let min = saved.iter().map(|p| p.1).fold(0., f64::min);
    let max = saved.iter().map(|p| p.1).fold(0., f64::max);
    let pad = ((max - min) * 0.1).max(0.01);
    let mut gain = ChartBuilder::on(&lower)
        .margin(18)
        .x_label_area_size(33)
        .y_label_area_size(58)
        .caption(
            "Cumulative absolute error saved versus carrying forward the previous close",
            ("sans-serif", 19),
        )
        .build_cartesian_2d(0usize..last, (min - pad)..(max + pad))?;
    gain.configure_mesh()
        .x_labels(8)
        .x_label_formatter(&date)
        .y_desc("USD saved")
        .light_line_style(RGBColor(235, 238, 240))
        .draw()?;
    gain.draw_series(LineSeries::new(
        [(0, 0.), (last, 0.)],
        RGBColor(130, 135, 144),
    ))?;
    gain.draw_series(LineSeries::new(
        saved,
        RGBColor(26, 120, 114).stroke_width(2),
    ))?;
    root.present()?;
    Ok(())
}
