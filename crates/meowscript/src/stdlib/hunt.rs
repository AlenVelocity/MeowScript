use super::{Package, string};
use crate::{
    Error, Interpreter, Result, Value,
    text::Str,
    value::{Arity, Builtin, Map, check_text_size},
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
            doc: "Replace every match with the third argument, taken literally.",
        },
        Builtin {
            name: "regex_split",
            arity: Arity::Exact(2),
            func: regex_split,
            doc: "Split the text wherever the pattern matches.",
        },
    ],
};

fn inputs(name: &str, args: &[Value]) -> Result<(Str, Rc<Regex>)> {
    let text = string(name, args, 0)?;
    let pattern = string(name, args, 1)?;
    if pattern.len() > 4096 {
        return Err(Error::runtime("try a shorter pattern (at most 4096 bytes)"));
    }
    thread_local! {static CACHE:RefCell<VecDeque<(Str,Rc<Regex>)>>=const{RefCell::new(VecDeque::new())};}
    CACHE.with_borrow_mut(|cache| {
        if let Some((_, re)) = cache.iter().find(|(key, _)| key == &pattern) {
            return Ok((text, re.clone()));
        }
        let re = RegexBuilder::new(&pattern)
            .nest_limit(32)
            .size_limit(128 * 1024)
            .build()
            .map_err(|e| Error::runtime(format!("invalid regular expression: {e}")))?;
        if re.captures_len() > 33 {
            return Err(Error::runtime(
                "use at most 32 capture groups, or group with (?:...)",
            ));
        }
        let re = Rc::new(re);
        if cache.len() == 8 {
            cache.pop_front();
        }
        cache.push_back((pattern, re.clone()));
        Ok((text, re))
    })
}

fn regex_test(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, re) = inputs("regex_test", args)?;
    Ok(Value::from(re.is_match(&text)))
}

fn record(text: &Str, re: &Regex, caps: Captures<'_>, bytes: &mut usize) -> Result<Value> {
    let mut named = Map::default();
    let mut groups = Vec::new();
    for (i, name) in re.capture_names().enumerate() {
        let item = if let Some(m) = caps.get(i) {
            *bytes += m.as_str().len();
            check_text_size(*bytes as f64)?;
            Value::from(m.as_str())
        } else {
            Value::Null
        };
        if let Some(name) = name {
            named.insert(name.into(), item.clone());
        }
        groups.push(item);
    }
    let mut result = Map::default();
    result.insert("text".into(), groups[0].clone());
    result.insert(
        "index".into(),
        Value::from(text.char_of(caps.get(0).unwrap().start())),
    );
    result.insert("groups".into(), Value::array(groups));
    result.insert("named".into(), Value::object(named));
    Ok(Value::object(result))
}

fn regex_find(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, re) = inputs("regex_find", args)?;
    re.captures(&text)
        .map_or(Ok(Value::Null), |c| record(&text, &re, c, &mut 0))
}

// Each search is linear, but a greedy alternative can rescan the entire
// remaining suffix before yielding a single character. Bound that sum too.
fn searches<T>(matches: impl Iterator<Item = T>, len: usize) -> impl Iterator<Item = Result<T>> {
    let mut budget = 512 * 1024 * 1024usize;
    matches.enumerate().map(move |(i, m)| {
        budget = budget.checked_sub(len.saturating_sub(i)).ok_or_else(|| {
            Error::runtime("too much text to search repeatedly, try smaller pieces")
        })?;
        if i >= 65536 {
            return Err(Error::runtime(
                "more than 65536 matches, try smaller pieces",
            ));
        }
        Ok(m)
    })
}

fn regex_all(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, re) = inputs("regex_all", args)?;
    let mut bytes = 0;
    let items = searches(re.captures_iter(&text), text.len())
        .map(|m| record(&text, &re, m?, &mut bytes))
        .collect::<Result<_>>()?;
    Ok(Value::array(items))
}

fn regex_replace(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, re) = inputs("regex_replace", args)?;
    let replacement = string("regex_replace", args, 2)?;
    let mut output = String::new();
    let mut last = 0;
    for m in searches(re.find_iter(&text), text.len()) {
        let m = m?;
        let before = &text[last..m.start()];
        check_text_size((output.len() + before.len() + replacement.len()) as f64)?;
        output.push_str(before);
        output.push_str(&replacement);
        last = m.end();
    }
    check_text_size((output.len() + text.len() - last) as f64)?;
    output.push_str(&text[last..]);
    Ok(Value::from(output))
}

fn regex_split(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let (text, re) = inputs("regex_split", args)?;
    let mut items = Vec::new();
    let mut last = 0;
    for m in searches(re.find_iter(&text), text.len()) {
        let m = m?;
        items.push(Value::from(&text[last..m.start()]));
        last = m.end();
    }
    items.push(Value::from(&text[last..]));
    Ok(Value::array(items))
}
