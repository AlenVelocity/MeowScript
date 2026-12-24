//! What the interpreter runs: a list of small steps for each pawction, with every name already
//! looked up. `compile.rs` makes it.
//!
//! Steps work on a stack of values. `a + 1` is `Local(a)`, `Number(1)`, `Binary(Add)`: two that
//! push and one that takes both and pushes the sum. Steps that jump hold the number of the step to
//! go to. The other numbers are positions in the lists of [`Tables`], or slots of the call.

use crate::ast::BinaryOp;
use crate::error::{Error, Result};
use crate::span::{SourceFile, Span};
use crate::stdlib::Package;
use crate::text::{Str, StrHasher};
use crate::types::Type;
use crate::value::{Builtin, Value};
use std::collections::HashMap;
use std::rc::Rc;

#[derive(Clone, Copy)]
pub(crate) enum Op {
    Null,
    Bool(bool),
    Number(f64),
    Text(u32),
    /// The value in a slot. The commonest [`Op::Get`], without the detour.
    Local(u32),
    Get(u32),
    Function(u32),
    Pop,

    /// Takes that many values and joins their texts.
    Join(u32),
    /// Takes that many items.
    Array(u32),
    /// Turns the value on top into an object key.
    Key,
    /// Takes that many keys, each with its value.
    Object(u32),
    Not,
    Neg,
    Typeof,
    Binary(BinaryOp),
    Index,
    Member(u32),
    /// [`Op::Index`] and [`Op::Member`] for `amew x[i] += 1`: what they look into stays there, for
    /// the [`Op::Update`] that follows.
    PeekIndex,
    PeekMember(u32),
    /// The same for a call such as `cat's speak()`. The object stays there under the pawction.
    MethodIndex,
    Method(u32),
    /// Takes a pawction and that many arguments above it.
    Call(u32),
    /// The same with an object under the pawction, which is its `self`.
    CallMethod(u32),
    Return,
    /// Checks that the value on top is of a type.
    Check(u32),
    /// Skips the default of a parameter that was given.
    IfGiven {
        slot: u32,
        to: u32,
    },
    /// Takes a value, and leaves for the `caught` around it.
    Throw,

    Define(u32),
    /// [`Op::Define`] for a loop's variable, which is a new one each time.
    DefineEach(u32),
    Assign(u32),
    /// Takes a value, what to change, and the index.
    AssignIndex,
    AssignMember(u32),
    /// Takes what to change, the index, what is there now and the other operand.
    UpdateIndex(BinaryOp),
    UpdateMember(u32, BinaryOp),
    /// `amew x = x + a + b;` can add to the whiskers in `x` without copying them. If `x` holds
    /// something else, this jumps to the ordinary way of doing it.
    UnlessWhiskers {
        place: u32,
        to: u32,
    },
    /// Turns a furrball or object into its text, before a later step changes what is in it.
    AsText,
    Append {
        place: u32,
        count: u32,
    },

    /// Makes a new shared variable in a slot.
    Fresh(u32),
    Empty(u32),
    Jump(u32),
    /// Takes a value, and jumps if it isn't truthy.
    Unless(u32),
    /// For `&&`: leaves the value there if it jumps.
    UnlessKeep(u32),
    /// For `||`: jumps if it *is* truthy, and leaves the value there if so.
    IfKeep(u32),
    Switch(u32),
    /// Takes a value, and if it equals the one below, takes that too and jumps.
    IfSame(u32),
    /// Turns the value on top into a [`Walk`](crate::interpreter::Walk) over it.
    Walk,
    /// Pushes the walk's next item, or ends the walk and jumps.
    Step(u32),
    /// Drops everything above this many values, on the way out of the middle of an expression.
    Unwind(u32),

    ImportPackage(u32),
    ImportFile(u32),
    Fail(u32),
    /// Kept a place for a step that turned out not to be needed. These are gone when compiling is
    /// done.
    Nothing,
}

impl Op {
    /// Where this may jump to, other than through a [`Switch`].
    pub fn target(&mut self) -> Option<&mut u32> {
        match self {
            Op::Jump(to)
            | Op::Unless(to)
            | Op::UnlessKeep(to)
            | Op::IfKeep(to)
            | Op::IfSame(to)
            | Op::Step(to)
            | Op::IfGiven { to, .. }
            | Op::UnlessWhiskers { to, .. } => Some(to),
            _ => None,
        }
    }
}

/// What the numbers in a pawction's steps stand for.
#[derive(Default)]
pub(crate) struct Tables {
    pub texts: Vec<Str>,
    pub places: Vec<Place>,
    pub functions: Vec<Rc<FnCode>>,
    pub switches: Vec<Switch>,
    pub packages: Vec<(&'static Package, Box<[Place]>)>,
    pub files: Vec<ImportFile>,
    pub errors: Vec<Error>,
    /// With the start of the error if a value isn't one.
    pub types: Vec<(Type, String)>,
}

/// Where a name lives.
#[derive(Clone)]
pub(crate) enum Place {
    /// A slot in the current call's frame.
    Local(u32),
    /// A slot whose variable an inner pawction uses too.
    Shared(u32),
    /// A variable of a surrounding pawction: its number in `Closure::captured`.
    Captured(u32),
    /// The pawction that is running.
    Itself,
    /// `self` where there is none.
    NoSelf,
    Global(Box<Global>),
    /// A name that is `scratch`ed further down in its scope. Until that has run, the name means
    /// whatever it means outside.
    Maybe(Box<(Place, Place)>),
    /// A name that a file `pawckage` in an inner scope may have brought: the place with what it
    /// brought, and what the name means if it isn't in there.
    Loose(Box<(Place, Str, Place)>),
    /// A place that only takes values of a type. Only changing it goes through this.
    Typed(Box<TypedPlace>),
}

#[derive(Clone)]
pub(crate) struct TypedPlace {
    pub place: Place,
    pub name: Str,
    pub ty: Type,
}

impl TypedPlace {
    pub fn check(&self, value: Value) -> Result<Value> {
        self.ty
            .check(value, format_args!("`{}` should be", self.name))
    }
}

#[derive(Clone)]
pub(crate) struct Global {
    pub place: u32,
    pub name: Str,
    pub prelude: Option<&'static Builtin>,
    /// The local names that could have been meant, for the "did you mean" hint.
    pub nearby: Rc<[Str]>,
}

/// The step that each label of a `sniff` goes to.
#[derive(Default)]
pub(crate) struct Switch {
    pub cases: Cases,
    pub otherwise: u32,
}

#[derive(Default)]
pub(crate) struct Cases {
    pub text: HashMap<Str, u32, StrHasher>,
    /// Keyed by the bits of the number, with -0 as 0.
    pub numbers: HashMap<u64, u32, StrHasher>,
    pub yes: Option<u32>,
    pub no: Option<u32>,
    pub null: Option<u32>,
}

impl Cases {
    pub fn targets(&mut self) -> impl Iterator<Item = &mut u32> {
        let named = [&mut self.yes, &mut self.no, &mut self.null];
        (self.text.values_mut())
            .chain(self.numbers.values_mut())
            .chain(named.into_iter().flatten())
    }

    pub fn number_key(n: f64) -> u64 {
        const K: u64 = 0x9E37_79B9_7F4A_7C15;
        // Whole numbers differ only in their high bits, and the table wants low ones.
        let n = if n == 0.0 { 0.0 } else { n };
        (n.to_bits() ^ (n.to_bits() >> 32)).wrapping_mul(K)
    }

    pub fn find(&self, value: &Value) -> Option<u32> {
        match value {
            Value::Str(s) => self.text.get(s).copied(),
            Value::Number(n) => self.numbers.get(&Cases::number_key(*n)).copied(),
            Value::Bool(true) => self.yes,
            Value::Bool(false) => self.no,
            Value::Null => self.null,
            _ => None,
        }
    }
}

pub(crate) struct ImportFile {
    pub path: String,
    /// Names that the scope declares itself. Anything else goes to `loose`, or to the module when
    /// there is no local scope.
    pub declared: Box<[(Str, Place)]>,
    pub loose: Option<Place>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Capture {
    Shared(u32),
    Captured(u32),
    Itself,
}

/// A `curious` block: an error in one of its steps goes on at `target`.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Handler {
    pub from: u32,
    pub to: u32,
    pub target: u32,
    /// How many values are on the stack there.
    pub depth: u32,
}

/// A pawction, or the top level of a file.
pub(crate) struct FnCode {
    pub name: Option<Str>,
    /// How many arguments it takes, and how many of them have no default.
    pub params: u32,
    pub required: u32,
    /// Where `self` goes, if anything in it says `self`.
    pub self_slot: Option<u32>,
    /// Parameters, and `self`, that an inner pawction uses.
    pub shared_params: Box<[u32]>,
    /// How many slots a call needs.
    pub frame: u32,
    pub captures: Box<[Capture]>,
    pub ops: Box<[Op]>,
    /// Where in the file each step comes from.
    pub spans: Box<[Span]>,
    pub tables: Tables,
    /// The innermost of two that are inside each other comes first.
    pub handlers: Box<[Handler]>,
    pub file: Rc<SourceFile>,
}

impl FnCode {
    /// What catches an error in the step with that number.
    pub fn handler(&self, step: usize) -> Option<Handler> {
        let step = step as u32;
        let mut handlers = self.handlers.iter().copied();
        handlers.find(|h| (h.from..h.to).contains(&step))
    }
}
