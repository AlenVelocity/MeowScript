use super::{Package, number, object, string};
use crate::{
    Error, Interpreter, Result, Value,
    text::Str,
    value::{Arity, Builtin, Map},
};
use chrono::{
    DateTime, Datelike, FixedOffset, NaiveDate, NaiveDateTime, SecondsFormat, TimeDelta, Timelike,
};
use std::fmt::Write;

pub static PACKAGE: Package = Package {
    name: "nya:meowment",
    doc: "Dates in milliseconds since 1970-01-01 UTC.",
    constants: &[],
    builtins: &[
        Builtin {
            name: "date_parts",
            arity: Arity::Between(1, 2),
            func: date_parts,
            doc: "Break milliseconds into year, month, day, hour, minute, second, millisecond and weekday (1 is Monday). Pass purrfect for local time.",
        },
        Builtin {
            name: "make_date",
            arity: Arity::Between(1, 2),
            func: make_date,
            doc: "Turn an object with year, month and day into milliseconds. Time defaults to midnight. Pass purrfect for local time.",
        },
        Builtin {
            name: "parse_date",
            arity: Arity::Exact(1),
            func: parse_date,
            doc: "Read an ISO date or timestamp. A missing time zone means UTC.",
        },
        Builtin {
            name: "format_date",
            arity: Arity::Between(1, 3),
            func: format_date,
            doc: "Write ISO text, or give a format such as %Y-%m-%d. Pass purrfect last for local time.",
        },
    ],
};

fn local(arg: Option<&Value>) -> Result<bool> {
    match arg {
        None => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(Error::type_(
            "use purrfect for local time or clawful for UTC",
        )),
    }
}

fn range_error() -> Error {
    Error::runtime("choose a date between years 0000 and 9999")
}

fn millis(dt: NaiveDateTime) -> Result<Value> {
    if !(0..=9999).contains(&dt.year()) {
        return Err(range_error());
    }
    if dt.nanosecond() >= 1_000_000_000 {
        return Err(Error::runtime("use seconds from 0 to 59"));
    }
    Ok(Value::Number(dt.and_utc().timestamp_millis() as f64))
}

fn offset(interp: &mut Interpreter, ms: i64) -> Result<FixedOffset> {
    interp
        .host()
        .local_offset(ms)
        .and_then(FixedOffset::east_opt)
        .ok_or_else(|| Error::runtime("there's no local time zone here, try UTC"))
}

fn instant(
    interp: &mut Interpreter,
    name: &str,
    args: &[Value],
    is_local: bool,
) -> Result<DateTime<FixedOffset>> {
    let ms = number(name, args, 0)?.floor();
    if !ms.is_finite() {
        return Err(range_error());
    }
    let dt = DateTime::from_timestamp_millis(ms as i64).ok_or_else(range_error)?;
    millis(dt.naive_utc())?;
    let zone = if is_local {
        offset(interp, ms as i64)?
    } else {
        FixedOffset::east_opt(0).unwrap()
    };
    let dt = dt.with_timezone(&zone);
    millis(dt.naive_local())?;
    Ok(dt)
}

fn date_parts(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let dt = instant(interp, "date_parts", args, local(args.get(1))?)?;
    let mut parts = Map::default();
    for (k, v) in [
        ("year", dt.year() as u32),
        ("month", dt.month()),
        ("day", dt.day()),
        ("hour", dt.hour()),
        ("minute", dt.minute()),
        ("second", dt.second()),
        ("millisecond", dt.timestamp_subsec_millis()),
        ("weekday", dt.weekday().number_from_monday()),
    ] {
        parts.insert(k.into(), Value::from(f64::from(v)));
    }
    Ok(Value::object(parts))
}

fn make_date(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let parts = object("make_date", args, 0)?;
    let parts = parts.borrow();
    let field = |key: &str, required: bool| match parts.get(&Str::from(key)) {
        None if !required => Ok(0),
        Some(Value::Number(n)) if n.fract() == 0.0 && (0.0..=9999.0).contains(n) => Ok(*n as u32),
        _ => Err(Error::runtime(format!(
            "give `make_date` a whole `{key}` from 0 to 9999"
        ))),
    };
    let date = NaiveDate::from_ymd_opt(
        field("year", true)? as i32,
        field("month", true)?,
        field("day", true)?,
    )
    .ok_or_else(|| Error::runtime("that date doesn't exist, check the month and day"))?;
    let ms = field("millisecond", false)?;
    let dt = date
        .and_hms_milli_opt(
            field("hour", false)?,
            field("minute", false)?,
            field("second", false)?,
            ms,
        )
        .filter(|_| ms < 1000)
        .ok_or_else(|| {
            Error::runtime(
                "that time doesn't exist, check the hours, minutes, seconds and milliseconds",
            )
        })?;
    if !local(args.get(1))? {
        return millis(dt);
    }
    // Try the offsets on both sides of a clock change. A repeated hour
    // has two answers (take the earlier one), a skipped hour has none.
    let wall = dt.and_utc().timestamp_millis();
    let mut first = None;
    for delta in [-86400000, 0, 86400000] {
        let zone = offset(interp, wall + delta)?;
        let utc = dt - zone;
        if offset(interp, utc.and_utc().timestamp_millis())? == zone {
            first = Some(first.map_or(utc, |old: NaiveDateTime| old.min(utc)));
        }
    }
    millis(first.ok_or_else(|| Error::runtime("the local clock skipped that time, try UTC"))?)
}

/// Reads a timestamp with an offset, in UTC. RFC 3339 has no seconds in offsets, but clocks had them
/// before there were time zones: in 1900, Kolkata's were at +05:21:10.
fn timestamp(text: &str) -> Option<NaiveDateTime> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(text) {
        return Some(dt.naive_utc());
    }
    let (start, seconds) = text.rsplit_once(':')?;
    let dt = DateTime::parse_from_rfc3339(start).ok()?;
    let is_offset = start.ends_with(|c: char| c.is_ascii_digit());
    if !is_offset || seconds.len() != 2 || !seconds.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let seconds = TimeDelta::seconds(seconds.parse().ok().filter(|s| *s < 60)?);
    let is_west = start[..start.len() - "00:00".len()].ends_with(['-', '\u{2212}']);
    let dt = dt.naive_utc();
    // Adding to it would hide a leap second from `millis`, which refuses those.
    if dt.nanosecond() >= 1_000_000_000 {
        return Some(dt);
    }
    Some(if is_west { dt + seconds } else { dt - seconds })
}

fn parse_date(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let text = string("parse_date", args, 0)?;
    if let Some(dt) = timestamp(&text) {
        return millis(dt);
    }
    if let Ok(date) = NaiveDate::parse_from_str(&text, "%Y-%m-%d") {
        return millis(date.into());
    }
    let dt = text
        .parse::<NaiveDateTime>()
        .map_err(|_| Error::runtime("try an ISO date like 2024-02-29 or 2024-02-29T12:30:00Z"))?;
    millis(dt)
}

fn format_date(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (fmt, zone) = match args.get(1) {
        None | Some(Value::Bool(_)) if args.len() < 3 => (None, args.get(1)),
        _ => (Some(string("format_date", args, 1)?), args.get(2)),
    };
    let dt = instant(interp, "format_date", args, local(zone)?)?;
    let Some(fmt) = fmt else {
        if dt.offset().local_minus_utc() % 60 != 0 {
            let exact = dt.format("%Y-%m-%dT%H:%M:%S%.3f%::z");
            return Ok(Value::from(exact.to_string()));
        }
        return Ok(Value::from(dt.to_rfc3339_opts(SecondsFormat::Millis, true)));
    };
    if fmt.len() > 4096 {
        return Err(Error::runtime("use a date format of at most 4096 bytes"));
    }
    let mut out = String::new();
    write!(out, "{}", dt.format(&fmt))
        .map_err(|_| Error::runtime("unknown date format, try %Y-%m-%d"))?;
    Ok(Value::from(out))
}
