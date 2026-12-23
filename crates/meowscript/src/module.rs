//! The top-level names of one file, or of a whole REPL session.

use crate::error::Result;
use crate::span::SourceFile;
use crate::text::{Str, StrHasher};
use crate::types::Type;
use crate::value::Value;
use indexmap::IndexMap;
use std::cell::RefCell;
use std::rc::Rc;

pub struct Module {
    // A name gets its place when code that mentions it is compiled, and a value once it is
    // `scratch`ed. Places never move, so compiled code refers to them by number.
    names: RefCell<IndexMap<Str, Name, StrHasher>>,
}

#[derive(Default)]
struct Name {
    value: Option<Value>,
    ty: Option<Type>,
}

impl Module {
    pub fn new() -> Rc<Module> {
        Rc::new(Module {
            names: RefCell::default(),
        })
    }

    pub(crate) fn place(&self, name: &Str) -> u32 {
        let mut names = self.names.borrow_mut();
        let entry = names.entry(name.clone());
        let at = entry.index();
        entry.or_default();
        at as u32
    }

    pub(crate) fn get(&self, place: u32) -> Option<Value> {
        self.names.borrow()[place as usize].value.clone()
    }

    pub(crate) fn is_set(&self, place: u32) -> bool {
        self.names.borrow()[place as usize].value.is_some()
    }

    /// `scratch`: gives a name a value, and maybe a type for the ones after it.
    pub(crate) fn set(&self, place: u32, value: Value, ty: Option<Type>) {
        let value = Some(value);
        // The old value is dropped after the borrow ends.
        let _old = std::mem::replace(
            &mut self.names.borrow_mut()[place as usize],
            Name { value, ty },
        );
    }

    /// `amew`: gives a name another value.
    pub(crate) fn change(&self, place: u32, mut value: Value) -> Result<()> {
        let mut names = self.names.borrow_mut();
        let (name, known) = names.get_index_mut(place as usize).expect("it has a place");
        if let Some(ty) = known.ty {
            value = ty.check(value, format_args!("`{name}` should be"))?;
        }
        let _old = known.value.replace(value);
        drop(names);
        Ok(())
    }

    /// Runs `change` on the whiskers held at a place, if that is what it holds.
    pub(crate) fn with_str<T>(&self, place: u32, change: impl FnOnce(&mut Str) -> T) -> Option<T> {
        match &mut self.names.borrow_mut()[place as usize].value {
            Some(Value::Str(s)) => Some(change(s)),
            _ => None,
        }
    }

    pub fn define(&self, name: impl Into<Str>, value: Value) {
        let place = self.place(&name.into());
        self.set(place, value, None);
    }

    /// Gives another module all the names of this one, at the same places.
    pub(crate) fn copy_to(&self, to: &Module, mut copy: impl FnMut(&Value) -> Value) {
        let names = self.names.borrow();
        let copies = names.iter().map(|(name, known)| {
            let value = known.value.as_ref().map(&mut copy);
            (
                name.clone(),
                Name {
                    value,
                    ty: known.ty,
                },
            )
        });
        *to.names.borrow_mut() = copies.collect();
    }

    pub fn bindings(&self) -> Vec<(Str, Value)> {
        let names = self.names.borrow();
        names
            .iter()
            .filter_map(|(k, v)| Some((k.clone(), v.value.clone()?)))
            .collect()
    }

    /// Whether only the pawctions among its own names still hold on to it.
    pub(crate) fn is_forgotten(self: &Rc<Module>) -> bool {
        let names = self.names.borrow();
        let own = names.values().filter(|name| match &name.value {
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
            .map(|name| name.value.take())
            .collect();
        drop(values);
    }
}

/// A file that a `pawckage` has loaded.
pub(crate) struct Loaded {
    pub file: Rc<SourceFile>,
    pub module: Rc<Module>,
}
