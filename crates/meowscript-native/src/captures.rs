//! What pawctions take with them from the pawctions around them, and how long that has to last.
//!
//! A variable that never changes is copied into the pawctions that use it. Others stay in one
//! place, that of the round or call they belong to, and pawctions find them through that.

use crate::hir::{Expr, ExprKind, FnId, Part, Program, StmtKind, VarId, each_in_function};
use crate::infer::Inferred;
use crate::together::call_back;
use crate::types::Rep;
use meowscript::ast::{BinaryOp, UnaryOp};
use std::collections::{BTreeSet, HashMap, HashSet};

pub struct Captures {
    /// Which variables are copied, by number.
    pub copied: Vec<bool>,
    /// The copies that each pawction has. Those that have none aren't in here.
    pub taken: HashMap<FnId, Vec<VarId>>,
    /// The expressions whose pawction is certainly forgotten once the call they're given to ends.
    pub lent: HashSet<usize>,
    /// The pawctions that may be kept for longer than that.
    pub kept: BTreeSet<FnId>,
}

/// Where an expression that is a variable or pawction ends up.
enum Use {
    /// It is called or looked at, and that's it.
    Passing,
    /// It is the argument of one of these pawctions, which has it as this variable.
    Given(Vec<VarId>),
}

#[derive(Default)]
struct Found {
    /// The variables from outside that each pawction uses, itself or through others it uses.
    needs: HashMap<FnId, BTreeSet<VarId>>,
    /// The pawctions that call each pawction by name or have it as a value.
    users: HashMap<FnId, HashSet<FnId>>,
    /// Where each variable is read.
    reads: HashMap<VarId, Vec<usize>>,
    /// Where each pawction is a value.
    values: HashMap<FnId, Vec<usize>>,
    uses: HashMap<usize, Use>,
    /// Where in the source each variable certainly has its value.
    ready: HashMap<VarId, usize>,
    /// The pawctions that are a value by their name, where each mention is one and the same.
    named: HashSet<FnId>,
}

impl Found {
    fn look(&mut self, program: &Program, inferred: &Inferred, func: FnId) {
        let types = &inferred.types;
        // The pawctions that a name is given to, or that are called right there.
        let mut settled: HashSet<usize> = HashSet::new();
        let needs = self.needs.entry(func).or_default();
        each_in_function(&program.fns[func], &mut |part| {
            let expr = match part {
                Part::Stmt(stmt) => {
                    if let StmtKind::Set {
                        var,
                        value,
                        declares: true,
                        ..
                    } = &stmt.kind
                    {
                        self.ready.insert(*var, stmt.at.end);
                        if program.vars[*var].pawction().is_some() {
                            settled.insert(value.id);
                        }
                    }
                    return;
                }
                Part::Expr(expr) => expr,
            };
            let mut passes = |expr: &Expr| {
                self.uses.insert(expr.id, Use::Passing);
            };
            match &expr.kind {
                ExprKind::If { cond, .. } => passes(cond),
                ExprKind::Unary(UnaryOp::Not, inner) => passes(inner),
                ExprKind::Binary(BinaryOp::And, first, _) => passes(first),
                ExprKind::Binary(BinaryOp::Eq | BinaryOp::NotEq, a, b) => {
                    if matches!(b.kind, ExprKind::Null) {
                        passes(a);
                    }
                }
                ExprKind::Call { callee, args } => {
                    if let ExprKind::Builtin(name) = callee.kind {
                        let calls = call_back(name).filter(|_| name != "map_together");
                        if let Some(f) = calls.and_then(|i| args.get(i)) {
                            passes(f);
                        }
                        return;
                    }
                    let called: Vec<FnId> = if let Some(callee) = program.pawction(callee) {
                        vec![callee]
                    } else {
                        passes(callee);
                        match inferred.exprs[callee.id].map(|node| types.rep(node)) {
                            Some(Rep::Fun(fun)) if !types.is_dynamic(fun) => {
                                types.fns(fun).iter().copied().collect()
                            }
                            _ => return,
                        }
                    };
                    if program.pawction(callee).is_some() {
                        settled.insert(callee.id);
                        self.users.entry(called[0]).or_default().insert(func);
                    }
                    for (i, arg) in args.iter().enumerate() {
                        let params = called.iter().filter_map(|f| program.fns[*f].params.get(i));
                        let vars = params.map(|param| param.var).collect();
                        self.uses.insert(arg.id, Use::Given(vars));
                    }
                }
                _ => {}
            }
            let mut value = |f: FnId| {
                if !settled.contains(&expr.id) {
                    self.values.entry(f).or_default().push(expr.id);
                    self.users.entry(f).or_default().insert(func);
                }
            };
            let mut read = |var: VarId| {
                self.reads.entry(var).or_default().push(expr.id);
                let about = &program.vars[var];
                if about.func != func && about.env.is_some() {
                    needs.insert(var);
                }
            };
            match &expr.kind {
                ExprKind::Pawction(f) => value(*f),
                ExprKind::Var(var) => match program.vars[*var].pawction() {
                    Some(f) => {
                        value(f);
                        self.named.insert(f);
                    }
                    None => read(*var),
                },
                ExprKind::Itself(chain) => chain.iter().for_each(|var| read(*var)),
                _ => {}
            }
        });
        // One that is only changed here is needed as well.
        each_in_function(&program.fns[func], &mut |part| {
            if let Part::Stmt(stmt) = part
                && let StmtKind::Set { var, .. } = stmt.kind
            {
                let about = &program.vars[var];
                if about.func != func && about.env.is_some() {
                    needs.insert(var);
                }
            }
        });
    }

    /// What a pawction needs, whoever uses it needs too, unless it's theirs.
    fn spread(&mut self, program: &Program) {
        let mut todo: Vec<FnId> = self.needs.keys().copied().collect();
        while let Some(func) = todo.pop() {
            let needs = self.needs[&func].clone();
            for user in self.users.get(&func).into_iter().flatten() {
                let theirs = self.needs.entry(*user).or_default();
                let before = theirs.len();
                theirs.extend(needs.iter().filter(|var| program.vars[**var].func != *user));
                if theirs.len() > before {
                    todo.push(*user);
                }
            }
        }
    }
}

pub fn judge(program: &Program, inferred: &Inferred) -> Captures {
    let mut found = Found::default();
    for &func in &inferred.reached {
        found.look(program, inferred, func);
    }
    found.spread(program);

    // Parameters are taken to only be called until something else turns up.
    let mut lent_vars: HashSet<VarId> = HashSet::new();
    for &func in &inferred.reached {
        for param in &program.fns[func].params {
            let node = inferred.vars[param.var];
            if param.checked.is_none()
                && param.default.is_none()
                && !program.vars[param.var].changed
                && matches!(inferred.types.rep(node), Rep::Fun(_))
            {
                lent_vars.insert(param.var);
            }
        }
    }
    let mut keepers: HashMap<VarId, Vec<FnId>> = HashMap::new();
    for (&func, needs) in &found.needs {
        for &var in needs {
            keepers.entry(var).or_default().push(func);
        }
    }
    let mut lent: HashSet<usize> = HashSet::new();
    let mut kept: BTreeSet<FnId>;
    loop {
        let passes = |id: &usize| match found.uses.get(id) {
            Some(Use::Passing) => true,
            Some(Use::Given(to)) => to.iter().all(|var| lent_vars.contains(var)),
            None => false,
        };
        kept = BTreeSet::new();
        lent.clear();
        for (&func, sites) in &found.values {
            for id in sites {
                if passes(id) {
                    lent.insert(*id);
                } else {
                    kept.insert(func);
                }
            }
        }
        let stays = |var: &VarId| {
            let reads = found
                .reads
                .get(var)
                .is_none_or(|ids| ids.iter().all(passes));
            let keepers = keepers.get(var);
            reads && keepers.is_none_or(|funcs| funcs.iter().all(|func| !kept.contains(func)))
        };
        let still: HashSet<VarId> = lent_vars.iter().copied().filter(stays).collect();
        if still.len() == lent_vars.len() {
            break;
        }
        lent_vars = still;
    }

    let mut copied = vec![false; program.vars.len()];
    for (&var, funcs) in &keepers {
        let about = &program.vars[var];
        let ready = found.ready.get(&var).copied().unwrap_or(0);
        copied[var] = about.env.is_some()
            && about.captured
            && about.declarations == 1
            && !about.changed
            && !about.maybe_unset
            && funcs.iter().all(|func| {
                let about = &program.fns[*func];
                // Every mention of a name has to be the same pawction.
                about.at.start >= ready && !(found.named.contains(func) && kept.contains(func))
            });
    }
    let mut taken = HashMap::new();
    for (&func, needs) in &found.needs {
        let vars: Vec<VarId> = needs.iter().copied().filter(|var| copied[*var]).collect();
        if !vars.is_empty() {
            taken.insert(func, vars);
        }
    }
    Captures {
        copied,
        taken,
        lent,
        kept,
    }
}
