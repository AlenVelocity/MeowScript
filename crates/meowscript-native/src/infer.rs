//! Works out what every spot in a program can hold, by going over it until nothing new turns up.

use crate::hir::*;
use crate::ranges::{self, Fact};
use crate::types::*;
use crate::{Refusal, builtins};
use meowscript::ast::{BinaryOp, UnaryOp};
use meowscript::span::Span;
use std::collections::{HashMap, HashSet};

/// What becomes of the value of an expression.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Want {
    Value,
    /// Only whether it's truthy matters.
    Truth,
    Nothing,
}

pub struct Inferred {
    pub types: Types,
    pub vars: Vec<NodeId>,
    /// The type of each pawction.
    pub funs: Vec<FunId>,
    /// What a pawction whose result is checked gives, before and after that.
    pub results: HashMap<FnId, (NodeId, NodeId)>,
    /// What each expression and statement gives, by its id.
    pub exprs: Vec<Option<NodeId>>,
    /// The pawctions that something can call.
    pub reached: Vec<FnId>,
    /// Additions of whole numbers that have to be checked while the program runs.
    pub checked: HashSet<usize>,
    pub any: NodeId,
}

pub struct Infer<'a> {
    pub program: &'a Program,
    pub types: Types,
    vars: Vec<NodeId>,
    funs: Vec<FunId>,
    results: HashMap<FnId, (NodeId, NodeId)>,
    own: Vec<Option<NodeId>>,
    exprs: Vec<Option<NodeId>>,
    arrs: HashMap<usize, ArrId>,
    objs: HashMap<usize, ObjId>,
    reached: Vec<FnId>,
    is_reached: HashSet<FnId>,
    pub facts: Option<Vec<Fact>>,
    /// The node of everything that is only known when the program runs.
    pub any: NodeId,
    /// The pawction being gone over.
    func: FnId,
    pub refusal: Option<Refusal>,
}

pub fn infer(program: &Program) -> Result<Inferred, Refusal> {
    let mut types = Types::default();
    let vars: Vec<NodeId> = program.vars.iter().map(|_| types.node()).collect();
    let mut funs = Vec::new();
    let mut results = HashMap::new();
    for (var, node) in program.vars.iter().zip(&vars) {
        var.ty.into_iter().for_each(|ty| types.restrict(*node, ty));
    }
    for (id, func) in program.fns.iter().enumerate() {
        let params = func.params.iter().map(|param| vars[param.var]).collect();
        let itself = match func.itself {
            Some(var) => vars[var],
            None => types.node(),
        };
        types.add(itself, NULL);
        let ret = types.node();
        let fun = types.new_fun(params, ret, itself);
        types.add_fn(fun, id);
        funs.push(fun);
        if let Some((ty, _)) = func.returns {
            let (given, checked) = (types.node(), types.node());
            types.restrict(checked, ty);
            results.insert(id, (given, checked));
        }
    }
    let any = types.node();
    types.add(any, ANY);
    let mut infer = Infer {
        program,
        types,
        vars,
        funs,
        results,
        own: vec![None; program.ids],
        exprs: vec![None; program.ids],
        arrs: HashMap::new(),
        objs: HashMap::new(),
        reached: Vec::new(),
        is_reached: HashSet::new(),
        facts: None,
        any,
        func: 0,
        refusal: None,
    };
    infer.reach(program.files[0].main);
    let checked = loop {
        infer.settle();
        if let Some(refusal) = infer.refusal.take() {
            return Err(refusal);
        }
        // Nothing changes any more, so one more time to see where the whole numbers come from.
        infer.facts = Some(Vec::new());
        infer.types.flows = Some(Vec::new());
        infer.pass();
        let facts = infer.facts.take().expect("it was just put there");
        let flows = infer.types.flows.take().expect("it was just put there");
        let judged = ranges::judge(&infer.types, facts, flows);
        if judged.too_big.is_empty() {
            infer.types.reach = judged.most;
            break judged.checked;
        }
        for node in judged.too_big {
            infer.types.add(node, NUM);
        }
    };
    Ok(Inferred {
        types: infer.types,
        vars: infer.vars,
        funs: infer.funs,
        results: infer.results,
        exprs: infer.exprs,
        reached: infer.reached,
        checked,
        any,
    })
}

impl Infer<'_> {
    fn settle(&mut self) {
        loop {
            self.types.changed = false;
            self.pass();
            if !self.types.changed {
                self.types.settle_objects();
            }
            if !self.types.changed {
                return;
            }
        }
    }

    fn pass(&mut self) {
        let typed = self.program.vars.iter().zip(&self.vars);
        let typed = typed.filter_map(|(var, node)| Some((var.ty?, *node)));
        let results = self.results.iter();
        let results = results.map(|(func, (_, checked))| {
            let (ty, _) = self.program.fns[*func].returns.expect("it is checked");
            (ty, *checked)
        });
        let whole = typed
            .chain(results)
            .filter_map(|(ty, node)| Some(Fact::AtMost(node, ty.kind.most()?)));
        if let Some(facts) = &mut self.facts {
            facts.extend(whole);
        }
        let mut next = 0;
        while let Some(&func) = self.reached.get(next) {
            self.function(func);
            next += 1;
        }
    }

    fn reach(&mut self, func: FnId) {
        if self.is_reached.insert(func) {
            self.reached.push(func);
            self.types.changed = true;
        }
    }

    pub fn refuse(&mut self, message: String, at: At) {
        let file = &self.program.files[at.file];
        let span = Span::new(at.start, at.end);
        self.refusal
            .get_or_insert_with(|| Refusal::new(message, &file.name, &file.source, span));
    }

    fn function(&mut self, id: FnId) {
        self.func = id;
        let func = &self.program.fns[id];
        for param in &func.params {
            if let Some(default) = &param.default {
                self.into(default, self.vars[param.var]);
            }
            if let Some((checked, _)) = param.checked {
                self.types.flow(self.vars[param.var], self.vars[checked]);
            }
        }
        self.block(&func.body, self.result());
        if let Some(&(given, checked)) = self.results.get(&id) {
            self.types.flow(given, checked);
            if self.types.is_used(self.funs[id]) {
                self.types.flow(checked, self.types.ret(self.funs[id]));
            }
        }
    }

    /// Where the value of the current pawction goes, if anything looks at it.
    fn result(&self) -> Option<NodeId> {
        let fun = self.funs[self.func];
        match self.results.get(&self.func) {
            Some((given, _)) => Some(*given),
            None => self.types.is_used(fun).then(|| self.types.ret(fun)),
        }
    }

    /// Goes over a block, whose value goes to a node if it's wanted.
    fn block(&mut self, block: &Block, to: Option<NodeId>) {
        let Some((last, others)) = block.stmts.split_last() else {
            to.into_iter().for_each(|to| self.types.add(to, NULL));
            return;
        };
        others.iter().for_each(|stmt| self.stmt(stmt));
        match (&last.kind, to) {
            (StmtKind::Expr(expr), Some(to)) => self.into(expr, to),
            _ => {
                self.stmt(last);
                if let Some(to) = to
                    && !last.never_ends()
                {
                    self.types.add(to, NULL);
                }
            }
        }
    }

    fn stmt(&mut self, stmt: &Stmt) {
        match &stmt.kind {
            StmtKind::Set { var, value, .. } => {
                let about = &self.program.vars[*var];
                if about.ty.is_some() && about.pawction().is_none() {
                    let value = self.expr(value, Want::Value);
                    self.types.flow(value, self.vars[*var]);
                } else if about.pawction().is_none() {
                    self.into(value, self.vars[*var]);
                }
            }
            StmtKind::SetIndex {
                object,
                index,
                op,
                value,
                ..
            } => {
                let object = self.expr(object, Want::Value);
                self.expr(index, Want::Value);
                let bits = self.types.bits(object);
                let place = if self.types.is_any(object) {
                    Some(self.any)
                } else if bits & ARR != 0 {
                    self.types.arr_of(object).map(|arr| self.types.item(arr))
                } else if bits & OBJ != 0 {
                    let obj = self.types.obj_of(object).expect("it has the bit");
                    self.types.make_dict(obj);
                    Some(self.types.value(obj))
                } else {
                    None
                };
                self.types.change_items(object);
                self.set_place(stmt.id, place, *op, value);
            }
            StmtKind::SetMember {
                object,
                name,
                op,
                value,
                ..
            } => {
                let object = self.expr(object, Want::Value);
                let place = if self.types.is_any(object) {
                    Some(self.any)
                } else {
                    let obj = self.types.obj_of(object);
                    obj.map(|obj| {
                        self.types.store_field(obj, *name);
                        self.types.field(obj, *name)
                    })
                };
                self.set_place(stmt.id, place, *op, value);
            }
            StmtKind::Return(value) => match (value, self.result()) {
                (Some(value), Some(result)) => self.into(value, result),
                (Some(value), None) => {
                    self.expr(value, Want::Nothing);
                }
                (None, Some(result)) => self.types.add(result, NULL),
                (None, None) => {}
            },
            StmtKind::Loop { cond, body } => {
                if let Some(cond) = cond {
                    self.expr(cond, Want::Truth);
                }
                self.block(body, None);
            }
            StmtKind::ForIn {
                var, iter, body, ..
            } => {
                let over = self.expr(iter, Want::Value);
                let var = self.vars[*var];
                let bits = self.types.bits(over);
                if self.types.is_any(over) {
                    self.types.add(var, ANY);
                } else if bits & NUMBERS != 0 {
                    self.types.add(var, INT);
                    match bits & NUM {
                        0 => self.fact(Fact::Below(over, var)),
                        _ => self.fact(Fact::Counter(var)),
                    }
                } else if bits & WHISKERS != 0 {
                    self.types.add(var, LETTER);
                } else if let Some(arr) = self.types.arr_of(over) {
                    self.types.flow(self.types.item(arr), var);
                } else if let Some(obj) = self.types.obj_of(over) {
                    self.types.make_dict(obj);
                    self.types.add(var, STR);
                }
                self.block(body, None);
            }
            StmtKind::Throw(value) => self.into(value, self.any),
            StmtKind::Expr(expr) => {
                self.expr(expr, Want::Nothing);
            }
            StmtKind::Run(file) => self.reach(self.program.files[*file].main),
            StmtKind::Break | StmtKind::Continue => {}
        }
    }

    fn set_place(&mut self, id: usize, place: Option<NodeId>, op: Option<BinaryOp>, value: &Expr) {
        let Some(place) = place else {
            self.expr(value, Want::Value);
            return;
        };
        let Some(op) = op else {
            return self.into(value, place);
        };
        let by = self.expr(value, Want::Value);
        let result = self.own(id);
        self.operate(op, place, by, result, (None, literal(value)), id);
        self.types.flow(result, place);
        self.exprs[id] = Some(result);
    }

    /// Notes that two values, or the items of one, are compared.
    pub fn compare(&mut self, a: NodeId, b: NodeId) {
        self.types.use_whole(a);
        self.types.use_whole(b);
        if self.types.is_any(a) || self.types.is_any(b) {
            self.types.flow(a, self.any);
            self.types.flow(b, self.any);
        }
    }

    pub fn fact(&mut self, fact: Fact) {
        if let Some(facts) = &mut self.facts {
            facts.push(fact);
        }
    }

    pub fn own(&mut self, id: usize) -> NodeId {
        match self.own[id] {
            Some(node) => node,
            None => *self.own[id].insert(self.types.node()),
        }
    }

    pub fn own_arr(&mut self, id: usize) -> ArrId {
        match self.arrs.get(&id) {
            Some(&arr) => arr,
            None => {
                let arr = self.types.new_arr();
                self.arrs.insert(id, arr);
                arr
            }
        }
    }

    /// Goes over an expression whose value goes to a node. Each branch of a `purrhaps` goes there
    /// by itself, so that they need nothing else in common.
    pub fn into(&mut self, expr: &Expr, to: NodeId) {
        match &expr.kind {
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                self.branches(expr, Some(to));
            }
            _ => {
                let from = self.expr(expr, Want::Value);
                self.types.flow(from, to);
            }
        }
    }

    fn branches(&mut self, expr: &Expr, to: Option<NodeId>) {
        match &expr.kind {
            ExprKind::If {
                cond,
                then,
                otherwise,
            } => {
                self.expr(cond, Want::Truth);
                self.block(then, to);
                match (otherwise, to) {
                    (Some(otherwise), _) => self.block(otherwise, to),
                    (None, Some(to)) => self.types.add(to, NULL),
                    (None, None) => {}
                }
            }
            ExprKind::Switch {
                subject,
                arms,
                otherwise,
            } => {
                self.expr(subject, Want::Value);
                for (labels, body) in arms {
                    for label in labels {
                        self.expr(label, Want::Value);
                    }
                    self.block(body, to);
                }
                match (otherwise, to) {
                    (Some(otherwise), _) => self.block(otherwise, to),
                    (None, Some(to)) => self.types.add(to, NULL),
                    (None, None) => {}
                }
            }
            ExprKind::Try { body, var, handler } => {
                self.block(body, to);
                if let Some(var) = var {
                    self.types.flow(self.any, self.vars[*var]);
                    self.types.add(self.vars[*var], ANY);
                }
                self.block(handler, to);
            }
            _ => unreachable!("the callers check"),
        }
    }

    pub fn expr(&mut self, expr: &Expr, want: Want) -> NodeId {
        let node = self.expr_node(expr, want);
        self.exprs[expr.id] = Some(node);
        node
    }

    fn whole(&mut self, node: NodeId, value: f64) {
        self.types.add(node, INT);
        self.fact(Fact::AtMost(node, value.abs()));
    }

    fn pawction_value(&mut self, func: FnId, id: usize) -> NodeId {
        self.reach(func);
        let own = self.own(id);
        self.types.add_fun(own, self.funs[func]);
        own
    }

    fn expr_node(&mut self, expr: &Expr, want: Want) -> NodeId {
        let own = self.own(expr.id);
        match &expr.kind {
            ExprKind::Null => self.types.add(own, NULL),
            ExprKind::Bool(_) | ExprKind::Given(_) => self.types.add(own, BOOL),
            ExprKind::Number(n) => match is_whole(*n) {
                true => self.whole(own, *n),
                false => self.types.add(own, NUM),
            },
            ExprKind::Text(text) => {
                let one = self.program.texts.all[*text].chars().nth(1).is_none();
                self.types.add(own, if one { LETTER } else { STR });
            }
            ExprKind::Template(parts) => {
                for part in parts {
                    let part = self.expr(part, Want::Value);
                    self.types.use_whole(part);
                }
                self.types.add(own, STR);
            }
            ExprKind::Var(var) => match self.program.vars[*var].pawction() {
                Some(func) => return self.pawction_value(func, expr.id),
                None => return self.vars[*var],
            },
            ExprKind::Pawction(func) => return self.pawction_value(*func, expr.id),
            ExprKind::Builtin(_) => unreachable!("only a call has one"),
            ExprKind::Unknown(_) => {}
            ExprKind::Itself(chain) => {
                for var in chain {
                    self.types.flow_part(self.vars[*var], own, !NULL);
                }
            }
            ExprKind::Array(items) => {
                let arr = self.own_arr(expr.id);
                for item in items {
                    self.into(item, self.types.item(arr));
                }
                self.types.add_arr(own, arr);
            }
            ExprKind::Object(entries) => {
                let obj = match self.objs.get(&expr.id) {
                    Some(&obj) => obj,
                    None => {
                        let obj = self.types.new_obj();
                        self.objs.insert(expr.id, obj);
                        obj
                    }
                };
                let mut shape = Shape::new();
                for (key, value) in entries {
                    let place = match key {
                        Key::Text(name) => {
                            if !shape.contains(name) {
                                shape.push(*name);
                            }
                            self.types.field(obj, *name)
                        }
                        Key::Expr(key) => {
                            self.expr(key, Want::Value);
                            self.types.make_dict(obj);
                            self.types.value(obj)
                        }
                    };
                    self.into(value, place);
                }
                self.types.add_shape(obj, shape);
                self.types.add_obj(own, obj);
            }
            ExprKind::Unary(op, operand) => match op {
                UnaryOp::Not => {
                    self.expr(operand, Want::Truth);
                    self.types.add(own, BOOL);
                }
                UnaryOp::Typeof => {
                    self.expr(operand, Want::Value);
                    self.types.add(own, STR);
                }
                UnaryOp::Neg => {
                    let node = self.expr(operand, Want::Value);
                    let bits = self.types.bits(node);
                    if bits & !NULL == INT {
                        self.types.add(own, INT);
                        self.fact(Fact::Same(node, own));
                    } else if bits & (INT | NUM | ANY) != 0 {
                        self.types.add(own, NUM);
                    }
                }
            },
            ExprKind::Binary(op @ (BinaryOp::And | BinaryOp::Or), left, right) => {
                if want == Want::Truth {
                    self.expr(left, want);
                    self.expr(right, want);
                    self.types.add(own, BOOL);
                    return own;
                }
                let first = self.expr(left, Want::Value);
                match op {
                    BinaryOp::And => {
                        let mut bits = self.types.bits(first) & (NULL | BOOL);
                        if self.types.is_any(first) {
                            bits = NULL | BOOL;
                        }
                        self.types.add(own, bits);
                    }
                    _ => self.types.flow_part(first, own, !NULL),
                }
                match want {
                    Want::Nothing => {
                        self.expr(right, want);
                    }
                    _ => self.into(right, own),
                }
            }
            ExprKind::Binary(op, left, right) => {
                let l = self.expr(left, Want::Value);
                let r = self.expr(right, Want::Value);
                self.operate(*op, l, r, own, (literal(left), literal(right)), expr.id);
            }
            ExprKind::If { .. } | ExprKind::Switch { .. } | ExprKind::Try { .. } => {
                self.branches(expr, (want != Want::Nothing).then_some(own));
            }
            ExprKind::Call { callee, args } => return self.call(expr, callee, args, want),
            ExprKind::Index(object, index) => {
                let object = self.expr(object, Want::Value);
                self.expr(index, Want::Value);
                return self.index(object, own);
            }
            ExprKind::Member(object, name) => {
                let object = self.expr(object, Want::Value);
                return self.member(object, *name, own);
            }
        }
        own
    }

    fn index(&mut self, object: NodeId, own: NodeId) -> NodeId {
        let bits = self.types.bits(object);
        if self.types.is_any(object) {
            self.types.add(own, ANY);
        } else if bits & ARR != 0 {
            let arr = self.types.arr_of(object).expect("it has the bit");
            return self.types.item(arr);
        } else if bits & WHISKERS != 0 {
            self.types.add(own, LETTER);
        } else if bits & OBJ != 0 {
            let obj = self.types.obj_of(object).expect("it has the bit");
            self.types.make_dict(obj);
            self.types.flow(self.types.value(obj), own);
            self.types.add(own, NULL);
        }
        own
    }

    fn member(&mut self, object: NodeId, name: Text, own: NodeId) -> NodeId {
        if self.types.is_any(object) {
            self.types.add(own, ANY);
        } else if let Some(obj) = self.types.obj_of(object) {
            if !self.types.is_dict(obj) {
                return self.types.field(obj, name);
            }
            self.types.flow(self.types.value(obj), own);
            self.types.add(own, NULL);
        }
        own
    }

    fn call(&mut self, expr: &Expr, callee: &Expr, args: &[Expr], want: Want) -> NodeId {
        if let ExprKind::Builtin(name) = callee.kind {
            return builtins::infer(self, name, args, expr);
        }
        if let Some(func) = self.program.pawction(callee) {
            self.reach(func);
            let params = &self.program.fns[func].params;
            for (i, arg) in args.iter().enumerate() {
                match params.get(i) {
                    Some(param) => self.into(arg, self.vars[param.var]),
                    None => {
                        self.expr(arg, Want::Value);
                    }
                }
            }
            let fun = self.funs[func];
            if want != Want::Nothing {
                self.types.use_result(fun);
            }
            return self.types.ret(fun);
        }
        let own = self.own(expr.id);
        let (through, method) = match &callee.kind {
            ExprKind::Member(object, name) => {
                let object = self.expr(object, Want::Value);
                let place = self.own(callee.id);
                (Some(object), self.member(object, *name, place))
            }
            ExprKind::Index(object, index) => {
                let object = self.expr(object, Want::Value);
                self.expr(index, Want::Value);
                let place = self.own(callee.id);
                (Some(object), self.index(object, place))
            }
            _ => (None, self.expr(callee, Want::Value)),
        };
        self.exprs[callee.id] = Some(method);
        if self.types.is_any(method) {
            for arg in args {
                self.into(arg, self.any);
            }
            if let Some(through) = through {
                self.types.flow_part(through, self.any, OBJ);
            }
            self.types.add(own, ANY);
            return own;
        }
        let Some(fun) = self.types.fun_of(method) else {
            for arg in args {
                self.expr(arg, Want::Value);
            }
            return own;
        };
        for (i, arg) in args.iter().enumerate() {
            let param = self.types.param(fun, i);
            self.into(arg, param);
        }
        // Objects that have the same pawction needn't have anything else in common unless it looks.
        let looks = |func: &FnId| self.program.fns[*func].itself.is_some();
        if let Some(through) = through
            && (self.types.is_dynamic(fun) || self.types.fns(fun).iter().any(looks))
        {
            self.types.flow_part(through, self.types.itself(fun), OBJ);
        }
        if want != Want::Nothing {
            self.types.use_result(fun);
        }
        self.types.ret(fun)
    }

    /// Calls a pawction from a built-in. Returns what it gives.
    pub fn call_back(&mut self, f: NodeId, args: &[NodeId]) -> NodeId {
        if self.types.is_any(f) {
            for &arg in args {
                self.types.flow(arg, self.any);
            }
            return self.any;
        }
        let Some(fun) = self.types.fun_of(f) else {
            return self.any;
        };
        for (i, &arg) in args.iter().enumerate() {
            let param = self.types.param(fun, i);
            self.types.flow(arg, param);
        }
        self.types.use_result(fun);
        self.types.ret(fun)
    }

    /// What `op` makes of two values. `known` has them if they are numbers in the source.
    fn operate(
        &mut self,
        op: BinaryOp,
        l: NodeId,
        r: NodeId,
        own: NodeId,
        known: (Option<f64>, Option<f64>),
        id: usize,
    ) {
        use BinaryOp::*;
        let (a, b) = (self.types.bits(l), self.types.bits(r));
        let may = |bits: u16, wanted: u16| bits & (wanted | ANY) != 0;
        let numbers = may(a, NUMBERS) && may(b, NUMBERS);
        let whole = a & (NUM | ANY) == 0 && b & (NUM | ANY) == 0;
        match op {
            Eq | NotEq => {
                self.types.add(own, BOOL);
                if (a | b) & (ARR | OBJ | ANY) != 0
                    && !self.types.is_null(l)
                    && !self.types.is_null(r)
                {
                    self.types.use_whole(l);
                    self.types.use_whole(r);
                }
            }
            Lt | Gt | LtEq | GtEq => self.types.add(own, BOOL),
            In => {
                self.types.add(own, BOOL);
                if let Some(obj) = self.types.obj_of(r) {
                    self.types.make_dict(obj);
                }
                if b & (ARR | ANY) != 0 {
                    self.compare(l, r);
                }
            }
            Div => {
                if numbers {
                    self.types.add(own, NUM);
                }
            }
            Add | Sub | Mul | Rem | BitAnd | BitOr | BitXor | Shl | Shr => {
                if numbers {
                    let bitwise = matches!(op, BitAnd | BitOr | BitXor | Shl | Shr);
                    self.types
                        .add(own, if whole || bitwise { INT } else { NUM });
                    let of_known = |n: Option<f64>| n.filter(|n| is_whole(*n) && *n >= 0.0);
                    let (x, y) = (of_known(known.0), of_known(known.1));
                    match (op, x.into_iter().chain(y).reduce(f64::min), y) {
                        (Add | Sub, ..) => self.fact(Fact::Sum(l, r, own, id)),
                        (Mul, ..) => self.fact(Fact::Product(l, r, own)),
                        (Rem, ..) => self.fact(Fact::Below(r, own)),
                        (BitAnd, Some(mask), _) => self.fact(Fact::AtMost(own, mask)),
                        (BitOr, ..) => self.fact(Fact::Or(l, r, own)),
                        (BitAnd | BitXor, ..) => self.fact(Fact::Bits(l, r, own)),
                        (Shr, ..) => self.fact(Fact::Same(l, own)),
                        (Shl, _, by) => self.fact(Fact::Scaled(l, by.unwrap_or(63.0), own)),
                        _ => {}
                    }
                }
                if op == Add && (may(a, WHISKERS) || may(b, WHISKERS)) {
                    self.types.add(own, STR);
                    self.compare(l, r);
                }
                if op == Mul && (may(a, WHISKERS) || may(b, WHISKERS)) && (a | b) & ANY == 0 {
                    self.types.add(own, STR);
                }
                if op == Mul && (a | b) & ANY != 0 {
                    self.types.add(own, ANY);
                }
                if op == Add && may(a, ARR) && may(b, ARR) {
                    if (a | b) & ANY != 0 {
                        self.types.add(own, ANY);
                    }
                    for node in [l, r] {
                        if let Some(arr) = self.types.arr_of(node) {
                            self.types.add_arr(own, arr);
                        }
                    }
                }
            }
            And | Or => unreachable!("these don't always need both"),
        }
    }
}

/// Whether the compiler can count with it exactly.
pub fn is_whole(n: f64) -> bool {
    n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_992.0 && !(n == 0.0 && n.is_sign_negative())
}

fn literal(expr: &Expr) -> Option<f64> {
    match expr.kind {
        ExprKind::Number(n) => Some(n),
        _ => None,
    }
}
