use super::{Package, integer, string};
use crate::{
    Error, Interpreter, Result, Value,
    parser::MAX_NESTING,
    text::MAX_BYTES,
    value::{Arity, Builtin, Map, format_number},
};
use serde::de::{self, DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
use std::cell::Cell;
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

/// Reading and writing recurse once per level, just as the parser does for a program.
const DEPTH: usize = MAX_NESTING;
/// The most values that one text may hold, the same as for `range`.
const MOST_VALUES: usize = 10_000_000;

fn too_deep() -> String {
    format!("it is nested more than {DEPTH} levels deep")
}

#[derive(Clone, Copy)]
struct Reader<'a> {
    depth: usize,
    remaining: &'a Cell<usize>,
}

impl<'de> DeserializeSeed<'de> for Reader<'_> {
    type Value = Value;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> std::result::Result<Value, D::Error> {
        let remaining =
            self.remaining.get().checked_sub(1).ok_or_else(|| {
                de::Error::custom(format!("it holds more than {MOST_VALUES} values"))
            })?;
        self.remaining.set(remaining);
        d.deserialize_any(self)
    }
}

impl Reader<'_> {
    fn child<E: de::Error>(self) -> std::result::Result<Self, E> {
        if self.depth >= DEPTH {
            return Err(E::custom(too_deep()));
        }
        Ok(Self {
            depth: self.depth + 1,
            ..self
        })
    }
}

impl<'de> Visitor<'de> for Reader<'_> {
    type Value = Value;
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("a JSON value")
    }
    fn visit_unit<E>(self) -> std::result::Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_bool<E>(self, v: bool) -> std::result::Result<Value, E> {
        Ok(Value::Bool(v))
    }
    fn visit_f64<E>(self, v: f64) -> std::result::Result<Value, E> {
        Ok(Value::Number(v))
    }
    fn visit_i64<E>(self, v: i64) -> std::result::Result<Value, E> {
        Ok(Value::Number(v as f64))
    }
    fn visit_u64<E>(self, v: u64) -> std::result::Result<Value, E> {
        Ok(Value::Number(v as f64))
    }
    fn visit_str<E>(self, v: &str) -> std::result::Result<Value, E> {
        Ok(Value::from(v))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<Value, A::Error> {
        let child = self.child()?;
        let mut items = Vec::new();
        while let Some(v) = seq.next_element_seed(child)? {
            items.push(v)
        }
        Ok(Value::array(items))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Value, A::Error> {
        let child = self.child()?;
        let mut items = Map::default();
        while let Some(key) = map.next_key::<String>()? {
            items.insert(key.into(), map.next_value_seed(child)?);
        }
        Ok(Value::object(items))
    }
}

fn from_json(_: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let text = string("from_json", args, 0)?;
    let mut input = serde_json::Deserializer::from_str(&text);
    // `Reader` has a limit of its own.
    input.disable_recursion_limit();
    let reader = Reader {
        depth: 0,
        remaining: &Cell::new(MOST_VALUES),
    };
    reader
        .deserialize(&mut input)
        .and_then(|v| input.end().map(|()| v))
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
            return Err(io::Error::other(too_deep()));
        }
        self.path.push(id);
        Ok(())
    }

    fn value(&mut self, value: &Value) -> io::Result<()> {
        match value {
            Value::Null => self.write_all(b"null"),
            Value::Bool(b) => write!(self, "{b}"),
            Value::Number(n) if !n.is_finite() => Err(io::Error::other(format!(
                "JSON has no {}",
                format_number(*n)
            ))),
            // Written out in full, these would have hundreds of digits.
            Value::Number(n) if *n != 0.0 && !(1e-7..1e21).contains(&n.abs()) => {
                write!(self, "{n:e}")
            }
            Value::Number(n) => write!(self, "{n}"),
            Value::Function(_) | Value::Builtin(_) => {
                Err(io::Error::other("JSON has no pawctions"))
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
