//! Runs [`crate::code`]. The values that steps work on and the calls that are going on are kept in
//! two lists, so how deep a program can recurse doesn't depend on the stack of the thread, which
//! in a browser is small. Only a built-in that calls a pawction, and a `pawckage` of a file, make
//! [`Interpreter::execute`] call itself.

use crate::ast::BinaryOp;
use crate::code::*;
use crate::compile::compile;
use crate::error::{Error, Result};
use crate::host::Host;
use crate::module::{Loaded, Module};
use crate::parser::parse;
use crate::rng::Rng;
use crate::span::{SourceFile, Span, line_number};
use crate::stdlib;
use crate::text::Str;
use crate::value::{
    Arity, Captured, Closure, Copier, Map, Shared, Value, check_item_count, check_text_size,
    format_number,
};
use std::collections::HashMap;
use std::rc::Rc;

pub const MAX_CALL_DEPTH: usize = 10_000;
const MAX_IMPORT_DEPTH: usize = 32;
/// What a thread can be expected to have when nobody says. See [`Interpreter::set_stack_budget`].
const DEFAULT_STACK_BUDGET: usize = 1024 * 1024;

enum Slot {
    Empty,
    Value(Value),
    Shared(Rc<Shared>),
    Walk(Box<Walk>),
}

/// What is left of the thing a `fur` goes over.
enum Walk {
    Count { next: f64, end: f64 },
    Items(std::vec::IntoIter<Value>),
    Letters { text: Str, at: usize },
    Keys(std::vec::IntoIter<Str>),
}

impl Walk {
    /// The items as they are now: the loop's body may change the furrball.
    fn over(value: Value) -> Result<Walk> {
        Ok(match value {
            Value::Number(n) if n >= 0.0 && n.fract() == 0.0 => Walk::Count { next: 0.0, end: n },
            Value::Number(n) => {
                return Err(Error::type_(format!(
                    "`fur` over a number counts from 0 up to it, so it needs a whole number of at least 0, not {}",
                    format_number(n)
                )));
            }
            Value::Array(items) => Walk::Items(items.borrow().clone().into_iter()),
            Value::Str(text) => Walk::Letters { text, at: 0 },
            Value::Object(map) => {
                let keys: Vec<Str> = map.borrow().keys().cloned().collect();
                Walk::Keys(keys.into_iter())
            }
            other => {
                return Err(Error::type_(format!(
                    "`fur` can walk over a furrball, whiskers, object, or number, not a {}",
                    other.type_name()
                )));
            }
        })
    }

    fn next(&mut self) -> Option<Value> {
        match self {
            Walk::Count { next, end } => {
                let i = *next;
                *next += 1.0;
                (i < *end).then_some(Value::Number(i))
            }
            Walk::Items(items) => items.next(),
            Walk::Letters { text, at } => {
                let letter = text[*at..].chars().next()?;
                *at += letter.len_utf8();
                Some(Value::Str(Str::from_char(letter)))
            }
            Walk::Keys(keys) => keys.next().map(Value::Str),
        }
    }
}

/// A call that is going on.
struct Call {
    closure: Rc<Closure>,
    /// Where its slots start on the stack. The values it works on come after them, and the slot
    /// before them is where its own value goes.
    base: usize,
    /// The number of the next step.
    at: usize,
}

pub struct Interpreter {
    host: Box<dyn Host>,
    module: Rc<Module>,
    /// Where source that isn't in a file finds its `pawckage`s.
    base_dir: Option<String>,
    /// The files that have been imported, by their full path.
    loaded: HashMap<String, Loaded>,
    /// The files whose import is still going on, with the path that asked for each.
    loading: Vec<(String, String)>,
    rng: Rng,
    /// The `litter`s that are going on, one inside the other, with the next number to call `dibs` on.
    pub(crate) litters: Vec<u32>,
    stack: Vec<Slot>,
    /// The calls that wait for the one that is running.
    calls: Vec<Call>,
    /// How many calls are going on, and how many of them a built-in or a `pawckage` made.
    depth: usize,
    nested: usize,
    /// How deep the calls may go: that many pawctions, on top of the files that are running.
    deepest: usize,
    stack_budget: usize,
    /// The address that the native stack must not grow past.
    stack_floor: usize,
}

impl Interpreter {
    pub fn new(host: impl Host + 'static) -> Self {
        Self::with_boxed_host(Box::new(host))
    }

    pub fn with_boxed_host(mut host: Box<dyn Host>) -> Self {
        let seed = host.random_seed();
        Self {
            host,
            module: Module::new(),
            base_dir: None,
            loaded: HashMap::new(),
            litters: Vec::new(),
            loading: Vec::new(),
            rng: Rng::seeded(seed),
            stack: Vec::new(),
            calls: Vec::new(),
            depth: 0,
            nested: 0,
            deepest: MAX_CALL_DEPTH,
            stack_budget: DEFAULT_STACK_BUDGET,
            stack_floor: 0,
        }
    }

    pub fn host(&mut self) -> &mut dyn Host {
        &mut *self.host
    }

    pub fn rng(&mut self) -> &mut Rng {
        &mut self.rng
    }

    pub fn reseed(&mut self, seed: u64) {
        self.rng = Rng::seeded(seed);
    }

    /// Where relative `pawckage "./file.meow"` paths resolve from in source that isn't in a file.
    /// In a file, they resolve from the folder that it is in.
    pub fn set_base_dir(&mut self, dir: Option<String>) {
        self.base_dir = dir;
    }

    /// How many bytes of the thread's stack a program may use. Pawctions don't need any to call
    /// each other, but a built-in that calls a pawction does, and so does a `pawckage` of a file.
    /// A program that needs more gets an error. Leave some of the real stack out of the budget, a
    /// few hundred kilobytes, for whatever runs below the last check. WebAssembly has a stack
    /// that can't be measured, so there this does nothing and a fixed number of calls is allowed.
    pub fn set_stack_budget(&mut self, bytes: usize) {
        self.stack_budget = bytes;
    }

    /// Runs in the current global scope, so a REPL can call it repeatedly. Returns the value of
    /// the last expression statement.
    pub fn run(&mut self, source: &str) -> Result<Value> {
        self.run_program(source, None)
    }

    /// Runs a program that is a file, so that its `pawckage`s are found next to it, and one that
    /// leads back to the program itself is an error instead of a second run.
    pub fn run_as(&mut self, path: &str, source: &str) -> Result<Value> {
        self.run_program(source, Some(path))
    }

    fn run_program(&mut self, source: &str, path: Option<&str>) -> Result<Value> {
        let file = Rc::new(SourceFile {
            name: path.map(str::to_string),
            text: source.to_string(),
        });
        let key = path.map(|path| self.host.canonical_path(path));
        let module = self.module.clone();
        self.loading
            .push((key.unwrap_or_default(), path.unwrap_or_default().into()));
        let result = self.run_file(&file, &module);
        self.loading.pop();
        result
    }

    /// Calls a pawction from a built-in. `span` is where the call is, if the program made it.
    pub fn call(&mut self, callee: &Value, args: &[Value], span: Option<Span>) -> Result<Value> {
        let result = self.call_any(callee, args, span);
        match self.nested {
            0 => result.map_err(Error::spelled_out),
            _ => result,
        }
    }

    fn call_any(&mut self, callee: &Value, args: &[Value], span: Option<Span>) -> Result<Value> {
        let Value::Function(closure) = callee else {
            // `apply(apply, ...)` goes from built-in to built-in without any pawction between.
            return self.nest(|interp| interp.call_other(callee, args, span));
        };
        let below = self.stack.len();
        self.stack.push(Slot::Empty);
        self.stack.extend(args.iter().cloned().map(Slot::Value));
        let result = match self.start(closure.clone(), below + 1, None) {
            Ok(call) => self.execute(call).map_err(|mut e| {
                if let Some(span) = span {
                    e.passed(closure.code.name.clone(), span);
                }
                e
            }),
            Err(e) => Err(span.into_iter().fold(e, Error::or_at)),
        };
        self.stack.truncate(below);
        result
    }

    /// Calls a pawction in a copy of the program, which is gone afterwards.
    pub(crate) fn call_apart(&mut self, callee: &Value, args: &[Value]) -> Result<Value> {
        let mut copier = Copier::default();
        let callee = copier.value(callee);
        let loaded = self.loaded.iter().map(|(path, loaded)| {
            let (file, module) = (loaded.file.clone(), copier.module(&loaded.module));
            (path.clone(), Loaded { file, module })
        });
        let loaded = loaded.collect();
        let module = copier.module(&self.module);
        copier.finish();
        drop(copier);

        let loaded = std::mem::replace(&mut self.loaded, loaded);
        let module = std::mem::replace(&mut self.module, module);
        let rng = self.rng.clone();
        let result = self.call(&callee, args, None);
        self.rng = rng;
        let own = std::mem::replace(&mut self.loaded, loaded);
        for loaded in own.into_values() {
            loaded.module.clear();
        }
        std::mem::replace(&mut self.module, module).clear();
        result
    }

    /// Whether a pawction that `litter` called is running.
    pub(crate) fn is_apart(&self) -> bool {
        !self.litters.is_empty()
    }

    pub fn print(&mut self, line: &str) {
        self.host.print(line);
    }

    fn run_file(&mut self, file: &Rc<SourceFile>, module: &Rc<Module>) -> Result<Value> {
        let code = parse(&file.text)
            .map(|tree| compile(&tree, file, module))
            .map_err(|mut e| {
                e.or_in(file);
                e
            })?;
        let closure = Rc::new(Closure {
            code,
            captured: Box::default(),
            module: module.clone(),
        });
        let below = self.stack.len();
        self.stack.push(Slot::Empty);
        self.deepest += 1;
        let result = self
            .start(closure, below + 1, None)
            .and_then(|call| self.execute(call));
        self.deepest -= 1;
        self.stack.truncate(below);
        result.map_err(Error::spelled_out)
    }

    /// Does work that uses the native stack, unless there is too little of it left. Everything that
    /// leads from native code back into a program goes through here.
    fn nest<T>(&mut self, work: impl FnOnce(&mut Self) -> Result<T>) -> Result<T> {
        if self.nested == 0 {
            self.stack_floor = stack_address().saturating_sub(self.stack_budget);
        }
        self.nested += 1;
        let result = match self.nested > 1 && self.stack_is_short() {
            true => Err(self.too_deep()),
            false => work(self),
        };
        self.nested -= 1;
        result
    }

    fn stack_is_short(&self) -> bool {
        // An engine for WebAssembly keeps its own stack, out of sight. In a Safari worker it ends
        // after 64 of these, in a Chrome worker after 290.
        const MOST_NESTED: usize = 40;
        if cfg!(target_family = "wasm") {
            return self.nested > MOST_NESTED;
        }
        stack_address() < self.stack_floor
    }

    #[cold]
    fn too_deep(&self) -> Error {
        let why = match self.depth >= self.deepest {
            true => format!("pawctions are nested more than {MAX_CALL_DEPTH} calls deep"),
            false => "this needs more stack than there is".to_string(),
        };
        Error::runtime(format!("{why}; is there a recursion with no way out?"))
    }

    /// Makes a call out of a pawction and the arguments on the stack from `base` on.
    #[inline(always)]
    fn start(&mut self, closure: Rc<Closure>, base: usize, through: Option<Value>) -> Result<Call> {
        let code = &*closure.code;
        let given = self.stack.len() - base;
        if given > code.params as usize || given < code.required as usize {
            return Err(wrong_count(code, given));
        }
        if self.depth >= self.deepest {
            return Err(self.too_deep());
        }
        self.stack
            .resize_with(base + code.frame as usize, || Slot::Empty);
        if let (Some(slot), Some(object)) = (code.self_slot, through) {
            self.stack[base + slot as usize] = Slot::Value(object);
        }
        for &param in &code.shared_params {
            let slot = &mut self.stack[base + param as usize];
            let value = match std::mem::replace(slot, Slot::Empty) {
                Slot::Value(value) => Some(value),
                _ => None,
            };
            *slot = Slot::Shared(Shared::new(value));
        }
        self.depth += 1;
        Ok(Call {
            closure,
            base,
            at: 0,
        })
    }

    /// Runs a call to its end, with all the calls that it makes.
    fn execute(&mut self, mut call: Call) -> Result<Value> {
        let waiting = self.calls.len();
        loop {
            match self.nest(|interp| interp.steps(&mut call, waiting)) {
                Ok(value) => {
                    self.depth -= 1;
                    return Ok(value);
                }
                Err(error) => self.catch(&mut call, waiting, error)?,
            }
        }
    }

    /// Takes an error out to the nearest `caught`, and makes `call` go on there. On the way it
    /// learns where it happened and which calls led there.
    #[cold]
    fn catch(&mut self, call: &mut Call, waiting: usize, mut error: Error) -> Result<()> {
        loop {
            let code = &*call.closure.code;
            if let Some(step) = call.at.checked_sub(1) {
                error = error.or_at(code.spans[step]);
                error.or_in(&code.file);
                if let Some(handler) = code.handler(step) {
                    let height = call.base + (code.frame + handler.depth) as usize;
                    self.stack.truncate(height);
                    self.push(caught(error));
                    call.at = handler.target as usize;
                    return Ok(());
                }
            }
            error.or_in(&code.file);
            self.depth -= 1;
            if self.calls.len() == waiting {
                return Err(error);
            }
            let caller = self.calls.pop().expect("there is one more than `waiting`");
            let span = caller.closure.code.spans[caller.at - 1];
            error.passed(code.name.clone(), span);
            *call = caller;
        }
    }

    fn push(&mut self, value: Value) {
        self.stack.push(Slot::Value(value));
    }

    fn pop(&mut self) -> Value {
        match self.stack.pop() {
            Some(Slot::Value(value)) => value,
            _ => unreachable!("a step before this one left a value"),
        }
    }

    /// The last `count` values, which leave the stack.
    fn pop_many(&mut self, count: u32) -> impl Iterator<Item = Value> {
        let start = self.stack.len() - count as usize;
        self.stack.drain(start..).map(|slot| match slot {
            Slot::Value(value) => value,
            _ => unreachable!("the steps before this one left values"),
        })
    }

    /// Runs steps until the call that this started with returns, which is when there are only
    /// `waiting` calls left behind it.
    fn steps(&mut self, call: &mut Call, waiting: usize) -> Result<Value> {
        loop {
            let code = &*call.closure.code;
            let tables = &code.tables;
            let base = call.base;
            // Until this makes a call or returns from one.
            loop {
                let op = code.ops[call.at];
                call.at += 1;
                match op {
                    Op::Null => self.push(Value::Null),
                    Op::Bool(b) => self.push(Value::Bool(b)),
                    Op::Number(n) => self.push(Value::Number(n)),
                    Op::Text(text) => {
                        self.push(Value::Str(tables.texts[text as usize].clone()));
                    }
                    Op::Local(slot) => match &self.stack[base + slot as usize] {
                        Slot::Value(value) => {
                            let value = value.clone();
                            self.push(value);
                        }
                        _ => unreachable!("the compiler saw it `scratch`ed"),
                    },
                    Op::Get(place) => {
                        let place = &tables.places[place as usize];
                        match self.get(place, call) {
                            Some(value) => self.push(value),
                            None => return Err(self.unknown_name(place, call)),
                        }
                    }
                    Op::Function(function) => {
                        let function = self.make(&tables.functions[function as usize], call);
                        self.push(function);
                    }
                    Op::Pop => {
                        self.stack.pop();
                    }
                    Op::Join(count) => {
                        let start = self.stack.len() - count as usize;
                        let mut text = String::new();
                        self.write_from(start, &mut text)?;
                        self.stack.truncate(start);
                        self.push(Value::from(text));
                    }
                    Op::Array(count) => {
                        let items = self.pop_many(count).collect();
                        self.push(Value::array(items));
                    }
                    Op::Key => {
                        let key = object_key(&self.pop())?;
                        self.push(Value::Str(key));
                    }
                    Op::Object(count) => {
                        let mut map =
                            Map::with_capacity_and_hasher(count as usize, Default::default());
                        let mut entries = self.pop_many(count * 2);
                        while let (Some(Value::Str(key)), Some(value)) =
                            (entries.next(), entries.next())
                        {
                            map.insert(key, value);
                        }
                        drop(entries);
                        self.push(Value::object(map));
                    }
                    Op::Not => {
                        let truthy = self.pop().is_truthy();
                        self.push(Value::Bool(!truthy));
                    }
                    Op::Neg => match self.pop() {
                        Value::Number(n) => self.push(Value::Number(-n)),
                        other => {
                            return Err(Error::type_(format!(
                                "`-` needs a number, not a {}",
                                other.type_name()
                            )));
                        }
                    },
                    Op::Typeof => {
                        let name = self.pop().type_name();
                        self.push(Value::str(name));
                    }
                    Op::Binary(op) => {
                        let r = self.pop();
                        let l = self.pop();
                        let value = match (&l, &r) {
                            (Value::Number(a), Value::Number(b)) => match op {
                                BinaryOp::Add => Value::Number(a + b),
                                BinaryOp::Sub => Value::Number(a - b),
                                BinaryOp::Mul => Value::Number(a * b),
                                BinaryOp::Eq => Value::Bool(a == b),
                                BinaryOp::NotEq => Value::Bool(a != b),
                                BinaryOp::Lt => Value::Bool(a < b),
                                BinaryOp::Gt => Value::Bool(a > b),
                                BinaryOp::LtEq => Value::Bool(a <= b),
                                BinaryOp::GtEq => Value::Bool(a >= b),
                                _ => binary(op, &l, &r)?,
                            },
                            _ => binary(op, &l, &r)?,
                        };
                        self.push(value);
                    }
                    Op::Index => {
                        let index = self.pop();
                        let object = self.pop();
                        self.push(get_index(&object, &index)?);
                    }
                    Op::Member(name) => {
                        let name = &tables.texts[name as usize];
                        let value = match self.pop() {
                            Value::Object(map) => map.borrow().get(name).cloned(),
                            other => Some(get_index(&other, &Value::Str(name.clone()))?),
                        };
                        self.push(value.unwrap_or(Value::Null));
                    }
                    Op::PeekIndex => {
                        let top = self.stack.len();
                        let (Slot::Value(object), Slot::Value(index)) =
                            (&self.stack[top - 2], &self.stack[top - 1])
                        else {
                            unreachable!("the steps before this one left values")
                        };
                        let value = get_index(object, index)?;
                        self.push(value);
                    }
                    Op::PeekMember(name) => {
                        let value = self.member(&tables.texts[name as usize])?;
                        self.push(value);
                    }
                    Op::MethodIndex => {
                        let index = self.pop();
                        let object = self.pop();
                        let method = get_index(&object, &index)?;
                        self.stack.push(through(object));
                        self.push(method);
                    }
                    Op::Method(name) => {
                        let method = self.member(&tables.texts[name as usize])?;
                        let object = self.pop();
                        self.stack.push(through(object));
                        self.push(method);
                    }
                    Op::CallMethod(count) => {
                        let callee = self.stack.len() - count as usize - 1;
                        let object = match self.stack.remove(callee - 1) {
                            Slot::Value(object) => Some(object),
                            _ => None,
                        };
                        if let Slot::Value(Value::Function(_)) = &self.stack[callee - 1] {
                            let closure = self.take_function(callee - 1);
                            let next = self.start(closure, callee, object)?;
                            self.calls.push(std::mem::replace(call, next));
                            break;
                        }
                        let value = self.call_top(count, code.spans[call.at - 1])?;
                        self.push(value);
                    }
                    Op::Throw => return Err(Error::thrown(self.pop())),
                    Op::IfGiven { slot, to } => {
                        let given = match &self.stack[base + slot as usize] {
                            Slot::Value(_) => true,
                            Slot::Shared(variable) => variable.is_set(),
                            _ => false,
                        };
                        if given {
                            call.at = to as usize;
                        }
                    }
                    Op::Call(count) => {
                        let base = self.stack.len() - count as usize;
                        if let Slot::Value(Value::Function(_)) = &self.stack[base - 1] {
                            let closure = self.take_function(base - 1);
                            let next = self.start(closure, base, None)?;
                            self.calls.push(std::mem::replace(call, next));
                            break;
                        }
                        let value = self.call_top(count, code.spans[call.at - 1])?;
                        self.push(value);
                    }
                    Op::Return => {
                        let value = self.pop();
                        self.stack.truncate(base - 1);
                        if self.calls.len() == waiting {
                            return Ok(value);
                        }
                        self.push(value);
                        self.depth -= 1;
                        *call = self.calls.pop().expect("there are more than `waiting`");
                        break;
                    }

                    Op::Check(ty) => {
                        let (ty, what) = &tables.types[ty as usize];
                        let value = self.pop();
                        self.push(ty.check(value, what)?);
                    }

                    Op::Define(place) => {
                        let value = self.pop();
                        match &tables.places[place as usize] {
                            // Most are, and nothing can go wrong there.
                            Place::Local(slot) => {
                                self.stack[call.base + *slot as usize] = Slot::Value(value);
                            }
                            place => self.define(place, value, call)?,
                        }
                    }
                    Op::DefineEach(slot) => {
                        let variable = Shared::new(Some(self.pop()));
                        self.stack[base + slot as usize] = Slot::Shared(variable);
                    }
                    Op::Assign(place) => {
                        let value = self.pop();
                        let place = &tables.places[place as usize];
                        if let Place::Local(slot) = place
                            && let slot = &mut self.stack[call.base + *slot as usize]
                            && matches!(slot, Slot::Value(_))
                        {
                            *slot = Slot::Value(value);
                        } else if !self.put(place, value, call)? {
                            return Err(self.never_scratched(place, call));
                        }
                    }
                    Op::AssignIndex => {
                        let index = self.pop();
                        let object = self.pop();
                        let value = self.pop();
                        set_index(&object, &index, value)?;
                    }
                    Op::AssignMember(name) => {
                        let object = self.pop();
                        let value = self.pop();
                        let name = tables.texts[name as usize].clone();
                        set_index(&object, &Value::Str(name), value)?;
                    }
                    Op::UpdateIndex(op) => {
                        let by = self.pop();
                        let now = self.pop();
                        let index = self.pop();
                        let object = self.pop();
                        update(&object, &index, now, op, &by)?;
                    }
                    Op::UpdateMember(name, op) => {
                        let by = self.pop();
                        let now = self.pop();
                        let object = self.pop();
                        let name = Value::Str(tables.texts[name as usize].clone());
                        update(&object, &name, now, op, &by)?;
                    }
                    Op::UnlessWhiskers { place, to } => {
                        let place = &tables.places[place as usize];
                        if self.with_str(place, call, |_| ()).is_none() {
                            call.at = to as usize;
                        }
                    }
                    Op::AsText => {
                        if let Some(Slot::Value(value @ (Value::Array(_) | Value::Object(_)))) =
                            self.stack.last_mut()
                        {
                            let mut text = String::new();
                            value.write_to(&mut text)?;
                            *value = Value::from(text);
                        }
                    }
                    Op::Append { place, count } => {
                        self.append(&tables.places[place as usize], count, call)?;
                    }

                    Op::Fresh(slot) => {
                        self.stack[base + slot as usize] = Slot::Shared(Shared::new(None));
                    }
                    Op::Empty(slot) => self.stack[base + slot as usize] = Slot::Empty,
                    Op::Jump(to) => call.at = to as usize,
                    Op::Unless(to) => {
                        if !self.pop().is_truthy() {
                            call.at = to as usize;
                        }
                    }
                    Op::UnlessKeep(to) => match self.top_is_truthy() {
                        true => drop(self.pop()),
                        false => call.at = to as usize,
                    },
                    Op::IfKeep(to) => match self.top_is_truthy() {
                        true => call.at = to as usize,
                        false => drop(self.pop()),
                    },
                    Op::Switch(switch) => {
                        let switch = &tables.switches[switch as usize];
                        let to = switch.cases.find(&self.pop());
                        call.at = to.unwrap_or(switch.otherwise) as usize;
                    }
                    Op::IfSame(to) => {
                        let label = self.pop();
                        if matches!(self.stack.last(), Some(Slot::Value(value)) if *value == label)
                        {
                            self.stack.pop();
                            call.at = to as usize;
                        }
                    }
                    Op::Walk => {
                        let walk = Walk::over(self.pop())?;
                        self.stack.push(Slot::Walk(Box::new(walk)));
                    }
                    Op::Step(to) => {
                        let Some(Slot::Walk(walk)) = self.stack.last_mut() else {
                            unreachable!("a loop has its walk on the stack")
                        };
                        match walk.next() {
                            Some(item) => self.push(item),
                            None => {
                                self.stack.pop();
                                call.at = to as usize;
                            }
                        }
                    }
                    Op::Unwind(depth) => {
                        self.stack.truncate(base + (code.frame + depth) as usize);
                    }

                    Op::ImportPackage(import) => {
                        let (package, places) = &tables.packages[import as usize];
                        for (value, place) in package.values().zip(places) {
                            self.define(place, value, call)?;
                        }
                    }
                    Op::ImportFile(import) => {
                        self.import(&tables.files[import as usize], call)?;
                    }
                    Op::Fail(error) => return Err(tables.errors[error as usize].clone()),
                    Op::Nothing => unreachable!("the compiler takes these out"),
                }
            }
        }
    }

    fn top_is_truthy(&self) -> bool {
        matches!(self.stack.last(), Some(Slot::Value(value)) if value.is_truthy())
    }

    fn make(&self, code: &Rc<FnCode>, call: &Call) -> Value {
        let captured = code.captures.iter().map(|capture| match capture {
            Capture::Shared(slot) => Captured::Variable(self.shared(*slot, call).clone()),
            Capture::Captured(i) => call.closure.captured[*i as usize].clone(),
            Capture::Itself => Captured::Pawction(call.closure.clone()),
        });
        Value::Function(Rc::new(Closure {
            captured: captured.collect(),
            code: code.clone(),
            module: call.closure.module.clone(),
        }))
    }

    /// The value of a key of what is on top of the stack.
    fn member(&self, name: &Str) -> Result<Value> {
        match self.stack.last() {
            Some(Slot::Value(Value::Object(map))) => {
                Ok(map.borrow().get(name).cloned().unwrap_or(Value::Null))
            }
            Some(Slot::Value(other)) => get_index(other, &Value::Str(name.clone())),
            _ => unreachable!("a step before this one left a value"),
        }
    }

    /// The pawction in a slot, which is empty afterwards.
    fn take_function(&mut self, slot: usize) -> Rc<Closure> {
        match std::mem::replace(&mut self.stack[slot], Slot::Empty) {
            Slot::Value(Value::Function(closure)) => closure,
            _ => unreachable!("the caller saw a pawction there"),
        }
    }

    /// Calls what is below the top `count` values with those. It isn't a pawction of the
    /// program's own.
    fn call_top(&mut self, count: u32, span: Span) -> Result<Value> {
        let span = Some(span);
        match count {
            1 => {
                let args = [self.pop()];
                let callee = self.pop();
                self.call_other(&callee, &args, span)
            }
            2 => {
                let second = self.pop();
                let args = [self.pop(), second];
                let callee = self.pop();
                self.call_other(&callee, &args, span)
            }
            more => {
                let args: Vec<Value> = self.pop_many(more).collect();
                let callee = self.pop();
                self.call_other(&callee, &args, span)
            }
        }
    }

    /// Writes out the values on the stack from `start` on.
    fn write_from(&self, start: usize, text: &mut String) -> Result<()> {
        for part in &self.stack[start..] {
            if let Slot::Value(part) = part {
                part.write_to(text)?;
            }
        }
        Ok(())
    }

    /// Adds the last `count` values to the whiskers in a variable.
    fn append(&mut self, place: &Place, count: u32, call: &Call) -> Result<()> {
        let start = self.stack.len() - count as usize;
        let mut text = String::new();
        self.write_from(start, &mut text)?;
        self.stack.truncate(start);
        let added = self.with_str(place, call, |s| {
            check_text_size((s.len() + text.len()) as f64)?;
            s.append(|out| out.push_str(&text));
            Ok(())
        });
        added.expect("a step before this one saw whiskers there")
    }

    /// Calls something that isn't a pawction of the program's own.
    fn call_other(&mut self, callee: &Value, args: &[Value], span: Option<Span>) -> Result<Value> {
        let Value::Builtin(builtin) = callee else {
            return Err(Error::type_(format!(
                "only pawctions can be called, and this is a {}",
                callee.type_name()
            )));
        };
        if !builtin.arity.accepts(args.len()) {
            return Err(Error::arity(format!(
                "`{}` takes {}, but got {}",
                builtin.name,
                builtin.arity.describe(),
                args.len()
            )));
        }
        (builtin.func)(self, args).map_err(|mut error| {
            // It came out of a pawction that the built-in called.
            if let (true, Some(span)) = (error.file.is_some(), span) {
                error.passed(Some(builtin.name.into()), span);
            }
            error
        })
    }

    fn shared(&self, slot: u32, call: &Call) -> &Rc<Shared> {
        match &self.stack[call.base + slot as usize] {
            Slot::Shared(variable) => variable,
            _ => unreachable!("the block made a shared variable for it"),
        }
    }

    /// `None` when the name has no value yet.
    fn get(&self, place: &Place, call: &Call) -> Option<Value> {
        match place {
            Place::Local(slot) => match &self.stack[call.base + *slot as usize] {
                Slot::Value(value) => Some(value.clone()),
                _ => None,
            },
            Place::Shared(slot) => self.shared(*slot, call).get(),
            Place::Captured(i) => match &call.closure.captured[*i as usize] {
                Captured::Variable(variable) => variable.get(),
                Captured::Pawction(closure) => Some(Value::Function(closure.clone())),
            },
            Place::Itself => Some(Value::Function(call.closure.clone())),
            Place::NoSelf => None,
            Place::Global(global) => match call.closure.module.get(global.place) {
                Some(value) => Some(value),
                None => global.prelude.map(Value::Builtin),
            },
            Place::Maybe(maybe) => match self.get(&maybe.0, call) {
                Some(value) => Some(value),
                None => self.get(&maybe.1, call),
            },
            Place::Loose(loose) => {
                if let Some(Value::Object(names)) = self.get(&loose.0, call)
                    && let Some(value) = names.borrow().get(&loose.1)
                {
                    return Some(value.clone());
                }
                self.get(&loose.2, call)
            }
            Place::Typed(typed) => self.get(&typed.place, call),
        }
    }

    /// `scratch`: gives a variable its value, whether or not it had one.
    fn define(&mut self, place: &Place, value: Value, call: &Call) -> Result<()> {
        match place {
            Place::Local(slot) => self.stack[call.base + *slot as usize] = Slot::Value(value),
            Place::Shared(slot) => self.shared(*slot, call).set(value),
            Place::Captured(i) => {
                if let Captured::Variable(variable) = &call.closure.captured[*i as usize] {
                    variable.set(value);
                }
            }
            Place::Global(global) => call.closure.module.set(global.place, value, None),
            Place::Typed(typed) => {
                let value = typed.check(value)?;
                match &typed.place {
                    Place::Global(global) => {
                        let module = &call.closure.module;
                        module.set(global.place, value, Some(typed.ty));
                    }
                    place => self.define(place, value, call)?,
                }
            }
            Place::Itself | Place::NoSelf | Place::Maybe(_) | Place::Loose(_) => {
                unreachable!("nothing is `scratch`ed there")
            }
        }
        Ok(())
    }

    /// `amew`: changes a variable, or says that there is none by that name.
    fn put(&mut self, place: &Place, value: Value, call: &Call) -> Result<bool> {
        let is_set = match place {
            Place::Local(slot) => {
                matches!(self.stack[call.base + *slot as usize], Slot::Value(_))
            }
            Place::Shared(slot) => self.shared(*slot, call).is_set(),
            Place::Captured(i) => match &call.closure.captured[*i as usize] {
                Captured::Variable(variable) => variable.is_set(),
                Captured::Pawction(_) => false,
            },
            Place::Global(global) => {
                let module = &call.closure.module;
                let is_set = global.prelude.is_some() || module.is_set(global.place);
                if is_set {
                    module.change(global.place, value)?;
                }
                return Ok(is_set);
            }
            Place::Itself | Place::NoSelf => false,
            Place::Maybe(maybe) => {
                return match self.get(&maybe.0, call) {
                    Some(_) => self.put(&maybe.0, value, call),
                    None => self.put(&maybe.1, value, call),
                };
            }
            Place::Loose(loose) => {
                if let Some(Value::Object(names)) = self.get(&loose.0, call)
                    && names.borrow().contains_key(&loose.1)
                {
                    names.borrow_mut().insert(loose.1.clone(), value);
                    return Ok(true);
                }
                return self.put(&loose.2, value, call);
            }
            Place::Typed(typed) => {
                if self.get(&typed.place, call).is_none() {
                    return Ok(false);
                }
                return self.put(&typed.place, typed.check(value)?, call);
            }
        };
        if is_set {
            self.define(place, value, call)?;
        }
        Ok(is_set)
    }

    /// Runs `change` on the whiskers in a variable, if that is what it holds.
    fn with_str<T>(
        &mut self,
        place: &Place,
        call: &Call,
        change: impl FnOnce(&mut Str) -> T,
    ) -> Option<T> {
        match place {
            Place::Local(slot) => match &mut self.stack[call.base + *slot as usize] {
                Slot::Value(Value::Str(s)) => Some(change(s)),
                _ => None,
            },
            Place::Shared(slot) => self.shared(*slot, call).with_str(change),
            Place::Captured(i) => match &call.closure.captured[*i as usize] {
                Captured::Variable(variable) => variable.with_str(change),
                Captured::Pawction(_) => None,
            },
            Place::Global(global) => call.closure.module.with_str(global.place, change),
            Place::Typed(typed) => self.with_str(&typed.place, call, change),
            Place::Itself | Place::NoSelf | Place::Maybe(_) | Place::Loose(_) => None,
        }
    }

    #[cold]
    fn unknown_name(&self, place: &Place, call: &Call) -> Error {
        let Some(global) = unset(place) else {
            return Error::name(
                "there is no `self` here; a pawction has one when it's called through an object, as in `cat's speak()`",
            );
        };
        Error::name(format!(
            "`{}` hasn't been `scratch`ed yet{}",
            global.name,
            self.suggestion(global, call)
        ))
    }

    #[cold]
    fn never_scratched(&self, place: &Place, call: &Call) -> Error {
        let global = unset(place).expect("the parser doesn't let `self` be assigned to");
        let name = &global.name;
        Error::name(format!(
            "can't `amew {name}` because `{name}` was never `scratch`ed{}",
            self.suggestion(global, call)
        ))
    }

    fn suggestion(&self, wanted: &Global, call: &Call) -> String {
        let globals = call
            .closure
            .module
            .bindings()
            .into_iter()
            .map(|(name, _)| name);
        let prelude = stdlib::PRELUDE.iter().map(|b| b.name.into());
        let mut candidates: Vec<Str> = globals.chain(prelude).collect();
        candidates.extend(wanted.nearby.iter().cloned());
        candidates.sort();
        candidates.dedup();
        let best = candidates
            .iter()
            .filter(|c| **c != wanted.name)
            .map(|c| (edit_distance(&wanted.name, c), c))
            .filter(|(d, c)| *d <= 2 && c.len() > 1)
            .min_by_key(|(d, _)| *d);
        match best {
            Some((_, c)) => format!("; did you mean `{c}`?"),
            None => String::new(),
        }
    }

    fn import(&mut self, import: &ImportFile, call: &Call) -> Result<()> {
        let module = self.load(&import.path, &call.closure.code.file)?;
        let mut loose = Map::default();
        // A module's own `nya:` imports stay private to it.
        for (name, value) in module.bindings() {
            if stdlib::is_package_provided(&name, &value) {
                continue;
            }
            if let Some((_, place)) = import.declared.iter().find(|(own, _)| *own == name) {
                self.define(place, value, call)?;
            } else if import.loose.is_some() {
                loose.insert(name, value);
            } else {
                call.closure.module.define(name, value);
            }
        }
        if let Some(place) = &import.loose {
            if let Some(Value::Object(earlier)) = self.get(place, call) {
                earlier.borrow_mut().extend(loose);
            } else {
                self.define(place, Value::object(loose), call)?;
            }
        }
        Ok(())
    }

    /// A file runs the first time it is imported, and again only if its text has changed since,
    /// as it may between two lines at the prompt.
    fn load(&mut self, path: &str, from: &SourceFile) -> Result<Rc<Module>> {
        let dir = match &from.name {
            Some(name) => parent_dir(name),
            None => self.base_dir.clone(),
        };
        let resolved = resolve_path(path, dir);
        let key = self.host.canonical_path(&resolved);
        if let Some(start) = self.loading.iter().position(|(k, _)| *k == key) {
            let mut circle: Vec<&str> = self.loading[start..].iter().map(|(_, p)| &**p).collect();
            circle.push(path);
            return Err(Error::import(format!(
                "these pawckages are importing each other in a circle: {}",
                circle.join(" -> ")
            )));
        }
        // The first one is the program.
        if self.loading.len() > MAX_IMPORT_DEPTH || self.stack_is_short() {
            return Err(Error::import(format!(
                "pawckages are importing each other more than {MAX_IMPORT_DEPTH} deep"
            )));
        }
        let text = self.host.read_file(&resolved).map_err(|e| {
            Error::import(format!("couldn't load pawckage `{path}`: {}", e.message))
        })?;
        if let Some(loaded) = self.loaded.get(&key)
            && loaded.file.text == text
        {
            return Ok(loaded.module.clone());
        }
        let file = Rc::new(SourceFile {
            name: Some(resolved.clone()),
            text,
        });
        let module = Module::new();
        self.loading.push((key.clone(), path.to_string()));
        let result = self.run_file(&file, &module);
        self.loading.pop();
        if result.is_err() && module.is_forgotten() {
            module.clear();
        }
        result.map_err(|e| {
            Error::import(format!(
                "inside pawckage `{path}`:\n{}",
                e.render(&file.text, None)
            ))
        })?;
        let loaded = Loaded {
            file,
            module: module.clone(),
        };
        self.loaded.insert(key, loaded);
        Ok(module)
    }
}

impl Drop for Interpreter {
    fn drop(&mut self) {
        self.stack.clear();
        self.module.clear();
        for loaded in self.loaded.values() {
            loaded.module.clear();
        }
    }
}

/// Roughly where the native stack has got to. It grows towards lower addresses.
#[inline(always)]
fn stack_address() -> usize {
    let here = 0u8;
    std::ptr::from_ref(std::hint::black_box(&here)).addr()
}

#[cold]
fn wrong_count(code: &FnCode, given: usize) -> Error {
    let name = match &code.name {
        Some(name) => format!("`{name}`"),
        None => "this pawction".to_string(),
    };
    let (least, most) = (code.required as usize, code.params as usize);
    let takes = match least == most {
        true => format!("{most} argument{}", if most == 1 { "" } else { "s" }),
        false => Arity::Between(least, most).describe(),
    };
    Error::arity(format!("{name} takes {takes}, but got {given}"))
}

/// What `caught` gets to see of an error.
fn caught(error: Error) -> Value {
    if let Some(value) = error.thrown {
        return value;
    }
    let mut map = Map::default();
    let line = match (&error.file, error.span) {
        (Some(file), Some(span)) => Value::from(line_number(&file.text, span.start) as f64),
        _ => Value::Null,
    };
    let file = error.file.and_then(|file| file.name.clone());
    map.insert("kind".into(), Value::str(error.kind.word()));
    map.insert("message".into(), Value::from(error.message));
    map.insert("line".into(), line);
    map.insert("file".into(), file.map_or(Value::Null, Value::from));
    Value::object(map)
}

/// What a method gets as its `self`: the object it was called through.
fn through(object: Value) -> Slot {
    match object {
        Value::Object(_) => Slot::Value(object),
        _ => Slot::Empty,
    }
}

/// `amew object[index] += by;`, where `now` is what was there before `by` was worked out.
fn update(object: &Value, index: &Value, now: Value, op: BinaryOp, by: &Value) -> Result<()> {
    if let (BinaryOp::Add, Value::Str(before)) = (op, &now) {
        let mut text = String::new();
        by.write_to(&mut text)?;
        check_text_size((before.len() + text.len()) as f64)?;
        let before = before.clone();
        drop(now);
        // Taken out of its place, the text may be held by nobody else, and can grow where it is.
        set_index(object, index, Value::Null)?;
        let mut whole = before;
        whole.append(|out| out.push_str(&text));
        return set_index(object, index, Value::Str(whole));
    }
    let value = binary(op, &now, by)?;
    set_index(object, index, value)
}

/// The global that a name with no value came down to.
fn unset(place: &Place) -> Option<&Global> {
    match place {
        Place::Global(global) => Some(global),
        Place::NoSelf => None,
        Place::Maybe(maybe) => unset(&maybe.1),
        Place::Loose(loose) => unset(&loose.2),
        _ => unreachable!("these always have a value"),
    }
}

fn resolve_path(path: &str, dir: Option<String>) -> String {
    let mut p = std::path::PathBuf::from(path.trim_start_matches("./"));
    if p.extension().is_none() {
        p.set_extension("meow");
    }
    match dir {
        Some(dir) if p.is_relative() && !dir.is_empty() => std::path::Path::new(&dir).join(p),
        _ => p,
    }
    .to_string_lossy()
    .into_owned()
}

fn set_index(obj: &Value, index: &Value, value: Value) -> Result<()> {
    match (obj, index) {
        (Value::Array(items), Value::Number(n)) => {
            let old = {
                let mut items = items.borrow_mut();
                let len = items.len();
                let i = array_index(*n, len).ok_or_else(|| out_of_bounds(*n, len))?;
                std::mem::replace(&mut items[i], value)
            };
            drop(old);
            Ok(())
        }
        (Value::Array(_), other) => Err(Error::type_(format!(
            "furrball indexes are numbers, not {}",
            other.type_name()
        ))),
        (Value::Object(map), key) => {
            let key = object_key(key)?;
            let old = map.borrow_mut().insert(key, value);
            drop(old);
            Ok(())
        }
        (Value::Str(_), _) => Err(Error::type_(
            "whiskers can't be changed in place; build a new string with `+` or `replace` instead",
        )),
        (other, _) => Err(Error::type_(format!(
            "can't assign into a {}",
            other.type_name()
        ))),
    }
}

/// A number as the 64 bits that the bitwise operators work on, without its fraction.
fn bits(n: f64) -> Result<i64> {
    const END: f64 = -(i64::MIN as f64);
    match (-END..END).contains(&n) {
        true => Ok(n as i64),
        false => Err(too_many_bits(n)),
    }
}

fn too_many_bits(n: f64) -> Error {
    Error::runtime(format!(
        "bitwise operators need numbers that fit in 64 bits, not {}",
        short_number(n)
    ))
}

fn shift(op: BinaryOp, a: f64, b: f64) -> Result<Value> {
    let (a, by) = (bits(a)?, bits(b)?);
    if !(0..64).contains(&by) {
        return Err(Error::runtime(format!(
            "`{op}` can shift by 0 to 63 bits, not {}",
            short_number(b)
        )));
    }
    if op == BinaryOp::Shr {
        return Ok(Value::Number((a >> by) as f64));
    }
    let shifted = i128::from(a) << by;
    match i64::try_from(shifted) {
        Ok(shifted) => Ok(Value::Number(shifted as f64)),
        Err(_) => Err(too_many_bits(shifted as f64)),
    }
}

fn binary(op: BinaryOp, l: &Value, r: &Value) -> Result<Value> {
    use BinaryOp::*;
    use Value::*;
    let v = match (op, l, r) {
        (Add, Number(a), Number(b)) => Number(a + b),
        (Add, Str(_), _) | (Add, _, Str(_)) => {
            let mut text = String::new();
            l.write_to(&mut text)?;
            r.write_to(&mut text)?;
            Value::str(text)
        }
        (Add, Array(a), Array(b)) => {
            let (a, b) = (a.borrow(), b.borrow());
            check_item_count(a.len() + b.len())?;
            let mut items = Vec::with_capacity(a.len() + b.len());
            items.extend_from_slice(&a);
            items.extend_from_slice(&b);
            Value::array(items)
        }
        (Sub, Number(a), Number(b)) => Number(a - b),
        (Mul, Number(a), Number(b)) => Number(a * b),
        (Mul, Str(s), Number(n)) | (Mul, Number(n), Str(s)) => {
            if *n < 0.0 || n.fract() != 0.0 {
                return Err(Error::type_(format!(
                    "whiskers can be repeated a whole number of times, not {}",
                    format_number(*n)
                )));
            }
            check_text_size(s.len() as f64 * n)?;
            Value::str(s.repeat(*n as usize))
        }
        (Div, Number(a), Number(b)) => {
            if *b == 0.0 {
                return Err(Error::runtime("can't divide by zero"));
            }
            Number(a / b)
        }
        (Rem, Number(a), Number(b)) => {
            if *b == 0.0 {
                return Err(Error::runtime(
                    "can't take the remainder of dividing by zero",
                ));
            }
            Number(a % b)
        }
        (Eq, _, _) => Bool(l == r),
        (NotEq, _, _) => Bool(l != r),
        (Lt, Number(a), Number(b)) => Bool(a < b),
        (Gt, Number(a), Number(b)) => Bool(a > b),
        (LtEq, Number(a), Number(b)) => Bool(a <= b),
        (GtEq, Number(a), Number(b)) => Bool(a >= b),
        (Lt, Str(a), Str(b)) => Bool(a < b),
        (Gt, Str(a), Str(b)) => Bool(a > b),
        (LtEq, Str(a), Str(b)) => Bool(a <= b),
        (GtEq, Str(a), Str(b)) => Bool(a >= b),
        (BitAnd, Number(a), Number(b)) => Number((bits(*a)? & bits(*b)?) as f64),
        (BitOr, Number(a), Number(b)) => Number((bits(*a)? | bits(*b)?) as f64),
        (BitXor, Number(a), Number(b)) => Number((bits(*a)? ^ bits(*b)?) as f64),
        (Shl | Shr, Number(a), Number(b)) => shift(op, *a, *b)?,
        (In, _, Array(items)) => Bool(items.borrow().contains(l)),
        (In, _, Object(map)) => Bool(map.borrow().contains_key(&object_key(l)?)),
        (In, Str(needle), Str(hay)) => Bool(hay.contains(&**needle)),
        (And | Or, _, _) => unreachable!("short-circuit operators are handled by the evaluator"),
        _ => {
            return Err(Error::type_(format!(
                "`{op}` doesn't work between {} and {}",
                article(l.type_name()),
                article(r.type_name())
            )));
        }
    };
    Ok(v)
}

fn get_index(obj: &Value, index: &Value) -> Result<Value> {
    match (obj, index) {
        (Value::Array(items), Value::Number(n)) => {
            let items = items.borrow();
            array_index(*n, items.len())
                .map(|i| items[i].clone())
                .ok_or_else(|| out_of_bounds(*n, items.len()))
        }
        (Value::Str(s), Value::Number(n)) => {
            let len = s.char_len();
            array_index(*n, len)
                .and_then(|i| s.char_at(i))
                .map(|c| Value::Str(crate::text::Str::from_char(c)))
                .ok_or_else(|| out_of_bounds(*n, len))
        }
        (Value::Object(map), key) => {
            let key = object_key(key)?;
            Ok(map.borrow().get(&key).cloned().unwrap_or(Value::Null))
        }
        (Value::Array(_) | Value::Str(_), other) => Err(Error::type_(format!(
            "{} indexes are numbers, not {}",
            obj.type_name(),
            article(other.type_name())
        ))),
        (other, _) => Err(Error::type_(format!(
            "can't index into {}",
            article(other.type_name())
        ))),
    }
}

/// Negative indexes count from the end.
pub(crate) fn array_index(n: f64, len: usize) -> Option<usize> {
    if n.fract() != 0.0 || n.is_nan() {
        return None;
    }
    let i = n as i64;
    let i = if i < 0 { i + len as i64 } else { i };
    (0..len as i64).contains(&i).then_some(i as usize)
}

fn out_of_bounds(n: f64, len: usize) -> Error {
    if n.fract() != 0.0 {
        Error::type_(format!(
            "indexes are whole numbers, not {}",
            short_number(n)
        ))
    } else if len == 0 {
        Error::runtime(format!(
            "index {} is out of bounds; this one is empty",
            short_number(n)
        ))
    } else {
        Error::runtime(format!(
            "index {} is out of bounds; valid indexes are 0 to {} (or -1 to -{} from the end)",
            short_number(n),
            len - 1,
            len
        ))
    }
}

/// Object keys are always strings; numbers and booleans are converted.
pub(crate) fn object_key(v: &Value) -> Result<crate::text::Str> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Number(_) | Value::Bool(_) => Ok(v.to_string().into()),
        other => Err(Error::type_(format!(
            "object keys are whiskers, not {}",
            article(other.type_name())
        ))),
    }
}

/// For messages, where three hundred digits don't help anybody.
fn short_number(n: f64) -> String {
    if n.is_finite() && n.abs() >= 1e21 {
        format!("{n:e}")
    } else {
        format_number(n)
    }
}

fn article(type_name: &str) -> String {
    match type_name {
        "mew" => "mew".to_string(),
        "whiskers" => "whiskers".to_string(),
        "object" => "an object".to_string(),
        other => format!("a {other}"),
    }
}

fn parent_dir(path: &str) -> Option<String> {
    std::path::Path::new(path)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
}

fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0; b.len() + 1];
    for (i, ca) in a.iter().enumerate() {
        cur[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cost = usize::from(ca != cb);
            cur[j + 1] = (prev[j] + cost).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;
    use crate::host::BufferHost;

    fn run(src: &str) -> (Result<Value>, Vec<String>) {
        let host = BufferHost::new();
        let mut interp = Interpreter::new(host.clone());
        let result = interp.run(src);
        (result, host.take())
    }

    fn eval(src: &str) -> Value {
        run(src).0.unwrap()
    }

    fn output(src: &str) -> Vec<String> {
        let (r, lines) = run(src);
        r.unwrap();
        lines
    }

    fn error(src: &str) -> Error {
        run(src).0.unwrap_err()
    }

    fn field(object: &Value, key: &str) -> Value {
        get_index(object, &Value::from(key)).unwrap()
    }

    #[test]
    fn arithmetic_and_precedence() {
        assert_eq!(eval("1 + 2 * 3"), Value::from(7.0));
        assert_eq!(eval("(1 + 2) * 3"), Value::from(9.0));
        assert_eq!(eval("10 % 3"), Value::from(1.0));
        assert_eq!(eval("-2 * -3"), Value::from(6.0));
        assert_eq!(eval("1 + 2 << 1"), Value::from(6.0));
        assert_eq!(eval("6 & 3 == 2"), Value::from(true));
    }

    #[test]
    fn strings_concatenate_with_anything() {
        assert_eq!(
            eval(r#""a" + 1 + purrfect + mew"#),
            Value::from("a1purrfectmew")
        );
        assert_eq!(eval(r#""ab" * 3"#), Value::from("ababab"));
        assert_eq!(eval(r#""b" > "a""#), Value::from(true));
    }

    #[test]
    fn variables_and_scopes() {
        assert_eq!(eval("scratch x = 1; amew x = x + 1; x"), Value::from(2.0));
        assert_eq!(
            eval("scratch x = 1; purrhaps purrfect { amew x = 5; } x"),
            Value::from(5.0)
        );
        assert_eq!(
            eval("scratch x = 1; purrhaps purrfect { scratch x = 5; } x"),
            Value::from(1.0)
        );
        let e = error("amew y = 1;");
        assert_eq!(e.kind, crate::error::ErrorKind::Name);
        let e = error("scratch count = 1; meow(cuont);");
        assert!(e.message.contains("did you mean `count`"), "{}", e.message);
    }

    #[test]
    fn functions_closures_and_recursion() {
        assert_eq!(
            eval("pawction add(a, b) { tail a + b; } add(2, 3)"),
            Value::from(5.0)
        );
        assert_eq!(
            eval("scratch f = pawction(x) { x * 2 }; f(4)"),
            Value::from(8.0)
        );
        assert_eq!(
            eval(
                "pawction fib(n) { purrhaps n < 2 { tail n; } tail fib(n - 1) + fib(n - 2); } fib(15)"
            ),
            Value::from(610.0)
        );
        let src = "pawction counter() { scratch n = 0; tail pawction() { amew n = n + 1; tail n; }; } \
                   scratch c = counter(); c(); c(); c()";
        assert_eq!(eval(src), Value::from(3.0));
        let e = error("pawction f(a) {} f(1, 2)");
        assert!(
            e.message.contains("`f` takes 1 argument, but got 2"),
            "{}",
            e.message
        );
    }

    #[test]
    fn deep_recursion_is_an_error_not_a_crash() {
        let handle = std::thread::Builder::new()
            .stack_size(64 * 1024 * 1024)
            .spawn(|| error("pawction down(n) { tail down(n + 1); } down(0)").message)
            .unwrap();
        let message = handle.join().unwrap();
        assert!(message.contains("recursion"), "{message}");
    }

    #[test]
    fn if_is_an_expression() {
        assert_eq!(
            eval("purrhaps clawful { 1 } meowtually purrhaps purrfect { 2 } meowtually { 3 }"),
            Value::from(2.0)
        );
        assert_eq!(
            eval("scratch x = purrhaps (1 > 2) { \"big\" } meowtually { \"small\" }; x"),
            Value::from("small")
        );
        assert_eq!(eval("purrhaps clawful { 1 }"), Value::Null);
    }

    #[test]
    fn truthiness() {
        assert_eq!(eval("!mew"), Value::from(true));
        assert_eq!(eval("!0"), Value::from(false));
        assert_eq!(eval(r#"!"""#), Value::from(false));
        assert_eq!(eval("mew || 3"), Value::from(3.0));
        assert_eq!(eval("1 && 2"), Value::from(2.0));
        assert_eq!(eval("clawful && undefined_name"), Value::from(false));
    }

    #[test]
    fn loops() {
        assert_eq!(
            output(
                "scratch i = 0; furrever { purrhaps i == 3 { hiss; } purr(i); amew i = i + 1; }"
            ),
            vec!["0", "1", "2"]
        );
        assert_eq!(
            output("scratch i = 0; furrever i < 2 { purr(i); amew i = i + 1; }"),
            vec!["0", "1"]
        );
        assert_eq!(
            output("fur x ~ [1, 2, 3] { purrhaps x == 2 { continue; } purr(x); }"),
            vec!["1", "3"]
        );
        assert_eq!(output("fur c ~ \"ab\" { purr(c); }"), vec!["a", "b"]);
        assert_eq!(
            output("fur k ~ { a: 1, b: 2 } { purr(k); }"),
            vec!["a", "b"]
        );
        assert_eq!(output("fur i ~ 3 { purr(i); }"), vec!["0", "1", "2"]);
        assert!(error("hiss;").message.contains("inside a loop"));
        assert!(
            error("pawction f() { hiss; } furrever { f(); }")
                .message
                .contains("inside a loop")
        );
    }

    #[test]
    fn furrballs_are_shared_and_indexable() {
        assert_eq!(eval("scratch a = [1, 2, 3]; a[-1]"), Value::from(3.0));
        assert_eq!(
            eval("scratch a = [1, 2, 3]; scratch b = a; amew b[0] = 9; a[0]"),
            Value::from(9.0)
        );
        assert_eq!(
            eval("[1, 2] + [3]"),
            Value::array(vec![1.0.into(), 2.0.into(), 3.0.into()])
        );
        assert_eq!(eval("2 ~ [1, 2]"), Value::from(true));
        assert_eq!(eval("\"b\"[0]"), Value::from("b"));
        let e = error("[1, 2][5]");
        assert!(e.message.contains("out of bounds"), "{}", e.message);
        assert!(error("[1][0.5]").message.contains("whole"));
    }

    #[test]
    fn objects_and_possessives() {
        let src = r#"scratch cat = { name: "Tom", "age": 3 }; amew cat's age = 4; cat's age + cat["age"]"#;
        assert_eq!(eval(src), Value::from(8.0));
        assert_eq!(eval("scratch o = {}; amew o's x = 1; o"), eval("{ x: 1 }"));
        assert_eq!(eval("{ a: 1 }'s missing"), Value::Null);
        assert_eq!(eval("\"a\" ~ { a: 1 }"), Value::from(true));
        assert_eq!(eval("scratch n = \"k\"; { [n]: 1 }'s k"), Value::from(1.0));
        assert_eq!(eval("scratch k = 2; { k }"), eval("{ k: 2 }"));
        assert_eq!(eval("furreal { }"), Value::from("object"));
    }

    #[test]
    fn typeof_names() {
        assert_eq!(eval("furreal mew"), Value::from("mew"));
        assert_eq!(eval("furreal 1"), Value::from("number"));
        assert_eq!(eval("furreal \"\""), Value::from("whiskers"));
        assert_eq!(eval("furreal []"), Value::from("furrball"));
        assert_eq!(eval("furreal purrfect"), Value::from("boolean"));
        assert_eq!(eval("furreal pawction() {}"), Value::from("pawction"));
        assert_eq!(eval("furreal meow"), Value::from("pawction"));
    }

    #[test]
    fn meow_prefixes_and_purr_does_not() {
        assert_eq!(
            output("meow(\"hi\", 1); purr(\"hi\", 1); meow();"),
            vec!["Meow! hi 1", "hi 1", "Meow!"]
        );
    }

    #[test]
    fn errors_carry_positions() {
        let src = "scratch x = 1;\nscratch y = x / 0;";
        let e = error(src);
        assert_eq!(
            e.span.map(|s| crate::span::position(src, s.start).line),
            Some(2)
        );
        let e = error("meow(nope)");
        assert_eq!(e.span, Some(Span::new(5, 9)));
    }

    #[test]
    fn packages() {
        assert_eq!(
            eval("pawckage \"nya:catculator\"; floor(PI)"),
            Value::from(3.0)
        );
        let e = error("pawckage \"nya:dogs\";");
        assert!(e.message.contains("nya:furrball"), "{}", e.message);
        assert!(error("floor(1)").message.contains("hasn't been"));
    }

    #[test]
    fn curious_catches_interpreter_errors_as_objects() {
        let src = "scratch got = mew;\ncurious {\n    scratch n = \"nine\" - 1;\n} caught err {\n    amew got = err;\n}\ngot";
        let got = eval(src);
        assert_eq!(field(&got, "kind"), Value::from("type"));
        assert_eq!(
            field(&got, "message"),
            Value::from("`-` doesn't work between whiskers and a number")
        );
        assert_eq!(field(&got, "line"), Value::from(3.0));
        assert_eq!(
            output(
                "pawckage \"nya:clawtility\"; curious { assert(clawful, \"no\"); } caught e { purr(e's kind, e's message); }"
            ),
            vec!["runtime assertion failed: no"]
        );
        assert_eq!(
            output("curious { nope(); } caught { purr(\"caught\"); } purr(\"after\");"),
            vec!["caught", "after"]
        );
    }

    #[test]
    fn curious_catches_a_yowled_value_as_it_was() {
        let src = "scratch thing = { code: 7 }; scratch got = mew;\
                   curious { yowl thing; } caught e { amew got = e; }\
                   amew got's seen = purrfect;\
                   [got's code, thing's seen]";
        assert_eq!(eval(src), Value::array(vec![7.0.into(), true.into()]));
        assert_eq!(
            output(
                "pawction deep(n) { purrhaps n == 0 { yowl \"bottom\"; } deep(n - 1); } curious { deep(5); } caught e { purr(e); }"
            ),
            vec!["bottom"]
        );
    }

    #[test]
    fn yowl_survives_a_trip_through_a_builtin() {
        let src = "pawckage \"nya:furrball\";\
                   curious { map([1, 2], pawction(x) { yowl { n: x }; }); } caught e { purr(e's n); }";
        assert_eq!(output(src), vec!["1"]);
        let e = error(
            "pawckage \"nya:furrball\"; each([1], pawction(x) { yowl \"from a callback\"; });",
        );
        assert_eq!(e.kind, ErrorKind::Thrown);
        assert_eq!(e.message, "from a callback");
    }

    #[test]
    fn control_flow_passes_through_curious() {
        assert_eq!(
            eval("pawction f() { curious { tail 1; } caught { tail 2; } tail 3; } f()"),
            Value::from(1.0)
        );
        assert_eq!(
            output(
                "fur i ~ 5 { curious { purrhaps i == 1 { continue; } purrhaps i == 3 { hiss; } purr(i); } caught { purr(\"no\"); } }"
            ),
            vec!["0", "2"]
        );
    }

    #[test]
    fn errors_in_caught_propagate_and_nesting_works() {
        let e = error("curious { yowl 1; } caught e { nope(); }");
        assert_eq!(e.kind, ErrorKind::Name);
        assert_eq!(
            output(
                "curious { curious { yowl 1; } caught e { yowl e + 1; } } caught e { purr(e); }"
            ),
            vec!["2"]
        );
    }

    #[test]
    fn uncaught_yowl_renders_like_any_other_error() {
        let src = "meow(\"start\");\nyowl \"out of kibble\";";
        let e = error(src);
        assert_eq!(e.kind, ErrorKind::Thrown);
        let text = e.render(src, Some("bowl.meow"));
        assert!(
            text.starts_with("Yowl! uncaught yowl: out of kibble"),
            "{text}"
        );
        assert!(text.contains("bowl.meow:2:1"), "{text}");
        assert_eq!(error("yowl { code: 1 };").message, "{code: 1}");
        let e = error("curious { 1 / 0 } caught e {\n yowl e; }");
        assert_eq!(e.message, "can't divide by zero (runtime error on line 1)");
        for own in [
            r#"{kind: "cat", message: "hi", id: 42}"#,
            r#"{kind: "type", message: "hi"}"#,
            r#"{kind: "type", message: "hi", line: 1, file: mew, id: 42}"#,
            r#"{kind: "cat", message: "hi", line: 1, file: mew}"#,
            r#"{message: "hi"}"#,
        ] {
            assert_eq!(error(&format!("yowl {own};")).message, own);
        }
    }

    #[test]
    fn curious_is_an_expression() {
        assert_eq!(eval("curious { 1 } caught { 2 }"), Value::from(1.0));
        assert_eq!(
            eval("[1, curious { [2, 3, clawful - 1] } caught { 9 }, 4]").to_string(),
            "[1, 9, 4]"
        );
        assert_eq!(
            eval("pawction f(x) { curious { yowl x; } caught e { e + 1 } } f(1)"),
            Value::from(2.0)
        );
        assert_eq!(
            eval("scratch x = curious { nope } caught e { e's kind }; x"),
            Value::from("name")
        );
        assert_eq!(eval("curious { yowl 1; } caught {}"), Value::Null);
    }

    #[test]
    fn caught_leaves_nothing_half_done() {
        let src = "pawckage \"nya:furrball\"; scratch out = [];\
                   fur i ~ 3 { fur x ~ [10, 20] { push(out, [i, curious { [x, i / (x - 20)] } caught { 7 }]); } } out";
        assert_eq!(
            eval(src).to_string(),
            "[[0, [10, 0]], [0, 7], [1, [10, -0.1]], [1, 7], [2, [10, -0.2]], [2, 7]]"
        );
        let src = "scratch n = 0; pawction f() { curious { yowl 1; } caught { amew n = n + 1; } }\
                   fur i ~ 1000 { f(); } n";
        assert_eq!(eval(src), Value::from(1000.0));
    }

    #[test]
    fn each_caught_error_is_its_own_variable() {
        let src = "pawckage \"nya:furrball\"; scratch gets = [];\
                   fur i ~ 3 { curious { yowl i; } caught e { push(gets, pawction() { e }); } }\
                   map(gets, pawction(get) { get() })";
        assert_eq!(eval(src).to_string(), "[0, 1, 2]");
        assert_eq!(
            eval("scratch e = 5; curious { yowl 1; } caught e { amew e = 2; } e"),
            Value::from(5.0)
        );
        assert_eq!(
            error("curious { scratch x = 1; yowl x; } caught { x }").kind,
            ErrorKind::Name
        );
    }

    #[test]
    fn templates() {
        let src = "scratch cat = { name: \"Tom\", lives: 9 };";
        let text = |template: &str| eval(&format!("{src} {template}")).to_string();
        assert_eq!(
            text("`${cat's name} has ${cat's lives - 1} left`"),
            "Tom has 8 left"
        );
        assert_eq!(
            text("`{plain} $5 \"quoted\" it's`"),
            r#"{plain} $5 "quoted" it's"#
        );
        assert_eq!(text(r"`\${x} \` \n|`"), "${x} ` \n|");
        assert_eq!(text("``"), "");
        assert_eq!(text("furreal `${1}`"), "whiskers");
        assert_eq!(text("`${1}${mew}${[\"a\"]}`"), r#"1mew["a"]"#);
        assert_eq!(text("`a${`b${ { c: `}` }'s c }`}d`"), "ab}d");
        assert_eq!(text("`a\nb ${1}\n`"), "a\nb 1\n");
        assert_eq!(text("`x`[0] + `${2}` * 2"), "x22");
        assert_eq!(error("`a ${ nope }`").span, Some(Span::new(6, 10)));
    }

    #[test]
    fn amew_with_an_operator() {
        let src = "scratch n = 5; amew n += 2; amew n *= 3; amew n -= 1; amew n /= 4; amew n %= 3;";
        assert_eq!(eval(&format!("{src} n")), Value::from(2.0));
        let src =
            "scratch n = 6; amew n <<= 2; amew n |= 1; amew n &= 25; amew n ^= 3; amew n >>= 1;";
        assert_eq!(eval(&format!("{src} n")), Value::from(13.0));
        let src = "scratch s = \"a\"; amew s += 1 + 2; amew s += [1]; amew s *= 2; s";
        assert_eq!(eval(src), Value::from("a3[1]a3[1]"));
        let src = "scratch o = { list: [1, 2], text: \"\" }; amew o's list[-1] += 40;\
                   amew o's text += \"hi\"; amew o[\"text\"] += o's text; o";
        assert_eq!(eval(src).to_string(), r#"{list: [1, 42], text: "hihi"}"#);
        assert_eq!(
            eval("scratch xs = [1]; scratch ys = xs; amew xs += [2]; [xs, ys]").to_string(),
            "[[1, 2], [1]]"
        );
        assert_eq!(
            eval("scratch s = \"a\"; scratch o = { s }; scratch t = o's s; amew o's s += \"b\"; t"),
            Value::from("a")
        );
    }

    #[test]
    fn amew_with_an_operator_works_out_each_part_once_and_in_order() {
        let src = "scratch xs = [1, 2]; pawction say(what, value) { purr(what); value }\
                   amew say(\"object\", xs)[say(\"index\", 1)] += say(\"value\", 5); purr(xs);";
        assert_eq!(output(src), ["object", "index", "value", "[1, 7]"]);
        // Like `x = x + f()`, the old value is read before the other side is worked out.
        let src = "scratch x = 1; pawction f() { amew x = 10; 5 } amew x += f(); x";
        assert_eq!(eval(src), Value::from(6.0));
        // Written out or not, `-1` is the last item at the time.
        for change in [
            "amew a[-1] += pounce(a);",
            "amew a[-1] = a[-1] + pounce(a);",
        ] {
            let src = format!("pawckage \"nya:furrball\"; scratch a = [10, 20]; {change} a");
            assert_eq!(eval(&src).to_string(), "[40]");
        }
        let src =
            "scratch o = { x: 1 }; pawction f() { amew o's x = 10; 5 } amew o's x += f(); o's x";
        assert_eq!(eval(src), Value::from(6.0));
    }

    #[test]
    fn amew_with_an_operator_needs_something_there() {
        let e = error("amew lives += 1;");
        assert_eq!(e.kind, ErrorKind::Name);
        assert!(e.message.contains("hasn't been `scratch`ed"), "{e}");
        assert_eq!(
            error("scratch o = {}; amew o's n += 1;").kind,
            ErrorKind::Type
        );
        assert_eq!(
            error("scratch xs = []; amew xs[0] += 1;").kind,
            ErrorKind::Runtime
        );
        assert_eq!(
            error("scratch s = \"cat\"; amew s[0] += \"h\";").kind,
            ErrorKind::Type
        );
        assert_eq!(
            eval("scratch o = {}; amew o's s += \"a\"; o's s"),
            Value::from("mewa")
        );
        let src =
            "scratch o = { s: \"a\" }; curious { amew o's s += clawful - 1; } caught {} o's s";
        assert_eq!(eval(src), Value::from("a"));
    }

    #[test]
    fn parameters_can_have_defaults() {
        let src =
            "pawction greet(who, how = \"Hi\", twice = how + how) { `${how} ${who} ${twice}` }";
        assert_eq!(eval(&format!("{src} greet(1)")), Value::from("Hi 1 HiHi"));
        assert_eq!(eval(&format!("{src} greet(1, 2)")), Value::from("2 1 4"));
        assert_eq!(
            eval(&format!("{src} greet(1, mew, 3)")),
            Value::from("mew 1 3")
        );
        for (args, given) in [("", 0), ("1, 2, 3, 4", 4)] {
            let e = error(&format!("{src} greet({args})"));
            assert_eq!(e.kind, ErrorKind::Arity);
            let wanted = format!("`greet` takes between 1 and 3 arguments, but got {given}");
            assert_eq!(e.message, wanted);
        }
    }

    #[test]
    fn a_default_is_worked_out_in_each_call() {
        let src = "pawckage \"nya:furrball\"; pawction add(x, xs = []) { push(xs, x); xs } add(1); add(2)";
        assert_eq!(eval(src).to_string(), "[2]");
        let src = "scratch n = 1; pawction f(x = n) { x } amew n = 2; [f(), f(5)]";
        assert_eq!(eval(src).to_string(), "[2, 5]");
        let src = "pawction f(a, get = pawction() { a }) { amew a = a + 1; get() } f(1)";
        assert_eq!(eval(src), Value::from(2.0));
        let src = "pawction down(n, sum = 0) { purrhaps n == 0 { sum } meowtually { down(n - 1, sum + n) } } down(4)";
        assert_eq!(eval(src), Value::from(10.0));
        // One parameter's default doesn't see the ones after it.
        let e = error("pawction f(a = b, b = 1) { a } f()");
        assert_eq!(e.kind, ErrorKind::Name);
        assert_eq!(
            eval("scratch b = 7; pawction f(a = b, b = 1) { a } f()"),
            Value::from(7.0)
        );
        let src = "pawckage \"nya:furrball\"; map([1, 2], pawction(x, by = 10) { x * by })";
        assert_eq!(eval(src).to_string(), "[10, 20]");
    }

    #[test]
    fn a_method_has_a_self() {
        let src = "pawckage \"nya:furrball\"; scratch cat = {\
                       name: \"Tom\", toys: [\"yarn\", \"box\"],\
                       speak: pawction(end = \"\") { self's name + end },\
                       list: pawction() { map(self's toys, pawction(toy) { `${self's name}'s ${toy}` }) },\
                       rename: pawction(name) { amew self's name = name; self },\
                   };";
        let got = |code: &str| eval(&format!("{src} {code}")).to_string();
        assert_eq!(got("cat's speak() + cat[\"speak\"](\"!\")"), "TomTom!");
        assert_eq!(got("cat's list()"), r#"["Tom's yarn", "Tom's box"]"#);
        assert_eq!(
            got("cat's rename(\"Salem\")'s rename(\"Luna\")'s speak()"),
            "Luna"
        );
        assert_eq!(
            got("scratch dog = { name: \"Rex\", speak: cat's speak }; dog's speak()"),
            "Rex"
        );
        assert_eq!(got("scratch o = { cat }; o's cat's speak()"), "Tom");
        // Built-ins and pawctions that don't mention `self` are called as ever.
        assert_eq!(got("{ len: length }'s len([1, 2])"), "2");
        assert_eq!(got("[pawction(x) { x }][0](5)"), "5");
    }

    #[test]
    fn a_pawction_without_an_object_has_no_self() {
        for src in [
            "self",
            "pawction f() { self } f()",
            "scratch o = { f: pawction() { self } }; scratch f = o's f; f()",
            "scratch fs = [pawction() { self }]; fs[0]()",
        ] {
            let e = error(src);
            assert_eq!(e.kind, ErrorKind::Name);
            assert!(e.message.starts_with("there is no `self` here"), "{e}");
        }
        // Parentheses change nothing.
        let src = "scratch o = { n: 1, f: pawction() { self's n } }; (o's f)()";
        assert_eq!(eval(src), Value::from(1.0));
        // A pawction inside a method has the method's, unless it is called through an object too.
        let src = "scratch o = { n: 1, f: pawction() { scratch g = pawction() { self's n }; [g(), { n: 2, g }'s g()] } }; o's f()";
        assert_eq!(eval(src).to_string(), "[1, 2]");
        let src =
            "scratch o = { n: 1, f: pawction(get = pawction() { self's n }) { get() } }; o's f()";
        assert_eq!(eval(src), Value::from(1.0));
    }

    #[test]
    fn keywords_can_be_keys() {
        assert_eq!(
            eval("{ self: 1, mew: 2, continue: 3, \"tail\": 4 }'s tail"),
            Value::from(4.0)
        );
        let src = "scratch cat = { tail: \"fluffy\" }; amew cat's tail += \"!\"; amew cat's fur = 1; [cat's tail, cat's fur]";
        assert_eq!(eval(src).to_string(), r#"["fluffy!", 1]"#);
        assert!(run("{ self }").0.is_err());
    }

    #[test]
    fn return_value_of_a_program_is_its_last_expression() {
        assert_eq!(eval("1; 2; scratch x = 3;"), Value::Null);
        assert_eq!(eval("1; 2"), Value::from(2.0));
        assert_eq!(eval("tail 7; 8"), Value::from(7.0));
    }
}
