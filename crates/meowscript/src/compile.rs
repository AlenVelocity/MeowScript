//! Turns the syntax tree into [`crate::code`], where a variable is a numbered slot instead of a
//! name to search for.
//!
//! Scoping is dynamic in one way that shows: `scratch` makes a name when it runs, so until then
//! the name still means the one outside (`amew lives = lives - 1; scratch lives = 100;`). Here
//! that is [`Place::Maybe`]. Everywhere else the slot is certain.

use crate::ast::{self, BinaryOp, Else, Expr, ExprKind, FuncDef, Ident, Stmt, StmtKind, UnaryOp};
use crate::code::*;
use crate::error::Error;
use crate::module::Module;
use crate::span::{SourceFile, Span};
use crate::stdlib::{self, Package};
use crate::text::{Str, StrHasher};
use crate::types::Type;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

type Names = HashSet<Str, StrHasher>;

/// Stands for `self` among the names of a pawction. It's a keyword, so nothing else is called that.
const SELF: &str = "self";

/// Equal names and strings in a file share one allocation, so comparing them is comparing
/// pointers.
#[derive(Default)]
struct Words(Names);

impl Words {
    fn get(&mut self, word: &Str) -> Str {
        if let Some(known) = self.0.get(word) {
            return known.clone();
        }
        self.0.insert(word.clone());
        word.clone()
    }
}

pub(crate) fn compile(
    program: &ast::Program,
    file: &Rc<SourceFile>,
    module: &Module,
) -> Rc<FnCode> {
    let mut compiler = Compiler {
        file,
        module,
        words: Words::default(),
        calls: vec![FnScope::new(&program.stmts, None)],
        nearby: None,
    };
    compiler.stmts(&program.stmts, true);
    Rc::new(compiler.finish(None))
}

struct Compiler<'a> {
    file: &'a Rc<SourceFile>,
    module: &'a Module,
    words: Words,
    /// The pawctions around the current spot, the outermost (the file itself) first.
    calls: Vec<FnScope>,
    /// `Global::nearby`, until the names in sight change.
    nearby: Option<Rc<[Str]>>,
}

struct FnScope {
    scopes: Vec<Scope>,
    next: u32,
    frame: u32,
    captures: Vec<Capture>,
    /// Names that pawctions inside this one mention.
    inner: Names,
    /// Names that are `amew`ed somewhere in this pawction.
    assigned: Names,
    /// The name by which this pawction can call itself.
    itself: Option<Str>,
    /// Whether anything in it says `self`, and the slot where that is.
    says_self: bool,
    self_slot: Option<(u32, bool)>,
    /// The type of what it gives, among the ones in `tables`, and where that is written.
    returns: Option<(u32, Span)>,
    handlers: Vec<Handler>,
    loops: Vec<LoopScope>,
    ops: Vec<Op>,
    spans: Vec<Span>,
    tables: Tables,
    /// How many values the steps so far have left on the stack.
    depth: u32,
}

fn typed(place: Place, name: &Str, ty: Option<Type>) -> Place {
    let name = name.clone();
    match ty {
        Some(ty) => Place::Typed(Box::new(TypedPlace { place, name, ty })),
        None => place,
    }
}

struct LoopScope {
    /// The step that starts the next round.
    head: u32,
    /// How many values are on the stack during a round, and how many after the loop.
    depth: u32,
    depth_after: u32,
    /// The jumps to the end of the loop.
    exits: Vec<usize>,
}

#[derive(Default)]
struct Scope {
    names: HashMap<Str, Variable, StrHasher>,
    loose: Option<u32>,
}

struct Variable {
    slot: u32,
    shared: bool,
    param: bool,
    /// Its `scratch` has run by the time the current spot does.
    declared: bool,
    /// Something looks at it before that.
    peeked: bool,
    declarations: u32,
    ty: Option<Type>,
}

impl FnScope {
    fn new(stmts: &[Stmt], itself: Option<Str>) -> FnScope {
        let mut scope = FnScope {
            scopes: Vec::new(),
            next: 0,
            frame: 0,
            captures: Vec::new(),
            inner: Names::default(),
            assigned: Names::default(),
            itself,
            says_self: false,
            self_slot: None,
            returns: None,
            handlers: Vec::new(),
            loops: Vec::new(),
            ops: Vec::new(),
            spans: Vec::new(),
            tables: Tables::default(),
            depth: 0,
        };
        scope.note_stmts(stmts, false);
        scope
    }

    fn slot(&mut self) -> u32 {
        let slot = self.next;
        self.next += 1;
        self.frame = self.frame.max(self.next);
        slot
    }

    /// Adds a step. Returns its number, for [`FnScope::land`].
    fn emit(&mut self, op: Op, span: Span) -> usize {
        let (takes, leaves) = match op {
            Op::Null | Op::Bool(_) | Op::Number(_) | Op::Text(_) => (0, 1),
            Op::Local(_) | Op::Get(_) | Op::Function(_) | Op::Step(_) => (0, 1),
            Op::Array(n) | Op::Join(n) => (n, 1),
            Op::Object(n) => (n * 2, 1),
            Op::Call(n) => (n + 1, 1),
            Op::CallMethod(n) => (n + 2, 1),
            Op::Method(_) => (1, 2),
            Op::MethodIndex => (2, 2),
            Op::PeekIndex | Op::PeekMember(_) => (0, 1),
            Op::UpdateIndex(_) => (4, 0),
            Op::UpdateMember(..) => (3, 0),
            Op::Binary(_) | Op::Index => (2, 1),
            Op::Pop | Op::Return | Op::Unless(_) | Op::UnlessKeep(_) | Op::IfKeep(_) => (1, 0),
            Op::IfSame(_) => (1, 0),
            Op::Define(_) | Op::DefineEach(_) | Op::Assign(_) | Op::Switch(_) => (1, 0),
            Op::Throw => (1, 0),
            Op::AssignIndex => (3, 0),
            Op::AssignMember(_) => (2, 0),
            Op::Append { count, .. } => (count, 0),
            Op::Check(_) => (1, 1),
            Op::Key | Op::Not | Op::Neg | Op::Typeof | Op::Member(_) => (1, 1),
            Op::Walk | Op::AsText => (1, 1),
            Op::UnlessWhiskers { .. } | Op::Fresh(_) | Op::Empty(_) | Op::Jump(_) => (0, 0),
            Op::IfGiven { .. } => (0, 0),
            Op::Unwind(depth) => (self.depth - depth, 0),
            Op::ImportPackage(_) | Op::ImportFile(_) | Op::Fail(_) | Op::Nothing => (0, 0),
        };
        self.depth = self.depth - takes + leaves;
        self.ops.push(op);
        self.spans.push(span);
        self.ops.len() - 1
    }

    fn here(&self) -> u32 {
        self.ops.len() as u32
    }

    /// Makes an earlier step jump to the next one.
    fn land(&mut self, jump: usize) {
        let here = self.here();
        *self.ops[jump].target().expect("it is a jump") = here;
    }

    fn capture(&mut self, capture: Capture) -> u32 {
        let known = self.captures.iter().position(|c| *c == capture);
        known.unwrap_or_else(|| {
            self.captures.push(capture);
            self.captures.len() - 1
        }) as u32
    }

    fn declare(&mut self, name: &Str, ty: Option<Type>) {
        let known = self.scopes.last_mut().and_then(|s| s.names.get_mut(name));
        if let Some(variable) = known {
            variable.declarations += 1;
            return;
        }
        let slot = self.slot();
        self.add_variable(name, slot, false, ty);
    }

    fn add_variable(&mut self, name: &Str, slot: u32, param: bool, ty: Option<Type>) {
        let variable = Variable {
            slot,
            shared: self.inner.contains(name),
            param,
            declared: param,
            peeked: false,
            declarations: 1,
            ty,
        };
        let scope = self.scopes.last_mut().expect("a scope is open");
        scope.names.insert(name.clone(), variable);
    }

    fn note_block(&mut self, block: &ast::Block, inner: bool) {
        self.note_stmts(&block.stmts, inner);
    }

    /// Notes what a pawction inside this one mentions.
    fn note_function(&mut self, def: &FuncDef) {
        for default in def.params.iter().filter_map(|p| p.default.as_ref()) {
            self.note(default, true);
        }
        self.note_block(&def.body, true);
    }

    fn note_stmts(&mut self, stmts: &[Stmt], inner: bool) {
        for stmt in stmts {
            match &stmt.kind {
                StmtKind::Let { value, .. } => self.note(value, inner),
                StmtKind::Throw { value } => self.note(value, inner),
                StmtKind::Assign { target, value, .. } => {
                    if let ExprKind::Ident(name) = &target.kind {
                        self.assigned.insert(name.clone());
                    }
                    self.note(target, inner);
                    self.note(value, inner);
                }
                StmtKind::Return { value: Some(value) } => self.note(value, inner),
                StmtKind::FnDecl { func, .. } => self.note_function(func),
                StmtKind::Loop { cond, body } => {
                    if let Some(cond) = cond {
                        self.note(cond, inner);
                    }
                    self.note_block(body, inner);
                }
                StmtKind::ForIn { iter, body, .. } => {
                    self.note(iter, inner);
                    self.note_block(body, inner);
                }
                StmtKind::Expr(expr) => self.note(expr, inner),
                StmtKind::Return { value: None }
                | StmtKind::Import { .. }
                | StmtKind::Break
                | StmtKind::Continue => {}
            }
        }
    }

    // Loops down the first operand, since chains such as `a + b + c` are nested there.
    fn note(&mut self, mut expr: &Expr, inner: bool) {
        loop {
            expr = match &expr.kind {
                ExprKind::Ident(name) => {
                    if inner {
                        self.inner.insert(name.clone());
                    }
                    return;
                }
                ExprKind::Null | ExprKind::Bool(_) | ExprKind::Number(_) | ExprKind::Str(_) => {
                    return;
                }
                ExprKind::Itself => {
                    self.says_self = true;
                    if inner {
                        self.inner.insert(SELF.into());
                    }
                    return;
                }
                ExprKind::Array(items) | ExprKind::Template(items) => {
                    items.iter().for_each(|item| self.note(item, inner));
                    return;
                }
                ExprKind::Object(entries) => {
                    for (key, value) in entries {
                        self.note(key, inner);
                        self.note(value, inner);
                    }
                    return;
                }
                ExprKind::Unary { operand, .. } => operand,
                ExprKind::Binary { left, right, .. } => {
                    self.note(right, inner);
                    left
                }
                ExprKind::If {
                    cond,
                    then,
                    otherwise,
                } => {
                    self.note(cond, inner);
                    self.note_block(then, inner);
                    match otherwise.as_deref() {
                        Some(Else::If(next)) => next,
                        Some(Else::Block(block)) => return self.note_block(block, inner),
                        None => return,
                    }
                }
                ExprKind::Switch {
                    subject,
                    arms,
                    otherwise,
                } => {
                    for block in arms.iter().map(|arm| &arm.body).chain(otherwise) {
                        self.note_block(block, inner);
                    }
                    for label in arms.iter().flat_map(|arm| &arm.labels) {
                        self.note(label, inner);
                    }
                    subject
                }
                ExprKind::Try { body, handler, .. } => {
                    self.note_block(body, inner);
                    return self.note_block(handler, inner);
                }
                ExprKind::Function(def) => return self.note_function(def),
                ExprKind::Call { callee, args } => {
                    args.iter().for_each(|arg| self.note(arg, inner));
                    callee
                }
                ExprKind::Index { object, index } => {
                    self.note(index, inner);
                    object
                }
                ExprKind::Member { object, .. } => object,
            };
        }
    }
}

impl Compiler<'_> {
    fn call(&mut self) -> &mut FnScope {
        self.calls.last_mut().expect("the file is always there")
    }

    fn at_top_level(&self) -> bool {
        self.calls.len() == 1 && self.calls[0].scopes.is_empty()
    }

    fn emit(&mut self, op: Op, span: Span) -> usize {
        self.call().emit(op, span)
    }

    fn text(&mut self, text: &Str) -> u32 {
        let text = self.words.get(text);
        add(&mut self.call().tables.texts, text)
    }

    fn place(&mut self, place: Place) -> u32 {
        add(&mut self.call().tables.places, place)
    }

    /// Compiles statements. If the value of the last one is `wanted`, it ends up on the stack.
    fn stmts(&mut self, stmts: &[Stmt], wanted: bool) {
        match stmts.split_last() {
            Some((last, others)) => {
                others.iter().for_each(|stmt| self.stmt(stmt, false));
                self.stmt(last, wanted);
            }
            None if wanted => {
                self.emit(Op::Null, Span::new(0, 0));
            }
            None => {}
        }
    }

    fn block(&mut self, block: &ast::Block, wanted: bool) {
        let before = self.call().next;
        self.call().scopes.push(Scope::default());
        self.nearby = None;
        self.scope_body(&block.stmts, before, wanted);
    }

    /// Compiles statements in the scope just opened, and closes it.
    fn scope_body(&mut self, stmts: &[Stmt], next: u32, wanted: bool) {
        self.declare_all(stmts);
        let call = self.call();
        let nowhere = Span::new(0, 0);
        let scope = call.scopes.last().expect("a scope is open");
        let mut own: Vec<_> = scope.names.values().filter(|v| !v.param).collect();
        own.sort_by_key(|v| v.slot);
        let fresh: Vec<u32> = (own.iter().filter(|v| v.shared).map(|v| v.slot))
            .chain(scope.loose)
            .collect();
        let maybe_empty = own.iter().filter(|v| !v.shared).count();
        for slot in fresh {
            call.emit(Op::Fresh(slot), nowhere);
        }
        // Which of these are needed shows only once the statements are compiled.
        let first = call.ops.len();
        for _ in 0..maybe_empty {
            call.emit(Op::Nothing, nowhere);
        }
        self.stmts(stmts, wanted);
        let call = self.call();
        call.next = next;
        let scope = call.scopes.pop().expect("the scope is open");
        let peeked = scope
            .names
            .values()
            .filter(|v| !v.param && !v.shared && v.peeked);
        for (i, variable) in peeked.enumerate() {
            call.ops[first + i] = Op::Empty(variable.slot);
        }
        self.nearby = None;
    }

    fn declare_all(&mut self, stmts: &[Stmt]) {
        for stmt in stmts {
            match &stmt.kind {
                StmtKind::Let { name, ty, .. } => {
                    let name = self.words.get(&name.name);
                    self.call().declare(&name, *ty);
                }
                StmtKind::FnDecl { name, .. } => {
                    let name = self.words.get(&name.name);
                    self.call().declare(&name, None);
                }
                StmtKind::Import { path, .. } => match path.strip_prefix("nya:") {
                    Some(name) => {
                        for name in stdlib::package(name).into_iter().flat_map(Package::names) {
                            let name = self.words.get(&name.into());
                            self.call().declare(&name, None);
                        }
                    }
                    None => {
                        let slot = self.call().slot();
                        let scope = self.call().scopes.last_mut().expect("a scope is open");
                        scope.loose.get_or_insert(slot);
                    }
                },
                _ => {}
            }
        }
    }

    /// The place that a `scratch` in the current scope writes to.
    fn define(&mut self, name: &Str) -> Place {
        let name = self.words.get(name);
        if self.at_top_level() {
            return self.global(name);
        }
        self.nearby = None;
        let scope = self.call().scopes.last_mut().expect("a scope is open");
        let variable = scope.names.get_mut(&name).expect("declare_all saw it");
        variable.declared = true;
        match variable.shared {
            true => Place::Shared(variable.slot),
            false => Place::Local(variable.slot),
        }
    }

    fn global(&mut self, name: Str) -> Place {
        let nearby = self.nearby.get_or_insert_with(|| {
            let scopes = self.calls.iter().flat_map(|call| &call.scopes);
            let names = scopes.flat_map(|scope| &scope.names);
            names
                .filter(|(_, variable)| variable.declared)
                .map(|(name, _)| name.clone())
                .collect()
        });
        Place::Global(Box::new(Global {
            place: self.module.place(&name),
            prelude: stdlib::prelude(&name),
            nearby: nearby.clone(),
            name,
        }))
    }

    fn resolve(&mut self, name: &Str) -> Place {
        self.find(name, false)
    }

    /// Finds the place of a name. If that is `to_change` it, the place knows its type.
    fn find(&mut self, name: &Str, to_change: bool) -> Place {
        let name = self.words.get(name);
        let here = self.calls.len() - 1;
        // The places that may or may not have the name when this runs, the innermost first.
        let mut unsure: Vec<(Place, bool)> = Vec::new();
        let mut found = None;
        'search: for level in (0..=here).rev() {
            for at in (0..self.calls[level].scopes.len()).rev() {
                let scope = &mut self.calls[level].scopes[at];
                if let Some(variable) = scope.names.get_mut(&name) {
                    variable.peeked |= !variable.declared;
                    let (slot, shared, declared) =
                        (variable.slot, variable.shared, variable.declared);
                    let ty = variable.ty.filter(|_| to_change);
                    let place = typed(self.reach(level, slot, shared), &name, ty);
                    if declared {
                        found = Some(place);
                        break 'search;
                    }
                    unsure.push((place, false));
                } else if let Some(slot) = scope.loose {
                    let place = self.reach(level, slot, true);
                    unsure.push((place, true));
                }
            }
            if self.calls[level].itself.as_ref() == Some(&name) {
                found = Some(self.reach_itself(level));
                break;
            }
        }
        let outside = found.unwrap_or_else(|| self.global(name.clone()));
        unsure
            .into_iter()
            .rev()
            .fold(outside, |outside, (place, loose)| match loose {
                true => Place::Loose(Box::new((place, name.clone(), outside))),
                false => Place::Maybe(Box::new((place, outside))),
            })
    }

    /// What the pawction was called through, or else what the one it was written in was.
    fn resolve_self(&mut self) -> Place {
        let slots: Vec<_> = self.calls.iter().map(|call| call.self_slot).collect();
        let mut place = Place::NoSelf;
        for (level, slot) in slots.into_iter().enumerate() {
            if let Some((slot, shared)) = slot {
                place = Place::Maybe(Box::new((self.reach(level, slot, shared), place)));
            }
        }
        place
    }

    /// How the current pawction gets at a slot of the one at `level`.
    fn reach(&mut self, level: usize, slot: u32, shared: bool) -> Place {
        if level + 1 == self.calls.len() {
            return match shared {
                true => Place::Shared(slot),
                false => Place::Local(slot),
            };
        }
        debug_assert!(shared, "an inner pawction mentions it");
        self.pass_down(level + 1, Capture::Shared(slot))
    }

    fn reach_itself(&mut self, level: usize) -> Place {
        if level + 1 == self.calls.len() {
            return Place::Itself;
        }
        self.pass_down(level + 1, Capture::Itself)
    }

    /// Hands something from pawction to pawction, from `level` in to the current one.
    fn pass_down(&mut self, level: usize, first: Capture) -> Place {
        let mut number = self.calls[level].capture(first);
        for call in &mut self.calls[level + 1..] {
            number = call.capture(Capture::Captured(number));
        }
        Place::Captured(number)
    }

    fn function(&mut self, def: &FuncDef, itself: Option<Str>) -> Rc<FnCode> {
        let mut call = FnScope::new(&def.body.stmts, itself);
        for default in def.params.iter().filter_map(|p| p.default.as_ref()) {
            call.note(default, false);
        }
        call.scopes.push(Scope::default());
        let params = def.params.iter().map(|_| call.slot()).count() as u32;
        if call.says_self {
            call.self_slot = Some((call.slot(), call.inner.contains(&SELF.into())));
        }
        let own_slots = call.next;
        call.returns = def.returns.map(|(ty, span)| {
            let what = match &def.name {
                Some(name) => format!("`{name}` should give"),
                None => "this pawction should give".to_string(),
            };
            call.tables.types.push((ty, what));
            (0, span)
        });
        self.calls.push(call);
        // A default sees the parameters before it, and is worked out in each call that needs it.
        for (slot, param) in (0..).zip(&def.params) {
            let name = self.words.get(&param.name.name);
            let own = match self.call().inner.contains(&name) {
                true => Place::Shared(slot),
                false => Place::Local(slot),
            };
            if let Some(default) = &param.default {
                let given = self.emit(Op::IfGiven { slot, to: 0 }, default.span);
                self.expr(default);
                let place = self.place(own.clone());
                self.emit(Op::Define(place), default.span);
                self.call().land(given);
            }
            if param.ty.is_some() {
                let given = self.place(own.clone());
                self.emit(Op::Get(given), param.name.span);
                let checked = self.place(typed(own, &name, param.ty));
                self.emit(Op::Assign(checked), param.name.span);
            }
            self.call().add_variable(&name, slot, true, param.ty);
            self.nearby = None;
        }
        let call = self.call();
        let shared = call.scopes[0].names.values().filter(|v| v.shared);
        let shared_self = call.self_slot.filter(|(_, shared)| *shared);
        let shared_params = (shared.map(|v| v.slot))
            .chain(shared_self.map(|(slot, _)| slot))
            .collect();
        let self_slot = call.self_slot.map(|(slot, _)| slot);
        self.nearby = None;
        self.scope_body(&def.body.stmts, own_slots, true);
        let name = def.name.as_ref().map(|name| self.words.get(name));
        let code = self.finish(name);
        Rc::new(FnCode {
            params,
            required: def.params.iter().filter(|p| p.default.is_none()).count() as u32,
            self_slot,
            shared_params,
            ..code
        })
    }

    /// Ends the current pawction, whose value is on the stack.
    fn finish(&mut self, name: Option<Str>) -> FnCode {
        self.check_result();
        self.emit(Op::Return, Span::new(0, 0));
        let mut call = self.calls.pop().expect("a pawction is being compiled");
        debug_assert_eq!(call.depth, 0);
        // The steps that turned out to do nothing go away, so all the jumps move.
        let mut moved = Vec::with_capacity(call.ops.len() + 1);
        let mut kept = 0;
        for op in &call.ops {
            moved.push(kept);
            kept += u32::from(!matches!(op, Op::Nothing));
        }
        let steps = call.ops.into_iter().zip(call.spans);
        let steps = steps.filter(|(op, _)| !matches!(op, Op::Nothing));
        let (mut ops, spans): (Vec<Op>, Vec<Span>) = steps.unzip();
        for target in ops.iter_mut().filter_map(Op::target) {
            *target = moved[*target as usize];
        }
        for switch in &mut call.tables.switches {
            switch.otherwise = moved[switch.otherwise as usize];
            for target in switch.cases.targets() {
                *target = moved[*target as usize];
            }
        }
        let handlers = call.handlers.into_iter().map(|handler| Handler {
            from: moved[handler.from as usize],
            to: moved[handler.to as usize],
            target: moved[handler.target as usize],
            ..handler
        });
        FnCode {
            name,
            params: 0,
            required: 0,
            self_slot: None,
            shared_params: Box::default(),
            frame: call.frame,
            captures: call.captures.into(),
            ops: ops.into(),
            spans: spans.into(),
            tables: call.tables,
            handlers: handlers.collect(),
            file: self.file.clone(),
        }
    }

    /// Checks the value on the stack before the current pawction gives it.
    fn check_result(&mut self) {
        if let Some((ty, span)) = self.call().returns {
            self.emit(Op::Check(ty), span);
        }
    }

    /// Whether a pawction made by the `scratch` or declaration of this name can take the name to
    /// mean itself. If it held its own variable instead, neither would ever be freed.
    fn stays_itself(&mut self, name: &Str) -> bool {
        if self.at_top_level() || self.call().assigned.contains(name) {
            return false;
        }
        let scope = self.call().scopes.last().expect("a scope is open");
        scope.loose.is_none() && scope.names.get(name).is_some_and(|v| v.declarations == 1)
    }

    fn stmt(&mut self, stmt: &Stmt, wanted: bool) {
        match &stmt.kind {
            StmtKind::Expr(expr) => return self.expr_for(expr, wanted),
            StmtKind::Let { name, ty, value } => self.scratch(name, *ty, value, stmt.span),
            StmtKind::FnDecl { name, func } => {
                let itself = self.stays_itself(&name.name).then(|| name.name.clone());
                let place = self.define(&name.name);
                let function = self.function(func, itself);
                let function = add(&mut self.call().tables.functions, function);
                self.emit(Op::Function(function), stmt.span);
                let place = self.place(place);
                self.emit(Op::Define(place), stmt.span);
            }
            StmtKind::Assign { target, op, value } => match op {
                Some(op) => self.amew_with(target, *op, value, stmt.span),
                None => self.amew(target, value, stmt.span),
            },
            StmtKind::Throw { value } => {
                self.expr(value);
                self.emit(Op::Throw, stmt.span);
            }
            StmtKind::Return { value } => {
                match value {
                    Some(value) => self.expr(value),
                    None => {
                        self.emit(Op::Null, stmt.span);
                    }
                }
                self.check_result();
                self.emit(Op::Return, stmt.span);
            }
            StmtKind::Import { path, span } => self.import(path, *span, stmt.span),
            StmtKind::Break | StmtKind::Continue => {
                self.leave_round(matches!(stmt.kind, StmtKind::Break), stmt.span);
            }
            StmtKind::Loop { cond, body } => {
                let depth = self.call().depth;
                let head = self.call().here();
                let mut exits = Vec::new();
                if let Some(cond) = cond {
                    self.expr(cond);
                    exits.push(self.emit(Op::Unless(0), stmt.span));
                }
                self.rounds(body, stmt.span, head, depth, exits);
            }
            StmtKind::ForIn { var, iter, body } => {
                let depth = self.call().depth;
                self.expr(iter);
                self.emit(Op::Walk, iter.span);
                let head = self.call().here();
                let step = self.emit(Op::Step(0), stmt.span);
                self.with_variable(var, stmt.span, |this| {
                    this.rounds(body, stmt.span, head, depth, vec![step]);
                });
            }
        }
        if wanted {
            self.emit(Op::Null, stmt.span);
        }
    }

    /// The body of a loop, the way back to its head, and its end.
    fn rounds(
        &mut self,
        body: &ast::Block,
        span: Span,
        head: u32,
        depth_after: u32,
        exits: Vec<usize>,
    ) {
        let call = self.call();
        call.loops.push(LoopScope {
            head,
            depth: call.depth,
            depth_after,
            exits,
        });
        self.block(body, false);
        let call = self.call();
        call.emit(Op::Jump(head), span);
        let ended = call.loops.pop().expect("it was just pushed");
        for exit in ended.exits {
            call.land(exit);
        }
        call.depth = depth_after;
    }

    /// `hiss` or `continue`.
    fn leave_round(&mut self, hiss: bool, span: Span) {
        let call = self.call();
        let Some(round) = call.loops.last() else {
            let word = if hiss { "hiss" } else { "continue" };
            let message = format!("`{word}` only works inside a loop");
            return self.fail(Error::runtime(message), span);
        };
        let (head, before) = (round.head, call.depth);
        let depth = if hiss { round.depth_after } else { round.depth };
        if depth != before {
            call.emit(Op::Unwind(depth), span);
        }
        let jump = call.emit(Op::Jump(head), span);
        if hiss {
            let round = call.loops.last_mut().expect("it was there");
            round.exits.push(jump);
        }
        // Nothing gets past the jump, but the steps after it are compiled as if it did.
        call.depth = before;
    }

    fn fail(&mut self, error: Error, span: Span) {
        let error = add(&mut self.call().tables.errors, error);
        self.emit(Op::Fail(error), span);
    }

    fn scratch(&mut self, name: &Ident, ty: Option<Type>, value: &Expr, span: Span) {
        match &value.kind {
            ExprKind::Function(def) if self.stays_itself(&name.name) => {
                let function = self.function(def, Some(name.name.clone()));
                let function = add(&mut self.call().tables.functions, function);
                self.emit(Op::Function(function), value.span);
            }
            _ => self.expr(value),
        }
        let place = self.define(&name.name);
        let place = self.place(typed(place, &name.name, ty));
        let span = if ty.is_some() { name.span } else { span };
        self.emit(Op::Define(place), span);
    }

    /// Compiles changing a variable to itself plus the values `added`. When it holds whiskers they
    /// go at the end of those, and when it holds something else `otherwise` happens.
    fn add_to(
        &mut self,
        place: Place,
        added: Option<Vec<&Expr>>,
        span: Span,
        otherwise: impl FnOnce(&mut Self, u32),
    ) {
        let added = added.filter(|added| {
            // Adding to whiskers gives whiskers, so the type doesn't matter.
            let bare = match &place {
                Place::Typed(typed) => &typed.place,
                place => place,
            };
            let calls = match bare {
                Place::Local(_) => true,
                // A call could change these before the addition gets there.
                Place::Shared(_) | Place::Captured(_) | Place::Global(_) => false,
                _ => return false,
            };
            added.iter().all(|part| is_plain(part, calls))
        });
        let place = self.place(place);
        let Some(added) = added else {
            return otherwise(self, place);
        };
        let other = self.emit(Op::UnlessWhiskers { place, to: 0 }, span);
        let count = added.len() as u32;
        for part in added {
            self.expr(part);
            self.emit(Op::AsText, part.span);
        }
        self.emit(Op::Append { place, count }, span);
        let done = self.emit(Op::Jump(0), span);
        self.call().land(other);
        otherwise(self, place);
        self.call().land(done);
    }

    fn amew(&mut self, target: &Expr, value: &Expr, span: Span) {
        match &target.kind {
            ExprKind::Ident(name) => {
                let place = self.find(name, true);
                self.add_to(place, added_to(name, value), span, |this, place| {
                    this.expr(value);
                    this.emit(Op::Assign(place), target.span);
                });
            }
            ExprKind::Index { object, index } => {
                self.expr(value);
                self.expr(object);
                self.expr(index);
                self.emit(Op::AssignIndex, target.span);
            }
            ExprKind::Member { object, name } => {
                self.expr(value);
                self.expr(object);
                let name = self.text(&name.name);
                self.emit(Op::AssignMember(name), target.span);
            }
            _ => self.fail(
                Error::syntax("this can't be assigned to", target.span),
                span,
            ),
        }
    }

    /// `amew x += 1;`. What `x` looks into is worked out once, and before the value is.
    fn amew_with(&mut self, target: &Expr, op: BinaryOp, value: &Expr, span: Span) {
        match &target.kind {
            ExprKind::Ident(name) => {
                let place = self.find(name, true);
                let added = (op == BinaryOp::Add).then(|| vec![value]);
                let now = match self.resolve(name) {
                    Place::Local(slot) => Some(Op::Local(slot)),
                    _ => None,
                };
                self.add_to(place, added, span, |this, place| {
                    this.emit(now.unwrap_or(Op::Get(place)), target.span);
                    this.expr(value);
                    this.emit(Op::Binary(op), span);
                    this.emit(Op::Assign(place), target.span);
                });
            }
            ExprKind::Index { object, index } => {
                self.expr(object);
                self.expr(index);
                self.emit(Op::PeekIndex, target.span);
                self.expr(value);
                self.emit(Op::UpdateIndex(op), span);
            }
            ExprKind::Member { object, name } => {
                self.expr(object);
                let name = self.text(&name.name);
                self.emit(Op::PeekMember(name), target.span);
                self.expr(value);
                self.emit(Op::UpdateMember(name, op), span);
            }
            _ => self.fail(
                Error::syntax("this can't be assigned to", target.span),
                span,
            ),
        }
    }

    fn import(&mut self, path: &str, path_span: Span, span: Span) {
        if let Some(name) = path.strip_prefix("nya:") {
            let Some(package) = stdlib::package(name) else {
                let known: Vec<_> = stdlib::PACKAGES
                    .iter()
                    .map(|p| format!("`{}`", p.name))
                    .collect();
                let error = Error::import(format!(
                    "there is no built-in pawckage called `nya:{name}`; the ones I know are {}",
                    known.join(", ")
                ));
                return self.fail(error.at(path_span), span);
            };
            let places = package.names().map(|name| self.define(&name.into()));
            let import = (package, places.collect());
            let import = add(&mut self.call().tables.packages, import);
            self.emit(Op::ImportPackage(import), span);
            return;
        }
        let (declared, loose) = if self.at_top_level() {
            (Box::default(), None)
        } else {
            let scope = self.call().scopes.last().expect("a scope is open");
            let declared = scope.names.iter().map(|(name, variable)| {
                let place = match variable.shared {
                    true => Place::Shared(variable.slot),
                    false => Place::Local(variable.slot),
                };
                (name.clone(), place)
            });
            (declared.collect(), scope.loose.map(Place::Shared))
        };
        let import = ImportFile {
            path: path.to_string(),
            declared,
            loose,
        };
        let import = add(&mut self.call().tables.files, import);
        self.emit(Op::ImportFile(import), span);
    }

    fn expr_for(&mut self, expr: &Expr, wanted: bool) {
        match &expr.kind {
            ExprKind::If { .. } => self.purrhaps(expr, wanted),
            ExprKind::Switch { .. } => self.sniff(expr, wanted),
            ExprKind::Try { .. } => self.curious(expr, wanted),
            _ => {
                self.expr(expr);
                if !wanted {
                    self.emit(Op::Pop, expr.span);
                }
            }
        }
    }

    // `a + b + c` and `a[0](1)'s b` are nested on the left, as deep as they are long, so this
    // walks down to the first operand and goes outward from there.
    fn expr(&mut self, expr: &Expr) {
        let mut links = Vec::new();
        let mut first = expr;
        while let ExprKind::Binary { left: next, .. }
        | ExprKind::Call { callee: next, .. }
        | ExprKind::Index { object: next, .. }
        | ExprKind::Member { object: next, .. } = &first.kind
        {
            links.push(first);
            first = next;
        }
        self.operand(first);
        let mut links = links.into_iter().rev().peekable();
        let mut method = false;
        while let Some(link) = links.next() {
            let called = matches!(links.peek().map(|l| &l.kind), Some(ExprKind::Call { .. }));
            match &link.kind {
                ExprKind::Binary { op, right, .. } => {
                    let skip = match op {
                        BinaryOp::And => Some(self.emit(Op::UnlessKeep(0), link.span)),
                        BinaryOp::Or => Some(self.emit(Op::IfKeep(0), link.span)),
                        _ => None,
                    };
                    self.expr(right);
                    match skip {
                        Some(skip) => self.call().land(skip),
                        None => {
                            self.emit(Op::Binary(*op), link.span);
                        }
                    }
                }
                ExprKind::Call { args, .. } => {
                    args.iter().for_each(|arg| self.expr(arg));
                    let count = args.len() as u32;
                    let call = match method {
                        true => Op::CallMethod(count),
                        false => Op::Call(count),
                    };
                    self.emit(call, link.span);
                }
                ExprKind::Index { index, .. } => {
                    self.expr(index);
                    let op = if called { Op::MethodIndex } else { Op::Index };
                    self.emit(op, link.span);
                }
                ExprKind::Member { name, .. } => {
                    let name = self.text(&name.name);
                    let op = match called {
                        true => Op::Method(name),
                        false => Op::Member(name),
                    };
                    self.emit(op, link.span);
                }
                _ => unreachable!("only these are links"),
            }
            method = matches!(link.kind, ExprKind::Index { .. } | ExprKind::Member { .. });
        }
    }

    fn operand(&mut self, expr: &Expr) {
        let op = match &expr.kind {
            ExprKind::Null => Op::Null,
            ExprKind::Bool(b) => Op::Bool(*b),
            ExprKind::Number(n) => Op::Number(*n),
            ExprKind::Str(s) => Op::Text(self.text(s)),
            ExprKind::Ident(name) => match self.resolve(name) {
                Place::Local(slot) => Op::Local(slot),
                place => Op::Get(self.place(place)),
            },
            ExprKind::Itself => {
                let place = self.resolve_self();
                Op::Get(self.place(place))
            }
            ExprKind::Template(parts) => {
                // What a part looks like is settled before a later one can change it.
                let last_change = parts.iter().rposition(|part| !is_plain(part, false));
                for (i, part) in parts.iter().enumerate() {
                    self.expr(part);
                    if last_change.is_some_and(|last| i < last) {
                        self.emit(Op::AsText, part.span);
                    }
                }
                Op::Join(parts.len() as u32)
            }
            ExprKind::Array(items) => {
                items.iter().for_each(|item| self.expr(item));
                Op::Array(items.len() as u32)
            }
            ExprKind::Object(entries) => {
                for (key, value) in entries {
                    self.expr(key);
                    self.emit(Op::Key, key.span);
                    self.expr(value);
                }
                Op::Object(entries.len() as u32)
            }
            ExprKind::Unary { op, operand } => {
                self.expr(operand);
                match op {
                    UnaryOp::Not => Op::Not,
                    UnaryOp::Neg => Op::Neg,
                    UnaryOp::Typeof => Op::Typeof,
                }
            }
            ExprKind::If { .. } => return self.purrhaps(expr, true),
            ExprKind::Switch { .. } => return self.sniff(expr, true),
            ExprKind::Try { .. } => return self.curious(expr, true),
            ExprKind::Function(def) => {
                let function = self.function(def, None);
                Op::Function(add(&mut self.call().tables.functions, function))
            }
            ExprKind::Binary { .. }
            | ExprKind::Call { .. }
            | ExprKind::Index { .. }
            | ExprKind::Member { .. } => unreachable!("`expr` takes these apart"),
        };
        self.emit(op, expr.span);
    }

    fn curious(&mut self, expr: &Expr, wanted: bool) {
        let ExprKind::Try {
            body,
            binding,
            handler,
        } = &expr.kind
        else {
            unreachable!("the callers check")
        };
        let depth = self.call().depth;
        let from = self.call().here();
        self.block(body, wanted);
        let end = self.emit(Op::Jump(0), expr.span);
        let target = self.call().here();
        self.call().handlers.push(Handler {
            from,
            to: end as u32,
            target,
            depth,
        });
        // An error puts what `caught` sees on the stack.
        self.call().depth = depth + 1;
        match binding {
            Some(name) => self.with_variable(name, name.span, |this| this.block(handler, wanted)),
            None => {
                self.emit(Op::Pop, expr.span);
                self.block(handler, wanted);
            }
        }
        self.call().land(end);
    }

    /// Opens a scope with one variable, which takes the value on the stack.
    fn with_variable(&mut self, name: &Ident, span: Span, body: impl FnOnce(&mut Self)) {
        let before = self.call().next;
        self.call().scopes.push(Scope::default());
        let name = self.words.get(&name.name);
        self.call().declare(&name, None);
        match self.define(&name) {
            Place::Shared(slot) => self.emit(Op::DefineEach(slot), span),
            place => {
                let place = self.place(place);
                self.emit(Op::Define(place), span)
            }
        };
        body(self);
        self.call().scopes.pop();
        self.call().next = before;
        self.nearby = None;
    }

    fn sniff(&mut self, expr: &Expr, wanted: bool) {
        let ExprKind::Switch {
            subject,
            arms,
            otherwise,
        } = &expr.kind
        else {
            unreachable!("the callers check")
        };
        self.expr(subject);
        let is_name = |label: &Expr| matches!(label.kind, ExprKind::Ident(_));
        if arms.iter().flat_map(|arm| &arm.labels).any(is_name) {
            return self.sniff_names(expr.span, arms, otherwise.as_ref(), wanted);
        }
        let at = add(&mut self.call().tables.switches, Switch::default());
        self.emit(Op::Switch(at), expr.span);
        let depth = self.call().depth;
        let mut switch = Switch::default();
        let mut ends = Vec::new();
        for arm in arms {
            let here = self.call().here();
            let cases = &mut switch.cases;
            for label in &arm.labels {
                match &label.kind {
                    ExprKind::Str(s) => {
                        cases.text.insert(self.words.get(s), here);
                    }
                    ExprKind::Number(n) => {
                        cases.numbers.insert(Cases::number_key(*n), here);
                    }
                    ExprKind::Bool(true) => cases.yes = Some(here),
                    ExprKind::Bool(false) => cases.no = Some(here),
                    _ => cases.null = Some(here),
                }
            }
            self.block(&arm.body, wanted);
            ends.push(self.emit(Op::Jump(0), expr.span));
            self.call().depth = depth;
        }
        switch.otherwise = self.call().here();
        self.otherwise(otherwise.as_ref(), wanted, expr.span);
        let call = self.call();
        call.tables.switches[at as usize] = switch;
        for end in ends {
            call.land(end);
        }
    }

    /// A `sniff` with names among its labels compares with one after the other.
    fn sniff_names(
        &mut self,
        span: Span,
        arms: &[ast::SwitchArm],
        otherwise: Option<&ast::Block>,
        wanted: bool,
    ) {
        let mut jumps = Vec::with_capacity(arms.len());
        for arm in arms {
            let labels = arm.labels.iter().map(|label| {
                self.expr(label);
                self.emit(Op::IfSame(0), label.span)
            });
            jumps.push(labels.collect::<Vec<_>>());
        }
        self.emit(Op::Pop, span);
        let depth = self.call().depth;
        self.otherwise(otherwise, wanted, span);
        let mut ends = vec![self.emit(Op::Jump(0), span)];
        for (arm, jumps) in arms.iter().zip(jumps) {
            let call = self.call();
            jumps.into_iter().for_each(|jump| call.land(jump));
            call.depth = depth;
            self.block(&arm.body, wanted);
            ends.push(self.emit(Op::Jump(0), span));
        }
        let call = self.call();
        ends.into_iter().for_each(|end| call.land(end));
    }

    fn purrhaps(&mut self, mut expr: &Expr, wanted: bool) {
        let depth = self.call().depth;
        let mut ends = Vec::new();
        let mut last = None;
        while let ExprKind::If {
            cond,
            then,
            otherwise,
        } = &expr.kind
        {
            self.expr(cond);
            let next = self.emit(Op::Unless(0), expr.span);
            self.block(then, wanted);
            ends.push(self.emit(Op::Jump(0), expr.span));
            self.call().land(next);
            self.call().depth = depth;
            match otherwise.as_deref() {
                Some(Else::If(next)) => expr = next,
                Some(Else::Block(block)) => {
                    last = Some(block);
                    break;
                }
                None => break,
            }
        }
        self.otherwise(last, wanted, expr.span);
        for end in ends {
            self.call().land(end);
        }
    }

    /// What happens when no arm of a `purrhaps` or `sniff` was right.
    fn otherwise(&mut self, block: Option<&ast::Block>, wanted: bool, span: Span) {
        match block {
            Some(block) => self.block(block, wanted),
            None if wanted => {
                self.emit(Op::Null, span);
            }
            None => {}
        }
    }
}

/// Puts something in a table. Returns its place there.
fn add<T>(table: &mut Vec<T>, item: T) -> u32 {
    table.push(item);
    table.len() as u32 - 1
}

/// For `x + a + b`, the `a` and `b`.
fn added_to<'a>(name: &Str, mut value: &'a Expr) -> Option<Vec<&'a Expr>> {
    let mut added = Vec::new();
    while let ExprKind::Binary {
        op: BinaryOp::Add,
        left,
        right,
    } = &value.kind
    {
        added.push(&**right);
        value = left;
    }
    added.reverse();
    let same = matches!(&value.kind, ExprKind::Ident(first) if first == name);
    (same && !added.is_empty()).then_some(added)
}

/// Whether evaluating this can't `amew` anything, other than through a call.
fn is_plain(mut expr: &Expr, calls: bool) -> bool {
    loop {
        expr = match &expr.kind {
            ExprKind::Null
            | ExprKind::Bool(_)
            | ExprKind::Number(_)
            | ExprKind::Str(_)
            | ExprKind::Itself
            | ExprKind::Ident(_) => return true,
            ExprKind::Template(parts) => return parts.iter().all(|part| is_plain(part, calls)),
            ExprKind::Unary { operand, .. } => operand,
            ExprKind::Binary { left, right, .. } if is_plain(right, calls) => left,
            ExprKind::Index { object, index } if is_plain(index, calls) => object,
            ExprKind::Member { object, .. } => object,
            ExprKind::Call { callee, args } if calls && args.iter().all(|a| is_plain(a, calls)) => {
                callee
            }
            _ => return false,
        }
    }
}
