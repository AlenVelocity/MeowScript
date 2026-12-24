//! Writes the C. Every step of the program becomes a statement that puts its result in a name of
//! its own, so things happen in the order that MeowScript promises; the C compiler takes the names
//! out again.

use crate::builtins;
use crate::captures::{self, Captures};
use crate::hir::*;
use crate::infer::{Inferred, Want};
use crate::layout::{self, Layout};
use crate::types::*;
use meowscript::ast::{BinaryOp, UnaryOp};
use meowscript::span::Lines;
use meowscript::types::{Kind, Type};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::{self, Write};
use std::rc::Rc;

const RUNTIME: &str = include_str!("../runtime/meow.c");

/// A value that has been worked out: a piece of C that can be repeated, and what it holds.
#[derive(Clone)]
pub struct Val {
    pub c: String,
    pub node: NodeId,
}

/// The place in the source that an error should point at, as a number in C.
#[derive(Clone, Copy)]
pub enum Spot {
    Known(usize),
    /// Wherever this pawction was called.
    Caller,
}

impl fmt::Display for Spot {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Spot::Known(number) => write!(f, "{number}"),
            Spot::Caller => write!(f, "at"),
        }
    }
}

/// The most bytes that an object may have to be handed around instead of a pointer to it.
const LARGEST_COPY: usize = 32;

/// Where the value of a block goes.
#[derive(Clone)]
enum To {
    Nowhere,
    Name(String, NodeId),
    Return(NodeId),
}

pub struct Emit<'a> {
    program: &'a Program,
    pub inferred: Inferred,
    /// Which rounds and calls have variables that others use, and which of those outlive them.
    has_env: Vec<bool>,
    captures: Captures,
    outlives: Vec<bool>,
    /// Nodes for values that the compiler makes itself.
    pub int: NodeId,
    pub num: NodeId,
    pub str: NodeId,
    pub letter: NodeId,
    pub bool: NodeId,
    pub null: NodeId,

    texts: BTreeMap<String, usize>,
    places: Vec<At>,
    place_of: HashMap<At, usize>,
    recs: BTreeSet<ObjId>,
    layouts: HashMap<ObjId, Rc<Layout>>,
    /// Objects that are structs in C instead of pointers to one.
    copies: HashSet<ObjId>,
    tys: BTreeMap<String, NodeId>,
    infos: BTreeSet<FnId>,
    data: String,
    data_count: usize,
    has_tables: HashSet<String>,
    calls: HashMap<FnId, Vec<FnId>>,
    needs_cases: bool,
    /// The calls of `map_together` that threads share, and the C for what each thread does.
    pub together: HashSet<usize>,
    pub jobs: String,
    job_count: usize,

    // About the pawction being written:
    func: FnId,
    pub out: String,
    names: usize,
    envs: Vec<EnvId>,
    handlers: Vec<String>,
    loops: Vec<Loop>,
    /// Where the value of the current pawction goes first, if anything looks at it.
    result: Option<NodeId>,
    /// The `slice` whose whiskers are only compared, so that they needn't be made.
    pub compared: Option<usize>,
}

/// One that the code being written is in.
struct Loop {
    /// How many handlers there were around it.
    handlers: usize,
    /// How many of C's switches there are around the code, which take a `break` for theirs.
    switches: usize,
    /// Where such a `break` goes instead.
    end: Option<String>,
}

macro_rules! put {
    ($emit:expr, $($arg:tt)*) => {{
        let line = format!($($arg)*);
        $emit.out.push_str(&line);
        $emit.out.push('\n');
    }};
}
pub(crate) use put;

pub fn emit(program: &Program, mut inferred: Inferred, together: HashSet<usize>) -> String {
    let mut constant = |bits| {
        let node = inferred.types.node();
        inferred.types.add(node, bits);
        node
    };
    let (int, num, str) = (constant(INT), constant(NUM), constant(STR));
    let (letter, bool, null) = (constant(LETTER), constant(BOOL), constant(NULL));
    let captures = captures::judge(program, &inferred);
    let mut has_env = vec![false; program.envs.len()];
    for (id, var) in program.vars.iter().enumerate() {
        if let (Some(env), true, None) = (var.env, var.captured, var.pawction())
            && !captures.copied[id]
        {
            has_env[env] = true;
        }
    }
    let mut emit = Emit {
        program,
        inferred,
        outlives: vec![false; has_env.len()],
        has_env,
        captures,
        int,
        num,
        str,
        letter,
        bool,
        null,
        texts: BTreeMap::new(),
        places: vec![At::default()],
        place_of: HashMap::new(),
        recs: BTreeSet::new(),
        layouts: HashMap::new(),
        copies: HashSet::new(),
        tys: BTreeMap::new(),
        infos: BTreeSet::new(),
        data: String::new(),
        data_count: 0,
        has_tables: HashSet::new(),
        calls: HashMap::new(),
        needs_cases: false,
        together,
        jobs: String::new(),
        job_count: 0,
        func: 0,
        out: String::new(),
        names: 0,
        envs: Vec::new(),
        handlers: Vec::new(),
        loops: Vec::new(),
        result: None,
        compared: None,
    };
    let mut copies = emit.inferred.types.passed_as_copies();
    copies.retain(|obj| emit.layout(*obj).sizes[0] <= LARGEST_COPY);
    emit.copies = copies;
    for func in emit.captures.kept.clone() {
        let mut env = emit.nearest(program.fns[func].outside);
        while let Some(around) = env {
            emit.outlives[around] = true;
            env = emit.nearest(program.envs[around].outside);
        }
    }
    emit.program()
}

/// The hash that `mw_hash_bytes` works out.
fn hash(text: &str) -> u32 {
    const K: u64 = 0x9E37_79B9_7F4A_7C15;
    let bytes = text.as_bytes();
    let mut h = bytes.len() as u64;
    let (chunks, rest) = bytes.as_chunks();
    for chunk in chunks {
        h = (h.rotate_left(23) ^ u64::from_le_bytes(*chunk)).wrapping_mul(K);
    }
    let len = rest.len();
    if len > 0 {
        let word = if len >= 4 {
            let half = |at: usize| u32::from_le_bytes(rest[at..at + 4].try_into().expect("4 long"));
            u64::from(half(0)) | u64::from(half(len - 4)) << ((len - 4) * 8)
        } else {
            u64::from(rest[0])
                | u64::from(rest[len / 2]) << (len / 2 * 8)
                | u64::from(rest[len - 1]) << ((len - 1) * 8)
        };
        h = (h.rotate_left(23) ^ word).wrapping_mul(K);
    }
    ((h ^ h >> 32) as u32).max(1)
}

/// A text as a C string.
pub fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for byte in text.bytes() {
        match byte {
            b'"' => out.push_str("\\\""),
            b'\\' => out.push_str("\\\\"),
            b'\n' => out.push_str("\\n"),
            // `??=` and the like mean something else in old C.
            b' '..=b'~' if byte != b'?' => out.push(byte as char),
            _ => {
                let _ = write!(out, "\\{byte:03o}");
            }
        }
    }
    out.push('"');
    out
}

fn double(n: f64) -> String {
    match n {
        n if n.is_nan() => "NAN".to_string(),
        n if n.is_infinite() => if n > 0.0 { "INFINITY" } else { "(-INFINITY)" }.to_string(),
        n if n < 0.0 || n.is_sign_negative() => format!("({n:?})"),
        n => format!("{n:?}"),
    }
}

impl Emit<'_> {
    // ---- Types ------------------------------------------------------------------------------

    pub fn rep(&self, node: NodeId) -> Rep {
        self.inferred.types.rep(node)
    }

    fn may_be_null(&self, node: NodeId) -> bool {
        self.inferred.types.may_be_null(node) || self.rep(node) == Rep::Any
    }

    /// Whether nothing but mew can be here.
    pub fn is_null(&self, node: NodeId) -> bool {
        self.inferred.types.is_null(node)
    }

    pub fn ctype(&mut self, node: NodeId) -> String {
        match self.rep(node) {
            Rep::Bool => "Bool ",
            Rep::Int => "int64_t ",
            Rep::Num => "double ",
            Rep::Letter => "Letter ",
            Rep::Str => "Str *",
            Rep::Arr(_) => "Arr *",
            Rep::Rec(obj) => {
                self.recs.insert(obj);
                return match self.copies.contains(&obj) {
                    true => format!("struct R{obj} "),
                    false => format!("struct R{obj} *"),
                };
            }
            Rep::Dict(_) => "Dict *",
            Rep::Fun(_) => "Fn ",
            Rep::Any => "V ",
        }
        .to_string()
    }

    /// Whether values of a node have no pointers in them.
    pub fn is_plain(&self, node: NodeId) -> bool {
        matches!(
            self.rep(node),
            Rep::Bool | Rep::Int | Rep::Num | Rep::Letter
        )
    }

    pub fn mew(&mut self, node: NodeId) -> String {
        match self.rep(node) {
            Rep::Bool => "BOOL_MEW".to_string(),
            Rep::Int => "INT_MEW".to_string(),
            Rep::Num => "NUM_MEW".to_string(),
            Rep::Letter => "LETTER_MEW".to_string(),
            Rep::Fun(_) => "FN_MEW".to_string(),
            Rep::Any => "MEW".to_string(),
            Rep::Rec(obj) if self.copies.contains(&obj) => format!("(({}){{0}})", self.ctype(node)),
            _ => format!("(({})0)", self.ctype(node)),
        }
    }

    /// The C for whether a value is mew, if it can be.
    pub fn if_mew(&self, val: &Val) -> Option<String> {
        if self.is_null(val.node) {
            return Some("1".to_string());
        }
        if !self.may_be_null(val.node) {
            return None;
        }
        let c = &val.c;
        Some(match self.rep(val.node) {
            Rep::Bool => format!("({c} == BOOL_MEW)"),
            Rep::Int => format!("({c} == INT_MEW)"),
            Rep::Num => format!("mw_num_is_mew({c})"),
            Rep::Letter => format!("({c} == LETTER_MEW)"),
            Rep::Fun(_) => format!("(!{c}.info)"),
            Rep::Any => format!("({c}.tag == T_MEW)"),
            _ => format!("(!{c})"),
        })
    }

    // Inside furrballs and objects, some whole numbers take fewer bytes than in a variable.

    fn int_bytes(&self, node: NodeId) -> usize {
        match self.rep(node) {
            Rep::Int => layout::bytes_of_int(&self.inferred.types, node),
            _ => 8,
        }
    }

    /// The C type of a value inside a furrball or object.
    pub fn cell_type(&mut self, node: NodeId) -> String {
        match self.int_bytes(node) {
            2 => "int16_t ".to_string(),
            4 => "int32_t ".to_string(),
            _ => self.ctype(node),
        }
    }

    /// Its description for the runtime.
    pub fn cell_ty(&mut self, node: NodeId) -> String {
        match self.int_bytes(node) {
            2 => "&mw_i16_ty".to_string(),
            4 => "&mw_i32_ty".to_string(),
            _ => self.ty(node),
        }
    }

    /// The C for the value of what is inside, and for the way back.
    pub fn load(&self, node: NodeId, c: &str) -> String {
        let bytes = self.int_bytes(node);
        match (bytes, self.may_be_null(node)) {
            (8, _) => c.to_string(),
            (_, false) => format!("(int64_t){c}"),
            (_, true) => format!("mw_from_i{}({c})", bytes * 8),
        }
    }

    pub fn stored(&self, node: NodeId, c: &str) -> String {
        let bytes = self.int_bytes(node);
        match (bytes, self.may_be_null(node)) {
            (8, _) => c.to_string(),
            (_, false) => format!("(int{}_t)({c})", bytes * 8),
            (_, true) => format!("mw_to_i{}({c})", bytes * 8),
        }
    }

    /// The C for a `Set` of letters, which is worked out here if the program says what they are.
    pub fn letter_set(&mut self, letters: &Expr, c: &str) -> String {
        let ExprKind::Text(text) = &letters.kind else {
            let set = self.keep_as("Set ", &format!("mw_letter_set({c})"));
            return format!("&{set}");
        };
        let text = &self.program.texts.all[*text];
        let mut low = [0u8; 16];
        for letter in text.bytes().filter(u8::is_ascii) {
            low[usize::from(letter & 15)] |= 1 << (letter >> 4);
        }
        let low = low.map(|bits| bits.to_string()).join(", ");
        let wide = !text.is_ascii();
        let number = self.data_count;
        self.data_count += 1;
        let _ = writeln!(
            self.data,
            "static const Set D{number} = {{{{{low}}}, {wide}}};"
        );
        format!("&D{number}")
    }

    /// The same for a constant, in a table that C can't call anything for.
    fn stored_constant(&self, node: NodeId, c: &str) -> String {
        match self.int_bytes(node) {
            8 => c.to_string(),
            bytes => format!("(int{}_t){c}", bytes * 8),
        }
    }

    fn layout(&mut self, obj: ObjId) -> Rc<Layout> {
        if let Some(known) = self.layouts.get(&obj) {
            return known.clone();
        }
        let layout = Rc::new(layout::layout(&self.inferred.types, obj));
        self.layouts.insert(obj, layout.clone());
        layout
    }

    /// The C for where an object keeps a key, and for whether it does if that depends on its shape.
    /// `None` if no object of the kind has the key.
    fn key_place(&mut self, c: &str, obj: ObjId, name: Text) -> Option<(String, Option<String>)> {
        let layout = self.layout(obj);
        let place = layout.places.get(&name)?;
        let Some(only_in) = &place.only_in else {
            let dot = match self.copies.contains(&obj) {
                true => ".",
                false => "->",
            };
            return Some((format!("{c}{dot}f{name}"), None));
        };
        let ctype = self.cell_type(place.node);
        let there = format!("(*({ctype}*)((char *){c} + {}))", place.offset);
        let count = layout.shapes.len();
        let test = match only_in.as_slice() {
            [only] => format!("({c}->shape == {only})"),
            _ if count <= 64 => {
                let bits = only_in.iter().fold(0u64, |bits, i| bits | 1 << i);
                format!("(0x{bits:x}ull >> {c}->shape & 1)")
            }
            _ => {
                let mut bits = vec![0u64; count.div_ceil(64)];
                only_in.iter().for_each(|i| bits[i / 64] |= 1 << (i % 64));
                let bits: Vec<String> = bits.iter().map(|b| format!("0x{b:x}ull")).collect();
                let table = format!("H{obj}_{name}");
                if self.has_tables.insert(table.clone()) {
                    let bits = bits.join(", ");
                    let _ = writeln!(self.data, "static const uint64_t {table}[] = {{{bits}}};");
                }
                format!("({table}[{c}->shape >> 6] >> ({c}->shape & 63) & 1)")
            }
        };
        Some((there, Some(test)))
    }

    /// The C for the pointer to the keys that an object got later, and for where the key is if `L`
    /// is that. `None` if it can't be one of those.
    fn late_place(&mut self, c: &str, obj: ObjId, name: Text) -> Option<(String, String)> {
        let layout = self.layout(obj);
        let late = layout.late.as_ref()?;
        let (_, node, offset) = late.places.iter().find(|(late, ..)| *late == name)?;
        let ctype = self.cell_type(*node);
        let pointer = format!("(*(char **)((char *){c} + {}))", late.offset);
        Some((pointer, format!("(*({ctype}*)(L + {offset}))")))
    }

    /// The description of a type that the runtime reads.
    pub fn ty(&mut self, node: NodeId) -> String {
        let name = match self.rep(node) {
            Rep::Bool => return "&mw_bool_ty".to_string(),
            Rep::Int => return "&mw_int_ty".to_string(),
            Rep::Num => return "&mw_num_ty".to_string(),
            Rep::Letter => return "&mw_letter_ty".to_string(),
            Rep::Str => return "&mw_str_ty".to_string(),
            Rep::Fun(_) => return "&mw_fn_ty".to_string(),
            Rep::Any => return "&mw_any_ty".to_string(),
            Rep::Arr(arr) => format!("ty_a{arr}"),
            Rep::Rec(obj) | Rep::Dict(obj) => format!("ty_o{obj}"),
        };
        self.tys.entry(name.clone()).or_insert(node);
        format!("&{name}")
    }

    /// A value as a `V`. The contents of a furrball or object only make sense that way if they can
    /// be anything too; with others, only errors look at it.
    pub fn boxed(&self, val: &Val) -> String {
        let c = &val.c;
        if self.is_null(val.node) {
            return "MEW".to_string();
        }
        match self.rep(val.node) {
            Rep::Bool => format!("V_bool({c})"),
            Rep::Int => format!("V_int({c})"),
            Rep::Num if self.may_be_null(val.node) => format!("V_num_or_mew({c})"),
            Rep::Num => format!("V_num({c})"),
            Rep::Letter => format!("V_letter({c})"),
            Rep::Str => format!("V_ptr(T_STR, {c})"),
            Rep::Arr(_) => format!("V_ptr(T_ARR, {c})"),
            Rep::Rec(obj) if self.copies.contains(&obj) => "V_ptr(T_OBJ, &G)".to_string(),
            Rep::Rec(_) | Rep::Dict(_) => format!("V_ptr(T_OBJ, {c})"),
            Rep::Fun(_) => format!("V_fn({c})"),
            Rep::Any => c.clone(),
        }
    }

    /// A `V` as what a node holds, which it is known to be.
    pub fn unboxed(&mut self, c: &str, node: NodeId) -> String {
        match self.rep(node) {
            Rep::Bool => format!("({c}.tag == T_MEW ? BOOL_MEW : (Bool){c}.b)"),
            Rep::Int => format!("({c}.tag == T_MEW ? INT_MEW : (int64_t){c}.n)"),
            Rep::Num => format!("({c}.tag == T_MEW ? NUM_MEW : {c}.n)"),
            Rep::Letter => format!("mw_only_letter({c})"),
            Rep::Fun(_) => format!("({c}.tag == T_MEW ? FN_MEW : *(Fn *){c}.p)"),
            Rep::Any => c.to_string(),
            _ => format!("(({}){c}.p)", self.ctype(node)),
        }
    }

    /// The C for a value the way that another node stores it.
    pub fn convert(&mut self, val: &Val, to: NodeId) -> String {
        if self.is_null(val.node) {
            return self.mew(to);
        }
        let (from, into) = (self.rep(val.node), self.rep(to));
        let c = &val.c;
        match (from, into) {
            _ if from == into => c.clone(),
            (_, Rep::Any) => self.boxed(val),
            (Rep::Int, Rep::Num) if self.may_be_null(val.node) => format!("mw_int_num({c})"),
            (Rep::Int, Rep::Num) => format!("(double){c}"),
            (Rep::Letter, Rep::Str) => format!("mw_letter_str({c})"),
            // Only what can't happen gets here, such as the value of a call that never returns.
            _ => self.mew(to),
        }
    }

    // ---- Writing ----------------------------------------------------------------------------

    pub fn name(&mut self) -> String {
        self.names += 1;
        format!("t{}", self.names)
    }

    /// Gives a value a name of its own.
    pub fn keep(&mut self, node: NodeId, c: &str) -> Val {
        let (name, ctype) = (self.name(), self.ctype(node));
        put!(self, "{ctype}{name} = {c};");
        Val { c: name, node }
    }

    pub fn keep_as(&mut self, ctype: &str, c: &str) -> String {
        let name = self.name();
        put!(self, "{ctype}{name} = {c};");
        name
    }

    pub fn next_job(&mut self) -> usize {
        self.job_count += 1;
        self.job_count
    }

    /// Something for places that the program can't get to.
    pub fn nothing(&mut self, node: NodeId) -> Val {
        let c = self.mew(node);
        Val { c, node }
    }

    pub fn place(&mut self, at: At) -> Spot {
        if at.start == at.end {
            let is_wrapper = self.program.fns[self.func].wraps_builtin();
            return if is_wrapper {
                Spot::Caller
            } else {
                Spot::Known(0)
            };
        }
        if let Some(&known) = self.place_of.get(&at) {
            return Spot::Known(known);
        }
        self.places.push(at);
        self.place_of.insert(at, self.places.len() - 1);
        Spot::Known(self.places.len() - 1)
    }

    /// The C for whiskers with this text.
    pub fn text(&mut self, text: &str) -> String {
        match text.as_bytes() {
            [] => "(&mw_empty)".to_string(),
            [byte] => format!("(&mw_letters[{byte}])"),
            _ => {
                let next = self.texts.len();
                let number = *self.texts.entry(text.to_string()).or_insert(next);
                match text.is_ascii() {
                    true => format!("((Str *)&S{number})"),
                    false => format!("(&S{number}.str)"),
                }
            }
        }
    }

    pub fn node(&self, expr: &Expr) -> NodeId {
        self.inferred.exprs[expr.id].expect("it was gone over")
    }

    // ---- Variables --------------------------------------------------------------------------

    /// The nearest round or call, from this one out, that has variables others use.
    fn nearest(&self, mut env: Option<EnvId>) -> Option<EnvId> {
        while let Some(here) = env {
            if self.has_env[here] {
                break;
            }
            env = self.program.envs[here].outside;
        }
        env
    }

    fn env(&self, wanted: EnvId) -> String {
        if self.envs.contains(&wanted) {
            return format!("e{wanted}");
        }
        let mut env = self.nearest(self.program.fns[self.func].outside);
        let mut c = format!("e{}", env.expect("it is out there"));
        while env != Some(wanted) {
            env = self.nearest(self.program.envs[env.expect("it is out there")].outside);
            c.push_str("->up");
        }
        c
    }

    /// What the variables from outside a pawction are found through. It is gone at the end of the
    /// block being written, unless it `stays`.
    fn env_of(&mut self, func: FnId, stays: bool) -> String {
        let up = self.nearest(self.program.fns[func].outside);
        let up = up.map(|env| self.env(env));
        let Some(taken) = self.captures.taken.get(&func).cloned() else {
            return up.unwrap_or("0".to_string());
        };
        if func == self.func {
            return "taken".to_string();
        }
        let copies = taken.iter().map(|var| self.var(*var));
        let copies: Vec<String> = up.into_iter().chain(copies).collect();
        let (name, copies) = (self.name(), copies.join(", "));
        put!(self, "struct C{func} {name}_ = {{{copies}}};");
        if !stays {
            return format!("&{name}_");
        }
        put!(self, "struct C{func} *{name} = NEW(struct C{func});");
        put!(self, "*{name} = {name}_;");
        name
    }

    /// Whether a variable is one in C, too.
    fn is_plain_var(&self, var: VarId) -> bool {
        !self.program.vars[var].captured || self.captures.copied[var]
    }

    fn var(&self, var: VarId) -> String {
        let about = &self.program.vars[var];
        if self.captures.copied[var] && about.func != self.func {
            return format!("taken->v{var}");
        }
        match (!self.is_plain_var(var), about.env) {
            (false, _) => format!("v{var}"),
            (true, None) => format!("G.v{var}"),
            (true, Some(env)) => format!("{}->v{var}", self.env(env)),
        }
    }

    fn declare(&mut self, var: VarId) {
        let ctype = self.ctype(self.inferred.vars[var]);
        // What a `caught` sees of a variable has to be what it was last.
        let volatile = match self.program.fns[self.func].has_try && self.program.vars[var].changed {
            true => "volatile ",
            false => "",
        };
        put!(self, "{ctype}{volatile}v{var};");
    }

    fn open_env(&mut self, env: Option<EnvId>) -> bool {
        let Some(env) = env.filter(|env| self.has_env[*env]) else {
            return false;
        };
        if self.outlives[env] || self.program.fns[self.func].has_try {
            put!(self, "struct E{env} *e{env} = NEW(struct E{env});");
        } else {
            put!(self, "struct E{env} e{env}_ = {{0}}, *e{env} = &e{env}_;");
        }
        let up = self.nearest(self.program.envs[env].outside);
        if let Some(up) = up {
            let up = self.env(up);
            put!(self, "e{env}->up = {up};");
        }
        self.envs.push(env);
        true
    }

    // ---- Blocks and statements --------------------------------------------------------------

    fn give(&mut self, val: &Val, to: &To) {
        match to {
            To::Nowhere => {}
            To::Name(name, node) => {
                let c = self.convert(val, *node);
                put!(self, "{name} = {c};");
            }
            To::Return(_) => {
                let c = self.result_of(val);
                put!(self, "return {c};");
            }
        }
    }

    /// What the current pawction returns if this is its value, after checking that it's the type
    /// that the pawction should give.
    fn result_of(&mut self, val: &Val) -> String {
        let fun = self.inferred.funs[self.func];
        let ret = self.inferred.types.ret(fun);
        let Some(&(_, checked)) = self.inferred.results.get(&self.func) else {
            return self.convert(val, ret);
        };
        let about = &self.program.fns[self.func];
        let (ty, at) = about.returns.expect("its result is checked");
        let what = match &about.name {
            Some(name) => format!("`{name}` should give"),
            None => "this pawction should give".to_string(),
        };
        let at = self.place(at);
        let val = self.checked(val, ty, &what, checked, at);
        match self.inferred.types.is_used(fun) {
            true => self.convert(&val, ret),
            false => String::new(),
        }
    }

    /// Stops the program if a value isn't of a type, and otherwise gives it the way that `node`,
    /// which only lets that type in, stores it.
    fn checked(&mut self, val: &Val, ty: Type, what: &str, node: NodeId, at: Spot) -> Val {
        let c = &val.c;
        let most = ty.kind.most();
        // Whether it is of the type if it isn't mew. There is no C for what is certain.
        let fits = match (ty.kind, self.rep(val.node), most) {
            (Kind::Mew, ..) => Some("0".to_string()),
            (_, Rep::Any, Some(most)) => Some(format!(
                "({c}.tag == T_NUM && mw_is_whole({c}.n) && fabs({c}.n) <= {most:?})"
            )),
            (kind, Rep::Any, None) => {
                let tag = match kind {
                    Kind::Whiskers => "T_STR",
                    Kind::Boolean => "T_BOOL",
                    Kind::Furrball => "T_ARR",
                    Kind::Object => "T_OBJ",
                    Kind::Pawction => "T_FUN",
                    _ => "T_NUM",
                };
                Some(format!("({c}.tag == {tag})"))
            }
            (_, Rep::Int, Some(most)) => {
                let types = &self.inferred.types;
                let reach = types.reach.get(&types.find(val.node));
                let is_certain = reach.is_some_and(|reach| *reach <= most);
                (!is_certain).then(|| format!("((uint64_t){c} + {most} <= 2 * {most}ull)"))
            }
            (_, Rep::Num, Some(most)) => {
                Some(format!("(mw_is_whole({c}) && fabs({c}) <= {most:?})"))
            }
            (Kind::Number, Rep::Int | Rep::Num, _)
            | (Kind::Whiskers, Rep::Str | Rep::Letter, _)
            | (Kind::Boolean, Rep::Bool, _)
            | (Kind::Furrball, Rep::Arr(_), _)
            | (Kind::Object, Rep::Rec(_) | Rep::Dict(_), _)
            | (Kind::Pawction, Rep::Fun(_), _) => None,
            _ => Some("0".to_string()),
        };
        let takes_mew = ty.or_mew || ty.kind == Kind::Mew;
        let wrong = match (self.if_mew(val), fits) {
            (Some(mew), Some(fits)) if takes_mew => Some(format!("!({mew} || {fits})")),
            (Some(mew), Some(fits)) => Some(format!("{mew} || !{fits}")),
            (Some(mew), None) => (!takes_mew).then_some(mew),
            (None, Some(fits)) => Some(format!("!{fits}")),
            (None, None) => None,
        };
        if let Some(wrong) = wrong {
            let (what, wanted) = (quoted(what), quoted(&ty.wanted()));
            let (got, whole) = (self.boxed(val), most.is_some());
            put!(
                self,
                "if (UNLIKELY({wrong})) mw_wrong_value({at}, {what}, {wanted}, {got}, {whole});"
            );
        }
        let c = match (self.rep(val.node), self.rep(node)) {
            _ if self.is_null(val.node) || self.is_null(node) => self.mew(node),
            (Rep::Any, _) => self.unboxed(&val.c, node),
            (Rep::Num, Rep::Int) => format!("mw_num_int({})", val.c),
            _ => self.convert(val, node),
        };
        match c == val.c {
            true => Val { c, node },
            false => self.keep(node, &c),
        }
    }

    fn give_null(&mut self, to: &To) {
        let null = self.nothing(self.null);
        self.give(&null, to);
    }

    fn block(&mut self, block: &Block, to: &To) {
        put!(self, "{{");
        let opened = self.open_env(block.env);
        self.stmts(&block.stmts, to);
        if opened {
            self.envs.pop();
        }
        put!(self, "}}");
    }

    fn stmts(&mut self, stmts: &[Stmt], to: &To) {
        let mut declared = HashSet::new();
        for stmt in stmts {
            if let StmtKind::Set {
                var,
                declares: true,
                ..
            } = stmt.kind
            {
                let about = &self.program.vars[var];
                let here = self.is_plain_var(var) && !about.param && about.pawction().is_none();
                if here && declared.insert(var) {
                    self.declare(var);
                }
            }
        }
        let Some((last, others)) = stmts.split_last() else {
            return self.give_null(to);
        };
        for stmt in others {
            self.stmt(stmt);
        }
        match (&last.kind, to) {
            (StmtKind::Expr(expr), To::Name(..) | To::Return(_)) => self.into(expr, to),
            _ => {
                self.stmt(last);
                if !last.never_ends() {
                    self.give_null(to);
                }
            }
        }
    }

    fn stmt(&mut self, stmt: &Stmt) {
        let at = self.place(stmt.at);
        match &stmt.kind {
            StmtKind::Set {
                var,
                target,
                value,
                declares,
            } => {
                let about = &self.program.vars[*var];
                if about.pawction().is_some() {
                    return;
                }
                let node = self.inferred.vars[*var];
                let value = match about.ty {
                    None => Val {
                        c: self.value_for(value, node),
                        node,
                    },
                    Some(_) => self.expr(value, Want::Value),
                };
                let place = self.var(*var);
                if about.maybe_unset {
                    if *declares {
                        put!(self, "{place}_set = true;");
                    } else {
                        let name = &about.name;
                        let message =
                            format!("can't `amew {name}` because `{name}` was never `scratch`ed");
                        let message = quoted(&message);
                        put!(
                            self,
                            "if (UNLIKELY(!{place}_set)) mw_fail(E_NAME, {at}, {message});"
                        );
                    }
                }
                let value = match about.ty {
                    None => value,
                    Some(ty) => {
                        let target = self.place(*target);
                        let what = format!("`{}` should be", about.name);
                        self.checked(&value, ty, &what, node, target)
                    }
                };
                put!(self, "{place} = {};", value.c);
            }
            StmtKind::SetIndex {
                target,
                object,
                index,
                op,
                value,
            } => {
                let target = self.place(*target);
                self.set_index(stmt, target, object, index, *op, value);
            }
            StmtKind::SetMember {
                target,
                object,
                name,
                op,
                value,
            } => {
                let target = self.place(*target);
                self.set_member(stmt, target, object, *name, *op, value);
            }
            StmtKind::Return(value) => {
                let outer = self.handlers.first().cloned();
                let result = match (value, self.result) {
                    (Some(value), Some(node)) if outer.is_none() => {
                        return self.into(value, &To::Return(node));
                    }
                    (Some(value), Some(node)) => {
                        let c = self.value_for(value, node);
                        // If it's the wrong type, the handlers here still catch that.
                        self.result_of(&Val { c, node })
                    }
                    (Some(value), None) => {
                        self.discard(value);
                        String::new()
                    }
                    (None, Some(_)) => {
                        let null = self.nothing(self.null);
                        self.result_of(&null)
                    }
                    (None, None) => String::new(),
                };
                if let Some(outer) = outer {
                    put!(self, "mw_me()->handler = {outer}.outer;");
                }
                put!(self, "return {result};");
            }
            StmtKind::Break | StmtKind::Continue => {
                let around = self.loops.last().expect("it is in a loop");
                let is_break = matches!(stmt.kind, StmtKind::Break);
                let jumps = is_break && around.switches > 0;
                if let Some(outer) = self.handlers.get(around.handlers) {
                    put!(self, "mw_me()->handler = {outer}.outer;");
                }
                if jumps {
                    let name = self.name();
                    let around = self.loops.last_mut().expect("it is in a loop");
                    let end = around.end.get_or_insert(name).clone();
                    put!(self, "goto {end};");
                } else {
                    put!(self, "{};", if is_break { "break" } else { "continue" });
                }
            }
            StmtKind::Loop { cond, body } => {
                self.enter_loop();
                put!(self, "for (;;) {{");
                if let Some(cond) = cond {
                    let cond = self.cond(cond);
                    put!(self, "if (!({cond})) break;");
                }
                self.block(body, &To::Nowhere);
                put!(self, "}}");
                self.leave_loop();
            }
            StmtKind::ForIn {
                var,
                iter,
                env,
                body,
            } => self.for_in(*var, iter, *env, body),
            StmtKind::Throw(value) => {
                let value = self.value_for(value, self.inferred.any);
                put!(self, "mw_yowl({value}, {at});");
            }
            StmtKind::Expr(expr) => self.discard(expr),
            StmtKind::Run(file) => {
                let main = self.program.files[*file].main;
                put!(self, "f{main}(0);");
            }
        }
    }

    fn for_in(&mut self, var: VarId, iter: &Expr, env: EnvId, body: &Block) {
        let iter_at = self.place(iter.at);
        let over = self.expr(iter, Want::Value);
        put!(self, "{{");
        let i = self.name();
        let mut after = String::new();
        let guard = |this: &mut Self, over: &Val| {
            if let Some(mew) = this.if_mew(over) {
                put!(this, "if (UNLIKELY({mew})) mw_bad_walk(MEW, {iter_at});");
            }
        };
        let item = match self.rep(over.node) {
            _ if self.is_null(over.node) => {
                put!(self, "mw_bad_walk(MEW, {iter_at});");
                put!(self, "for (;;) {{");
                self.nothing(self.null)
            }
            Rep::Int | Rep::Num => {
                guard(self, &over);
                let count = self.convert(&over, self.num);
                let end = self.keep_as("int64_t ", &format!("mw_whole_count({count}, {iter_at})"));
                put!(self, "for (int64_t {i} = 0; {i} < {end}; {i}++) {{");
                Val {
                    c: i,
                    node: self.int,
                }
            }
            Rep::Letter | Rep::Str => {
                guard(self, &over);
                let text = self.convert(&over, self.str);
                let text = self.keep_as("Str *", &text);
                let len = self.name();
                put!(self, "int {len} = 0;");
                put!(
                    self,
                    "for (uint32_t {i} = 0; {i} < {text}->len; {i} += {len}) {{"
                );
                self.keep(self.letter, &format!("mw_decode({text}->p + {i}, &{len})"))
            }
            Rep::Arr(arr) => {
                guard(self, &over);
                let node = self.inferred.types.item(arr);
                let ctype = self.cell_type(node);
                let c = &over.c;
                // The loop goes over the items as they are now. Adding more doesn't touch these.
                let changes = self.inferred.types.has_changes(arr) || self.rep(node) == Rep::Any;
                let items = match changes {
                    true => {
                        let plain = self.is_plain(node);
                        let copy =
                            format!("mw_arr_slice({c}, 0, INT64_MAX, sizeof({ctype}), {plain})");
                        self.keep_as("Arr *", &copy)
                    }
                    false => c.clone(),
                };
                let (data, len) = (self.name(), self.name());
                put!(self, "{ctype}*{data} = {items}->data;");
                put!(self, "uint32_t {len} = {items}->len;");
                put!(self, "for (uint32_t {i} = 0; {i} < {len}; {i}++) {{");
                let item = self.load(node, &format!("{data}[{i}]"));
                self.keep(node, &item)
            }
            Rep::Dict(_) => {
                guard(self, &over);
                let keys = self.keep_as("Arr *", &format!("mw_keys({})", over.c));
                put!(self, "for (uint32_t {i} = 0; {i} < {keys}->len; {i}++) {{");
                self.keep(self.str, &format!("((Str **){keys}->data)[{i}]"))
            }
            Rep::Any => {
                put!(self, "Walk {i} = mw_walk({}, {iter_at});", over.c);
                let item = self.name();
                put!(self, "for (V {item}; mw_step(&{i}, &{item});) {{");
                Val {
                    c: item,
                    node: self.inferred.any,
                }
            }
            Rep::Bool | Rep::Rec(_) | Rep::Fun(_) => {
                let over = self.boxed(&over);
                put!(self, "mw_bad_walk({over}, {iter_at});");
                put!(self, "for (;;) {{");
                after = "break;".to_string();
                self.nothing(self.null)
            }
        };
        self.enter_loop();
        let opened = self.open_env(Some(env));
        if self.is_plain_var(var) {
            self.declare(var);
        }
        let value = self.convert(&item, self.inferred.vars[var]);
        let place = self.var(var);
        put!(self, "{place} = {value};");
        self.block(body, &To::Nowhere);
        if opened {
            self.envs.pop();
        }
        put!(self, "{after}}}");
        self.leave_loop();
        put!(self, "}}");
    }

    fn enter_loop(&mut self) {
        self.loops.push(Loop {
            handlers: self.handlers.len(),
            switches: 0,
            end: None,
        });
    }

    fn leave_loop(&mut self) {
        if let Some(end) = self.loops.pop().and_then(|left| left.end) {
            put!(self, "{end}:;");
        }
    }

    /// `amew object[index] = value`, with an operator or without.
    fn set_index(
        &mut self,
        stmt: &Stmt,
        at: Spot,
        object: &Expr,
        index: &Expr,
        op: Option<BinaryOp>,
        value: &Expr,
    ) {
        let looked_up = at;
        let at = if op.is_some() {
            self.place(stmt.at)
        } else {
            at
        };
        let object_node = self.node(object);
        let place = match self.rep(object_node) {
            _ if self.is_null(object_node) => None,
            Rep::Arr(arr) => Some(self.inferred.types.item(arr)),
            Rep::Dict(obj) => Some(self.inferred.types.value(obj)),
            Rep::Any => Some(self.inferred.any),
            _ => None,
        };
        let Some(node) = place else {
            if op.is_none() {
                self.expr(value, Want::Value);
            }
            let object = self.expr(object, Want::Value);
            let index = self.expr(index, Want::Value);
            if op.is_some() {
                // Whiskers can be looked into, just not changed.
                self.get_index(&object, &index, looked_up, None);
                self.expr(value, Want::Value);
            }
            let (object, index) = (self.boxed(&object), self.boxed(&index));
            put!(self, "mw_bad_assign({at}, {object}, {index});");
            return;
        };
        let mut new = match op {
            None => self.value_for(value, node),
            Some(_) => String::new(),
        };
        let object = self.expr(object, Want::Value);
        let index = self.expr(index, Want::Value);
        if let Some(op) = op {
            let now = self.get_index(&object, &index, looked_up, None);
            let by = self.expr(value, Want::Value);
            let own = self.inferred.exprs[stmt.id].expect("it was gone over");
            let result = self.operate(op, &now, &by, own, stmt.id, at);
            let c = self.convert(&result, node);
            new = self.keep(node, &c).c;
        }
        let ctype = self.cell_type(node);
        let new = self.stored(node, &new);
        match self.rep(object.node) {
            Rep::Arr(_) => {
                let i = self.index_of(&object, &index, at, "assign");
                put!(self, "(({ctype}*){}->data)[{i}] = {new};", object.c);
            }
            Rep::Dict(_) => {
                self.guard_object(&object, &index, at, "assign");
                let (put, key) = match self.is_int_key(&index) {
                    true => ("mw_dict_put_int", index.c.clone()),
                    false => ("mw_dict_put", self.key(&index, at)),
                };
                let slot = format!("{put}({}, {key}, sizeof({ctype}))", object.c);
                put!(self, "*({ctype}*){slot} = {new};");
            }
            _ => {
                let index = self.boxed(&index);
                put!(self, "mw_any_set({}, {index}, {new}, {at});", object.c);
            }
        }
    }

    fn set_member(
        &mut self,
        stmt: &Stmt,
        at: Spot,
        object: &Expr,
        name: Text,
        op: Option<BinaryOp>,
        value: &Expr,
    ) {
        let looked_up = at;
        let at = if op.is_some() {
            self.place(stmt.at)
        } else {
            at
        };
        let object_node = self.node(object);
        let texts = self.program;
        let key = self.text(&texts.texts.all[name]);
        let key = Val {
            c: key,
            node: self.str,
        };
        let place = match self.rep(object_node) {
            _ if self.is_null(object_node) => None,
            Rep::Rec(obj) => Some(self.inferred.types.field(obj, name)),
            Rep::Dict(obj) => Some(self.inferred.types.value(obj)),
            Rep::Any => Some(self.inferred.any),
            _ => None,
        };
        let Some(node) = place else {
            if op.is_none() {
                self.expr(value, Want::Value);
            }
            let object = self.expr(object, Want::Value);
            if op.is_some() {
                self.get_member(&object, name, looked_up, None);
            }
            let (object, key) = (self.boxed(&object), self.boxed(&key));
            put!(self, "mw_bad_assign({at}, {object}, {key});");
            return;
        };
        let mut new = match op {
            None => self.value_for(value, node),
            Some(_) => String::new(),
        };
        let object = self.expr(object, Want::Value);
        if let Some(op) = op {
            let now = self.get_member(&object, name, looked_up, None);
            let by = self.expr(value, Want::Value);
            let own = self.inferred.exprs[stmt.id].expect("it was gone over");
            let result = self.operate(op, &now, &by, own, stmt.id, at);
            let c = self.convert(&result, node);
            new = self.keep(node, &c).c;
        }
        let ctype = self.cell_type(node);
        let new = self.stored(node, &new);
        match self.rep(object.node) {
            Rep::Rec(obj) => {
                self.guard_object(&object, &key, at, "assign");
                let known = "it was gone over";
                match self.key_place(&object.c, obj, name).expect(known) {
                    (there, None) => put!(self, "{there} = {new};"),
                    (there, Some(test)) => {
                        let late = self.late_place(&object.c, obj, name).expect(known);
                        let (pointer, late) = late;
                        put!(self, "if (LIKELY({test})) {there} = {new};");
                        put!(
                            self,
                            "else {{ if (!{pointer}) late{obj}(&{pointer}); char *L = {pointer}; {late} = {new}; }}"
                        );
                    }
                }
            }
            Rep::Dict(_) => {
                self.guard_object(&object, &key, at, "assign");
                let slot = format!("mw_dict_put({}, {}, sizeof({ctype}))", object.c, key.c);
                put!(self, "*({ctype}*){slot} = {new};");
            }
            _ => {
                let key = self.boxed(&key);
                put!(self, "mw_any_set({}, {key}, {new}, {at});", object.c);
            }
        }
    }

    // ---- Expressions ------------------------------------------------------------------------

    fn discard(&mut self, expr: &Expr) {
        match expr.kind {
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                self.branches(expr, &To::Nowhere);
            }
            _ => {
                self.expr(expr, Want::Nothing);
            }
        }
    }

    fn into(&mut self, expr: &Expr, to: &To) {
        match expr.kind {
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                self.branches(expr, to);
            }
            _ => {
                let val = self.expr(expr, Want::Value);
                self.give(&val, to);
            }
        }
    }

    /// Works out an expression and stores it the way that a node does.
    pub fn value_for(&mut self, expr: &Expr, node: NodeId) -> String {
        match expr.kind {
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                let (name, ctype) = (self.name(), self.ctype(node));
                put!(self, "{ctype}{name};");
                self.branches(expr, &To::Name(name.clone(), node));
                name
            }
            _ => {
                let val = self.expr(expr, Want::Value);
                let c = self.convert(&val, node);
                match c == val.c {
                    true => c,
                    false => self.keep(node, &c).c,
                }
            }
        }
    }

    /// The labels of each arm for a `switch` in C, if they are all numbers or letters that are
    /// known. C compilers make more of one than of a row of `if`s.
    fn cases(&self, subject: &Val, arms: &[(Vec<Expr>, Block)]) -> Option<Vec<Vec<i64>>> {
        let rep = self.rep(subject.node);
        let mut seen = HashSet::new();
        let mut case = |label: &Expr| match (Constant::of(label)?, rep) {
            (Constant::Number(n), Rep::Int) if n.fract() == 0.0 && n.abs() < 9e15 => Some(n as i64),
            (Constant::Text(text), Rep::Letter) => {
                let mut letters = self.program.texts.all[text].chars();
                let letter = letters.next()?;
                letters.next().is_none().then_some(i64::from(letter as u32))
            }
            _ => None,
        };
        let arms = arms.iter().map(|(labels, _)| {
            let cases = labels.iter().map(&mut case).collect::<Option<Vec<i64>>>()?;
            // The first one counts.
            Some(
                cases
                    .into_iter()
                    .filter(|case| seen.insert(*case))
                    .collect(),
            )
        });
        arms.collect()
    }

    fn switch(
        &mut self,
        subject: &str,
        cases: Vec<Vec<i64>>,
        arms: &[(Vec<Expr>, Block)],
        otherwise: Option<&Block>,
        to: &To,
    ) {
        if let Some(around) = self.loops.last_mut() {
            around.switches += 1;
        }
        put!(self, "switch ({subject}) {{");
        for (cases, (_, body)) in cases.iter().zip(arms) {
            if cases.is_empty() {
                continue;
            }
            for case in cases {
                put!(self, "case {case}:");
            }
            self.block(body, to);
            put!(self, "break;");
        }
        put!(self, "default: {{");
        match otherwise {
            Some(otherwise) => self.block(otherwise, to),
            None => self.give_null(to),
        }
        put!(self, "}}\n}}");
        if let Some(around) = self.loops.last_mut() {
            around.switches -= 1;
        }
    }

    fn branches(&mut self, expr: &Expr, to: &To) {
        match &expr.kind {
            ExprKind::If {
                cond,
                then,
                otherwise,
            } => {
                let cond = self.cond(cond);
                put!(self, "if ({cond})");
                self.block(then, to);
                put!(self, "else {{");
                match otherwise {
                    Some(otherwise) => self.block(otherwise, to),
                    None => self.give_null(to),
                }
                put!(self, "}}");
            }
            ExprKind::Switch {
                subject,
                arms,
                otherwise,
            } => {
                let subject = self.expr(subject, Want::Value);
                if let Some(cases) = self.cases(&subject, arms) {
                    self.switch(&subject.c, cases, arms, otherwise.as_ref(), to);
                    return;
                }
                for (labels, body) in arms {
                    let mut tests: Vec<String> = Vec::new();
                    for label in labels {
                        let before = std::mem::take(&mut self.out);
                        let label = self.expr(label, Want::Value);
                        let steps = std::mem::replace(&mut self.out, before);
                        // Looking at a name can fail, so it has to wait for its turn.
                        if !steps.is_empty() && !tests.is_empty() {
                            let found = self.name();
                            put!(self, "bool {found} = {};", tests.join(" || "));
                            put!(self, "if (!{found}) {{ {steps}");
                            let same = self.equal(&subject, &label);
                            put!(self, "{found} = {same}; }}");
                            tests = vec![found];
                            continue;
                        }
                        self.out.push_str(&steps);
                        tests.push(self.equal(&subject, &label));
                    }
                    put!(self, "if ({})", tests.join(" || "));
                    self.block(body, to);
                    put!(self, "else {{");
                }
                match otherwise {
                    Some(otherwise) => self.block(otherwise, to),
                    None => self.give_null(to),
                }
                put!(self, "{}", "}".repeat(arms.len()));
            }
            ExprKind::Try { body, var, handler } => {
                let h = self.name();
                // The block returns through a name, so that the handler is taken down first.
                let inner = match to {
                    To::Return(node) => {
                        let (name, ctype) = (self.name(), self.ctype(*node));
                        put!(self, "{ctype}{name};");
                        To::Name(name, *node)
                    }
                    other => other.clone(),
                };
                put!(
                    self,
                    "{{ Handler {h}; {h}.outer = mw_me()->handler; {h}.as_is = false; mw_me()->handler = &{h};"
                );
                put!(self, "if (!_setjmp({h}.back)) {{");
                self.handlers.push(h.clone());
                self.block(body, &inner);
                self.handlers.pop();
                put!(self, "mw_me()->handler = {h}.outer;");
                put!(self, "}} else {{");
                put!(self, "mw_me()->handler = {h}.outer;");
                if let Some(var) = *var {
                    if self.is_plain_var(var) {
                        self.declare(var);
                    }
                    let place = self.var(var);
                    put!(self, "{place} = {h}.caught;");
                }
                self.block(handler, &inner);
                put!(self, "}} }}");
                if let (To::Return(_), To::Name(name, node)) = (to, inner) {
                    self.give(&Val { c: name, node }, to);
                }
            }
            _ => unreachable!("the callers check"),
        }
    }

    /// The C for whether an expression is truthy.
    pub fn cond(&mut self, expr: &Expr) -> String {
        match &expr.kind {
            ExprKind::Unary(UnaryOp::Not, operand) => format!("!{}", self.cond(operand)),
            ExprKind::Binary(op @ (BinaryOp::And | BinaryOp::Or), left, right) => {
                let first = self.cond(left);
                let before = std::mem::take(&mut self.out);
                let second = self.cond(right);
                let steps = std::mem::replace(&mut self.out, before);
                let is_and = *op == BinaryOp::And;
                if steps.is_empty() {
                    let op = if is_and { "&&" } else { "||" };
                    return format!("({first} {op} {second})");
                }
                let name = self.keep_as("bool ", &first);
                let not = if is_and { "" } else { "!" };
                put!(self, "if ({not}{name}) {{");
                self.out.push_str(&steps);
                put!(self, "{name} = {second};");
                put!(self, "}}");
                name
            }
            _ => {
                let val = self.expr(expr, Want::Truth);
                self.truthy(&val)
            }
        }
    }

    pub fn truthy(&mut self, val: &Val) -> String {
        if self.is_null(val.node) {
            return "0".to_string();
        }
        match self.rep(val.node) {
            Rep::Bool => format!("({} == 1)", val.c),
            Rep::Any => format!("mw_truthy({})", val.c),
            _ => match self.if_mew(val) {
                Some(mew) => format!("(!{mew})"),
                None => "1".to_string(),
            },
        }
    }

    pub fn expr(&mut self, expr: &Expr, want: Want) -> Val {
        let node = self.node(expr);
        let at = self.place(expr.at);
        let c = match &expr.kind {
            ExprKind::Null => self.mew(node),
            ExprKind::Bool(b) => i32::from(*b).to_string(),
            ExprKind::Given(count) => format!("(given > {count})"),
            ExprKind::Number(n) => match self.rep(node) {
                Rep::Int => format!("((int64_t){n:.0})"),
                _ => double(*n),
            },
            ExprKind::Text(text) => {
                let program = self.program;
                let text = &program.texts.all[*text];
                match self.rep(node) {
                    Rep::Letter => text.chars().next().map_or(-1, |c| c as i32).to_string(),
                    _ => self.text(text),
                }
            }
            ExprKind::Var(var) => match self.program.vars[*var].pawction() {
                Some(func) => self.pawction(func, expr.id),
                None => return self.read(*var, at),
            },
            ExprKind::Pawction(func) => self.pawction(*func, expr.id),
            ExprKind::Builtin(_) => unreachable!("only a call has one"),
            ExprKind::Unknown(message) => {
                let message = quoted(message);
                put!(self, "mw_fail(E_NAME, {at}, \"%s\", {message});");
                self.mew(node)
            }
            ExprKind::Itself(chain) => {
                let val = self.nothing(node);
                let found = self.keep(node, &val.c);
                for var in chain {
                    let itself = Val {
                        c: self.var(*var),
                        node: self.inferred.vars[*var],
                    };
                    let itself = self.keep(itself.node, &itself.c);
                    let c = self.convert(&itself, node);
                    match self.if_mew(&itself) {
                        Some(mew) => put!(self, "if (!{mew}) {} = {c}; else {{", found.c),
                        None => put!(self, "{{ {} = {c}; if (0)", found.c),
                    }
                }
                put!(
                    self,
                    "mw_fail(E_NAME, {at}, \"%s\", {});",
                    quoted(
                        "there is no `self` here; a pawction has one when it's called through an \
                         object, as in `cat's speak()`"
                    )
                );
                put!(self, "{}", "}".repeat(chain.len()));
                found.c
            }
            ExprKind::Template(_) => return self.join(expr, at),
            ExprKind::Array(items) => return self.array(items, node),
            ExprKind::Object(entries) => return self.object(entries, node),
            ExprKind::Unary(op, operand) => match op {
                UnaryOp::Not => {
                    let cond = self.cond(operand);
                    format!("(Bool)!{cond}")
                }
                UnaryOp::Typeof => return self.type_of(operand, node),
                UnaryOp::Neg => {
                    let val = self.expr(operand, Want::Value);
                    let number = matches!(self.rep(val.node), Rep::Int | Rep::Num);
                    if number && !self.is_null(val.node) {
                        if let Some(mew) = self.if_mew(&val) {
                            put!(self, "if (UNLIKELY({mew})) mw_negate(MEW, {at});");
                        }
                        let val = Val {
                            c: format!("-{}", val.c),
                            node: if self.rep(val.node) == Rep::Int {
                                self.int
                            } else {
                                self.num
                            },
                        };
                        self.convert(&val, node)
                    } else {
                        let val = self.boxed(&val);
                        let c = format!("mw_negate({val}, {at})");
                        let val = self.keep(self.num, &c);
                        self.convert(&val, node)
                    }
                }
            },
            ExprKind::Binary(op @ (BinaryOp::And | BinaryOp::Or), left, right) => {
                if want == Want::Truth {
                    let cond = self.cond(expr);
                    return self.keep(self.bool, &format!("(Bool)({cond})"));
                }
                return self.and_or(*op, left, right, node, want);
            }
            ExprKind::Binary(BinaryOp::Add, ..) if self.rep(node) == Rep::Str => {
                return self.join(expr, at);
            }
            ExprKind::Binary(op, left, right) => {
                let is_test = matches!(op, BinaryOp::Eq | BinaryOp::NotEq);
                let mut side = |expr: &Expr| {
                    if is_test {
                        self.compared = Some(expr.id);
                    }
                    self.expr(expr, Want::Value)
                };
                let (l, r) = (side(left), side(right));
                return self.operate(*op, &l, &r, node, expr.id, at);
            }
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                if want == Want::Nothing {
                    self.branches(expr, &To::Nowhere);
                    return self.nothing(node);
                }
                let c = self.value_for(expr, node);
                return Val { c, node };
            }
            ExprKind::Call { callee, args } => return self.call(expr, callee, args, want),
            ExprKind::Index(object, index) => {
                let object = self.expr(object, Want::Value);
                let index = self.expr(index, Want::Value);
                return self.get_index(&object, &index, at, Some(node));
            }
            ExprKind::Member(object, name) => {
                let object = self.expr(object, Want::Value);
                return self.get_member(&object, *name, at, Some(node));
            }
        };
        match expr.kind {
            ExprKind::Null | ExprKind::Bool(_) | ExprKind::Number(_) | ExprKind::Text(_) => {
                Val { c, node }
            }
            _ => self.keep(node, &c),
        }
    }

    fn read(&mut self, var: VarId, at: Spot) -> Val {
        let node = self.inferred.vars[var];
        let place = self.var(var);
        let about = &self.program.vars[var];
        if about.maybe_unset {
            let message = quoted(&format!("`{}` hasn't been `scratch`ed yet", about.name));
            put!(
                self,
                "if (UNLIKELY(!{place}_set)) mw_fail(E_NAME, {at}, \"%s\", {message});"
            );
        }
        match about.changed || about.captured || about.declarations > 1 {
            true => self.keep(node, &place),
            false => Val { c: place, node },
        }
    }

    /// A pawction as a value.
    fn pawction(&mut self, func: FnId, id: usize) -> String {
        self.infos.insert(func);
        let stays = !self.captures.lent.contains(&id);
        format!("(Fn){{&i{func}, {}}}", self.env_of(func, stays))
    }

    fn and_or(&mut self, op: BinaryOp, left: &Expr, right: &Expr, node: NodeId, want: Want) -> Val {
        let first = self.expr(left, Want::Value);
        let truthy = self.truthy(&first);
        let result = self.nothing(node);
        let result = self.keep(node, &result.c);
        let keeps = if op == BinaryOp::And { "!" } else { "" };
        put!(self, "if ({keeps}{truthy}) {{");
        // A falsy value is mew or clawful, whatever else the first one could have been.
        let c = match (op, self.rep(first.node), self.rep(node)) {
            (BinaryOp::And, Rep::Any, Rep::Bool) => {
                format!("({}.tag == T_MEW ? BOOL_MEW : 0)", first.c)
            }
            (BinaryOp::And, Rep::Bool | Rep::Any, _) | (BinaryOp::Or, ..) => {
                self.convert(&first, node)
            }
            _ => self.mew(node),
        };
        put!(self, "{} = {c};", result.c);
        put!(self, "}} else {{");
        match want {
            Want::Nothing => self.discard(right),
            _ => self.into(right, &To::Name(result.c.clone(), node)),
        }
        put!(self, "}}");
        result
    }

    fn array(&mut self, items: &[Expr], node: NodeId) -> Val {
        let Rep::Arr(arr) = self.rep(node) else {
            // It flows somewhere that anything can be, and its items with it.
            let arr = self.inferred.types.arr_of(node).expect("it is a furrball");
            let item = self.inferred.types.item(arr);
            let items = self.items(items, item);
            return self.keep(node, &format!("V_ptr(T_ARR, {items})"));
        };
        let item = self.inferred.types.item(arr);
        let items = self.items(items, item);
        Val { c: items, node }
    }

    fn items(&mut self, items: &[Expr], node: NodeId) -> String {
        let ctype = self.cell_type(node);
        let plain = self.is_plain(node);
        let count = items.len();
        let new = format!("mw_arr_new({count}, sizeof({ctype}), {plain})");
        let fixed = |expr: &Expr| {
            matches!(
                expr.kind,
                ExprKind::Number(_) | ExprKind::Text(_) | ExprKind::Bool(_)
            )
        };
        if count > 4 && self.rep(node) != Rep::Any && items.iter().all(fixed) {
            let mut data = Vec::with_capacity(count);
            for item in items {
                let val = self.expr(item, Want::Value);
                data.push(match (self.rep(val.node), self.rep(node), &item.kind) {
                    (Rep::Letter, Rep::Str, ExprKind::Text(text)) => {
                        let program = self.program;
                        self.text(&program.texts.all[*text])
                    }
                    _ => {
                        let c = self.convert(&val, node);
                        self.stored_constant(node, &c)
                    }
                });
            }
            let number = self.data_count;
            self.data_count += 1;
            let _ = writeln!(
                self.data,
                "static {ctype}const D{number}[] = {{{}}};",
                data.join(", ")
            );
            let arr = self.keep_as("Arr *", &new);
            put!(self, "memcpy({arr}->data, D{number}, sizeof D{number});");
            put!(self, "{arr}->len = {count};");
            return arr;
        }
        // C compilers take very long over a thousand variables that are all needed until the end, so
        // each item goes where it belongs right away.
        let arr = self.keep_as("Arr *", &new);
        for (i, item) in items.iter().enumerate() {
            let value = self.value_for(item, node);
            let value = self.stored(node, &value);
            put!(self, "(({ctype}*){arr}->data)[{i}] = {value};");
        }
        put!(self, "{arr}->len = {count};");
        arr
    }

    fn object(&mut self, entries: &[(Key, Expr)], node: NodeId) -> Val {
        let obj = self.inferred.types.obj_of(node).expect("it is an object");
        if !self.inferred.types.is_dict(obj) {
            return self.record(entries, node);
        }
        let count = entries.len();
        let place = self.inferred.types.value(obj);
        let ctype = self.cell_type(place);
        let new = self.keep_as("Dict *", &format!("mw_dict_new({count}, sizeof({ctype}))"));
        for (key, value) in entries {
            let key = match key {
                Key::Text(name) => {
                    let program = self.program;
                    self.text(&program.texts.all[*name])
                }
                Key::Expr(key) => {
                    let place = self.place(key.at);
                    let key = self.expr(key, Want::Value);
                    let key = self.key(&key, place);
                    self.keep_as("Str *", &key)
                }
            };
            let value = self.value_for(value, place);
            let value = self.stored(place, &value);
            put!(
                self,
                "*({ctype}*)mw_dict_put({new}, {key}, sizeof({ctype})) = {value};"
            );
        }
        match self.rep(node) {
            Rep::Any => self.keep(node, &format!("V_ptr(T_OBJ, {new})")),
            _ => Val { c: new, node },
        }
    }

    /// An object with a struct of its own.
    fn record(&mut self, entries: &[(Key, Expr)], node: NodeId) -> Val {
        let Rep::Rec(obj) = self.rep(node) else {
            unreachable!("anything that can be anything is a dictionary")
        };
        let layout = self.layout(obj);
        let mut shape = Shape::new();
        let mut values: BTreeMap<Text, String> = BTreeMap::new();
        for (key, value) in entries {
            let Key::Text(name) = key else {
                unreachable!("a key that is worked out makes it a dictionary")
            };
            let value = self.value_for(value, layout.places[name].node);
            if values.insert(*name, value).is_none() {
                shape.push(*name);
            }
        }
        let number = layout.shapes.iter().position(|known| *known == shape);
        let number = number.expect("inference goes over every literal");
        let mut keys: Vec<(usize, Text, NodeId)> = (layout.places.iter())
            .filter(|(name, place)| place.only_in.is_none() || values.contains_key(name))
            .map(|(name, place)| (place.offset, *name, place.node))
            .collect();
        keys.sort_unstable();
        let pointer = (layout.late.as_ref())
            .filter(|late| late.shapes.contains(&number))
            .map(|late| late.offset);
        let plain = pointer.is_none() && keys.iter().all(|(_, _, node)| self.is_plain(*node));
        let size = layout.sizes[number];
        let new = match self.copies.contains(&obj) {
            true => {
                let c = self.mew(node);
                self.keep(node, &c)
            }
            false => self.keep(node, &format!("mw_alloc({size}, {plain})")),
        };
        if layout.tagged {
            put!(self, "{}->shape = {number};", new.c);
        }
        if let Some(offset) = pointer {
            put!(self, "*(char **)((char *){} + {offset}) = 0;", new.c);
        }
        for (_, name, node) in keys {
            let value = match values.remove(&name) {
                Some(value) => value,
                None => self.mew(node),
            };
            let value = self.stored(node, &value);
            let (there, _) = self
                .key_place(&new.c, obj, name)
                .expect("it is one of its keys");
            put!(self, "{there} = {value};");
        }
        new
    }

    fn type_of(&mut self, operand: &Expr, node: NodeId) -> Val {
        let val = self.expr(operand, Want::Value);
        let mew = self.text("mew");
        let c = match self.rep(val.node) {
            _ if self.is_null(val.node) => mew,
            Rep::Any => {
                let names = [
                    "mew", "boolean", "number", "whiskers", "furrball", "object", "pawction",
                ];
                let names: Vec<String> = names.iter().map(|name| self.text(name)).collect();
                let names = names.join(", ");
                format!("((Str *const[]){{{names}}})[{}.tag]", val.c)
            }
            rep => {
                let name = match rep {
                    Rep::Bool => "boolean",
                    Rep::Int | Rep::Num => "number",
                    Rep::Letter | Rep::Str => "whiskers",
                    Rep::Arr(_) => "furrball",
                    Rep::Rec(_) | Rep::Dict(_) => "object",
                    Rep::Fun(_) | Rep::Any => "pawction",
                };
                let name = self.text(name);
                match self.if_mew(&val) {
                    Some(is_mew) => format!("({is_mew} ? {mew} : {name})"),
                    None => name,
                }
            }
        };
        self.keep(node, &c)
    }

    // ---- Joining whiskers -------------------------------------------------------------------

    fn join(&mut self, expr: &Expr, at: Spot) -> Val {
        let mut parts = Vec::new();
        self.parts(expr, at, &mut parts);
        let pieces = self.name();
        put!(self, "Piece {pieces}[{}];", parts.len().max(1));
        for (i, part) in parts.iter().enumerate() {
            let piece = format!("&{pieces}[{i}]");
            match self.rep(part.node) {
                Rep::Letter => put!(self, "mw_piece_letter({piece}, {});", part.c),
                Rep::Int => put!(self, "mw_piece_int({piece}, {});", part.c),
                Rep::Num => put!(self, "mw_piece_str({piece}, mw_num_str({}));", part.c),
                _ => put!(self, "mw_piece_str({piece}, {});", part.c),
            }
        }
        let node = self.node(expr);
        let c = format!("mw_join({pieces}, {}, {at})", parts.len());
        self.keep(node, &c)
    }

    /// The things that `a + b + c` or a template joins, each worked out. Those that hold others
    /// are written out before something later can change them.
    fn parts(&mut self, expr: &Expr, at: Spot, out: &mut Vec<Val>) {
        let start = out.len();
        match &expr.kind {
            ExprKind::Binary(BinaryOp::Add, left, right)
                if self.rep(self.node(expr)) == Rep::Str =>
            {
                let at = self.place(expr.at);
                self.parts(left, at, out);
                let middle = out.len();
                self.parts(right, at, out);
                if let ([l], [r]) = (&out[start..middle], &out[middle..]) {
                    let (l, r) = (l.clone(), r.clone());
                    self.guard_whiskers(&l, &r, at);
                }
                for part in &mut out[start..] {
                    *part = self.written_out(part, at);
                }
            }
            ExprKind::Template(parts) => {
                for part in parts {
                    let start = out.len();
                    self.parts(part, at, out);
                    for part in &mut out[start..] {
                        *part = self.written_out(part, at);
                    }
                }
            }
            _ => {
                let val = self.expr(expr, Want::Value);
                out.push(val);
            }
        }
    }

    /// Stops the program if a `+` that should make whiskers was given none.
    fn guard_whiskers(&mut self, l: &Val, r: &Val, at: Spot) {
        let mut tests = Vec::new();
        for val in [l, r] {
            match self.rep(val.node) {
                _ if self.is_null(val.node) => {}
                Rep::Str | Rep::Letter => match self.if_mew(val) {
                    Some(mew) => tests.push(format!("!{mew}")),
                    None => return,
                },
                Rep::Any => tests.push(format!("{}.tag == T_STR", val.c)),
                _ => {}
            }
        }
        let test = match tests.is_empty() {
            true => "0".to_string(),
            false => tests.join(" || "),
        };
        let (a, b) = (self.boxed(l), self.boxed(r));
        put!(
            self,
            "if (UNLIKELY(!({test}))) mw_bad_op({at}, \"+\", {a}, {b});"
        );
    }

    /// Whiskers for anything that isn't a number or whiskers already.
    fn written_out(&mut self, val: &Val, at: Spot) -> Val {
        let simple = matches!(
            self.rep(val.node),
            Rep::Letter | Rep::Int | Rep::Num | Rep::Str
        );
        if simple && self.if_mew(val).is_none() {
            return val.clone();
        }
        let c = self.shown(val, at);
        self.keep(self.str, &c)
    }

    /// The C for what `purr` would print for a value.
    pub fn shown(&mut self, val: &Val, at: Spot) -> String {
        let mew = self.text("mew");
        if self.is_null(val.node) {
            return mew;
        }
        match (self.rep(val.node), self.if_mew(val)) {
            (Rep::Str, None) => val.c.clone(),
            (Rep::Str, Some(_)) => format!("({} ? {} : {mew})", val.c, val.c),
            (Rep::Letter, None) => format!("mw_letter_str({})", val.c),
            (Rep::Int, None) => format!("mw_num_str((double){})", val.c),
            (Rep::Num, None) => format!("mw_num_str({})", val.c),
            _ => {
                let (kept, ty) = (self.keep(val.node, &val.c), self.ty(val.node));
                format!("mw_shown({ty}, &{}, {at})", kept.c)
            }
        }
    }

    // ---- Operators --------------------------------------------------------------------------

    /// Stops the program if either value is mew.
    pub fn guard_operands(&mut self, op: BinaryOp, l: &Val, r: &Val, at: Spot) {
        let tests: Vec<String> = [l, r].iter().filter_map(|val| self.if_mew(val)).collect();
        if !tests.is_empty() {
            let (a, b) = (self.boxed(l), self.boxed(r));
            put!(
                self,
                "if (UNLIKELY({})) mw_bad_op({at}, \"{op}\", {a}, {b});",
                tests.join(" || ")
            );
        }
    }

    fn bits(&self, val: &Val, at: Spot) -> String {
        match self.rep(val.node) {
            Rep::Int => val.c.clone(),
            _ => format!("mw_bits({}, {at})", val.c),
        }
    }

    fn operate(
        &mut self,
        op: BinaryOp,
        l: &Val,
        r: &Val,
        node: NodeId,
        id: usize,
        at: Spot,
    ) -> Val {
        use BinaryOp::*;
        match op {
            Eq | NotEq => {
                let not = if op == Eq { "" } else { "!" };
                let same = self.equal(l, r);
                return self.keep(node, &format!("(Bool)({not}({same}))"));
            }
            In => return self.is_in(l, r, node, at),
            _ => {}
        }
        let nulls = self.is_null(l.node) || self.is_null(r.node);
        let (a, b) = (self.rep(l.node), self.rep(r.node));
        let is_number = |rep: Rep| matches!(rep, Rep::Int | Rep::Num);
        let is_text = |rep: Rep| matches!(rep, Rep::Letter | Rep::Str);
        if !nulls && is_number(a) && is_number(b) {
            self.guard_operands(op, l, r, at);
            let c = self.arithmetic(op, l, r, node, id, at);
            return self.keep(node, &c);
        }
        if !nulls && is_text(a) && is_text(b) && matches!(op, Lt | Gt | LtEq | GtEq) {
            self.guard_operands(op, l, r, at);
            let c = match (a, b) {
                (Rep::Letter, Rep::Letter) => format!("(Bool)({} {op} {})", l.c, r.c),
                _ => {
                    let (x, y) = (self.convert(l, self.str), self.convert(r, self.str));
                    format!("(Bool)(mw_str_cmp({x}, {y}) {op} 0)")
                }
            };
            return self.keep(node, &c);
        }
        if op == Add && self.rep(node) == Rep::Str {
            // `+=`: the values are already worked out.
            self.guard_whiskers(l, r, at);
            let (l, r) = (self.written_out(l, at), self.written_out(r, at));
            let pieces = self.name();
            put!(self, "Piece {pieces}[2];");
            for (i, part) in [&l, &r].into_iter().enumerate() {
                let text = self.shown(part, at);
                put!(self, "mw_piece_str(&{pieces}[{i}], {text});");
            }
            return self.keep(node, &format!("mw_join({pieces}, 2, {at})"));
        }
        if let (false, Add, Rep::Arr(arr), Rep::Arr(_)) = (nulls, op, a, b) {
            self.guard_operands(op, l, r, at);
            let item = self.inferred.types.item(arr);
            let (ctype, plain) = (self.cell_type(item), self.is_plain(item));
            let copy = format!(
                "mw_arr_slice({}, 0, INT64_MAX, sizeof({ctype}), {plain})",
                l.c
            );
            let whole = format!("mw_extend({copy}, {}, sizeof({ctype}), {plain}, {at})", r.c);
            let val = Val {
                c: whole,
                node: l.node,
            };
            let c = self.convert(&val, node);
            return self.keep(node, &c);
        }
        let name = match op {
            Add => "ADD",
            Sub => "SUB",
            Mul => "MUL",
            Div => "DIV",
            Rem => "REM",
            Lt => "LT",
            Gt => "GT",
            LtEq => "LTEQ",
            GtEq => "GTEQ",
            BitAnd => "BITAND",
            BitOr => "BITOR",
            BitXor => "BITXOR",
            Shl => "SHL",
            Shr => "SHR",
            Eq | NotEq | In | And | Or => unreachable!("these are done above"),
        };
        let (a, b) = (self.boxed(l), self.boxed(r));
        let result = self.keep_as("V ", &format!("mw_any_op({name}, {a}, {b}, {at})"));
        let c = self.unboxed(&result, node);
        self.keep(node, &c)
    }

    fn arithmetic(
        &mut self,
        op: BinaryOp,
        l: &Val,
        r: &Val,
        node: NodeId,
        id: usize,
        at: Spot,
    ) -> String {
        use BinaryOp::*;
        let ints = self.rep(l.node) == Rep::Int && self.rep(r.node) == Rep::Int;
        let (x, y) = match ints {
            true => (l.c.clone(), r.c.clone()),
            false => {
                let as_double = |this: &Self, val: &Val| match this.rep(val.node) {
                    Rep::Int => format!("(double){}", val.c),
                    _ => val.c.clone(),
                };
                (as_double(self, l), as_double(self, r))
            }
        };
        if matches!(op, Lt | Gt | LtEq | GtEq) {
            return format!("(Bool)({x} {op} {y})");
        }
        if matches!(op, BitAnd | BitOr | BitXor | Shl | Shr) {
            let (a, b) = (self.bits(l, at), self.bits(r, at));
            let (a, b) = (self.keep_as("int64_t ", &a), self.keep_as("int64_t ", &b));
            let whole = match op {
                Shl => format!("mw_shl({a}, {b}, {at})"),
                Shr => format!("mw_shr({a}, {b}, {at})"),
                _ => format!("({a} {op} {b})"),
            };
            return match self.rep(node) {
                Rep::Int => whole,
                Rep::Any => format!("V_num((double){whole})"),
                _ => format!("(double){whole}"),
            };
        }
        if self.rep(node) == Rep::Int {
            return match op {
                Rem => format!("mw_rem_int({x}, {y}, {at})"),
                _ if self.inferred.checked.contains(&id) => {
                    format!("mw_checked({x} {op} {y}, {at})")
                }
                _ => format!("({x} {op} {y})"),
            };
        }
        let (x, y) = match ints {
            true => (format!("(double){x}"), format!("(double){y}")),
            false => (x, y),
        };
        let c = match op {
            Div => format!("mw_div({x}, {y}, {at})"),
            Rem => format!("mw_rem({x}, {y}, {at})"),
            _ => format!("({x} {op} {y})"),
        };
        match self.rep(node) {
            Rep::Any => format!("V_num({c})"),
            _ => c,
        }
    }

    /// The C for whether two values are equal. They can be repeated, so this can be too.
    pub fn equal(&mut self, l: &Val, r: &Val) -> String {
        if self.is_null(l.node) || self.is_null(r.node) {
            let other = if self.is_null(l.node) { r } else { l };
            return self.if_mew(other).unwrap_or("0".to_string());
        }
        let both_mew = match (self.if_mew(l), self.if_mew(r)) {
            (Some(a), Some(b)) => Some(format!("({a} && {b})")),
            _ => None,
        };
        let (x, y) = (&l.c, &r.c);
        match (self.rep(l.node), self.rep(r.node)) {
            (Rep::Bool, Rep::Bool) | (Rep::Int, Rep::Int) | (Rep::Letter, Rep::Letter) => {
                format!("({x} == {y})")
            }
            (Rep::Int | Rep::Num, Rep::Int | Rep::Num) => {
                let (x, y) = (self.convert(l, self.num), self.convert(r, self.num));
                match both_mew {
                    Some(mew) => format!("({x} == {y} || {mew})"),
                    None => format!("({x} == {y})"),
                }
            }
            (Rep::Str, Rep::Str) => format!("mw_str_eq({x}, {y})"),
            (Rep::Letter, Rep::Str) => format!("mw_letter_eq_str({x}, {y})"),
            (Rep::Str, Rep::Letter) => format!("mw_letter_eq_str({y}, {x})"),
            (Rep::Fun(_), Rep::Fun(_)) => format!("({x}.info == {y}.info && {x}.env == {y}.env)"),
            (Rep::Arr(_), Rep::Arr(_))
            | (Rep::Rec(_) | Rep::Dict(_), Rep::Rec(_) | Rep::Dict(_))
            | (Rep::Any, _)
            | (_, Rep::Any) => {
                let (tx, ty) = (self.ty(l.node), self.ty(r.node));
                let (a, b) = (self.keep(l.node, x), self.keep(r.node, y));
                format!("mw_equal({tx}, &{}, {ty}, &{}, 0)", a.c, b.c)
            }
            _ => both_mew.unwrap_or("0".to_string()),
        }
    }

    /// The C for whether two values are one and the same furrball or object.
    pub fn same(&mut self, l: &Val, r: &Val) -> String {
        if self.is_null(l.node) || self.is_null(r.node) {
            return self.equal(l, r);
        }
        match (self.rep(l.node), self.rep(r.node)) {
            (Rep::Arr(_), Rep::Arr(_))
            | (Rep::Rec(_) | Rep::Dict(_), Rep::Rec(_) | Rep::Dict(_)) => {
                format!("((void *){} == (void *){})", l.c, r.c)
            }
            (Rep::Any, _) | (_, Rep::Any) => {
                format!("mw_is_same({}, {})", self.boxed(l), self.boxed(r))
            }
            _ => self.equal(l, r),
        }
    }

    fn is_in(&mut self, l: &Val, r: &Val, node: NodeId, at: Spot) -> Val {
        let nulls = self.is_null(r.node);
        let c = match (self.rep(l.node), self.rep(r.node)) {
            (_, Rep::Dict(_)) if !nulls => {
                self.guard_operands_right(BinaryOp::In, l, r, at);
                let found = self.dict_at(r, l, at);
                format!("(Bool)({found} != 0)")
            }
            (_, Rep::Arr(arr)) if !nulls => {
                self.guard_operands_right(BinaryOp::In, l, r, at);
                self.arr_has(r, arr, l)
            }
            (Rep::Letter | Rep::Str, Rep::Letter | Rep::Str) if !nulls && !self.is_null(l.node) => {
                self.guard_operands(BinaryOp::In, l, r, at);
                let (needle, hay) = (self.convert(l, self.str), self.convert(r, self.str));
                format!("(Bool)(mw_find_bytes({hay}, {needle}, 0) >= 0)")
            }
            _ => {
                let (a, b) = (self.boxed(l), self.boxed(r));
                format!("(Bool)mw_any_in({a}, {b}, {at})")
            }
        };
        self.keep(node, &c)
    }

    pub fn arr_has(&mut self, holder: &Val, arr: ArrId, item: &Val) -> String {
        let node = self.inferred.types.item(arr);
        let (items, ty) = (self.cell_ty(node), self.ty(item.node));
        let item = self.keep(item.node, &item.c);
        format!("(Bool)mw_arr_has({}, {items}, {ty}, &{})", holder.c, item.c)
    }

    fn guard_operands_right(&mut self, op: BinaryOp, l: &Val, r: &Val, at: Spot) {
        if let Some(mew) = self.if_mew(r) {
            let (a, b) = (self.boxed(l), self.boxed(r));
            put!(
                self,
                "if (UNLIKELY({mew})) mw_bad_op({at}, \"{op}\", {a}, {b});"
            );
        }
    }

    // ---- Looking into things ----------------------------------------------------------------

    fn guard_object(&mut self, object: &Val, index: &Val, at: Spot, what: &str) {
        if let Some(mew) = self.if_mew(object) {
            let index = self.boxed(index);
            put!(
                self,
                "if (UNLIKELY({mew})) mw_bad_{what}({at}, MEW, {index});"
            );
        }
    }

    /// The C for a key as whiskers.
    fn key(&mut self, key: &Val, at: Spot) -> String {
        let rep = self.rep(key.node);
        if matches!(rep, Rep::Str | Rep::Letter) && !self.is_null(key.node) {
            if let Some(mew) = self.if_mew(key) {
                let object = "V_ptr(T_OBJ, &G)";
                put!(
                    self,
                    "if (UNLIKELY({mew})) mw_bad_index({at}, {object}, MEW);"
                );
            }
            return self.convert(key, self.str);
        }
        let key = self.boxed(key);
        format!("mw_key({key}, V_ptr(T_OBJ, &G), {at})")
    }

    /// The C for the place of a key in a dictionary, plus one, or 0.
    fn dict_at(&mut self, dict: &Val, key: &Val, at: Spot) -> String {
        if self.is_int_key(key) {
            return format!("mw_dict_at_int({}, {})", dict.c, key.c);
        }
        if self.rep(key.node) == Rep::Letter && !self.is_null(key.node) {
            if let Some(mew) = self.if_mew(key) {
                let object = "V_ptr(T_OBJ, &G)";
                put!(
                    self,
                    "if (UNLIKELY({mew})) mw_bad_index({at}, {object}, MEW);"
                );
            }
            return format!("mw_dict_at_letter({}, {})", dict.c, key.c);
        }
        let key = self.key(key, at);
        format!("mw_dict_at({}, {key})", dict.c)
    }

    fn is_int_key(&self, key: &Val) -> bool {
        self.rep(key.node) == Rep::Int && self.if_mew(key).is_none()
    }

    /// The C for a place in a furrball or whiskers.
    fn index_of(&mut self, object: &Val, index: &Val, at: Spot, what: &str) -> String {
        self.guard_object(object, index, at, what);
        let len = match self.rep(object.node) {
            Rep::Arr(_) => "len",
            _ => "chars",
        };
        let c = &object.c;
        let is_null = self.is_null(index.node);
        let rep = self.rep(index.node);
        if matches!(rep, Rep::Int | Rep::Num) && !is_null {
            if let Some(mew) = self.if_mew(index) {
                let object = self.boxed(object);
                put!(
                    self,
                    "if (UNLIKELY({mew})) mw_bad_{what}({at}, {object}, MEW);"
                );
            }
            let kind = if rep == Rep::Int { "" } else { "_num" };
            let i = format!("mw_index{kind}({}, {c}->{len}, {at})", index.c);
            return self.keep_as("uint32_t ", &i);
        }
        let (object, index) = (self.boxed(object), self.boxed(index));
        if rep == Rep::Any {
            put!(
                self,
                "if (UNLIKELY({index}.tag != T_NUM)) mw_bad_{what}({at}, {object}, {index});"
            );
            let i = format!("mw_index_num({index}.n, {c}->{len}, {at})");
            return self.keep_as("uint32_t ", &i);
        }
        put!(self, "mw_bad_{what}({at}, {object}, {index});");
        "0".to_string()
    }

    fn get_index(&mut self, object: &Val, index: &Val, at: Spot, own: Option<NodeId>) -> Val {
        let rep = match self.is_null(object.node) {
            true => Rep::Bool,
            false => self.rep(object.node),
        };
        match rep {
            Rep::Arr(arr) => {
                let item = self.inferred.types.item(arr);
                let i = self.index_of(object, index, at, "index");
                let ctype = self.cell_type(item);
                let c = self.load(item, &format!("(({ctype}*){}->data)[{i}]", object.c));
                self.keep(item, &c)
            }
            Rep::Str | Rep::Letter => {
                let text = Val {
                    c: self.convert(object, self.str),
                    node: match self.may_be_null(object.node) {
                        true => object.node,
                        false => self.str,
                    },
                };
                self.guard_object(object, index, at, "index");
                let text = Val {
                    c: self.keep_as("Str *", &text.c),
                    node: self.str,
                };
                let i = self.index_of(&text, index, at, "index");
                self.keep(self.letter, &format!("mw_letter_at({}, {i})", text.c))
            }
            Rep::Dict(obj) => {
                self.guard_object(object, index, at, "index");
                let place = self.dict_at(object, index, at);
                self.dict_value(object, obj, &place, own)
            }
            Rep::Any => {
                let index = self.boxed(index);
                let any = self.inferred.any;
                self.keep(any, &format!("mw_any_get({}, {index}, {at})", object.c))
            }
            Rep::Bool | Rep::Int | Rep::Num | Rep::Rec(_) | Rep::Fun(_) => {
                let (object, index) = (self.boxed(object), self.boxed(index));
                put!(self, "mw_bad_index({at}, {object}, {index});");
                self.nothing(own.unwrap_or(self.null))
            }
        }
    }

    /// The value at a place in a dictionary, or mew.
    fn dict_value(&mut self, dict: &Val, obj: ObjId, place: &str, own: Option<NodeId>) -> Val {
        let value = self.inferred.types.value(obj);
        let own = own.unwrap_or_else(|| {
            let node = self.inferred.types.node();
            self.inferred.types.flow(value, node);
            self.inferred.types.add(node, NULL);
            node
        });
        let ctype = self.cell_type(value);
        let slot = format!("mw_dict_slot({}, {place}, sizeof({ctype}))", dict.c);
        let slot = self.keep_as(&format!("{ctype}*"), &slot);
        let there = Val {
            c: self.load(value, &format!("(*{slot})")),
            node: value,
        };
        let (there, mew) = (self.convert(&there, own), self.mew(own));
        self.keep(own, &format!("{slot} ? {there} : {mew}"))
    }

    fn get_member(&mut self, object: &Val, name: Text, at: Spot, own: Option<NodeId>) -> Val {
        let program = self.program;
        let key = Val {
            c: self.text(&program.texts.all[name]),
            node: self.str,
        };
        let rep = match self.is_null(object.node) {
            true => Rep::Bool,
            false => self.rep(object.node),
        };
        match rep {
            Rep::Rec(obj) => {
                self.guard_object(object, &key, at, "index");
                let field = self.inferred.types.field(obj, name);
                let c = match self.key_place(&object.c, obj, name) {
                    None => self.mew(field),
                    Some((there, None)) => self.load(field, &there),
                    Some((there, Some(test))) => {
                        let (there, mew) = (self.load(field, &there), self.mew(field));
                        match self.late_place(&object.c, obj, name) {
                            None => format!("{test} ? {there} : {mew}"),
                            Some((pointer, late)) => {
                                let late = self.load(field, &late);
                                format!(
                                    "{test} ? {there} : ({{ char *L = {pointer}; L ? {late} : {mew}; }})"
                                )
                            }
                        }
                    }
                };
                self.keep(field, &c)
            }
            Rep::Dict(obj) => {
                self.guard_object(object, &key, at, "index");
                let place = format!("mw_dict_at({}, {})", object.c, key.c);
                self.dict_value(object, obj, &place, own)
            }
            Rep::Any => {
                let (key, any) = (self.boxed(&key), self.inferred.any);
                self.keep(any, &format!("mw_any_get({}, {key}, {at})", object.c))
            }
            _ => {
                let (object, key) = (self.boxed(object), self.boxed(&key));
                put!(self, "mw_bad_index({at}, {object}, {key});");
                self.nothing(own.unwrap_or(self.null))
            }
        }
    }

    // ---- Calls ------------------------------------------------------------------------------

    fn call(&mut self, expr: &Expr, callee: &Expr, args: &[Expr], want: Want) -> Val {
        let at = self.place(expr.at);
        let node = self.node(expr);
        if let ExprKind::Builtin(name) = callee.kind {
            if matches!(name, "upper" | "lower") {
                self.needs_cases = true;
            }
            return builtins::emit(self, name, args, expr, node, at);
        }
        if let Some(func) = self.program.pawction(callee) {
            let program = self.program;
            let params = &program.fns[func].params;
            let mut values = Vec::with_capacity(args.len());
            for (i, arg) in args.iter().enumerate() {
                match params.get(i) {
                    Some(param) => {
                        let node = self.inferred.vars[param.var];
                        values.push(self.value_for(arg, node));
                    }
                    None => {
                        self.expr(arg, Want::Value);
                    }
                }
            }
            let env = self.env_of(func, false);
            return self.call_direct(func, &env, None, values, args.len(), at);
        }
        let (method, through) = match &callee.kind {
            ExprKind::Member(object, name) => {
                let place = self.place(callee.at);
                let object = self.expr(object, Want::Value);
                let own = self.inferred.exprs[callee.id];
                (self.get_member(&object, *name, place, own), Some(object))
            }
            ExprKind::Index(object, index) => {
                let place = self.place(callee.at);
                let object = self.expr(object, Want::Value);
                let index = self.expr(index, Want::Value);
                let own = self.inferred.exprs[callee.id];
                (self.get_index(&object, &index, place, own), Some(object))
            }
            _ => (self.expr(callee, Want::Value), None),
        };
        let values: Vec<String> = match self.rep(method.node) {
            Rep::Fun(fun) => {
                let nodes: Vec<NodeId> = (0..args.len())
                    .map(|i| self.inferred.types.param(fun, i))
                    .collect();
                let args = args.iter().zip(nodes);
                args.map(|(arg, node)| self.value_for(arg, node)).collect()
            }
            Rep::Any => {
                let any = self.inferred.any;
                args.iter().map(|arg| self.value_for(arg, any)).collect()
            }
            _ => {
                for arg in args {
                    self.expr(arg, Want::Value);
                }
                Vec::new()
            }
        };
        let val = self.call_value(&method, through.as_ref(), values, at);
        match self.is_null(val.node) && want != Want::Nothing {
            true => self.nothing(node),
            false => val,
        }
    }

    /// Calls a pawction from a built-in.
    pub fn call_back(&mut self, f: &Val, args: &[&Val], at: Spot) -> Val {
        let values = match self.rep(f.node) {
            Rep::Fun(fun) => {
                let mut values = Vec::new();
                for (i, arg) in args.iter().enumerate() {
                    let node = self.inferred.types.param(fun, i);
                    let c = self.convert(arg, node);
                    values.push(self.keep(node, &c).c);
                }
                values
            }
            _ => args.iter().map(|arg| self.boxed(arg)).collect(),
        };
        self.call_value(f, None, values, at)
    }

    /// Calls something with arguments that are stored the way it wants them.
    fn call_value(&mut self, f: &Val, through: Option<&Val>, args: Vec<String>, at: Spot) -> Val {
        let count = args.len();
        let rep = match self.is_null(f.node) {
            true => Rep::Bool,
            false => self.rep(f.node),
        };
        let through = through.filter(|object| {
            matches!(self.rep(object.node), Rep::Rec(_) | Rep::Dict(_) | Rep::Any)
        });
        match rep {
            Rep::Fun(fun) => {
                if let Some(mew) = self.if_mew(f) {
                    put!(self, "if (UNLIKELY({mew})) mw_not_callable({at}, MEW);");
                }
                let itself = self.inferred.types.itself(fun);
                let itself = match through {
                    Some(object) if !self.is_null(itself) => self.convert(object, itself),
                    _ => self.mew(itself),
                };
                let fns = self.inferred.types.fns(fun).clone();
                let dynamic = self.inferred.types.is_dynamic(fun);
                if let (Some(&only), 1, false) = (fns.first(), fns.len(), dynamic) {
                    let env = format!("{}.env", f.c);
                    return self.call_direct(only, &env, Some(itself), args, count, at);
                }
                self.calls.entry(self.func).or_default().extend(&fns);
                let ret = self.inferred.types.ret(fun);
                if dynamic {
                    let args = self.argv(&args);
                    let call = format!(
                        "((DynCode){}.info->code)({}.env, {count}, {at}, {itself}, {args})",
                        f.c, f.c
                    );
                    return self.keep(ret, &call);
                }
                let params = self.inferred.types.params(fun).to_vec();
                let mut values = vec![format!("{}.env", f.c), count.to_string(), at.to_string()];
                values.push(itself);
                values.extend(args);
                for param in params.iter().skip(count) {
                    let mew = self.mew(*param);
                    values.push(mew);
                }
                let signature = self.signature(fun);
                let call = format!("(({signature}){}.info->code)({})", f.c, values.join(", "));
                self.result(fun, &call)
            }
            Rep::Any => {
                let itself = through.map_or("MEW".to_string(), |object| self.boxed(object));
                let args = self.argv(&args);
                let call = format!("mw_any_call({}, {count}, {itself}, {args}, {at})", f.c);
                self.keep(self.inferred.any, &call)
            }
            _ => {
                let f = self.boxed(f);
                put!(self, "mw_not_callable({at}, {f});");
                self.nothing(self.null)
            }
        }
    }

    fn argv(&self, args: &[String]) -> String {
        match args.is_empty() {
            true => "0".to_string(),
            false => format!("(V[]){{{}}}", args.join(", ")),
        }
    }

    fn result(&mut self, fun: FunId, call: &str) -> Val {
        let ret = self.inferred.types.ret(fun);
        if self.inferred.types.is_used(fun) {
            return self.keep(ret, call);
        }
        put!(self, "{call};");
        self.nothing(ret)
    }

    /// Calls a pawction that is known.
    fn call_direct(
        &mut self,
        func: FnId,
        env: &str,
        itself: Option<String>,
        args: Vec<String>,
        given: usize,
        at: Spot,
    ) -> Val {
        let program = self.program;
        let about = &program.fns[func];
        let fun = self.inferred.funs[func];
        let (least, most) = (about.least(), about.params.len());
        if given < least || given > most {
            let name = about
                .name
                .as_ref()
                .map_or("0".to_string(), |name| quoted(name));
            put!(
                self,
                "mw_wrong_count({name}, {least}, {most}, {given}, {at});"
            );
            let ret = self.inferred.types.ret(fun);
            return self.nothing(ret);
        }
        self.calls.entry(self.func).or_default().push(func);
        let mut values = vec![env.to_string()];
        if about.wraps_builtin() {
            values.push(at.to_string());
        }
        if about.itself.is_some() {
            let node = self.inferred.types.itself(fun);
            values.push(itself.unwrap_or_else(|| self.mew(node)));
        }
        values.extend(args);
        for param in &about.params[given..] {
            let mew = self.mew(self.inferred.vars[param.var]);
            values.push(mew);
        }
        if least < most {
            values.push(given.to_string());
        }
        self.result(fun, &format!("f{func}({})", values.join(", ")))
    }

    // ---- Pawctions --------------------------------------------------------------------------

    fn ret_type(&mut self, fun: FunId) -> String {
        match self.inferred.types.is_used(fun) {
            true => self.ctype(self.inferred.types.ret(fun)),
            false => "void ".to_string(),
        }
    }

    /// The C type of what pawctions of a type are called through.
    fn signature(&mut self, fun: FunId) -> String {
        let ret = self.ret_type(fun);
        let mut params = vec![
            "void *".to_string(),
            "int".to_string(),
            "uint32_t".to_string(),
        ];
        params.push(self.ctype(self.inferred.types.itself(fun)));
        for param in self.inferred.types.params(fun).to_vec() {
            params.push(self.ctype(param));
        }
        format!("{ret}(*)({})", params.join(", "))
    }

    fn header(&mut self, func: FnId) -> String {
        let program = self.program;
        let about = &program.fns[func];
        let fun = self.inferred.funs[func];
        let mut params = vec!["void *env".to_string()];
        if about.wraps_builtin() {
            params.push("uint32_t at".to_string());
        }
        if let Some(itself) = about.itself {
            let ctype = self.ctype(self.inferred.vars[itself]);
            params.push(format!("{ctype}self"));
        }
        for (i, param) in about.params.iter().enumerate() {
            let ctype = self.ctype(self.inferred.vars[param.var]);
            params.push(format!("{ctype}a{i}"));
        }
        if about.least() < about.params.len() {
            params.push("int given".to_string());
        }
        let ret = self.ret_type(fun);
        // It is up to the C compiler, but this makes it keener.
        format!("static inline {ret}f{func}({})", params.join(", "))
    }

    /// Writes the body of a pawction.
    fn function(&mut self, func: FnId) -> String {
        self.func = func;
        self.names = 0;
        self.envs.clear();
        let program = self.program;
        let about = &program.fns[func];
        let up = self.nearest(about.outside);
        if self.captures.taken.contains_key(&func) {
            put!(self, "struct C{func} *taken = env;");
            if let Some(up) = up {
                put!(self, "struct E{up} *e{up} MAYBE_UNUSED = taken->up;");
            }
        } else if let Some(up) = up {
            put!(self, "struct E{up} *e{up} MAYBE_UNUSED = env;");
        }
        self.open_env(about.env);
        if let Some(itself) = about.itself {
            if self.is_plain_var(itself) {
                self.declare(itself);
            }
            let place = self.var(itself);
            put!(self, "{place} = self;");
        }
        for (i, param) in about.params.iter().enumerate() {
            if self.is_plain_var(param.var) {
                self.declare(param.var);
            }
            let place = self.var(param.var);
            match &param.default {
                None => put!(self, "{place} = a{i};"),
                Some(default) => {
                    put!(self, "if (given > {i}) {place} = a{i}; else {{");
                    let node = self.inferred.vars[param.var];
                    let value = self.value_for(default, node);
                    put!(self, "{place} = {value};");
                    put!(self, "}}");
                }
            }
            if let Some((checked, at)) = param.checked {
                if self.is_plain_var(checked) {
                    self.declare(checked);
                }
                let raw = Val {
                    c: place,
                    node: self.inferred.vars[param.var],
                };
                let about = &program.vars[checked];
                let ty = about.ty.expect("only those with a type are checked");
                let what = format!("`{}` should be", about.name);
                let (node, at) = (self.inferred.vars[checked], self.place(at));
                let value = self.checked(&raw, ty, &what, node, at);
                let place = self.var(checked);
                put!(self, "{place} = {};", value.c);
            }
        }
        let fun = self.inferred.funs[func];
        let is_used = self.inferred.types.is_used(fun);
        self.result = match self.inferred.results.get(&func) {
            Some((given, _)) => Some(*given),
            None => is_used.then(|| self.inferred.types.ret(fun)),
        };
        let to = self.result.map_or(To::Nowhere, To::Return);
        self.stmts(&about.body.stmts, &to);
        std::mem::take(&mut self.out)
    }

    /// What a pawction is called through when it's one of several that could be meant.
    fn thunk(&mut self, func: FnId) -> Option<String> {
        let fun = self.inferred.funs[func];
        let dynamic = self.inferred.types.is_dynamic(fun);
        if !dynamic && self.inferred.types.fns(fun).len() == 1 {
            return None;
        }
        let program = self.program;
        let about = &program.fns[func];
        let (least, most) = (about.least(), about.params.len());
        let name = about
            .name
            .as_ref()
            .map_or("0".to_string(), |name| quoted(name));
        let ret = self.ret_type(fun);
        let itself = self.ctype(self.inferred.types.itself(fun));
        let mut params = vec![
            "void *env".to_string(),
            "int argc".to_string(),
            "uint32_t at".to_string(),
            format!("{itself}self"),
        ];
        let mut values = vec!["env".to_string()];
        if about.wraps_builtin() {
            values.push("at".to_string());
        }
        if about.itself.is_some() {
            values.push("self".to_string());
        }
        if dynamic {
            params.push("const V *argv".to_string());
            values.extend((0..most).map(|i| format!("argc > {i} ? argv[{i}] : MEW")));
        } else {
            for (i, param) in self
                .inferred
                .types
                .params(fun)
                .to_vec()
                .into_iter()
                .enumerate()
            {
                let ctype = self.ctype(param);
                params.push(format!("{ctype}a{i} MAYBE_UNUSED"));
            }
            values.extend((0..most).map(|i| format!("a{i}")));
        }
        if least < most {
            values.push("argc".to_string());
        }
        let mut out = format!("static {ret}k{func}({}) {{\n", params.join(", "));
        let _ = writeln!(
            out,
            "if (UNLIKELY(argc < {least} || argc > {most})) \
             mw_wrong_count({name}, {least}, {most}, argc, at);"
        );
        let back = if self.inferred.types.is_used(fun) {
            "return "
        } else {
            ""
        };
        let _ = writeln!(out, "{back}f{func}({});\n}}", values.join(", "));
        Some(out)
    }

    // ---- The whole file ---------------------------------------------------------------------

    fn program(mut self) -> String {
        let reached = self.inferred.reached.clone();
        let mut headers = String::new();
        let mut bodies = Vec::new();
        for &func in &reached {
            let header = self.header(func);
            let body = self.function(func);
            let name = self.program.fns[func].name.as_deref().unwrap_or("no name");
            let _ = writeln!(headers, "{header}; // {name}");
            bodies.push((func, header, body));
        }
        let calls = std::mem::take(&mut self.calls);
        // One with many variables may take a lot of the stack, so it looks how much is left itself.
        let is_large = |body: &str| body.lines().count() > 500 || body.contains("_setjmp");
        let large = bodies.iter().filter(|(.., body)| is_large(body));
        let large: HashSet<FnId> = large.map(|(func, ..)| *func).collect();
        let checked = stack_checks(&reached, &calls, &large);
        let mut code = std::mem::take(&mut self.jobs);
        for (func, header, body) in bodies {
            let _ = writeln!(code, "{header} {{");
            if checked.contains(&func) {
                let at = self.place(self.program.fns[func].at);
                let _ = writeln!(code, "CHECK_STACK({at});");
            }
            // Compilers take minutes over a table of thousands of things with this in it each time.
            let is_huge = body.lines().count() > 2000;
            if is_huge {
                code.push_str("#define mw_alloc mw_alloc_far\n#define mw_arr_new mw_arr_new_far\n");
            }
            code.push_str(&body);
            if is_huge {
                code.push_str("#undef mw_alloc\n#undef mw_arr_new\n");
            }
            code.push_str("}\n\n");
        }
        let mut infos = String::new();
        for func in self.infos.clone() {
            let thunk = self.thunk(func);
            let has_thunk = thunk.is_some();
            if let Some(thunk) = thunk {
                code.push_str(&thunk);
                let header = thunk.split_once(" {\n").expect("it has a body").0;
                let _ = writeln!(infos, "{header};");
            }
            let name = self.program.fns[func].name.as_ref();
            let name = name.map_or("0".to_string(), |name| quoted(name));
            let code = if has_thunk {
                format!("k{func}")
            } else {
                "0".to_string()
            };
            let _ = writeln!(infos, "static const FnInfo i{func} = {{{code}, {name}}};");
        }
        let envs = self.env_structs();
        let globals = self.globals();
        let tys = self.ty_tables();
        let recs = self.rec_structs();

        let mut out = String::from(RUNTIME);
        out.push_str(&recs);
        out.push_str(&envs);
        out.push_str(&globals);
        out.push_str(&self.text_tables());
        out.push_str(&self.data);
        out.push_str(&tys);
        out.push_str(&headers);
        out.push_str(&infos);
        out.push('\n');
        out.push_str(&code);
        let main = self.program.files[0].main;
        let _ = writeln!(
            out,
            "static void mw_program(void) {{\nmw_roots = &G;\nmw_roots_size = sizeof G;\nf{main}(0);\n}}\n"
        );
        out.push_str(&self.place_tables());
        out.push_str(&case_tables(self.needs_cases));
        out.push_str(&name_tables());
        out
    }

    fn var_fields(&mut self, wanted: impl Fn(&Var) -> bool) -> String {
        let mut out = String::new();
        let program = self.program;
        for (id, var) in program.vars.iter().enumerate() {
            if !var.captured || var.pawction().is_some() || !wanted(var) {
                continue;
            }
            let ctype = self.ctype(self.inferred.vars[id]);
            let _ = writeln!(out, "    {ctype}v{id}; // {}", var.name.replace('\\', ""));
            if var.maybe_unset {
                let _ = writeln!(out, "    bool v{id}_set;");
            }
        }
        out
    }

    fn env_structs(&mut self) -> String {
        let mut out = String::new();
        let mut fields: HashMap<EnvId, String> = HashMap::new();
        let program = self.program;
        for (id, var) in program.vars.iter().enumerate() {
            let Some(env) = var.env else { continue };
            if self.is_plain_var(id) || var.pawction().is_some() {
                continue;
            }
            let ctype = self.ctype(self.inferred.vars[id]);
            let out = fields.entry(env).or_default();
            let _ = writeln!(out, "    {ctype}v{id}; // {}", var.name);
            if var.maybe_unset {
                let _ = writeln!(out, "    bool v{id}_set;");
            }
        }
        for env in 0..self.has_env.len() {
            if !self.has_env[env] {
                continue;
            }
            let _ = writeln!(out, "struct E{env} {{");
            if let Some(up) = self.nearest(self.program.envs[env].outside) {
                let _ = writeln!(out, "    struct E{up} *up;");
            }
            out.push_str(fields.get(&env).map_or("", |f| f.as_str()));
            let _ = writeln!(out, "}};");
        }
        for func in self.inferred.reached.clone() {
            let Some(taken) = self.captures.taken.get(&func).cloned() else {
                continue;
            };
            let _ = writeln!(out, "struct C{func} {{");
            if let Some(up) = self.nearest(program.fns[func].outside) {
                let _ = writeln!(out, "    struct E{up} *up;");
            }
            for var in taken {
                let ctype = self.ctype(self.inferred.vars[var]);
                let _ = writeln!(out, "    {ctype}v{var}; // {}", program.vars[var].name);
            }
            let _ = writeln!(out, "}};");
        }
        out
    }

    fn globals(&mut self) -> String {
        let fields = self.var_fields(|var| var.env.is_none());
        format!("static struct {{\n    void *none;\n{fields}}} G;\n\n")
    }

    fn rec_structs(&mut self) -> String {
        // Writing one can turn up others.
        let mut done: BTreeMap<ObjId, String> = BTreeMap::new();
        while let Some(obj) = self
            .recs
            .iter()
            .copied()
            .find(|obj| !done.contains_key(obj))
        {
            let layout = self.layout(obj);
            let mut out = format!("struct R{obj} {{\n    ");
            let mut checks = String::new();
            if layout.tagged {
                out.push_str("uint16_t shape; ");
            }
            let mut keys: Vec<(usize, Text, NodeId)> = (layout.places.iter())
                .filter(|(_, place)| place.only_in.is_none())
                .map(|(name, place)| (place.offset, *name, place.node))
                .collect();
            keys.sort_unstable();
            for (offset, name, node) in &keys {
                let ctype = self.cell_type(*node);
                let _ = write!(out, "{ctype}f{name}; ");
                let _ = writeln!(
                    checks,
                    "_Static_assert(offsetof(struct R{obj}, f{name}) == {offset}, \"\");"
                );
            }
            if keys.is_empty() && !layout.tagged {
                out.push_str("char nothing;");
            }
            out.push_str("\n};\n");
            out.push_str(&checks);
            if let Some(late) = &layout.late {
                let _ = writeln!(
                    out,
                    "COLD MAYBE_UNUSED static void late{obj}(char **to) {{\n    char *L = mw_alloc({}, false);",
                    late.size
                );
                for (_, node, offset) in &late.places {
                    let (ctype, mew) = (self.cell_type(*node), self.mew(*node));
                    let mew = self.stored(*node, &mew);
                    let _ = writeln!(out, "    *({ctype}*)(L + {offset}) = {mew};");
                }
                out.push_str("    *to = L;\n}\n");
            }
            done.insert(obj, out);
        }
        let mut out = String::new();
        for obj in done.keys() {
            let _ = writeln!(out, "struct R{obj};");
        }
        out.extend(done.into_values());
        out
    }

    fn ty_tables(&mut self) -> String {
        let mut done: BTreeMap<String, String> = BTreeMap::new();
        while let Some((name, node)) = self
            .tys
            .iter()
            .find(|(name, _)| !done.contains_key(*name))
            .map(|(name, node)| (name.clone(), *node))
        {
            let mut out = String::new();
            match self.rep(node) {
                Rep::Arr(arr) => {
                    let item = self.cell_ty(self.inferred.types.item(arr));
                    let _ = writeln!(
                        out,
                        "static const Ty {name} = {{R_ARR, sizeof(Arr *), {item}, 0, 0}};"
                    );
                }
                Rep::Dict(obj) => {
                    let value = self.cell_ty(self.inferred.types.value(obj));
                    let _ = writeln!(
                        out,
                        "static const Ty {name} = {{R_DICT, sizeof(Dict *), {value}, 0, 0}};"
                    );
                }
                Rep::Rec(obj) => {
                    self.recs.insert(obj);
                    let layout = self.layout(obj);
                    let mut shapes = String::new();
                    for (i, shape) in layout.shapes.iter().enumerate() {
                        let _ = write!(out, "static const Field {name}_{i}[] = {{");
                        for key in shape {
                            let place = &layout.places[key];
                            let ty = self.cell_ty(place.node);
                            let text = quoted(&self.program.texts.all[*key]);
                            let _ = write!(out, "{{{text}, {}, {ty}}}, ", place.offset);
                        }
                        let _ = writeln!(out, "{{0, 0, 0}}}};");
                        let _ = write!(shapes, "{{{name}_{i}, {}}}, ", shape.len());
                    }
                    let _ = writeln!(
                        out,
                        "static const Shape {name}_shapes[] = {{{shapes}{{0, 0}}}};\n\
                         static const Ty {name} = {{R_REC, sizeof(void *), 0, {name}_shapes, {}}};",
                        layout.tagged
                    );
                }
                _ => unreachable!("only these have tables"),
            }
            done.insert(name, out);
        }
        let mut out = String::new();
        for name in done.keys() {
            let _ = writeln!(out, "static const Ty {name};");
        }
        out.extend(done.into_values());
        out
    }

    fn text_tables(&self) -> String {
        let mut texts: Vec<(&String, usize)> = self.texts.iter().map(|(t, n)| (t, *n)).collect();
        texts.sort_by_key(|(_, number)| *number);
        let mut out = String::new();
        for (text, number) in texts {
            let (kind, open, flags) = match text.is_ascii() {
                true => ("const Str", "{", "ASCII | CONSTANT}"),
                false => ("LongStr", "{{", "MORE | CONSTANT}, 0}"),
            };
            let _ = writeln!(
                out,
                "static {kind} S{number} = {open}(const uint8_t *){}, {}, {}, {}u, {flags};",
                quoted(text),
                text.len(),
                text.chars().count(),
                hash(text),
            );
        }
        out
    }

    fn place_tables(&self) -> String {
        let mut out = String::from("const Place mw_places[] = {\n");
        let files = &self.program.files;
        let lines: Vec<Lines> = files.iter().map(|file| Lines::new(&file.source)).collect();
        for (i, at) in self.places.iter().enumerate() {
            let place = lines[at.file].position(at.start);
            let width = match i {
                0 => 0,
                _ => at.end - at.start,
            };
            let _ = writeln!(
                out,
                "    {{{}, {}, {}, {width}}},",
                at.file, place.line, place.column
            );
        }
        out.push_str("};\nconst char *const mw_files[] = {");
        for file in &self.program.files {
            let _ = write!(out, "{}, ", quoted(&file.name));
        }
        out.push_str("};\n");
        out
    }
}

/// The letters outside ASCII that have another case.
fn case_tables(needed: bool) -> String {
    let mut out = String::new();
    let letters = || ('\u{80}'..=char::MAX).filter(|_| needed);
    for (name, change) in [
        (
            "upper",
            (|c: char| c.to_uppercase().collect()) as fn(char) -> Vec<char>,
        ),
        ("lower", |c: char| c.to_lowercase().collect()),
    ] {
        let _ = write!(out, "const Case mw_{name}_cases[] = {{");
        let mut count = 0;
        for c in letters() {
            let to = change(c);
            if to != [c] {
                let to: Vec<String> = to.iter().map(|c| (*c as u32).to_string()).collect();
                let _ = write!(out, "{{{}, {{{}}}}}, ", c as u32, to.join(", "));
                count += 1;
            }
        }
        let _ = writeln!(
            out,
            "{{0, {{0}}}}}};\nconst uint32_t mw_{name}_count = {count};"
        );
    }
    // Rust doesn't say which letters have a case, but it shows in what a sigma after them becomes.
    let final_after = |before: &str| before.to_lowercase().ends_with('ς');
    let cased = |c: char| needed && final_after(&format!("{c}Σ"));
    out.push_str(&ranges("cased", '\0', cased));
    out.push_str(&ranges("ignorable", '\0', |c| {
        needed && !cased(c) && final_after(&format!("a{c}Σ"))
    }));
    out
}

/// The letters outside ASCII that a key can have without needing quotes.
/// The pawctions that have to look how much of the stack is left, so that one of them comes by in
/// every circle of calls. The ones in `large` always do if they are in one.
fn stack_checks(
    all: &[FnId],
    calls: &HashMap<FnId, Vec<FnId>>,
    large: &HashSet<FnId>,
) -> HashSet<FnId> {
    // Trying to leave out as many as possible takes too long for more than this.
    const MOST: usize = 4000;
    let mut checked = HashSet::new();
    let mut waiting = vec![all.to_vec()];
    while let Some(nodes) = waiting.pop() {
        let inside: HashSet<FnId> = nodes.iter().copied().collect();
        let mut next: HashMap<FnId, Vec<FnId>> = HashMap::new();
        for node in &nodes {
            let to = calls.get(node).into_iter().flatten().copied();
            let to: BTreeSet<FnId> = to.filter(|to| inside.contains(to)).collect();
            next.insert(*node, to.into_iter().collect());
        }
        for group in crate::groups(&nodes, |node| &next[&node]) {
            let calls_itself = |node: &FnId| next[node].contains(node);
            if group.len() == 1 && !calls_itself(&group[0]) {
                continue;
            }
            if group.len() > MOST {
                checked.extend(group);
                continue;
            }
            let has_to = |node: &FnId| large.contains(node) || calls_itself(node);
            let (mut now, mut rest): (Vec<FnId>, Vec<FnId>) = group.iter().partition(|n| has_to(n));
            if now.is_empty() {
                // The one that most ways lead through.
                let mut into: HashMap<FnId, usize> = HashMap::new();
                for to in group.iter().flat_map(|node| &next[node]) {
                    *into.entry(*to).or_default() += 1;
                }
                let ways = |node: &FnId| into.get(node).unwrap_or(&0) * next[node].len();
                let most = group.iter().max_by_key(|node| (ways(node), **node));
                now.extend(most);
                rest.retain(|node| !now.contains(node));
            }
            checked.extend(now);
            waiting.push(rest);
        }
    }
    checked
}

fn name_tables() -> String {
    ranges("alphabetic", '\u{80}', char::is_alphabetic)
        + &ranges("numeric", '\u{80}', char::is_numeric)
}

/// A C table of every stretch of letters that pass a test.
fn ranges(name: &str, first: char, test: impl Fn(char) -> bool) -> String {
    let mut ranges: Vec<(u32, u32)> = Vec::new();
    for c in (first..=char::MAX).filter(|c| test(*c)) {
        let c = c as u32;
        match ranges.last_mut() {
            Some((_, last)) if *last + 1 == c => *last = c,
            _ => ranges.push((c, c)),
        }
    }
    let mut out = format!("const Letter mw_{name}[][2] = {{");
    for (from, to) in &ranges {
        let _ = write!(out, "{{{from}, {to}}}, ");
    }
    let _ = writeln!(
        out,
        "{{0, 0}}}};\nconst uint32_t mw_{name}_count = {};",
        ranges.len()
    );
    out
}
