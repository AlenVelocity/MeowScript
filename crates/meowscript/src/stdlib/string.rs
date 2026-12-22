use super::array::{INCLUDES, INDEX_OF, REVERSE, SLICE};
use super::{Package, integer, string};
use crate::error::{Error, Result};
use crate::interpreter::{Interpreter, array_index};
use crate::text::Str;
use crate::value::{Arity, Builtin, MAX_NEW, Value, check_text_size};

pub static PACKAGE: Package = Package {
    name: "nya:whiskers",
    doc: "Everything for whiskers (strings).",
    builtins: &[
        Builtin {
            name: "in_whiskers",
            arity: Arity::Exact(1),
            func: in_whiskers,
            doc: "Turn anything into whiskers, the way `meow` would print it.",
        },
        Builtin {
            name: "pawrse",
            arity: Arity::Exact(1),
            func: pawrse,
            doc: "Read a number out of whiskers, or mew if there isn't one.",
        },
        Builtin {
            name: "replace",
            arity: Arity::Exact(3),
            func: replace,
            doc: "Replace every occurrence of `from` with `to`.",
        },
        Builtin {
            name: "split",
            arity: Arity::Between(1, 2),
            func: split,
            doc: "Split into a furrball on a separator. With no separator, splits on whitespace.",
        },
        Builtin {
            name: "upper",
            arity: Arity::Exact(1),
            func: upper,
            doc: "SHOUTING.",
        },
        Builtin {
            name: "lower",
            arity: Arity::Exact(1),
            func: lower,
            doc: "whispering.",
        },
        Builtin {
            name: "trim",
            arity: Arity::Exact(1),
            func: trim,
            doc: "Strip whitespace from both ends.",
        },
        Builtin {
            name: "starts_with",
            arity: Arity::Exact(2),
            func: starts_with,
            doc: "Whether the whiskers begin with the given prefix.",
        },
        Builtin {
            name: "ends_with",
            arity: Arity::Exact(2),
            func: ends_with,
            doc: "Whether the whiskers end with the given suffix.",
        },
        INCLUDES,
        INDEX_OF,
        Builtin {
            name: "chars",
            arity: Arity::Exact(1),
            func: chars,
            doc: "A furrball of the individual characters.",
        },
        Builtin {
            name: "code_at",
            arity: Arity::Exact(2),
            func: code_at,
            doc: "The Unicode number of the character at an index, or mew past the end.",
        },
        Builtin {
            name: "from_code",
            arity: Arity::Exact(1),
            func: from_code,
            doc: "The character with that Unicode number, or mew if there isn't one.",
        },
        Builtin {
            name: "repeat",
            arity: Arity::Exact(2),
            func: repeat,
            doc: "The whiskers repeated that many times. Same as `*`.",
        },
        Builtin {
            name: "pad_start",
            arity: Arity::Between(2, 3),
            func: pad_start,
            doc: "Pad on the left to a width, with spaces or the given filler.",
        },
        Builtin {
            name: "pad_end",
            arity: Arity::Between(2, 3),
            func: pad_end,
            doc: "Pad on the right to a width, with spaces or the given filler.",
        },
        REVERSE,
        SLICE,
    ],
    constants: &[],
};

fn in_whiskers(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    Ok(Value::from(args[0].to_string()))
}

fn pawrse(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    Ok(match &args[0] {
        Value::Number(n) => Value::Number(*n),
        Value::Str(s) => s
            .trim()
            .parse::<f64>()
            .map(Value::Number)
            .unwrap_or(Value::Null),
        _ => Value::Null,
    })
}

pub(super) fn furrball(items: impl Iterator<Item = Value>) -> Result<Value> {
    let items: Vec<Value> = items.take(MAX_NEW + 1).collect();
    if items.len() > MAX_NEW {
        return Err(Error::runtime(format!(
            "that would make more than {MAX_NEW} pieces, which is more than I'm willing to hold"
        )));
    }
    Ok(Value::array(items))
}

fn replace(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("replace", args, 0)?;
    let from = string("replace", args, 1)?;
    let to = string("replace", args, 2)?;
    if from.is_empty() {
        return Err(Error::runtime(
            "`replace` can't replace an empty string; there's nothing to find",
        ));
    }
    if to.len() > from.len() {
        let grown = s.matches(&*from).count() as f64 * (to.len() - from.len()) as f64;
        check_text_size(s.len() as f64 + grown)?;
    }
    Ok(Value::from(s.replace(&*from, &to)))
}

fn split(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("split", args, 0)?;
    if args.len() == 1 {
        return furrball(s.split_whitespace().map(Value::from));
    }
    let sep = string("split", args, 1)?;
    if sep.is_empty() {
        furrball(s.chars().map(|c| Value::Str(Str::from_char(c))))
    } else {
        furrball(s.split(&*sep).map(Value::from))
    }
}

fn upper(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let changed = string("upper", args, 0)?.to_uppercase();
    // Some letters become longer: `ß` turns into `SS`.
    check_text_size(changed.len() as f64)?;
    Ok(Value::from(changed))
}

fn lower(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let changed = string("lower", args, 0)?.to_lowercase();
    check_text_size(changed.len() as f64)?;
    Ok(Value::from(changed))
}

fn trim(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    Ok(Value::from(string("trim", args, 0)?.trim()))
}

fn starts_with(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("starts_with", args, 0)?;
    let prefix = string("starts_with", args, 1)?;
    Ok(Value::Bool(s.starts_with(&*prefix)))
}

fn ends_with(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("ends_with", args, 0)?;
    let suffix = string("ends_with", args, 1)?;
    Ok(Value::Bool(s.ends_with(&*suffix)))
}

fn chars(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("chars", args, 0)?;
    furrball(s.chars().map(|c| Value::Str(Str::from_char(c))))
}

fn code_at(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("code_at", args, 0)?;
    let at = integer("code_at", args, 1)?;
    let found = array_index(at as f64, s.char_len()).and_then(|i| s.char_at(i));
    Ok(found.map_or(Value::Null, |c| Value::from(c as usize)))
}

fn from_code(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let code = u32::try_from(integer("from_code", args, 0)?).ok();
    let found = code.and_then(char::from_u32).map(Str::from_char);
    Ok(found.map_or(Value::Null, Value::Str))
}

fn repeat(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let s = string("repeat", args, 0)?;
    let n = integer("repeat", args, 1)?;
    if n < 0 {
        return Err(Error::type_(
            "`repeat` can't repeat something a negative number of times",
        ));
    }
    check_text_size(s.len() as f64 * n as f64)?;
    Ok(Value::from(s.repeat(n as usize)))
}

fn pad(fname: &str, args: &[Value], at_start: bool) -> Result<Value> {
    let s = string(fname, args, 0)?;
    let width = integer(fname, args, 1)?.max(0) as usize;
    let fill = match args.get(2) {
        Some(_) => string(fname, args, 2)?,
        None => " ".into(),
    };
    let len = s.char_len();
    if fill.is_empty() || len >= width {
        return Ok(Value::Str(s));
    }
    let missing = width - len;
    let (times, rest) = (missing / fill.char_len(), missing % fill.char_len());
    let rest = fill.slice(0, rest);
    check_text_size((s.len() + rest.len()) as f64 + times as f64 * fill.len() as f64)?;
    let padding = fill.repeat(times) + &rest;
    Ok(Value::from(if at_start {
        format!("{padding}{s}")
    } else {
        format!("{s}{padding}")
    }))
}

fn pad_start(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    pad("pad_start", args, true)
}

fn pad_end(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    pad("pad_end", args, false)
}
