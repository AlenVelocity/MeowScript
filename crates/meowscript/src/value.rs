//! Strings are immutable and shared. Furrballs and objects are reference types, like in
//! JavaScript: `push` on one variable is seen through every other variable holding it.

use crate::code::FnCode;
use crate::error::{Error, Result};
use crate::interpreter::Interpreter;
use crate::module::Module;
use crate::text::{MAX_BYTES, Str, StrHasher};
use indexmap::IndexMap;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::ops::Deref;
use std::rc::Rc;

pub type Array = Rc<List>;
pub type Object = Rc<Table>;
pub type Map = IndexMap<Str, Value, StrHasher>;

#[derive(Clone)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    Str(Str),
    Array(Array),
    Object(Object),
    Function(Rc<Closure>),
    Builtin(&'static Builtin),
}

pub struct List(RefCell<Vec<Value>>);

impl Deref for List {
    type Target = RefCell<Vec<Value>>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for List {
    fn drop(&mut self) {
        bury(self.0.get_mut().drain(..));
    }
}

pub struct Table(RefCell<Map>);

impl Deref for Table {
    type Target = RefCell<Map>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for Table {
    fn drop(&mut self) {
        bury(self.0.get_mut().drain(..).map(|(_, v)| v));
    }
}

/// A variable that a pawction made inside its scope also uses. `None` until it is `scratch`ed.
pub(crate) struct Shared(RefCell<Option<Value>>);

impl Shared {
    pub fn new(value: Option<Value>) -> Rc<Shared> {
        Rc::new(Shared(RefCell::new(value)))
    }

    pub fn get(&self) -> Option<Value> {
        self.0.borrow().clone()
    }

    pub fn is_set(&self) -> bool {
        self.0.borrow().is_some()
    }

    pub fn set(&self, value: Value) {
        // The old value is dropped after the borrow ends.
        let _old = self.0.borrow_mut().replace(value);
    }

    /// Runs `change` on the whiskers in here, if that is what it holds.
    pub fn with_str<T>(&self, change: impl FnOnce(&mut Str) -> T) -> Option<T> {
        match &mut *self.0.borrow_mut() {
            Some(Value::Str(s)) => Some(change(s)),
            _ => None,
        }
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        bury(self.0.get_mut().take().into_iter());
    }
}

/// Drops the contents of a container without recursing, so a list nested a million deep doesn't
/// run out of stack on its way out: containers inside containers wait in a queue instead.
fn bury(contents: impl Iterator<Item = Value>) {
    thread_local! {
        // `None` when nobody is emptying the queue.
        static QUEUE: RefCell<Option<Vec<Value>>> = const { RefCell::new(None) };
    }
    let mut nested =
        contents.filter(|v| matches!(v, Value::Array(_) | Value::Object(_) | Value::Function(_)));
    let Some(first) = nested.next() else {
        return;
    };
    let nested = std::iter::once(first).chain(nested);
    let waiting = QUEUE.try_with(|queue| {
        let mut queue = queue.borrow_mut();
        match &mut *queue {
            Some(waiting) => {
                waiting.extend(nested);
                false
            }
            None => {
                *queue = Some(nested.collect());
                true
            }
        }
    });
    if waiting == Ok(true) {
        while let Some(value) = QUEUE.with(|q| q.borrow_mut().as_mut().and_then(Vec::pop)) {
            drop(value);
        }
        QUEUE.with(|q| *q.borrow_mut() = None);
    }
}

pub struct Closure {
    pub(crate) code: Rc<FnCode>,
    pub(crate) captured: Box<[Captured]>,
    pub(crate) module: Rc<Module>,
}

#[derive(Clone)]
pub(crate) enum Captured {
    Variable(Rc<Shared>),
    /// A named pawction that an inner one calls.
    Pawction(Rc<Closure>),
}

/// Copies values with everything that can be reached from them, pawctions and their variables
/// included. What was one thing in several places is one thing in the copy.
#[derive(Default)]
pub(crate) struct Copier {
    done: HashMap<*const (), Value>,
    shared: HashMap<*const Shared, Rc<Shared>>,
    modules: HashMap<*const Module, Rc<Module>>,
    /// Copies that are still empty, with what goes into them.
    todo: Vec<Unfinished>,
}

enum Unfinished {
    Array(Array, Array),
    Object(Object, Object),
    Shared(Rc<Shared>, Rc<Shared>),
    Module(Rc<Module>, Rc<Module>),
}

impl Copier {
    /// The copy is only complete after [`Copier::finish`].
    pub fn value(&mut self, value: &Value) -> Value {
        let address: *const () = match value {
            Value::Array(items) => Rc::as_ptr(items).cast(),
            Value::Object(map) => Rc::as_ptr(map).cast(),
            Value::Function(closure) => Rc::as_ptr(closure).cast(),
            _ => return value.clone(),
        };
        if let Some(copy) = self.done.get(&address) {
            return copy.clone();
        }
        let copy = match value {
            Value::Array(from) => {
                let to = Rc::new(List(RefCell::default()));
                self.todo.push(Unfinished::Array(from.clone(), to.clone()));
                Value::Array(to)
            }
            Value::Object(from) => {
                let to = Rc::new(Table(RefCell::default()));
                self.todo.push(Unfinished::Object(from.clone(), to.clone()));
                Value::Object(to)
            }
            Value::Function(from) => Value::Function(self.closure(from)),
            _ => unreachable!("only these have an address"),
        };
        self.done.insert(address, copy.clone());
        copy
    }

    fn closure(&mut self, from: &Rc<Closure>) -> Rc<Closure> {
        let captured = from.captured.iter().map(|captured| match captured {
            Captured::Variable(from) => {
                let known = self.shared.get(&Rc::as_ptr(from)).cloned();
                Captured::Variable(known.unwrap_or_else(|| {
                    let to = Shared::new(None);
                    self.shared.insert(Rc::as_ptr(from), to.clone());
                    self.todo.push(Unfinished::Shared(from.clone(), to.clone()));
                    to
                }))
            }
            Captured::Pawction(from) => match self.value(&Value::Function(from.clone())) {
                Value::Function(to) => Captured::Pawction(to),
                _ => unreachable!("a copy is of the same kind"),
            },
        });
        let captured = captured.collect();
        Rc::new(Closure {
            code: from.code.clone(),
            captured,
            module: self.module(&from.module),
        })
    }

    pub fn module(&mut self, from: &Rc<Module>) -> Rc<Module> {
        if let Some(copy) = self.modules.get(&Rc::as_ptr(from)) {
            return copy.clone();
        }
        let to = Module::new();
        self.modules.insert(Rc::as_ptr(from), to.clone());
        self.todo.push(Unfinished::Module(from.clone(), to.clone()));
        to
    }

    /// Fills in what the copies so far lead to.
    pub fn finish(&mut self) {
        while let Some(next) = self.todo.pop() {
            match next {
                Unfinished::Array(from, to) => {
                    let items = from.borrow().iter().map(|v| self.value(v)).collect();
                    *to.borrow_mut() = items;
                }
                Unfinished::Object(from, to) => {
                    let map = from.borrow();
                    let map = map
                        .iter()
                        .map(|(k, v)| (k.clone(), self.value(v)))
                        .collect();
                    *to.borrow_mut() = map;
                }
                Unfinished::Shared(from, to) => {
                    if let Some(value) = from.get() {
                        to.set(self.value(&value));
                    }
                }
                Unfinished::Module(from, to) => from.copy_to(&to, |value| self.value(value)),
            }
        }
    }
}

pub struct Builtin {
    pub name: &'static str,
    pub arity: Arity,
    pub func: BuiltinFn,
    pub doc: &'static str,
}

pub type BuiltinFn = fn(&mut Interpreter, &[Value]) -> Result<Value>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Arity {
    Exact(usize),
    AtLeast(usize),
    Between(usize, usize),
}

impl Arity {
    pub fn accepts(self, n: usize) -> bool {
        match self {
            Arity::Exact(k) => n == k,
            Arity::AtLeast(k) => n >= k,
            Arity::Between(lo, hi) => (lo..=hi).contains(&n),
        }
    }

    pub fn describe(self) -> String {
        let plural = |n: usize| if n == 1 { "argument" } else { "arguments" };
        match self {
            Arity::Exact(k) => format!("exactly {k} {}", plural(k)),
            Arity::AtLeast(k) => format!("at least {k} {}", plural(k)),
            Arity::Between(lo, hi) => format!("between {lo} and {hi} arguments"),
        }
    }
}

impl Value {
    pub fn array(items: Vec<Value>) -> Value {
        Value::Array(Rc::new(List(RefCell::new(items))))
    }

    pub fn object(map: Map) -> Value {
        Value::Object(Rc::new(Table(RefCell::new(map))))
    }

    pub fn str(s: impl Into<Str>) -> Value {
        Value::Str(s.into())
    }

    /// Adds what `meow` would print for this value, unless that makes `out` too long.
    pub(crate) fn write_to(&self, out: &mut String) -> Result<()> {
        use fmt::Write;
        match self {
            Value::Str(s) => {
                check_text_size((out.len() + s.len()) as f64)?;
                out.push_str(s);
                Ok(())
            }
            Value::Array(_) | Value::Object(_) => {
                self.repr_into(out, &mut Vec::new());
                check_text_size(out.len() as f64)
            }
            other => {
                let _ = write!(out, "{other}");
                check_text_size(out.len() as f64)
            }
        }
    }

    pub fn type_name(&self) -> &'static str {
        match self {
            Value::Null => "mew",
            Value::Bool(_) => "boolean",
            Value::Number(_) => "number",
            Value::Str(_) => "whiskers",
            Value::Array(_) => "furrball",
            Value::Object(_) => "object",
            Value::Function(_) | Value::Builtin(_) => "pawction",
        }
    }

    /// Zero and the empty string are truthy, so `purrhaps (count)` does not skip zero.
    pub fn is_truthy(&self) -> bool {
        !matches!(self, Value::Null | Value::Bool(false))
    }

    /// Like `Display`, but strings are quoted.
    pub fn repr(&self) -> String {
        let mut out = String::new();
        self.repr_into(&mut out, &mut Vec::new());
        out
    }

    // `inside` has the containers that are being printed around this value. One that contains
    // itself prints as `[...]` there. The same furrball can be in many places without containing
    // itself, so the text can be exponentially longer than the data: it stops at `MAX_BYTES`.
    fn repr_into(&self, out: &mut String, inside: &mut Vec<*const ()>) {
        let (address, dots) = match self {
            Value::Array(items) => (Rc::as_ptr(items).cast::<()>(), "[...]"),
            Value::Object(map) => (Rc::as_ptr(map).cast::<()>(), "{...}"),
            Value::Str(s) => return quote_into(s, out),
            other => {
                let _ = fmt::Write::write_fmt(out, format_args!("{other}"));
                return;
            }
        };
        if inside.contains(&address) {
            out.push_str(dots);
            return;
        }
        if inside.len() > 24 || out.len() > MAX_BYTES {
            out.push_str("...");
            return;
        }
        inside.push(address);
        match self {
            Value::Array(items) => {
                out.push('[');
                for (i, item) in items.borrow().iter().enumerate() {
                    if out.len() > MAX_BYTES {
                        break;
                    }
                    if i > 0 {
                        out.push_str(", ");
                    }
                    item.repr_into(out, inside);
                }
                out.push(']');
            }
            Value::Object(map) => {
                out.push('{');
                for (i, (k, v)) in map.borrow().iter().enumerate() {
                    if out.len() > MAX_BYTES {
                        break;
                    }
                    if i > 0 {
                        out.push_str(", ");
                    }
                    if is_plain_key(k) {
                        out.push_str(k);
                    } else {
                        quote_into(k, out);
                    }
                    out.push_str(": ");
                    v.repr_into(out, inside);
                }
                out.push('}');
            }
            _ => unreachable!("only containers get here"),
        }
        inside.pop();
    }
}

fn quote_into(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn is_plain_key(k: &str) -> bool {
    let mut chars = k.chars();
    match chars.next() {
        Some(c) if c == '_' || c.is_alphabetic() => chars.all(|c| c == '_' || c.is_alphanumeric()),
        _ => false,
    }
}

pub fn format_number(n: f64) -> String {
    if n.is_nan() {
        "NaN".to_string()
    } else if n.is_infinite() {
        if n > 0.0 {
            "Infinity".to_string()
        } else {
            "-Infinity".to_string()
        }
    } else if n == 0.0 {
        "0".to_string()
    } else {
        n.to_string()
    }
}

impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Value::Null => f.write_str("mew"),
            Value::Bool(true) => f.write_str("purrfect"),
            Value::Bool(false) => f.write_str("clawful"),
            Value::Number(n) => f.write_str(&format_number(*n)),
            Value::Str(s) => f.write_str(s),
            Value::Array(_) | Value::Object(_) => f.write_str(&self.repr()),
            Value::Function(c) => match &c.code.name {
                Some(name) => write!(f, "<pawction {name}>"),
                None => f.write_str("<pawction>"),
            },
            Value::Builtin(b) => write!(f, "<built-in pawction {}>", b.name),
        }
    }
}

impl fmt::Debug for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.repr())
    }
}

/// Structural for data, identity for functions.
impl PartialEq for Value {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Value::Null, Value::Null) => true,
            (Value::Bool(a), Value::Bool(b)) => a == b,
            (Value::Number(a), Value::Number(b)) => a == b,
            (Value::Str(a), Value::Str(b)) => a == b,
            (Value::Array(_), Value::Array(_)) | (Value::Object(_), Value::Object(_)) => {
                same_contents(self, other)
            }
            (Value::Function(a), Value::Function(b)) => Rc::ptr_eq(a, b),
            (Value::Builtin(a), Value::Builtin(b)) => std::ptr::eq(*a, *b),
            _ => false,
        }
    }
}

/// Compares containers with a list of pairs still to check, since they can be nested deeper than
/// the stack allows. A pair that turns up inside itself is equal unless something else differs.
fn same_contents(a: &Value, b: &Value) -> bool {
    // Remembering pairs costs more than comparing small ones twice.
    const REMEMBER_AFTER: usize = 256;
    let mut todo = vec![(a.clone(), b.clone())];
    let mut seen = HashSet::new();
    let mut checked = 0usize;
    while let Some(pair) = todo.pop() {
        let addresses = match &pair {
            (Value::Array(a), Value::Array(b)) => {
                (Rc::as_ptr(a).cast::<()>(), Rc::as_ptr(b).cast::<()>())
            }
            (Value::Object(a), Value::Object(b)) => {
                (Rc::as_ptr(a).cast::<()>(), Rc::as_ptr(b).cast::<()>())
            }
            _ => return false,
        };
        checked += 1;
        if addresses.0 == addresses.1 || (checked > REMEMBER_AFTER && !seen.insert(addresses)) {
            continue;
        }
        let mut check = |x: &Value, y: &Value| match (x, y) {
            (Value::Array(_), Value::Array(_)) | (Value::Object(_), Value::Object(_)) => {
                todo.push((x.clone(), y.clone()));
                true
            }
            _ => x == y,
        };
        let same = match &pair {
            (Value::Array(a), Value::Array(b)) => {
                let (a, b) = (a.borrow(), b.borrow());
                a.len() == b.len() && a.iter().zip(b.iter()).all(|(x, y)| check(x, y))
            }
            (Value::Object(a), Value::Object(b)) => {
                let (a, b) = (a.borrow(), b.borrow());
                a.len() == b.len() && a.iter().all(|(k, x)| b.get(k).is_some_and(|y| check(x, y)))
            }
            _ => false,
        };
        if !same {
            return false;
        }
    }
    true
}

/// The most items that one step may put in a new furrball, which take a gigabyte.
pub(crate) const MAX_ITEMS: usize = 1 << 26;

/// The most values that a built-in may make in one go. These take a gigabyte too: a piece of
/// whiskers needs about 100 bytes besides its text, and a browser has 4 GB in all.
pub(crate) const MAX_NEW: usize = 10_000_000;

pub(crate) fn check_item_count(count: usize) -> Result<()> {
    if count <= MAX_ITEMS {
        return Ok(());
    }
    Err(Error::runtime(format!(
        "that would make a furrball of {count} items, which is more than I'm willing to hold"
    )))
}

/// The error for whiskers that would be longer than [`MAX_BYTES`].
pub(crate) fn check_text_size(bytes: f64) -> Result<()> {
    if bytes <= MAX_BYTES as f64 {
        return Ok(());
    }
    Err(Error::runtime(format!(
        "that would make whiskers {} bytes long, which is more than I'm willing to hold",
        format_number(bytes)
    )))
}

impl From<f64> for Value {
    fn from(n: f64) -> Self {
        Value::Number(n)
    }
}

impl From<usize> for Value {
    fn from(n: usize) -> Self {
        Value::Number(n as f64)
    }
}

impl From<bool> for Value {
    fn from(b: bool) -> Self {
        Value::Bool(b)
    }
}

impl From<&str> for Value {
    fn from(s: &str) -> Self {
        Value::Str(s.into())
    }
}

impl From<String> for Value {
    fn from(s: String) -> Self {
        Value::Str(s.into())
    }
}

impl From<Vec<Value>> for Value {
    fn from(items: Vec<Value>) -> Self {
        Value::array(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_print_like_a_human_would_write_them() {
        assert_eq!(format_number(3.0), "3");
        assert_eq!(format_number(3.5), "3.5");
        assert_eq!(format_number(-0.0), "0");
        assert_eq!(format_number(1e21), "1000000000000000000000");
        assert_eq!(format_number(f64::INFINITY), "Infinity");
    }

    #[test]
    fn repr_quotes_nested_strings_only() {
        let v = Value::array(vec![Value::from("a"), Value::from(1.0), Value::Null]);
        assert_eq!(v.to_string(), r#"["a", 1, mew]"#);
        assert_eq!(Value::from("a").to_string(), "a");
        assert_eq!(Value::from("a\"b").repr(), r#""a\"b""#);
    }

    #[test]
    fn objects_print_in_insertion_order() {
        let mut map = Map::default();
        map.insert("name".into(), Value::from("Tom"));
        map.insert("has space".into(), Value::from(true));
        assert_eq!(
            Value::object(map).to_string(),
            r#"{name: "Tom", "has space": purrfect}"#
        );
    }

    fn holding_itself() -> Value {
        let v = Value::array(vec![Value::from(1.0)]);
        if let Value::Array(items) = &v {
            items.borrow_mut().extend([v.clone(), v.clone()]);
        }
        v
    }

    fn nested(depth: usize) -> Value {
        (0..depth).fold(Value::Null, |inner, i| {
            if i % 2 == 0 {
                Value::array(vec![inner])
            } else {
                Value::object(Map::from_iter([("n".into(), inner)]))
            }
        })
    }

    #[test]
    fn values_that_hold_themselves_print_and_compare() {
        assert_eq!(holding_itself().repr(), "[1, [...], [...]]");
        assert_eq!(holding_itself(), holding_itself());
        let twice = Value::array(vec![Value::array(vec![]); 2]);
        assert_eq!(twice.repr(), "[[], []]");
    }

    #[test]
    fn a_million_levels_compare_print_and_drop() {
        let (a, b) = (nested(1_000_000), nested(1_000_000));
        assert_eq!(a, b);
        assert_ne!(a, nested(999_999));
        assert!(a.repr().len() < 200);
    }

    #[test]
    fn equality_is_structural_for_data() {
        assert_eq!(
            Value::array(vec![Value::from(1.0)]),
            Value::array(vec![Value::from(1.0)])
        );
        assert_ne!(Value::from(1.0), Value::from("1"));
        assert_ne!(Value::Null, Value::Bool(false));
    }
}
