use super::{Package, string, string::furrball};
use crate::{
    Error, Interpreter, Result, Value,
    text::Str,
    value::{Arity, Builtin, MAX_NEW, Map, check_text_size},
};
use regex_lite::{Captures, Regex, RegexBuilder};
use std::{cell::RefCell, collections::VecDeque, rc::Rc};

pub static PACKAGE: Package = Package {
    name: "nya:hunt",
    doc: "Regular expressions. Give the text first, then the pattern.",
    constants: &[],
    builtins: &[
        Builtin {
            name: "regex_test",
            arity: Arity::Exact(2),
            func: regex_test,
            doc: "Whether the pattern matches anywhere in the text.",
        },
        Builtin {
            name: "regex_find",
            arity: Arity::Exact(2),
            func: regex_find,
            doc: "The first match as { text, index, groups, named }, or mew.",
        },
        Builtin {
            name: "regex_all",
            arity: Arity::Exact(2),
            func: regex_all,
            doc: "Every non-overlapping match in order.",
        },
        Builtin {
            name: "regex_replace",
            arity: Arity::Exact(3),
            func: regex_replace,
            doc: "Replace every match with the third argument: whiskers, taken literally, or a pawction that gets the match and returns what to put there.",
        },
        Builtin {
            name: "regex_split",
            arity: Arity::Exact(2),
            func: regex_split,
            doc: "Split the text wherever the pattern matches.",
        },
    ],
};

/// A compiled pattern, and the keys of its matches, which they all share.
struct Pattern {
    regex: Regex,
    names: Vec<Option<Str>>,
    fields: [Str; 4],
}

fn inputs(name: &str, args: &[Value]) -> Result<(Str, Rc<Pattern>)> {
    let text = string(name, args, 0)?;
    let pattern = string(name, args, 1)?;
    if pattern.len() > 4096 {
        return Err(Error::runtime("try a shorter pattern (at most 4096 bytes)"));
    }
    // Patterns are often written inside a loop, and take longer to compile than to run.
    const KEPT: usize = 32;
    thread_local! {
        static CACHE: RefCell<VecDeque<(Str, Rc<Pattern>)>> = const { RefCell::new(VecDeque::new()) };
    }
    CACHE.with_borrow_mut(|cache| {
        if let Some((_, known)) = cache.iter().find(|(key, _)| key == &pattern) {
            return Ok((text, known.clone()));
        }
        let regex = RegexBuilder::new(&pattern)
            .nest_limit(32)
            .size_limit(1024 * 1024)
            .build()
            .map_err(|e| Error::runtime(format!("invalid regular expression: {e}")))?;
        if regex.captures_len() > 33 {
            return Err(Error::runtime(
                "use at most 32 capture groups, or group with (?:...)",
            ));
        }
        let compiled = Rc::new(Pattern {
            names: regex.capture_names().map(|n| n.map(Str::from)).collect(),
            fields: ["text", "index", "groups", "named"].map(Str::from),
            regex,
        });
        if cache.len() == KEPT {
            cache.pop_front();
        }
        cache.push_back((pattern, compiled.clone()));
        Ok((text, compiled))
    })
}

fn regex_test(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, pattern) = inputs("regex_test", args)?;
    Ok(Value::from(pattern.regex.is_match(&text)))
}

fn record(text: &Str, pattern: &Pattern, caps: Captures<'_>, bytes: &mut usize) -> Result<Value> {
    let mut named = Map::default();
    let mut groups = Vec::with_capacity(caps.len());
    for (i, name) in pattern.names.iter().enumerate() {
        let item = if let Some(m) = caps.get(i) {
            *bytes += m.as_str().len();
            check_text_size(*bytes as f64)?;
            Value::from(m.as_str())
        } else {
            Value::Null
        };
        if let Some(name) = name {
            named.insert(name.clone(), item.clone());
        }
        groups.push(item);
    }
    let values = [
        groups[0].clone(),
        Value::from(text.char_of(caps.get(0).unwrap().start())),
        Value::array(groups),
        Value::object(named),
    ];
    let result: Map = pattern.fields.iter().cloned().zip(values).collect();
    Ok(Value::object(result))
}

fn regex_find(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, pattern) = inputs("regex_find", args)?;
    pattern
        .regex
        .captures(&text)
        .map_or(Ok(Value::Null), |c| record(&text, &pattern, c, &mut 0))
}

fn regex_all(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, pattern) = inputs("regex_all", args)?;
    // Each one is an object with a furrball in it, so they take far more memory than the text.
    let most = 1_000_000.min(MAX_NEW / pattern.names.len());
    let mut items = Vec::new();
    let mut bytes = 0;
    for caps in pattern.regex.captures_iter(&text) {
        if items.len() == most {
            return Err(Error::runtime(format!(
                "there are more than {most} matches; search a smaller piece of the text"
            )));
        }
        items.push(record(&text, &pattern, caps, &mut bytes)?);
    }
    Ok(Value::array(items))
}

fn regex_replace(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, pattern) = inputs("regex_replace", args)?;
    let mut output = String::new();
    let mut last = 0;
    if let Value::Function(_) | Value::Builtin(_) = &args[2] {
        for caps in pattern.regex.captures_iter(&text) {
            let whole = caps.get(0).expect("a match has a whole");
            output.push_str(&text[last..whole.start()]);
            last = whole.end();
            let found = record(&text, &pattern, caps, &mut 0)?;
            interp
                .call(&args[2], &[found], None)?
                .write_to(&mut output)?;
        }
    } else {
        let replacement = string("regex_replace", args, 2)?;
        for whole in pattern.regex.find_iter(&text) {
            output.push_str(&text[last..whole.start()]);
            last = whole.end();
            Value::Str(replacement.clone()).write_to(&mut output)?;
        }
    }
    check_text_size((output.len() + text.len() - last) as f64)?;
    output.push_str(&text[last..]);
    Ok(Value::from(output))
}

fn regex_split(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, pattern) = inputs("regex_split", args)?;
    furrball(pattern.regex.split(&text).map(Value::from))
}
