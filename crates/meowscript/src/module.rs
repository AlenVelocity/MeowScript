//! The top-level names of one file, or of a whole REPL session.

use crate::span::SourceFile;
use crate::text::{Str, StrHasher};
use crate::value::Value;
use indexmap::IndexMap;
use std::cell::RefCell;
use std::rc::Rc;

pub struct Module {
    // A name gets its place when code that mentions it is compiled, and a value once it is
    // `scratch`ed. Places never move, so compiled code refers to them by number.
    names: RefCell<IndexMap<Str, Option<Value>, StrHasher>>,
    /// Where `pawckage "./file.meow"` looks.
    dir: RefCell<Option<String>>,
}

impl Module {
    pub fn new(dir: Option<String>) -> Rc<Module> {
        Rc::new(Module {
            names: RefCell::default(),
            dir: RefCell::new(dir),
        })
    }

    pub fn dir(&self) -> Option<String> {
        self.dir.borrow().clone()
    }

    pub fn set_dir(&self, dir: Option<String>) {
        *self.dir.borrow_mut() = dir;
    }

    pub(crate) fn place(&self, name: &Str) -> u32 {
        let mut names = self.names.borrow_mut();
        let entry = names.entry(name.clone());
        let at = entry.index();
        entry.or_insert(None);
        at as u32
    }

    pub(crate) fn get(&self, place: u32) -> Option<Value> {
        self.names.borrow()[place as usize].clone()
    }

    pub(crate) fn is_set(&self, place: u32) -> bool {
        self.names.borrow()[place as usize].is_some()
    }

    pub(crate) fn set(&self, place: u32, value: Value) {
        // The old value is dropped after the borrow ends.
        let _old = self.names.borrow_mut()[place as usize].replace(value);
    }

    /// Runs `change` on the whiskers held at a place, if that is what it holds.
    pub(crate) fn with_str<T>(&self, place: u32, change: impl FnOnce(&mut Str) -> T) -> Option<T> {
        match &mut self.names.borrow_mut()[place as usize] {
            Some(Value::Str(s)) => Some(change(s)),
            _ => None,
        }
    }

    pub fn define(&self, name: impl Into<Str>, value: Value) {
        let place = self.place(&name.into());
        self.set(place, value);
    }

    pub fn bindings(&self) -> Vec<(Str, Value)> {
        let names = self.names.borrow();
        names
            .iter()
            .filter_map(|(k, v)| Some((k.clone(), v.clone()?)))
            .collect()
    }

    /// Whether only the pawctions among its own names still hold on to it.
    pub(crate) fn is_forgotten(self: &Rc<Module>) -> bool {
        let names = self.names.borrow();
        let own = names.values().filter(|value| match value {
            Some(Value::Function(f)) => Rc::strong_count(f) == 1 && Rc::ptr_eq(&f.module, self),
            _ => false,
        });
        Rc::strong_count(self) == 1 + own.count()
    }

    /// Lets go of every value. Top-level pawctions hold on to their module, so a module that is
    /// done with would otherwise never be freed.
    pub(crate) fn clear(&self) {
        let values: Vec<_> = self
            .names
            .borrow_mut()
            .values_mut()
            .map(Option::take)
            .collect();
        drop(values);
    }
}

/// A file that a `pawckage` has loaded.
pub(crate) struct Loaded {
    pub file: Rc<SourceFile>,
    pub module: Rc<Module>,
}
