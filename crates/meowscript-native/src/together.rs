//! Finds the uses of `map_together` where nobody could tell whether the items were worked on one
//! after the other. That holds if the pawction neither has effects outside of the program nor
//! changes anything that existed before it was called.
//!
//! What it could change is judged by type, not by value: two furrballs that can be in the same
//! spot are the same type, so what isn't of a type that others can see can't be theirs.

use crate::Note;
use crate::hir::*;
use crate::infer::Inferred;
use crate::types::{ArrId, FunId, NodeId, ObjId};
use std::collections::HashSet;

pub struct Together {
    /// The calls that can be, by the id of the expression.
    pub calls: HashSet<usize>,
    /// Why the others can't.
    pub notes: Vec<Note>,
}

pub fn judge(program: &Program, inferred: &Inferred) -> Together {
    let mut together = Together {
        calls: HashSet::new(),
        notes: Vec::new(),
    };
    for &func in &inferred.reached {
        let mut calls = Vec::new();
        each_in_function(&program.fns[func], &mut |part| {
            if let Part::Expr(expr) = part
                && let ExprKind::Call { callee, args } = &expr.kind
                && matches!(callee.kind, ExprKind::Builtin("map_together"))
                && let [items, f] = args.as_slice()
            {
                calls.push((expr, items, f));
            }
        });
        for (call, items, f) in calls {
            let node = |expr: &Expr| inferred.exprs[expr.id].expect("it was gone over");
            match problem(program, inferred, node(items), node(f)) {
                None => {
                    together.calls.insert(call.id);
                }
                Some(problem) => {
                    // A built-in that is used as a value has no place in the source.
                    let places = [problem.at, call.at, program.fns[func].at];
                    let is_place = |at: &At| at.start < at.end;
                    if let Some(at) = places.into_iter().find(is_place) {
                        together.notes.push(Note {
                            message: format!(
                                "a `map_together` works on one item at a time, because {}",
                                problem.why
                            ),
                            at,
                        });
                    }
                }
            }
        }
    }
    together
        .notes
        .sort_by_key(|note| (note.at.file, note.at.start));
    together
}

/// Something that others could notice.
struct Problem {
    why: String,
    at: At,
}

enum Change {
    /// A variable, by the pawction with this number.
    Var(VarId, FnId),
    /// An item of a furrball or a key of an object.
    Inside(NodeId),
}

fn problem(program: &Program, inferred: &Inferred, items: NodeId, f: NodeId) -> Option<Problem> {
    let types = &inferred.types;
    let problem = |why: &str, at: At| {
        Some(Problem {
            why: why.to_string(),
            at,
        })
    };
    let unknown = "the compiler can't tell which pawction this calls";
    let nowhere = At::default();
    let Some(fun) = types.fun_of(f).filter(|_| !types.is_any(f)) else {
        return problem(unknown, nowhere);
    };

    // Everything that the pawction may run.
    let mut run: Vec<FnId> = types.fns(fun).iter().copied().collect();
    let mut known: HashSet<FnId> = run.iter().copied().collect();
    let mut reads: Vec<VarId> = Vec::new();
    let mut changes: Vec<(Change, At)> = Vec::new();
    let mut next = 0;
    while let Some(&func) = run.get(next) {
        next += 1;
        let mut found = None;
        let mut called: Vec<FnId> = Vec::new();
        let mut call = |node: Option<NodeId>, at: At| {
            let node = node?;
            if types.is_any(node) {
                return problem(unknown, at);
            }
            called.extend(types.fun_of(node).iter().flat_map(|fun| types.fns(*fun)));
            None
        };
        let mut direct: Vec<FnId> = Vec::new();
        each_in_function(&program.fns[func], &mut |part| {
            let new = match part {
                Part::Expr(expr) => match &expr.kind {
                    ExprKind::Var(var) => {
                        reads.push(*var);
                        None
                    }
                    ExprKind::Itself(chain) => {
                        reads.extend(chain);
                        None
                    }
                    ExprKind::Call { callee, args } => {
                        let given = |i: usize| args.get(i).and_then(|arg| inferred.exprs[arg.id]);
                        match callee.kind {
                            ExprKind::Builtin(name) => {
                                if matches!(
                                    name,
                                    "push" | "make_room" | "pounce" | "shuffle" | "remove"
                                ) && let Some(node) = given(0)
                                {
                                    changes.push((Change::Inside(node), expr.at));
                                }
                                match effect(name) {
                                    Some(why) => problem(&format!("`{name}` {why}"), expr.at),
                                    None => call(call_back(name).and_then(given), expr.at),
                                }
                            }
                            _ => match program.pawction(callee) {
                                Some(func) => {
                                    direct.push(func);
                                    None
                                }
                                None => call(inferred.exprs[callee.id], expr.at),
                            },
                        }
                    }
                    _ => None,
                },
                Part::Stmt(stmt) => match &stmt.kind {
                    StmtKind::Set { var, .. } => {
                        changes.push((Change::Var(*var, func), stmt.at));
                        None
                    }
                    StmtKind::SetIndex { object, .. } | StmtKind::SetMember { object, .. } => {
                        if let Some(node) = inferred.exprs[object.id] {
                            changes.push((Change::Inside(node), stmt.at));
                        }
                        None
                    }
                    StmtKind::Run(_) => problem("it runs a file", stmt.at),
                    _ => None,
                },
            };
            if found.is_none() {
                found = new;
            }
        });
        if found.is_some() {
            return found;
        }
        run.extend(
            called
                .into_iter()
                .chain(direct)
                .filter(|f| known.insert(*f)),
        );
    }

    let mut others = Others::new(program, inferred);
    others.see(items);
    others.see(f);
    loop {
        // Variables are only seen by the pawctions that use them.
        let before = others.nodes.len();
        for &var in &reads {
            let about = &program.vars[var];
            let is_shared = match about.env {
                None => true,
                Some(env) => others.envs.contains(&env),
            };
            if is_shared && about.pawction().is_none() {
                others.see(inferred.vars[var]);
            }
        }
        if others.nodes.len() == before {
            break;
        }
    }
    changes.into_iter().find_map(|(change, at)| match change {
        Change::Var(var, by) => {
            let about = &program.vars[var];
            let is_shared = match about.env {
                None => true,
                Some(env) => about.func != by && others.envs.contains(&env),
            };
            let why = format!("this changes `{}`, which the others can see", about.name);
            is_shared
                .then_some(Problem { why, at })
                .filter(|_| about.pawction().is_none())
        }
        Change::Inside(node) => match others.has(node) {
            true => problem("this may change something that the others can see", at),
            false => None,
        },
    })
}

/// What a built-in does that has to happen in order, if it does that.
fn effect(name: &str) -> Option<&'static str> {
    Some(match name {
        "meow" | "purr" | "log" => "prints, and that has to stay in order",
        "kibble" => "reads the next line, and which one that is depends on the order",
        "nap" => "waits",
        "seed" | "random" | "uniform" | "randint" | "choice" | "shuffle" => {
            "gives other numbers in another order"
        }
        "write_file" | "append_file" => "writes to a file, and that has to stay in order",
        "dibs" => "takes a number that the others can't have then",
        "litter" => "makes copies of the whole program",
        "apply" => "calls a pawction that the compiler can't tell",
        _ => return None,
    })
}

/// Which argument of a built-in is a pawction that it calls.
pub fn call_back(name: &str) -> Option<usize> {
    let calls = [
        "map",
        "map_together",
        "litter",
        "filter",
        "each",
        "find",
        "reduce",
        "sort",
    ];
    calls.contains(&name).then_some(1)
}

/// What can be reached from outside of a call.
struct Others<'a> {
    program: &'a Program,
    inferred: &'a Inferred,
    nodes: HashSet<NodeId>,
    arrs: HashSet<ArrId>,
    objs: HashSet<ObjId>,
    funs: HashSet<FunId>,
    envs: HashSet<EnvId>,
    /// Some of it is only known when the program runs.
    any: bool,
}

impl<'a> Others<'a> {
    fn new(program: &'a Program, inferred: &'a Inferred) -> Self {
        Others {
            program,
            inferred,
            nodes: HashSet::new(),
            arrs: HashSet::new(),
            objs: HashSet::new(),
            funs: HashSet::new(),
            envs: HashSet::new(),
            any: false,
        }
    }

    fn see(&mut self, node: NodeId) {
        let types = &self.inferred.types;
        let mut todo = vec![node];
        while let Some(node) = todo.pop() {
            let node = types.find(node);
            if !self.nodes.insert(node) {
                continue;
            }
            self.any |= types.is_any(node);
            if let Some(arr) = types.arr_of(node) {
                self.arrs.insert(types.find_arr(arr));
                todo.push(types.item(arr));
            }
            if let Some(obj) = types.obj_of(node) {
                self.objs.insert(types.find_obj(obj));
                todo.push(types.value(obj));
                todo.extend(types.fields(obj).iter().map(|(_, node)| *node));
            }
            if let Some(fun) = types.fun_of(node)
                && self.funs.insert(types.find_fun(fun))
            {
                for &func in types.fns(fun) {
                    let mut env = self.program.fns[func].outside;
                    while let Some(here) = env {
                        self.envs.insert(here);
                        env = self.program.envs[here].outside;
                    }
                }
            }
        }
    }

    fn has(&self, node: NodeId) -> bool {
        let types = &self.inferred.types;
        // Whatever holds one of these where anything can be has its items as anything as well.
        (self.any && types.is_any(node))
            || types
                .arr_of(node)
                .is_some_and(|arr| self.arrs.contains(&types.find_arr(arr)))
            || types
                .obj_of(node)
                .is_some_and(|obj| self.objs.contains(&types.find_obj(obj)))
    }
}
