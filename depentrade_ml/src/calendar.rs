use chrono::{DateTime, Datelike, Days, NaiveDate, TimeZone, Utc, Weekday};

// Historical labels use actual NVDA sessions. These exchange rules also identify the
// next prospective session and prevent a missing quote from creating a multi-day label.
fn observed(date: NaiveDate) -> NaiveDate {
    match date.weekday() {
        Weekday::Sat => date - Days::new(1),
        Weekday::Sun => date + Days::new(1),
        _ => date,
    }
}
fn easter(year: i32) -> NaiveDate {
    let a = year % 19;
    let b = year / 100;
    let c = year % 100;
    let h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let n = h + l - 7 * m + 114;
    NaiveDate::from_ymd_opt(year, (n / 31) as u32, (n % 31 + 1) as u32).unwrap()
}
pub fn is_session(d: NaiveDate) -> bool {
    let (year, month, day, wd) = (d.year(), d.month(), d.day(), d.weekday());
    if matches!(wd, Weekday::Sat | Weekday::Sun) {
        return false;
    }
    let date = |m, n| NaiveDate::from_ymd_opt(year, m, n).unwrap();
    let holiday = (month == 1 && (day == 1 || (day == 2 && wd == Weekday::Mon)))
        || (matches!(month, 1 | 2) && wd == Weekday::Mon && (15..=21).contains(&day))
        || d == easter(year) - Days::new(2)
        || (month == 5 && wd == Weekday::Mon && day >= 25)
        || (year >= 2022 && d == observed(date(6, 19)))
        || d == observed(date(7, 4))
        || (month == 9 && wd == Weekday::Mon && day <= 7)
        || (month == 11 && wd == Weekday::Thu && (22..=28).contains(&day))
        || d == observed(date(12, 25))
        || matches!(
            (year, month, day),
            (2018, 12, 5) | (2025, 1, 9) | (2012, 10, 29) | (2012, 10, 30)
        );
    !holiday
}
pub fn next_session(mut date: NaiveDate) -> NaiveDate {
    loop {
        date = date.succ_opt().expect("exchange date in range");
        if is_session(date) {
            return date;
        }
    }
}
pub fn closing_time(date: NaiveDate) -> DateTime<Utc> {
    let early =
        (date.month() == 11 && date.weekday() == Weekday::Fri && (23..=29).contains(&date.day()))
            || matches!((date.month(), date.day()), (7, 3) | (12, 24));
    let hour = if early { 13 } else { 16 };
    chrono_tz::America::New_York
        .from_local_datetime(&date.and_hms_opt(hour, 0, 0).unwrap())
        .single()
        .unwrap()
        .to_utc()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn holidays_half_days_and_next_session() {
        let d = |s: &str| s.parse::<NaiveDate>().unwrap();
        assert_eq!(next_session(d("2025-01-08")), d("2025-01-10"));
        assert_eq!(next_session(d("2026-04-02")), d("2026-04-06"));
        assert_eq!(next_session(d("2026-11-25")), d("2026-11-27"));
        assert_eq!(next_session(d("2021-12-30")), d("2021-12-31"));
        assert_eq!(
            closing_time(d("2026-11-27")).to_rfc3339(),
            "2026-11-27T18:00:00+00:00"
        );
    }
}
