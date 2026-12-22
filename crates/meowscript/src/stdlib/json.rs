use super::{Package, integer, string};
use crate::{
    Error, Interpreter, Result, Value,
    text::MAX_BYTES,
    value::{Arity, Builtin, Map},
};
use serde_json::Value as Json;
use std::{
    io::{self, Write},
    rc::Rc,
};

pub static PACKAGE: Package = Package {
    name: "nya:jsonya",
    doc: "Reading and writing JSON in key order.",
    constants: &[],
    builtins: &[
        Builtin {
            name: "from_json",
            arity: Arity::Exact(1),
            func: from_json,
            doc: "Read one JSON value from whiskers.",
        },
        Builtin {
            name: "to_json",
            arity: Arity::Between(1, 2),
            func: to_json,
            doc: "Write compact JSON, or give an indentation of 1 to 10 spaces.",
        },
    ],
};

const DEPTH: usize = 48;

// Bound the tree before serde_json allocates it. Only count punctuation
// outside strings, leaving all syntax checks to the JSON parser.
fn check_shape(text: &str) -> Result<()> {
    let mut quoted = false;
    let mut escaped = false;
    let mut depth = 0usize;
    let mut count = 0;
    for (i, b) in text.bytes().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        match b {
            b'\\' if quoted => escaped = true,
            b'"' => quoted = !quoted,
            _ if quoted => (),
            b'[' | b'{' => {
                depth += 1;
                count += 1;
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            b',' => count += 1,
            _ => (),
        }
        if depth > DEPTH || count > 500_000 {
            let prefix = &text[..i];
            let line = prefix.lines().count() + usize::from(prefix.ends_with('\n'));
            let column = prefix.rsplit('\n').next().unwrap_or("").chars().count() + 1;
            return Err(Error::runtime(format!(
                "JSON is too large at line {line} column {column}, try fewer than 500000 containers and commas and at most {DEPTH} levels"
            )));
        }
    }
    Ok(())
}

fn convert(json: Json) -> Value {
    match json {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(b),
        Json::Number(n) => Value::Number(n.as_f64().unwrap()),
        Json::String(s) => Value::from(s),
        Json::Array(items) => Value::array(items.into_iter().map(convert).collect()),
        Json::Object(items) => Value::object(
            items
                .into_iter()
                .map(|(k, v)| (k.into(), convert(v)))
                .collect::<Map>(),
        ),
    }
}

fn from_json(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let text = string("from_json", args, 0)?;
    check_shape(&text)?;
    serde_json::from_str(&text)
        .map(convert)
        .map_err(|e| Error::runtime(format!("invalid JSON: {e}")))
}

fn to_json(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let indent = if args.len() == 2 {
        integer("to_json", args, 1)?
    } else {
        0
    };
    if !(0..=10).contains(&indent) {
        return Err(Error::runtime(
            "give `to_json` an indentation from 0 to 10 spaces",
        ));
    }
    encode(&args[0], indent as usize).map(Value::from)
}

pub(super) fn encode(value: &Value, indent: usize) -> Result<String> {
    let mut out = Output {
        bytes: Vec::new(),
        path: Vec::new(),
        indent,
    };
    out.value(value)
        .map_err(|e| Error::runtime(format!("can't write JSON: {e}")))?;
    String::from_utf8(out.bytes).map_err(|_| Error::runtime("invalid UTF-8 in JSON"))
}

struct Output {
    bytes: Vec<u8>,
    path: Vec<*const ()>,
    indent: usize,
}

impl Write for Output {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_BYTES - self.bytes.len() {
            return Err(io::Error::other("the result would exceed 256 MB"));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Output {
    fn newline(&mut self) -> io::Result<()> {
        if self.indent != 0 {
            self.write_all(b"\n")?;
            self.write_all(&[b' '; DEPTH * 10][..self.indent * self.path.len()])?;
        }
        Ok(())
    }

    fn enter(&mut self, id: *const ()) -> io::Result<()> {
        if self.path.contains(&id) {
            return Err(io::Error::other("a container holds itself"));
        }
        if self.path.len() >= DEPTH {
            return Err(io::Error::other("try nesting at most 48 levels deep"));
        }
        self.path.push(id);
        Ok(())
    }

    fn value(&mut self, value: &Value) -> io::Result<()> {
        match value {
            Value::Null => self.write_all(b"null"),
            Value::Bool(b) => write!(self, "{b}"),
            Value::Number(n) if n.is_finite() => write!(self, "{n}"),
            Value::Number(_) => Err(io::Error::other("use a finite number")),
            Value::Function(_) | Value::Builtin(_) => {
                Err(io::Error::other("leave out the pawction"))
            }
            Value::Str(s) => Ok(serde_json::to_writer(self, s.as_str())?),
            Value::Object(o) => {
                self.enter(Rc::as_ptr(o).cast())?;
                self.write_all(b"{")?;
                let items = o.borrow();
                for (i, (k, v)) in items.iter().enumerate() {
                    if i != 0 {
                        self.write_all(b",")?
                    }
                    self.newline()?;
                    serde_json::to_writer(&mut *self, k.as_str())?;
                    self.write_all(if self.indent == 0 { b":" } else { b": " })?;
                    self.value(v)?;
                }
                self.path.pop();
                if !items.is_empty() {
                    self.newline()?
                }
                self.write_all(b"}")
            }
            Value::Array(a) => {
                self.enter(Rc::as_ptr(a).cast())?;
                self.write_all(b"[")?;
                let items = a.borrow();
                for (i, v) in items.iter().enumerate() {
                    if i != 0 {
                        self.write_all(b",")?
                    }
                    self.newline()?;
                    self.value(v)?;
                }
                self.path.pop();
                if !items.is_empty() {
                    self.newline()?
                }
                self.write_all(b"]")
            }
        }
    }
}
