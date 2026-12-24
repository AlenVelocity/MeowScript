use crate::span::Span;
use crate::text::Str;
use crate::types::Type;
use std::fmt;
use std::rc::Rc;

#[derive(Clone, Debug, PartialEq)]
pub struct Program {
    pub stmts: Vec<Stmt>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Block {
    pub stmts: Vec<Stmt>,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Ident {
    pub name: Str,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Stmt {
    pub kind: StmtKind,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub enum StmtKind {
    Let {
        name: Ident,
        ty: Option<Type>,
        value: Expr,
    },
    /// `target` is an `Ident`, `Index`, or `Member` expression; the parser checks. `op` is the
    /// `+` of `+=`.
    Assign {
        target: Expr,
        op: Option<BinaryOp>,
        value: Expr,
    },
    Return {
        value: Option<Expr>,
    },
    Import {
        path: String,
        span: Span,
    },
    Break,
    Continue,
    FnDecl {
        name: Ident,
        func: Rc<FuncDef>,
    },
    Loop {
        cond: Option<Expr>,
        body: Block,
    },
    ForIn {
        var: Ident,
        iter: Expr,
        body: Block,
    },
    Throw {
        value: Expr,
    },
    Expr(Expr),
}

/// Shared through `Rc` so closures don't clone the body on every evaluation of a `pawction` expression.
#[derive(Clone, Debug, PartialEq)]
pub struct FuncDef {
    pub name: Option<Str>,
    pub params: Vec<Param>,
    /// What it gives, and where that is written.
    pub returns: Option<(Type, Span)>,
    pub body: Block,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Param {
    pub name: Ident,
    pub ty: Option<Type>,
    pub default: Option<Expr>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Expr {
    pub kind: ExprKind,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ExprKind {
    Null,
    Bool(bool),
    Number(f64),
    Str(Str),
    /// The pieces of a `text with ${values}` in order, the text as `Str`.
    Template(Vec<Expr>),
    Ident(Str),
    /// `self`: what a pawction was called through.
    Itself,
    Array(Vec<Expr>),
    Object(Vec<(Expr, Expr)>),
    Unary {
        op: UnaryOp,
        operand: Box<Expr>,
    },
    Binary {
        op: BinaryOp,
        left: Box<Expr>,
        right: Box<Expr>,
    },
    If {
        cond: Box<Expr>,
        then: Block,
        otherwise: Option<Box<Else>>,
    },
    /// `sniff`. The labels are literals and names; the parser checks.
    Switch {
        subject: Box<Expr>,
        arms: Vec<SwitchArm>,
        otherwise: Option<Block>,
    },
    /// `curious` and `caught`.
    Try {
        body: Block,
        binding: Option<Ident>,
        handler: Block,
    },
    Function(Rc<FuncDef>),
    Call {
        callee: Box<Expr>,
        args: Vec<Expr>,
    },
    Index {
        object: Box<Expr>,
        index: Box<Expr>,
    },
    Member {
        object: Box<Expr>,
        name: Ident,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct SwitchArm {
    pub labels: Vec<Expr>,
    pub body: Block,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Else {
    If(Expr),
    Block(Block),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnaryOp {
    Neg,
    Not,
    Typeof,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BinaryOp {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Eq,
    NotEq,
    Lt,
    Gt,
    LtEq,
    GtEq,
    BitAnd,
    BitOr,
    BitXor,
    Shl,
    Shr,
    And,
    Or,
    In,
}

/// `a + b + c` is nested on the left as deep as it is long, and dropping it one inside the other
/// would need as much stack.
impl Drop for Expr {
    fn drop(&mut self) {
        let mut next = self.kind.take_first();
        while let Some(mut expr) = next {
            next = expr.kind.take_first();
        }
    }
}

impl ExprKind {
    /// Takes out the operand that a chain goes on in.
    fn take_first(&mut self) -> Option<Expr> {
        let first = match self {
            ExprKind::Binary { left: first, .. }
            | ExprKind::Call { callee: first, .. }
            | ExprKind::Index { object: first, .. }
            | ExprKind::Member { object: first, .. } => &mut **first,
            ExprKind::If {
                otherwise: Some(otherwise),
                ..
            } => match &mut **otherwise {
                Else::If(next) => next,
                Else::Block(_) => return None,
            },
            _ => return None,
        };
        let nothing = Expr {
            kind: ExprKind::Null,
            span: first.span,
        };
        Some(std::mem::replace(first, nothing))
    }
}

impl BinaryOp {
    /// Left and right binding powers. Right is one higher so every operator is left-associative.
    pub fn binding_power(self) -> (u8, u8) {
        use BinaryOp::*;
        let base = match self {
            Or => 1,
            And => 3,
            Eq | NotEq => 5,
            Lt | Gt | LtEq | GtEq | In => 7,
            BitOr => 9,
            BitXor => 11,
            BitAnd => 13,
            Shl | Shr => 15,
            Add | Sub => 17,
            Mul | Div | Rem => 19,
        };
        (base, base + 1)
    }

    /// How `amew` writes changing something by this, if it can.
    pub fn assign_symbol(self) -> Option<&'static str> {
        use BinaryOp::*;
        Some(match self {
            Add => "+=",
            Sub => "-=",
            Mul => "*=",
            Div => "/=",
            Rem => "%=",
            BitAnd => "&=",
            BitOr => "|=",
            BitXor => "^=",
            Shl => "<<=",
            Shr => ">>=",
            Eq | NotEq | Lt | Gt | LtEq | GtEq | And | Or | In => return None,
        })
    }

    pub fn symbol(self) -> &'static str {
        use BinaryOp::*;
        match self {
            Add => "+",
            Sub => "-",
            Mul => "*",
            Div => "/",
            Rem => "%",
            Eq => "==",
            NotEq => "!=",
            Lt => "<",
            Gt => ">",
            LtEq => "<=",
            GtEq => ">=",
            BitAnd => "&",
            BitOr => "|",
            BitXor => "^",
            Shl => "<<",
            Shr => ">>",
            And => "&&",
            Or => "||",
            In => "~",
        }
    }
}

impl UnaryOp {
    pub fn symbol(self) -> &'static str {
        match self {
            UnaryOp::Neg => "-",
            UnaryOp::Not => "!",
            UnaryOp::Typeof => "furreal",
        }
    }
}

impl fmt::Display for BinaryOp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.symbol())
    }
}

impl fmt::Display for UnaryOp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.symbol())
    }
}

impl Expr {
    pub fn ends_with_block(&self) -> bool {
        matches!(
            self.kind,
            ExprKind::If { .. }
                | ExprKind::Switch { .. }
                | ExprKind::Try { .. }
                | ExprKind::Function(_)
        )
    }
}
