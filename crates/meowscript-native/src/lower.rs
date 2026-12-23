//! Turns the syntax trees of a program and the files it imports into one [`Program`].
//!
//! `scratch` makes a name when it runs, and until then the name means the one outside. Mostly the
//! order of the source settles which is meant. Where a pawction uses a name that comes further
//! down, it's settled if nothing in between can call the pawction. What's left is checked when the
//! program runs, or refused if the name could mean two things.

use crate::hir::*;
use crate::{Files, Refusal};
use meowscript::ast::{self, BinaryOp, Else, FuncDef};
use meowscript::parser::parse;
use meowscript::span::Span;
use meowscript::stdlib;
use meowscript::types::Kind;
use meowscript::value::Arity;
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// What a name that was imported stands for.
#[derive(Clone, Copy)]
enum Binding {
    Var(VarId),
    Builtin(&'static str),
    Constant(f64),
}

struct Scope {
    func: FnId,
    env: Option<EnvId>,
    names: HashMap<String, VarId>,
    imports: HashMap<String, Binding>,
    /// Names whose `scratch` comes before the current spot.
    declared: HashSet<String>,
    /// The first statement that `scratch`es a name, and which statements can't call anything.
    first: HashMap<String, usize>,
    inert: Vec<bool>,
    current: usize,
}

struct Module {
    exports: HashMap<String, VarId>,
    has_run: bool,
}

struct Lowerer<'a> {
    program: Program,
    files: &'a mut dyn Files,
    modules: HashMap<String, usize>,
    exports: Vec<Option<Module>>,
    /// The files whose imports are being followed.
    loading: Vec<(String, String)>,
    // About the file being lowered:
    file: usize,
    scopes: Vec<Scope>,
    fns: Vec<FnId>,
    /// Names that are `amew`ed anywhere in the file.
    changed: HashSet<String>,
    /// Names of its own that nothing can have used before they're there, whatever it imports.
    replaced: HashSet<String>,
    /// Names that its pawctions use and that nothing in the file had given them by then.
    missed: HashSet<String>,
    /// The pawctions that stand for built-ins which are handed around as values.
    wrappers: HashMap<&'static str, FnId>,
}

type Result<T> = std::result::Result<T, Refusal>;

pub fn lower(path: &str, source: &str, files: &mut dyn Files) -> Result<Program> {
    let mut lowerer = Lowerer {
        program: Program::default(),
        files,
        modules: HashMap::new(),
        exports: Vec::new(),
        loading: Vec::new(),
        file: 0,
        scopes: Vec::new(),
        fns: Vec::new(),
        changed: HashSet::new(),
        replaced: HashSet::new(),
        missed: HashSet::new(),
        wrappers: HashMap::new(),
    };
    let key = lowerer.files.canonical(path);
    lowerer.loading.push((key, path.to_string()));
    lowerer.module(path, source)?;
    Ok(lowerer.program)
}

fn resolve_path(path: &str, from: &str) -> String {
    let mut wanted = std::path::PathBuf::from(path.trim_start_matches("./"));
    if wanted.extension().is_none() {
        wanted.set_extension("meow");
    }
    let dir = Path::new(from).parent().unwrap_or(Path::new(""));
    dir.join(wanted).to_string_lossy().into_owned()
}

impl Lowerer<'_> {
    fn at(&self, span: Span) -> At {
        At {
            file: self.file,
            start: span.start,
            end: span.end,
        }
    }

    fn refuse<T>(&self, message: impl std::fmt::Display, span: Span) -> Result<T> {
        let file = &self.program.files[self.file];
        Err(Refusal::new(message, &file.name, &file.source, span))
    }

    fn id(&mut self) -> usize {
        self.program.ids += 1;
        self.program.ids - 1
    }

    fn expr_of(&mut self, kind: ExprKind, span: Span) -> Expr {
        Expr {
            kind,
            at: self.at(span),
            id: self.id(),
        }
    }

    fn env(&mut self, outside: Option<EnvId>) -> EnvId {
        self.program.envs.push(Env { outside });
        self.program.envs.len() - 1
    }

    fn func(&self) -> FnId {
        *self.fns.last().expect("a file has a pawction of its own")
    }

    fn scope(&mut self) -> &mut Scope {
        self.scopes.last_mut().expect("a scope is open")
    }

    fn module(&mut self, path: &str, source: &str) -> Result<usize> {
        let tree = parse(source).map_err(|e| Refusal(e.render(source, Some(path))))?;
        let file = self.program.files.len();
        let main = self.new_function(None, None, None, At::default());
        self.program.files.push(File {
            name: path.to_string(),
            source: source.to_string(),
            main,
        });
        self.exports.push(None);

        let outer_file = std::mem::replace(&mut self.file, file);
        let outer_scopes = std::mem::take(&mut self.scopes);
        let outer_fns = std::mem::replace(&mut self.fns, vec![main]);
        let mut changed = HashSet::new();
        note_changed(&tree.stmts, &mut changed);
        let outer_changed = std::mem::replace(&mut self.changed, changed);
        let outer_replaced = std::mem::replace(&mut self.replaced, replaced(&tree.stmts));
        let outer_missed = std::mem::take(&mut self.missed);

        self.open(None, &tree.stmts);
        self.look_ahead(&tree.stmts);
        let stmts = self.stmts(&tree.stmts)?;
        self.program.fns[main].body = Block { stmts, env: None };
        let scope = self.scopes.pop().expect("it was just opened");
        let imported = scope.imports.iter().filter_map(|(name, b)| match b {
            Binding::Var(var) => Some((name.clone(), *var)),
            _ => None,
        });
        let mut exports: HashMap<String, VarId> = imported.collect();
        exports.extend(scope.names);
        self.exports[file] = Some(Module {
            exports,
            has_run: false,
        });

        self.file = outer_file;
        self.scopes = outer_scopes;
        self.fns = outer_fns;
        self.changed = outer_changed;
        self.replaced = outer_replaced;
        self.missed = outer_missed;
        Ok(file)
    }

    fn new_function(
        &mut self,
        name: Option<String>,
        outside: Option<EnvId>,
        env: Option<EnvId>,
        at: At,
    ) -> FnId {
        self.program.fns.push(Function {
            name,
            params: Vec::new(),
            returns: None,
            body: Block::default(),
            outside,
            env,
            itself: None,
            has_try: false,
            at,
        });
        self.program.fns.len() - 1
    }

    /// Opens a scope with the names that these statements `scratch`.
    fn open(&mut self, env: Option<EnvId>, stmts: &[ast::Stmt]) {
        self.scopes.push(Scope {
            func: self.func(),
            env,
            names: HashMap::new(),
            imports: HashMap::new(),
            declared: HashSet::new(),
            first: HashMap::new(),
            inert: Vec::new(),
            current: 0,
        });
        self.declare_all(stmts);
    }

    fn declare_all(&mut self, stmts: &[ast::Stmt]) {
        for (i, stmt) in stmts.iter().enumerate() {
            let (name, ty) = match &stmt.kind {
                ast::StmtKind::Let { name, ty, .. } => (name, *ty),
                ast::StmtKind::FnDecl { name, .. } => (name, None),
                _ => continue,
            };
            let var = self.declare(&name.name);
            self.program.vars[var].ty = ty;
            let name = name.name.to_string();
            self.scope().first.entry(name).or_insert(i);
        }
        self.scope().inert = stmts.iter().map(is_inert).collect();
    }

    /// Finds the constants at the top of a file, which its pawctions may well be written above.
    fn look_ahead(&mut self, stmts: &[ast::Stmt]) {
        for stmt in stmts {
            let ast::StmtKind::Let { name, value, .. } = &stmt.kind else {
                continue;
            };
            let value = match &value.kind {
                ast::ExprKind::Null => Constant::Null,
                ast::ExprKind::Bool(b) => Constant::Bool(*b),
                ast::ExprKind::Number(n) => Constant::Number(*n),
                ast::ExprKind::Str(text) => Constant::Text(self.program.texts.get(text)),
                _ => continue,
            };
            let var = self.scope().names[&*name.name];
            let about = &mut self.program.vars[var];
            if self.replaced.contains(&*name.name)
                && !self.changed.contains(&*name.name)
                && about.declarations == 1
                && about.ty.is_none()
            {
                about.ahead = Some(value);
            }
        }
    }

    fn declare(&mut self, name: &str) -> VarId {
        let (func, scope) = (
            self.func(),
            self.scopes.last_mut().expect("a scope is open"),
        );
        if let Some(&known) = scope.names.get(name) {
            self.program.vars[known].declarations += 1;
            return known;
        }
        let var = self.program.new_var(name, func, scope.env);
        scope.names.insert(name.to_string(), var);
        var
    }

    fn block(&mut self, block: &ast::Block) -> Result<Block> {
        let env = self.scope().env;
        self.open(env, &block.stmts);
        let stmts = self.stmts(&block.stmts);
        self.scopes.pop();
        Ok(Block {
            stmts: stmts?,
            env: None,
        })
    }

    fn stmts(&mut self, stmts: &[ast::Stmt]) -> Result<Vec<Stmt>> {
        let mut out = Vec::with_capacity(stmts.len());
        for (i, stmt) in stmts.iter().enumerate() {
            self.scope().current = i;
            self.stmt(stmt, &mut out)?;
        }
        Ok(out)
    }

    fn resolve(&mut self, name: &str, span: Span) -> Result<Option<Binding>> {
        let here = self.func();
        let mut unsure: Option<VarId> = None;
        for at in (0..self.scopes.len()).rev() {
            let scope = &self.scopes[at];
            if let Some(&var) = scope.names.get(name) {
                if scope.declared.contains(name) || (scope.func != here && scope.settles(name)) {
                    if unsure.is_some() {
                        return self.two_meanings(name, span);
                    }
                    return Ok(Some(Binding::Var(self.used(var))));
                }
                // In the pawction it belongs to, its `scratch` certainly hasn't run.
                if scope.func != here {
                    if unsure.is_some() {
                        return self.two_meanings(name, span);
                    }
                    unsure = Some(var);
                }
            }
            if let Some(&binding) = scope.imports.get(name) {
                if unsure.is_some() {
                    return self.two_meanings(name, span);
                }
                if let Binding::Var(var) = binding {
                    self.used(var);
                }
                return Ok(Some(binding));
            }
        }
        let prelude = stdlib::prelude(name).map(|b| Binding::Builtin(b.name));
        match (unsure, prelude) {
            (Some(_), Some(_)) => self.two_meanings(name, span),
            (Some(var), None) => {
                self.program.vars[var].maybe_unset = true;
                Ok(Some(Binding::Var(self.used(var))))
            }
            (None, prelude) => {
                if self.fns.len() > 1 {
                    self.missed.insert(name.to_string());
                }
                Ok(prelude)
            }
        }
    }

    fn two_meanings<T>(&self, name: &str, span: Span) -> Result<T> {
        self.refuse(
            format!(
                "`{name}` could mean two things here, depending on when this pawction is called; \
                 move its `scratch` up or pick another name"
            ),
            span,
        )
    }

    fn used(&mut self, var: VarId) -> VarId {
        let here = self.func();
        let var_ = &mut self.program.vars[var];
        var_.captured |= var_.func != here;
        var
    }

    fn stmt(&mut self, stmt: &ast::Stmt, out: &mut Vec<Stmt>) -> Result<()> {
        let span = stmt.span;
        let kind = match &stmt.kind {
            ast::StmtKind::Let { name, value, .. } => {
                let value = match &value.kind {
                    ast::ExprKind::Function(def) => {
                        // A name for a pawction is a good name to call it by, but `purr` shows the
                        // one it was written with.
                        let func = self.function(def, value.span)?;
                        self.expr_of(ExprKind::Pawction(func), value.span)
                    }
                    _ => self.expr(value)?,
                };
                self.define(name, value)
            }
            ast::StmtKind::FnDecl { name, func } => {
                let func = self.function(func, span)?;
                let value = self.expr_of(ExprKind::Pawction(func), span);
                self.define(name, value)
            }
            ast::StmtKind::Assign { target, op, value } => self.assign(target, *op, value, span)?,
            ast::StmtKind::Return { value } => {
                StmtKind::Return(value.as_ref().map(|value| self.expr(value)).transpose()?)
            }
            ast::StmtKind::Import { path, span: at } => return self.import(path, *at, span, out),
            ast::StmtKind::Break | ast::StmtKind::Continue => {
                let func = self.func();
                let depth = self.scopes.iter().filter(|s| s.func == func);
                let env = self.program.fns[func].env;
                if !depth.into_iter().any(|scope| scope.env != env) {
                    return self.refuse("this only works inside a loop", span);
                }
                match stmt.kind {
                    ast::StmtKind::Break => StmtKind::Break,
                    _ => StmtKind::Continue,
                }
            }
            ast::StmtKind::Loop { cond, body } => {
                let cond = cond.as_ref().map(|cond| self.expr(cond)).transpose()?;
                let outside = self.scope().env;
                let env = self.env(outside);
                self.open(Some(env), &body.stmts);
                let stmts = self.stmts(&body.stmts)?;
                self.scopes.pop();
                let body = Block {
                    stmts,
                    env: Some(env),
                };
                StmtKind::Loop { cond, body }
            }
            ast::StmtKind::ForIn { var, iter, body } => {
                let iter = self.expr(iter)?;
                let outside = self.scope().env;
                let env = self.env(outside);
                self.open(Some(env), &[]);
                let variable = self.declare(&var.name);
                self.scope().declared.insert(var.name.to_string());
                let body = self.block(body)?;
                self.scopes.pop();
                StmtKind::ForIn {
                    var: variable,
                    iter,
                    env,
                    body,
                }
            }
            ast::StmtKind::Throw { value } => StmtKind::Throw(self.expr(value)?),
            ast::StmtKind::Expr(expr) => StmtKind::Expr(self.expr(expr)?),
        };
        self.add(kind, span, out);
        Ok(())
    }

    fn add(&mut self, kind: StmtKind, span: Span, out: &mut Vec<Stmt>) {
        let (at, id) = (self.at(span), self.id());
        out.push(Stmt { kind, at, id });
    }

    fn define(&mut self, name: &ast::Ident, value: Expr) -> StmtKind {
        let target = self.at(name.span);
        let scope = self.scope();
        let var = scope.names[&*name.name];
        scope.declared.insert(name.name.to_string());
        let steady = !self.changed.contains(&*name.name);
        let about = &mut self.program.vars[var];
        if steady && about.declarations == 1 && about.ty.is_none() {
            about.constant = Constant::of(&value);
        }
        if let ExprKind::Pawction(func) = value.kind
            && about.ty.is_none_or(|ty| ty.kind == Kind::Pawction)
        {
            about.init = Some(func);
        }
        StmtKind::Set {
            var,
            target,
            value,
            declares: true,
        }
    }

    fn assign(
        &mut self,
        target: &ast::Expr,
        op: Option<BinaryOp>,
        value: &ast::Expr,
        span: Span,
    ) -> Result<StmtKind> {
        Ok(match &target.kind {
            ast::ExprKind::Ident(name) => {
                let var = match self.resolve(name, target.span)? {
                    Some(Binding::Var(var)) => var,
                    Some(_) => {
                        let message =
                            format!("a compiled program can't change the built-in `{name}`");
                        return self.refuse(message, target.span);
                    }
                    None => {
                        let message = match op {
                            Some(_) => format!("`{name}` hasn't been `scratch`ed yet"),
                            None => format!(
                                "can't `amew {name}` because `{name}` was never `scratch`ed"
                            ),
                        };
                        let unknown = self.expr_of(ExprKind::Unknown(message), target.span);
                        // The new value is worked out before the name is looked for.
                        let mut steps = Vec::new();
                        if op.is_none() {
                            steps.push(self.expr(value)?);
                        }
                        steps.push(unknown);
                        let steps = self.expr_of(ExprKind::Array(steps), target.span);
                        return Ok(StmtKind::Expr(steps));
                    }
                };
                self.program.vars[var].changed = true;
                let value = match op {
                    None => self.expr(value)?,
                    Some(op) => {
                        let now = self.expr_of(ExprKind::Var(var), target.span);
                        let by = self.expr(value)?;
                        self.expr_of(ExprKind::Binary(op, now.into(), by.into()), span)
                    }
                };
                StmtKind::Set {
                    var,
                    target: self.at(target.span),
                    value,
                    declares: false,
                }
            }
            ast::ExprKind::Index { object, index } => StmtKind::SetIndex {
                target: self.at(target.span),
                object: self.expr(object)?,
                index: self.expr(index)?,
                op,
                value: self.expr(value)?,
            },
            ast::ExprKind::Member { object, name } => StmtKind::SetMember {
                target: self.at(target.span),
                object: self.expr(object)?,
                name: self.program.texts.get(&name.name),
                op,
                value: self.expr(value)?,
            },
            _ => return self.refuse("this can't be assigned to", target.span),
        })
    }

    fn import(&mut self, path: &str, at: Span, span: Span, out: &mut Vec<Stmt>) -> Result<()> {
        if let Some(name) = path.strip_prefix("nya:") {
            let Some(package) = stdlib::package(name) else {
                return self.refuse(format!("there is no built-in pawckage called `{path}`"), at);
            };
            let builtins = package.builtins.iter();
            let builtins = builtins.map(|b| (b.name, Binding::Builtin(b.name)));
            let constants = package.constants.iter();
            let constants = constants.map(|(name, value)| (*name, Binding::Constant(*value)));
            for (name, binding) in builtins.chain(constants) {
                if stdlib::prelude(name).is_none() {
                    self.check_missed(name, at)?;
                }
                self.bring_in(name, binding, at)?;
            }
            return Ok(());
        }
        if self.scopes.len() > 1 {
            return self.refuse(
                "a compiled program can only import files at the top level",
                at,
            );
        }
        let resolved = resolve_path(path, &self.program.files[self.file].name);
        let key = self.files.canonical(&resolved);
        if let Some(start) = self.loading.iter().position(|(k, _)| *k == key) {
            let circle = self.loading[start..].iter().map(|(_, p)| p.as_str());
            let circle: Vec<&str> = circle.chain([path]).collect();
            let message = format!(
                "these pawckages are importing each other in a circle: {}",
                circle.join(" -> ")
            );
            return self.refuse(message, at);
        }
        let module = match self.modules.get(&key) {
            Some(&module) => module,
            None => {
                let source = match self.files.read(&resolved) {
                    Ok(source) => source,
                    Err(why) => {
                        return self.refuse(format!("couldn't load pawckage `{path}`: {why}"), at);
                    }
                };
                self.loading.push((key.clone(), path.to_string()));
                let module = self.module(&resolved, &source)?;
                self.loading.pop();
                self.modules.insert(key, module);
                module
            }
        };
        let loaded = self.exports[module].as_mut().expect("it isn't in a circle");
        if !std::mem::replace(&mut loaded.has_run, true) {
            self.add(StmtKind::Run(module), span, out);
        }
        let loaded = self.exports[module].as_ref().expect("it was there");
        let mut exports: Vec<(String, VarId)> = (loaded
            .exports
            .iter()
            .map(|(name, var)| (name.clone(), *var)))
        .collect();
        exports.sort();
        for (name, var) in exports {
            if self.replaced.contains(&name) {
                continue;
            }
            self.check_missed(&name, at)?;
            let original = &self.program.vars[var];
            let shared = !original.changed
                && original.declarations == 1
                && !self.changed.contains(&name)
                && !self.scope().names.contains_key(&name);
            if shared {
                self.bring_in(&name, Binding::Var(var), at)?;
                continue;
            }
            let own = self.scope().names.get(&name).copied();
            if own.is_some_and(|own| self.program.vars[own].ty.is_some()) {
                let message =
                    format!("this pawckage has a `{name}` too, and here that name has a type");
                return self.refuse(message, at);
            }
            // An import takes the values as they are now, so a name that changes later on in
            // either file is another variable in this one.
            let copy = self.declare(&name);
            self.program.vars[copy].changed = true;
            self.scope().declared.insert(name);
            self.used(var);
            let value = self.expr_of(ExprKind::Var(var), span);
            let kind = StmtKind::Set {
                var: copy,
                target: self.at(at),
                value,
                declares: true,
            };
            self.add(kind, span, out);
        }
        Ok(())
    }

    fn check_missed(&self, name: &str, at: Span) -> Result<()> {
        if self.scopes.len() == 1 && self.missed.contains(name) {
            let message = format!(
                "a pawction above uses `{name}` from this pawckage, and a compiled program needs the \
                 `pawckage` before that"
            );
            return self.refuse(message, at);
        }
        Ok(())
    }

    fn bring_in(&mut self, name: &str, binding: Binding, at: Span) -> Result<()> {
        if self.scope().declared.contains(name) {
            let message = format!(
                "this pawckage has a `{name}` too, and a compiled program can't replace the one above"
            );
            return self.refuse(message, at);
        }
        self.scope().imports.insert(name.to_string(), binding);
        Ok(())
    }

    fn function(&mut self, def: &FuncDef, span: Span) -> Result<FnId> {
        let outside = self.scope().env;
        let env = self.env(outside);
        let name = def.name.as_ref().map(|name| name.to_string());
        let at = self.at(span);
        let func = self.new_function(name, outside, Some(env), at);
        self.fns.push(func);
        self.open(Some(env), &[]);
        for param in &def.params {
            // A default sees the parameters before it.
            let default = param.default.as_ref();
            let default = default.map(|default| self.expr(default)).transpose()?;
            let mut var = self.declare(&param.name.name);
            let mut checked = None;
            self.scope().declared.insert(param.name.name.to_string());
            if param.ty.is_some() {
                self.program.vars[var].ty = param.ty;
                self.program.vars[var].param = true;
                checked = Some((var, self.at(param.name.span)));
                var = self.program.new_var(&param.name.name, func, Some(env));
            }
            self.program.vars[var].param = true;
            self.program.fns[func].params.push(Param {
                var,
                checked,
                default,
            });
        }
        let returns = def.returns.map(|(ty, span)| (ty, self.at(span)));
        self.program.fns[func].returns = returns;
        self.declare_all(&def.body.stmts);
        let stmts = self.stmts(&def.body.stmts)?;
        self.scopes.pop();
        self.fns.pop();
        self.program.fns[func].body = Block { stmts, env: None };
        Ok(func)
    }

    /// A pawction that passes its arguments on to a built-in.
    fn wrapper(&mut self, name: &'static str) -> FnId {
        if let Some(&known) = self.wrappers.get(name) {
            return known;
        }
        let (least, most) = match crate::builtins::arity(name) {
            Arity::Exact(n) => (n, n),
            Arity::Between(least, most) => (least, most),
            // Nothing that takes a pawction gives it more than two.
            Arity::AtLeast(n) => (n, n.max(2)),
        };
        let nowhere = Span::new(0, 0);
        let env = self.env(None);
        let func = self.new_function(Some(format!("!{name}")), None, Some(env), At::default());
        self.fns.push(func);
        self.open(Some(env), &[]);
        for i in 0..most {
            let var = self.declare(&format!("arg{i}"));
            self.program.vars[var].param = true;
            let default = (i >= least).then(|| self.expr_of(ExprKind::Null, nowhere));
            self.program.fns[func].params.push(Param {
                var,
                checked: None,
                default,
            });
        }
        self.scopes.pop();
        self.fns.pop();
        let mut value: Option<Expr> = None;
        for count in least..=most {
            let given = self.program.fns[func].params[..count].iter();
            let vars: Vec<VarId> = given.map(|param| param.var).collect();
            let vars = vars.into_iter();
            let args = vars.map(|var| self.expr_of(ExprKind::Var(var), nowhere));
            let args = args.collect();
            let callee = Box::new(self.expr_of(ExprKind::Builtin(name), nowhere));
            let call = self.expr_of(ExprKind::Call { callee, args }, nowhere);
            value = Some(match value.take() {
                None => call,
                Some(fewer) => {
                    let cond = Box::new(self.expr_of(ExprKind::Given(count - 1), nowhere));
                    let (then, otherwise) = (self.block_of(call), Some(self.block_of(fewer)));
                    let kind = ExprKind::If {
                        cond,
                        then,
                        otherwise,
                    };
                    self.expr_of(kind, nowhere)
                }
            });
        }
        let value = value.expect("there is at least one way to call it");
        self.program.fns[func].body = self.block_of(value);
        self.wrappers.insert(name, func);
        func
    }

    fn block_of(&mut self, value: Expr) -> Block {
        let (at, id) = (value.at, self.id());
        let kind = StmtKind::Expr(value);
        let stmts = vec![Stmt { kind, at, id }];
        Block { stmts, env: None }
    }

    /// `self`: what this pawction was called through, or else what the one around it was.
    fn itself(&mut self) -> ExprKind {
        let mut chain = Vec::new();
        for i in (1..self.fns.len()).rev() {
            let func = self.fns[i];
            let var = match self.program.fns[func].itself {
                Some(var) => var,
                None => {
                    let env = self.program.fns[func].env;
                    let var = self.program.new_var("self", func, env);
                    self.program.vars[var].param = true;
                    self.program.fns[func].itself = Some(var);
                    var
                }
            };
            chain.push(self.used(var));
        }
        ExprKind::Itself(chain)
    }

    fn exprs(&mut self, exprs: &[ast::Expr]) -> Result<Vec<Expr>> {
        exprs.iter().map(|expr| self.expr(expr)).collect()
    }

    fn boxed(&mut self, expr: &ast::Expr) -> Result<Box<Expr>> {
        Ok(Box::new(self.expr(expr)?))
    }

    fn expr(&mut self, expr: &ast::Expr) -> Result<Expr> {
        let span = expr.span;
        let kind = match &expr.kind {
            ast::ExprKind::Null => ExprKind::Null,
            ast::ExprKind::Bool(b) => ExprKind::Bool(*b),
            ast::ExprKind::Number(n) => ExprKind::Number(*n),
            ast::ExprKind::Str(s) => ExprKind::Text(self.program.texts.get(s)),
            ast::ExprKind::Template(parts) => ExprKind::Template(self.exprs(parts)?),
            ast::ExprKind::Ident(name) => match self.resolve(name, span)? {
                Some(Binding::Var(var)) => {
                    let about = &self.program.vars[var];
                    let ahead = about.ahead.filter(|_| !about.maybe_unset);
                    match about.constant.or(ahead) {
                        Some(constant) => constant.kind(),
                        None => ExprKind::Var(var),
                    }
                }
                Some(Binding::Builtin(name)) => ExprKind::Pawction(self.wrapper(name)),
                Some(Binding::Constant(value)) => ExprKind::Number(value),
                None => ExprKind::Unknown(format!("`{name}` hasn't been `scratch`ed yet")),
            },
            ast::ExprKind::Itself => self.itself(),
            ast::ExprKind::Array(items) => ExprKind::Array(self.exprs(items)?),
            ast::ExprKind::Object(entries) => {
                let mut out = Vec::with_capacity(entries.len());
                for (key, value) in entries {
                    let key = match &key.kind {
                        ast::ExprKind::Str(s) => Key::Text(self.program.texts.get(s)),
                        _ => Key::Expr(self.expr(key)?),
                    };
                    out.push((key, self.expr(value)?));
                }
                ExprKind::Object(out)
            }
            ast::ExprKind::Unary { op, operand } => ExprKind::Unary(*op, self.boxed(operand)?),
            ast::ExprKind::Binary { op, left, right } => {
                ExprKind::Binary(*op, self.boxed(left)?, self.boxed(right)?)
            }
            ast::ExprKind::If {
                cond,
                then,
                otherwise,
            } => {
                let cond = self.boxed(cond)?;
                let then = self.block(then)?;
                let otherwise = match otherwise.as_deref() {
                    None => None,
                    Some(Else::Block(block)) => Some(self.block(block)?),
                    Some(Else::If(next)) => {
                        let next = self.expr(next)?;
                        Some(self.block_of(next))
                    }
                };
                ExprKind::If {
                    cond,
                    then,
                    otherwise,
                }
            }
            ast::ExprKind::Switch {
                subject,
                arms,
                otherwise,
            } => {
                let subject = self.boxed(subject)?;
                let mut out = Vec::with_capacity(arms.len());
                for arm in arms {
                    out.push((self.exprs(&arm.labels)?, self.block(&arm.body)?));
                }
                let otherwise = otherwise.as_ref().map(|block| self.block(block));
                ExprKind::Switch {
                    subject,
                    arms: out,
                    otherwise: otherwise.transpose()?,
                }
            }
            ast::ExprKind::Try {
                body,
                binding,
                handler,
            } => {
                let func = self.func();
                self.program.fns[func].has_try = true;
                let body = self.block(body)?;
                let env = self.scope().env;
                self.open(env, &[]);
                let var = binding.as_ref().map(|name| {
                    self.scope().declared.insert(name.name.to_string());
                    self.declare(&name.name)
                });
                let handler = self.block(handler)?;
                self.scopes.pop();
                ExprKind::Try { body, var, handler }
            }
            ast::ExprKind::Function(def) => ExprKind::Pawction(self.function(def, span)?),
            ast::ExprKind::Call { callee, args } => {
                let builtin = match &callee.kind {
                    ast::ExprKind::Ident(name) => match self.resolve(name, callee.span)? {
                        Some(Binding::Builtin(name)) => Some(name),
                        _ => None,
                    },
                    _ => None,
                };
                let callee = match builtin {
                    Some(name) => Box::new(self.expr_of(ExprKind::Builtin(name), callee.span)),
                    None => self.boxed(callee)?,
                };
                ExprKind::Call {
                    callee,
                    args: self.exprs(args)?,
                }
            }
            ast::ExprKind::Index { object, index } => {
                let object = self.boxed(object)?;
                match &index.kind {
                    ast::ExprKind::Str(name) => {
                        ExprKind::Member(object, self.program.texts.get(name))
                    }
                    _ => ExprKind::Index(object, self.boxed(index)?),
                }
            }
            ast::ExprKind::Member { object, name } => {
                ExprKind::Member(self.boxed(object)?, self.program.texts.get(&name.name))
            }
        };
        Ok(self.expr_of(kind, span))
    }
}

impl Scope {
    /// Whether a pawction being written in the current statement can't be called before `name` is
    /// there.
    fn settles(&self, name: &str) -> bool {
        self.first.get(name).is_some_and(|&first| {
            first >= self.current && self.inert[self.current..=first].iter().all(|&inert| inert)
        })
    }
}

/// Whether running this can't call anything the program defines.
fn is_inert(stmt: &ast::Stmt) -> bool {
    match &stmt.kind {
        ast::StmtKind::FnDecl { .. } | ast::StmtKind::Import { .. } => true,
        ast::StmtKind::Let { value, .. } => is_inert_expr(value),
        _ => false,
    }
}

fn is_inert_expr(expr: &ast::Expr) -> bool {
    use ast::ExprKind::*;
    match &expr.kind {
        Null | Bool(_) | Number(_) | Str(_) | Ident(_) | Itself | Function(_) => true,
        Template(items) | Array(items) => items.iter().all(is_inert_expr),
        Object(entries) => entries
            .iter()
            .all(|(key, value)| is_inert_expr(key) && is_inert_expr(value)),
        Unary { operand, .. } => is_inert_expr(operand),
        Binary { left, right, .. } => is_inert_expr(left) && is_inert_expr(right),
        Index { object, index } => is_inert_expr(object) && is_inert_expr(index),
        Member { object, .. } => is_inert_expr(object),
        If { .. } | Switch { .. } | Try { .. } | Call { .. } => false,
    }
}

/// The names at the top of a file that get a value of their own after its imports, before anything
/// can have looked at what they would have been imported as.
fn replaced(stmts: &[ast::Stmt]) -> HashSet<String> {
    let is_import = |stmt: &ast::Stmt| matches!(stmt.kind, ast::StmtKind::Import { .. });
    // An import could replace the names above it.
    let start = stmts.iter().rposition(is_import).map_or(0, |last| last + 1);
    // Something that runs before it may have used them already.
    let runs = |stmt: &ast::Stmt| !is_import(stmt) && !is_inert(stmt);
    if stmts[..start].iter().any(runs) {
        return HashSet::new();
    }
    let mut out = HashSet::new();
    let mut used = HashSet::new();
    for stmt in &stmts[start..] {
        let name = match &stmt.kind {
            ast::StmtKind::FnDecl { name, .. } => name,
            ast::StmtKind::Let { name, value, .. } if only_looks_at(value, &mut used) => name,
            _ => break,
        };
        if !used.contains(&*name.name) {
            out.insert(name.name.to_string());
        }
    }
    out
}

/// Whether evaluating an expression can't run any pawction. Adds the names that it looks at.
fn only_looks_at(expr: &ast::Expr, used: &mut HashSet<String>) -> bool {
    use ast::ExprKind::*;
    match &expr.kind {
        Null | Bool(_) | Number(_) | Str(_) | Itself | Function(_) => true,
        Ident(name) => {
            used.insert(name.to_string());
            true
        }
        Template(items) | Array(items) => items.iter().all(|e| only_looks_at(e, used)),
        Object(entries) => (entries.iter())
            .all(|(key, value)| only_looks_at(key, used) && only_looks_at(value, used)),
        Unary { operand: inner, .. } | Member { object: inner, .. } => only_looks_at(inner, used),
        Binary { left, right, .. } => only_looks_at(left, used) && only_looks_at(right, used),
        Index { object, index } => only_looks_at(object, used) && only_looks_at(index, used),
        If { .. } | Switch { .. } | Try { .. } | Call { .. } => false,
    }
}

fn note_changed(stmts: &[ast::Stmt], out: &mut HashSet<String>) {
    for stmt in stmts {
        match &stmt.kind {
            ast::StmtKind::Let { value, .. } | ast::StmtKind::Throw { value } => {
                note_changed_in(value, out);
            }
            ast::StmtKind::Assign { target, value, .. } => {
                if let ast::ExprKind::Ident(name) = &target.kind {
                    out.insert(name.to_string());
                }
                note_changed_in(target, out);
                note_changed_in(value, out);
            }
            ast::StmtKind::Return { value } => {
                value.iter().for_each(|value| note_changed_in(value, out));
            }
            ast::StmtKind::FnDecl { func, .. } => note_changed_by(func, out),
            ast::StmtKind::Loop { cond, body } => {
                cond.iter().for_each(|cond| note_changed_in(cond, out));
                note_changed(&body.stmts, out);
            }
            ast::StmtKind::ForIn { iter, body, .. } => {
                note_changed_in(iter, out);
                note_changed(&body.stmts, out);
            }
            ast::StmtKind::Expr(expr) => note_changed_in(expr, out),
            ast::StmtKind::Import { .. } | ast::StmtKind::Break | ast::StmtKind::Continue => {}
        }
    }
}

fn note_changed_by(def: &FuncDef, out: &mut HashSet<String>) {
    for default in def.params.iter().filter_map(|p| p.default.as_ref()) {
        note_changed_in(default, out);
    }
    note_changed(&def.body.stmts, out);
}

fn note_changed_in(expr: &ast::Expr, out: &mut HashSet<String>) {
    use ast::ExprKind::*;
    match &expr.kind {
        Null | Bool(_) | Number(_) | Str(_) | Ident(_) | Itself => {}
        Template(items) | Array(items) => items.iter().for_each(|e| note_changed_in(e, out)),
        Object(entries) => {
            for (key, value) in entries {
                note_changed_in(key, out);
                note_changed_in(value, out);
            }
        }
        Unary { operand: inner, .. } | Member { object: inner, .. } => note_changed_in(inner, out),
        Binary { left, right, .. } => {
            note_changed_in(left, out);
            note_changed_in(right, out);
        }
        Index { object, index } => {
            note_changed_in(object, out);
            note_changed_in(index, out);
        }
        If {
            cond,
            then,
            otherwise,
        } => {
            note_changed_in(cond, out);
            note_changed(&then.stmts, out);
            match otherwise.as_deref() {
                Some(Else::If(next)) => note_changed_in(next, out),
                Some(Else::Block(block)) => note_changed(&block.stmts, out),
                None => {}
            }
        }
        Switch {
            subject,
            arms,
            otherwise,
        } => {
            note_changed_in(subject, out);
            for block in arms.iter().map(|arm| &arm.body).chain(otherwise) {
                note_changed(&block.stmts, out);
            }
        }
        Try { body, handler, .. } => {
            note_changed(&body.stmts, out);
            note_changed(&handler.stmts, out);
        }
        Function(def) => note_changed_by(def, out),
        Call { callee, args } => {
            note_changed_in(callee, out);
            args.iter().for_each(|e| note_changed_in(e, out));
        }
    }
}
