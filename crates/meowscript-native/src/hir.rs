//! A whole program, all its files together, with every name resolved to a number.

use meowscript::ast::{BinaryOp, UnaryOp};
use meowscript::types::Type;
use std::collections::HashMap;

pub type VarId = usize;
pub type FnId = usize;
/// A pawction, or one round of a loop: where variables that inner pawctions use are made anew.
pub type EnvId = usize;
/// A text that the program contains. Equal ones have the same number.
pub type Text = usize;

#[derive(Default)]
pub struct Program {
    pub files: Vec<File>,
    pub vars: Vec<Var>,
    pub fns: Vec<Function>,
    pub envs: Vec<Env>,
    pub texts: Texts,
    /// How many numbers have been given out for [`Expr::id`] and [`Stmt::id`].
    pub ids: usize,
}

pub struct File {
    pub name: String,
    pub source: String,
    /// The pawction that stands for the file's top level.
    pub main: FnId,
}

#[derive(Default)]
pub struct Texts {
    known: HashMap<String, Text>,
    pub all: Vec<String>,
}

impl Block {
    fn has_break(&self) -> bool {
        self.stmts.iter().any(|stmt| match &stmt.kind {
            StmtKind::Break => true,
            StmtKind::Loop { .. } | StmtKind::ForIn { .. } => false,
            StmtKind::Set { value, .. } => value.has_break(),
            StmtKind::Expr(expr) | StmtKind::Throw(expr) => expr.has_break(),
            StmtKind::Return(value) => value.as_ref().is_some_and(Expr::has_break),
            StmtKind::SetIndex {
                object,
                index,
                value,
                ..
            } => object.has_break() || index.has_break() || value.has_break(),
            StmtKind::SetMember { object, value, .. } => object.has_break() || value.has_break(),
            StmtKind::Continue | StmtKind::Run(_) => false,
        })
    }
}

impl Stmt {
    /// Whether nothing after this can run once it has started.
    pub fn never_ends(&self) -> bool {
        match &self.kind {
            StmtKind::Return(_) | StmtKind::Break | StmtKind::Continue | StmtKind::Throw(_) => true,
            StmtKind::Loop { cond: None, body } => !body.has_break(),
            _ => false,
        }
    }
}

impl Expr {
    /// Whether a `hiss` in here can leave the loop around it.
    fn has_break(&self) -> bool {
        use ExprKind::*;
        match &self.kind {
            Null | Bool(_) | Number(_) | Text(_) | Var(_) | Pawction(_) | Builtin(_) | Given(_)
            | Itself(_) | Unknown(_) => false,
            Template(items) | Array(items) => items.iter().any(Expr::has_break),
            Object(entries) => entries.iter().any(|(key, value)| {
                value.has_break() || matches!(key, Key::Expr(key) if key.has_break())
            }),
            Unary(_, inner) | Member(inner, _) => inner.has_break(),
            Binary(_, a, b) | Index(a, b) => a.has_break() || b.has_break(),
            If {
                cond,
                then,
                otherwise,
            } => {
                cond.has_break()
                    || then.has_break()
                    || otherwise.as_ref().is_some_and(Block::has_break)
            }
            Switch {
                subject,
                arms,
                otherwise,
            } => {
                subject.has_break()
                    || arms.iter().any(|(_, block)| block.has_break())
                    || otherwise.as_ref().is_some_and(Block::has_break)
            }
            Try { body, handler, .. } => body.has_break() || handler.has_break(),
            Call { callee, args } => callee.has_break() || args.iter().any(Expr::has_break),
        }
    }
}

impl Texts {
    pub fn get(&mut self, text: &str) -> Text {
        if let Some(&known) = self.known.get(text) {
            return known;
        }
        self.all.push(text.to_string());
        self.known.insert(text.to_string(), self.all.len() - 1);
        self.all.len() - 1
    }
}

pub struct Var {
    pub name: String,
    pub func: FnId,
    /// The round or call that has its own copy. `None` at the top level of a file, outside loops.
    pub env: Option<EnvId>,
    /// A pawction inside the one it belongs to uses it.
    pub captured: bool,
    pub declarations: u32,
    pub changed: bool,
    pub param: bool,
    /// Something may look at it before its `scratch` has run.
    pub maybe_unset: bool,
    pub init: Option<FnId>,
    /// What it was said to hold.
    pub ty: Option<Type>,
    /// The one plain value that it ever has.
    pub constant: Option<Constant>,
    /// The same, for pawctions that are written before its `scratch` but can't run before it.
    pub ahead: Option<Constant>,
}

#[derive(Clone, Copy)]
pub enum Constant {
    Null,
    Bool(bool),
    Number(f64),
    Text(Text),
}

impl Constant {
    /// What an expression always comes to, if that's a plain value that is easy to see.
    pub fn of(expr: &Expr) -> Option<Constant> {
        Some(match &expr.kind {
            ExprKind::Null => Constant::Null,
            ExprKind::Bool(b) => Constant::Bool(*b),
            ExprKind::Number(n) => Constant::Number(*n),
            ExprKind::Text(text) => Constant::Text(*text),
            ExprKind::Unary(UnaryOp::Neg, inner) => match Constant::of(inner)? {
                Constant::Number(n) if n != 0.0 => Constant::Number(-n),
                _ => return None,
            },
            ExprKind::Binary(op, a, b) => {
                let (a, b) = (Constant::small(a)?, Constant::small(b)?);
                let value = match op {
                    BinaryOp::Add => a + b,
                    BinaryOp::Sub => a - b,
                    BinaryOp::BitAnd => a & b,
                    BinaryOp::BitOr => a | b,
                    BinaryOp::Shl if b < 20 => a << b,
                    _ => return None,
                };
                Constant::Number(value as f64)
            }
            _ => return None,
        })
    }

    fn small(expr: &Expr) -> Option<i64> {
        match Constant::of(expr)? {
            Constant::Number(n) if n.fract() == 0.0 && (0.0..2147483648.0).contains(&n) => {
                Some(n as i64)
            }
            _ => None,
        }
    }

    pub fn kind(self) -> ExprKind {
        match self {
            Constant::Null => ExprKind::Null,
            Constant::Bool(b) => ExprKind::Bool(b),
            Constant::Number(n) => ExprKind::Number(n),
            Constant::Text(text) => ExprKind::Text(text),
        }
    }
}

impl Program {
    pub fn new_var(&mut self, name: &str, func: FnId, env: Option<EnvId>) -> VarId {
        self.vars.push(Var {
            name: name.to_string(),
            func,
            env,
            captured: false,
            declarations: 1,
            changed: false,
            param: false,
            maybe_unset: false,
            init: None,
            ty: None,
            constant: None,
            ahead: None,
        });
        self.vars.len() - 1
    }

    /// The pawction that an expression certainly stands for.
    pub fn pawction(&self, expr: &Expr) -> Option<FnId> {
        match expr.kind {
            ExprKind::Pawction(func) => Some(func),
            ExprKind::Var(var) => self.vars[var].pawction(),
            _ => None,
        }
    }
}

impl Var {
    /// The one pawction it stands for, if it's a name for one and nothing else.
    pub fn pawction(&self) -> Option<FnId> {
        self.init
            .filter(|_| self.declarations == 1 && !self.changed && !self.maybe_unset)
    }
}

pub struct Function {
    pub name: Option<String>,
    pub params: Vec<Param>,
    /// What it was said to give, and where.
    pub returns: Option<(Type, At)>,
    pub body: Block,
    /// Where it was written: what its variables from outside are found through.
    pub outside: Option<EnvId>,
    pub env: Option<EnvId>,
    pub itself: Option<VarId>,
    pub has_try: bool,
    pub at: At,
}

impl Function {
    /// Whether this is what a built-in turns into when it's used as a value.
    pub fn wraps_builtin(&self) -> bool {
        self.name.as_ref().is_some_and(|name| name.starts_with('!'))
    }

    /// The fewest arguments that it takes.
    pub fn least(&self) -> usize {
        self.params.iter().filter(|p| p.default.is_none()).count()
    }
}

pub struct Param {
    pub var: VarId,
    /// The variable that has it once its type is checked, if it was given one, and its name.
    pub checked: Option<(VarId, At)>,
    pub default: Option<Expr>,
}

pub struct Env {
    pub outside: Option<EnvId>,
}

/// A place in the source, as a range of bytes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct At {
    pub file: usize,
    pub start: usize,
    pub end: usize,
}

#[derive(Default)]
pub struct Block {
    pub stmts: Vec<Stmt>,
    /// Set when every run of the block needs new variables.
    pub env: Option<EnvId>,
}

pub struct Stmt {
    pub kind: StmtKind,
    pub at: At,
    pub id: usize,
}

pub enum StmtKind {
    /// `scratch` and `amew` of a variable.
    Set {
        var: VarId,
        /// The name.
        target: At,
        value: Expr,
        declares: bool,
    },
    SetIndex {
        /// The place that is changed, without the new value.
        target: At,
        object: Expr,
        index: Expr,
        op: Option<BinaryOp>,
        value: Expr,
    },
    SetMember {
        target: At,
        object: Expr,
        name: Text,
        op: Option<BinaryOp>,
        value: Expr,
    },
    Return(Option<Expr>),
    Break,
    Continue,
    Loop {
        cond: Option<Expr>,
        body: Block,
    },
    ForIn {
        var: VarId,
        iter: Expr,
        env: EnvId,
        body: Block,
    },
    Throw(Expr),
    Expr(Expr),
    /// The first `pawckage` of a file.
    Run(usize),
}

pub struct Expr {
    pub kind: ExprKind,
    pub at: At,
    pub id: usize,
}

pub enum ExprKind {
    Null,
    Bool(bool),
    Number(f64),
    Text(Text),
    Template(Vec<Expr>),
    Var(VarId),
    Pawction(FnId),
    Builtin(&'static str),
    /// Whether the call around this gave more than so many arguments.
    Given(usize),
    /// `self`: the first of these that is there.
    Itself(Vec<VarId>),
    Array(Vec<Expr>),
    Object(Vec<(Key, Expr)>),
    Unary(UnaryOp, Box<Expr>),
    Binary(BinaryOp, Box<Expr>, Box<Expr>),
    If {
        cond: Box<Expr>,
        then: Block,
        otherwise: Option<Block>,
    },
    Switch {
        subject: Box<Expr>,
        arms: Vec<(Vec<Expr>, Block)>,
        otherwise: Option<Block>,
    },
    Try {
        body: Block,
        var: Option<VarId>,
        handler: Block,
    },
    Call {
        callee: Box<Expr>,
        args: Vec<Expr>,
    },
    Index(Box<Expr>, Box<Expr>),
    Member(Box<Expr>, Text),
    /// A name that nothing has: an error if the program gets here.
    Unknown(String),
}

pub enum Key {
    Text(Text),
    Expr(Expr),
}

/// A piece of a pawction.
#[derive(Clone, Copy)]
pub enum Part<'a> {
    Stmt(&'a Stmt),
    Expr(&'a Expr),
}

/// Goes over everything in a pawction, but not in the pawctions inside it.
pub fn each_in_function<'a>(func: &'a Function, look: &mut dyn FnMut(Part<'a>)) {
    for default in func.params.iter().filter_map(|p| p.default.as_ref()) {
        each_in_expr(default, look);
    }
    each_in_block(&func.body, look);
}

fn each_in_block<'a>(block: &'a Block, look: &mut dyn FnMut(Part<'a>)) {
    for stmt in &block.stmts {
        look(Part::Stmt(stmt));
        match &stmt.kind {
            StmtKind::Set { value, .. } => each_in_expr(value, look),
            StmtKind::SetIndex {
                object,
                index,
                value,
                ..
            } => [object, index, value]
                .into_iter()
                .for_each(|e| each_in_expr(e, look)),
            StmtKind::SetMember { object, value, .. } => {
                each_in_expr(object, look);
                each_in_expr(value, look);
            }
            StmtKind::Return(value) => value.iter().for_each(|e| each_in_expr(e, look)),
            StmtKind::Loop { cond, body } => {
                cond.iter().for_each(|e| each_in_expr(e, look));
                each_in_block(body, look);
            }
            StmtKind::ForIn { iter, body, .. } => {
                each_in_expr(iter, look);
                each_in_block(body, look);
            }
            StmtKind::Throw(value) | StmtKind::Expr(value) => each_in_expr(value, look),
            StmtKind::Break | StmtKind::Continue | StmtKind::Run(_) => {}
        }
    }
}

fn each_in_expr<'a>(expr: &'a Expr, look: &mut dyn FnMut(Part<'a>)) {
    use ExprKind::*;
    look(Part::Expr(expr));
    match &expr.kind {
        Null | Bool(_) | Number(_) | Text(_) | Var(_) | Pawction(_) | Builtin(_) | Given(_)
        | Itself(_) | Unknown(_) => {}
        Template(items) | Array(items) => items.iter().for_each(|e| each_in_expr(e, look)),
        Object(entries) => {
            for (key, value) in entries {
                if let Key::Expr(key) = key {
                    each_in_expr(key, look);
                }
                each_in_expr(value, look);
            }
        }
        Unary(_, inner) | Member(inner, _) => each_in_expr(inner, look),
        Binary(_, a, b) | Index(a, b) => {
            each_in_expr(a, look);
            each_in_expr(b, look);
        }
        If {
            cond,
            then,
            otherwise,
        } => {
            each_in_expr(cond, look);
            each_in_block(then, look);
            otherwise.iter().for_each(|b| each_in_block(b, look));
        }
        Switch {
            subject,
            arms,
            otherwise,
        } => {
            each_in_expr(subject, look);
            for (labels, block) in arms {
                labels.iter().for_each(|e| each_in_expr(e, look));
                each_in_block(block, look);
            }
            otherwise.iter().for_each(|b| each_in_block(b, look));
        }
        Try { body, handler, .. } => {
            each_in_block(body, look);
            each_in_block(handler, look);
        }
        Call { callee, args } => {
            each_in_expr(callee, look);
            args.iter().for_each(|e| each_in_expr(e, look));
        }
    }
}
