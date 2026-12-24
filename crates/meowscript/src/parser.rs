//! Recursive descent with Pratt precedence climbing. Stops at the first error.

use crate::ast::*;
use crate::error::{Error, Result};
use crate::lexer::tokenize;
use crate::span::Span;
use crate::text::Str;
use crate::token::{Token, TokenKind};
use crate::types::{Kind, Type};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

pub fn parse(source: &str) -> Result<Program> {
    let tokens = tokenize(source)?;
    Parser {
        tokens,
        pos: 0,
        depth: 0,
    }
    .program()
}

/// The parser and the compiler recurse once per level, so a program can't be nested without limit.
/// In a browser there is much less stack for that: a Safari worker's ends after 81 levels.
pub(crate) const MAX_NESTING: usize = if cfg!(target_family = "wasm") {
    60
} else {
    200
};

/// `scratch`ing a name again in the same scope gives the same variable another value, so it can't
/// have another type.
fn one_type_each(params: &[Param], stmts: &[Stmt]) -> Result<()> {
    let params = params.iter().map(|param| (&param.name, param.ty));
    let names = params.chain(stmts.iter().filter_map(|stmt| match &stmt.kind {
        StmtKind::Let { name, ty, .. } => Some((name, *ty)),
        StmtKind::FnDecl { name, .. } => Some((name, None)),
        _ => None,
    }));
    if names.clone().all(|(_, ty)| ty.is_none()) {
        return Ok(());
    }
    let mut known: HashMap<&str, Option<Type>> = HashMap::new();
    for (name, ty) in names {
        if *known.entry(&name.name).or_insert(ty) != ty {
            return Err(Error::syntax(
                format!(
                    "`{}` is already here with another type; give both the same one, or pick another name",
                    name.name
                ),
                name.span,
            ));
        }
    }
    Ok(())
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    depth: usize,
}

impl Parser {
    fn peek(&self) -> &Token {
        &self.tokens[self.pos.min(self.tokens.len() - 1)]
    }

    fn peek_kind(&self) -> &TokenKind {
        &self.peek().kind
    }

    fn peek_at(&self, n: usize) -> &TokenKind {
        &self.tokens[(self.pos + n).min(self.tokens.len() - 1)].kind
    }

    fn at_eof(&self) -> bool {
        matches!(self.peek_kind(), TokenKind::Eof)
    }

    fn advance(&mut self) -> Token {
        let tok = self.peek().clone();
        if !self.at_eof() {
            self.pos += 1;
        }
        tok
    }

    fn at(&self, kind: &TokenKind) -> bool {
        self.peek_kind() == kind
    }

    fn eat(&mut self, kind: &TokenKind) -> Option<Token> {
        if self.at(kind) {
            Some(self.advance())
        } else {
            None
        }
    }

    fn expect(&mut self, kind: &TokenKind, context: &str) -> Result<Token> {
        if self.at(kind) {
            Ok(self.advance())
        } else {
            Err(self.error_here(format!(
                "expected `{}` {context}, found {}",
                kind.symbol(),
                self.peek_kind()
            )))
        }
    }

    fn expect_ident(&mut self, context: &str) -> Result<Ident> {
        match self.peek_kind() {
            TokenKind::Ident(_) => {
                let tok = self.advance();
                let TokenKind::Ident(name) = tok.kind else {
                    unreachable!()
                };
                Ok(Ident {
                    name: name.into(),
                    span: tok.span,
                })
            }
            found => {
                let msg = match found {
                    k if TokenKind::keyword(k.symbol()).is_some() => format!(
                        "expected a name {context}, found the keyword `{}` (keywords can't be used as names)",
                        k.symbol()
                    ),
                    k => format!("expected a name {context}, found {k}"),
                };
                Err(self.error_here(msg))
            }
        }
    }

    fn error_here(&self, message: impl Into<String>) -> Error {
        let tok = self.peek();
        let err = Error::syntax(message, tok.span);
        if self.at_eof() { err.incomplete() } else { err }
    }

    fn nested<T>(&mut self, parse: impl FnOnce(&mut Self) -> Result<T>) -> Result<T> {
        if self.depth == MAX_NESTING {
            return Err(Error::syntax(
                format!("this is nested more than {MAX_NESTING} levels deep"),
                self.peek().span,
            ));
        }
        self.depth += 1;
        let result = parse(self);
        self.depth -= 1;
        result
    }

    fn program(&mut self) -> Result<Program> {
        let mut stmts = Vec::new();
        while !self.at_eof() {
            stmts.push(self.statement()?);
        }
        one_type_each(&[], &stmts)?;
        Ok(Program { stmts })
    }

    fn block(&mut self, context: &str) -> Result<Block> {
        let open = self.expect(&TokenKind::LBrace, context)?;
        let mut stmts = Vec::new();
        while !self.at(&TokenKind::RBrace) {
            if self.at_eof() {
                return Err(
                    Error::syntax("this block never closes; it needs a `}`", open.span)
                        .incomplete(),
                );
            }
            stmts.push(self.statement()?);
        }
        let close = self.advance();
        one_type_each(&[], &stmts)?;
        Ok(Block {
            stmts,
            span: open.span.to(close.span),
        })
    }

    fn statement(&mut self) -> Result<Stmt> {
        self.nested(Self::statement_inner)
    }

    fn statement_inner(&mut self) -> Result<Stmt> {
        let start = self.peek().span;
        let kind = match self.peek_kind() {
            TokenKind::Scratch => self.let_stmt()?,
            TokenKind::Amew => self.assign_stmt()?,
            TokenKind::Tail => self.return_stmt()?,
            TokenKind::Pawckage => self.import_stmt()?,
            TokenKind::Hiss => {
                self.advance();
                self.end_statement("`hiss`")?;
                StmtKind::Break
            }
            TokenKind::Continue => {
                self.advance();
                self.end_statement("`continue`")?;
                StmtKind::Continue
            }
            TokenKind::Pawction if matches!(self.peek_at(1), TokenKind::Ident(_)) => {
                self.fn_decl()?
            }
            TokenKind::Furrever => self.loop_stmt()?,
            TokenKind::Fur => self.for_stmt()?,
            TokenKind::Yowl => self.throw_stmt()?,
            TokenKind::Semicolon => {
                return Err(self.error_here("stray `;`; there is no statement before it"));
            }
            _ => {
                let expr = self.expression(0)?;
                if expr.ends_with_block() {
                    self.eat(&TokenKind::Semicolon);
                } else {
                    self.end_statement("this expression")?;
                }
                StmtKind::Expr(expr)
            }
        };
        let end = self.tokens[self.pos.saturating_sub(1)].span;
        Ok(Stmt {
            kind,
            span: start.to(end),
        })
    }

    // The `;` may be left out before a closing `}` and at the end of the input.
    fn end_statement(&mut self, what: &str) -> Result<()> {
        if self.eat(&TokenKind::Semicolon).is_some() || self.at(&TokenKind::RBrace) || self.at_eof()
        {
            return Ok(());
        }
        let prev_end = self.tokens[self.pos.saturating_sub(1)].span.end;
        Err(Error::syntax(
            format!("expected `;` after {what}, found {}", self.peek_kind()),
            Span::new(prev_end, prev_end),
        ))
    }

    fn let_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let name = self.expect_ident("after `scratch`")?;
        let ty = self.optional_type()?.map(|(ty, _)| ty);
        self.expect(
            &TokenKind::Assign,
            &format!("after `scratch {}`", name.name),
        )?;
        let value = self.expression(0)?;
        self.end_statement(&format!("`scratch {} = ...`", name.name))?;
        Ok(StmtKind::Let { name, ty, value })
    }

    fn assign_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let target = self.postfix_chain()?;
        if !matches!(
            target.kind,
            ExprKind::Ident(_) | ExprKind::Index { .. } | ExprKind::Member { .. }
        ) {
            return Err(Error::syntax(
                "`amew` can only assign to a variable, `thing's key`, or `thing[index]`",
                target.span,
            ));
        }
        let op = match *self.peek_kind() {
            TokenKind::AssignWith(op) => {
                self.advance();
                Some(op)
            }
            _ => {
                self.expect(&TokenKind::Assign, "after the `amew` target")?;
                None
            }
        };
        let value = self.expression(0)?;
        self.end_statement("the `amew` assignment")?;
        Ok(StmtKind::Assign { target, op, value })
    }

    fn throw_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        if self.at(&TokenKind::Semicolon) || self.at(&TokenKind::RBrace) || self.at_eof() {
            return Err(self.error_here("`yowl` needs a value, as in `yowl \"out of kibble\";`"));
        }
        let value = self.expression(0)?;
        self.end_statement("`yowl`")?;
        Ok(StmtKind::Throw { value })
    }

    fn return_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let value =
            if self.at(&TokenKind::Semicolon) || self.at(&TokenKind::RBrace) || self.at_eof() {
                None
            } else {
                Some(self.expression(0)?)
            };
        self.end_statement("`tail`")?;
        Ok(StmtKind::Return { value })
    }

    fn import_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let tok = self.advance();
        let TokenKind::Str(path) = tok.kind else {
            return Err(Error::syntax(
                format!(
                    "`pawckage` needs a quoted name like \"nya:furrball\" or \"./cat.meow\", found {}",
                    tok.kind
                ),
                tok.span,
            ));
        };
        self.end_statement("`pawckage`")?;
        Ok(StmtKind::Import {
            path,
            span: tok.span,
        })
    }

    fn fn_decl(&mut self) -> Result<StmtKind> {
        self.advance();
        let name = self.expect_ident("after `pawction`")?;
        let func = self.function_from_params(Some(name.name.clone()))?;
        self.eat(&TokenKind::Semicolon);
        Ok(StmtKind::FnDecl { name, func })
    }

    fn loop_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let cond = if self.at(&TokenKind::LBrace) {
            None
        } else {
            Some(self.expression(0)?)
        };
        let body = self.block("to start the `furrever` body")?;
        Ok(StmtKind::Loop { cond, body })
    }

    fn for_stmt(&mut self) -> Result<StmtKind> {
        self.advance();
        let parens = self.eat(&TokenKind::LParen).is_some();
        let var = self.expect_ident("after `fur`")?;
        if self.eat(&TokenKind::Tilde).is_none() {
            return Err(self.error_here(format!(
                "expected `~` after `fur {}` (as in `fur toy ~ toys`), found {}",
                var.name,
                self.peek_kind()
            )));
        }
        let iter = self.expression(0)?;
        if parens {
            self.expect(&TokenKind::RParen, "to close the `fur (...)`")?;
        }
        let body = self.block("to start the `fur` body")?;
        Ok(StmtKind::ForIn { var, iter, body })
    }

    fn expression(&mut self, min_bp: u8) -> Result<Expr> {
        self.nested(|p| p.expression_inner(min_bp))
    }

    fn expression_inner(&mut self, min_bp: u8) -> Result<Expr> {
        let mut left = self.unary()?;
        while let Some(op) = binary_op(self.peek_kind()) {
            let (lbp, rbp) = op.binding_power();
            if lbp < min_bp {
                break;
            }
            self.advance();
            let right = self.expression(rbp)?;
            let span = left.span.to(right.span);
            left = Expr {
                kind: ExprKind::Binary {
                    op,
                    left: Box::new(left),
                    right: Box::new(right),
                },
                span,
            };
        }
        Ok(left)
    }

    fn unary(&mut self) -> Result<Expr> {
        let op = match self.peek_kind() {
            TokenKind::Minus => UnaryOp::Neg,
            TokenKind::Bang => UnaryOp::Not,
            TokenKind::Furreal => UnaryOp::Typeof,
            _ => return self.postfix_chain(),
        };
        let start = self.advance().span;
        let operand = self.nested(Self::unary)?;
        let span = start.to(operand.span);
        Ok(Expr {
            kind: ExprKind::Unary {
                op,
                operand: Box::new(operand),
            },
            span,
        })
    }

    fn postfix_chain(&mut self) -> Result<Expr> {
        let mut expr = self.primary()?;
        loop {
            expr = match self.peek_kind() {
                TokenKind::LParen => {
                    self.advance();
                    let args = self.comma_list(
                        &TokenKind::RParen,
                        "to close the call",
                        Self::expression0,
                    )?;
                    let end = self.tokens[self.pos - 1].span;
                    let span = expr.span.to(end);
                    Expr {
                        kind: ExprKind::Call {
                            callee: Box::new(expr),
                            args,
                        },
                        span,
                    }
                }
                TokenKind::LBracket => {
                    self.advance();
                    let index = self.expression(0)?;
                    let close = self.expect(&TokenKind::RBracket, "to close the index")?;
                    let span = expr.span.to(close.span);
                    Expr {
                        kind: ExprKind::Index {
                            object: Box::new(expr),
                            index: Box::new(index),
                        },
                        span,
                    }
                }
                TokenKind::Possessive => {
                    self.advance();
                    let name = self.property_name()?;
                    let span = expr.span.to(name.span);
                    Expr {
                        kind: ExprKind::Member {
                            object: Box::new(expr),
                            name,
                        },
                        span,
                    }
                }
                _ => return Ok(expr),
            };
        }
    }

    /// What comes after `'s`. No statement can start there, so `cat's tail` is fine.
    fn property_name(&mut self) -> Result<Ident> {
        let tok = self.peek();
        let word = tok.kind.symbol();
        if TokenKind::keyword(word).is_none() {
            return self.expect_ident("after `'s`");
        }
        let name = Ident {
            name: word.into(),
            span: tok.span,
        };
        self.advance();
        Ok(name)
    }

    fn expression0(&mut self) -> Result<Expr> {
        self.expression(0)
    }

    fn primary(&mut self) -> Result<Expr> {
        let tok = self.peek().clone();
        let span = tok.span;
        let kind = match tok.kind {
            TokenKind::Number(n) => {
                self.advance();
                ExprKind::Number(n)
            }
            TokenKind::Str(s) => {
                self.advance();
                ExprKind::Str(s.into())
            }
            TokenKind::TemplateStart(text) => return self.template(text),
            TokenKind::Ident(name) => {
                self.advance();
                ExprKind::Ident(name.into())
            }
            TokenKind::Itself => {
                self.advance();
                ExprKind::Itself
            }
            TokenKind::Purrfect => {
                self.advance();
                ExprKind::Bool(true)
            }
            TokenKind::Clawful => {
                self.advance();
                ExprKind::Bool(false)
            }
            TokenKind::Mew => {
                self.advance();
                ExprKind::Null
            }
            TokenKind::LParen => {
                self.advance();
                let mut inner = self.expression(0)?;
                let close = self.expect(&TokenKind::RParen, "to close the parenthesis")?;
                inner.span = span.to(close.span);
                return Ok(inner);
            }
            TokenKind::LBracket => {
                self.advance();
                let items = self.comma_list(
                    &TokenKind::RBracket,
                    "to close the furrball",
                    Self::expression0,
                )?;
                let end = self.tokens[self.pos - 1].span;
                return Ok(Expr {
                    kind: ExprKind::Array(items),
                    span: span.to(end),
                });
            }
            TokenKind::LBrace => return self.object_literal(),
            TokenKind::Pawction => return self.function_expr(),
            TokenKind::Purrhaps => return self.if_expr(),
            TokenKind::Sniff => return self.switch_expr(),
            TokenKind::Curious => return self.try_expr(),
            TokenKind::Caught => {
                return Err(self.error_here("`caught` needs a `curious` block before it"));
            }
            TokenKind::Meowtually => {
                return Err(self.error_here("`meowtually` needs a `purrhaps` before it"));
            }
            TokenKind::Eof => {
                return Err(self.error_here("expected an expression, found end of input"));
            }
            other => {
                let hint = match other {
                    TokenKind::Amew => " (did you mean `scratch` to declare a new variable?)",
                    TokenKind::Assign => " (use `==` to compare, `amew` to assign)",
                    _ => "",
                };
                return Err(self.error_here(format!("expected an expression, found {other}{hint}")));
            }
        };
        Ok(Expr { kind, span })
    }

    fn template(&mut self, first: String) -> Result<Expr> {
        let start = self.advance().span;
        let mut parts = Vec::new();
        let mut text = (first, start);
        loop {
            if !text.0.is_empty() {
                parts.push(Expr {
                    kind: ExprKind::Str(text.0.into()),
                    span: text.1,
                });
            }
            if matches!(
                self.peek_kind(),
                TokenKind::TemplateMiddle(_) | TokenKind::TemplateEnd(_)
            ) {
                return Err(self.error_here("there is nothing inside this `${}`"));
            }
            parts.push(self.expression(0)?);
            let tok = self.peek().clone();
            let (next, last) = match tok.kind {
                TokenKind::TemplateMiddle(next) => (next, false),
                TokenKind::TemplateEnd(next) => (next, true),
                other => {
                    return Err(self.error_here(format!(
                        "expected `}}` after the value in `${{...}}`, found {other}"
                    )));
                }
            };
            self.advance();
            if last {
                if !next.is_empty() {
                    parts.push(Expr {
                        kind: ExprKind::Str(next.into()),
                        span: tok.span,
                    });
                }
                return Ok(Expr {
                    kind: ExprKind::Template(parts),
                    span: start.to(tok.span),
                });
            }
            text = (next, tok.span);
        }
    }

    fn try_expr(&mut self) -> Result<Expr> {
        let start = self.advance().span;
        let body = self.block("to start the `curious` body")?;
        self.expect(&TokenKind::Caught, "after the `curious` block")?;
        let binding = match self.at(&TokenKind::LBrace) {
            true => None,
            false => Some(self.expect_ident("or `{` after `caught`")?),
        };
        let handler = self.block("to start the `caught` body")?;
        let span = start.to(handler.span);
        Ok(Expr {
            kind: ExprKind::Try {
                body,
                binding,
                handler,
            },
            span,
        })
    }

    fn if_expr(&mut self) -> Result<Expr> {
        let mut arms = Vec::new();
        let mut last = None;
        loop {
            let start = self.advance().span;
            let cond = self.expression(0)?;
            let then = self.block("to start the `purrhaps` body")?;
            arms.push((start, cond, then));
            if self.eat(&TokenKind::Meowtually).is_none() {
                break;
            }
            if !self.at(&TokenKind::Purrhaps) {
                last = Some(self.block("after `meowtually`")?);
                break;
            }
        }
        let end = match (&last, arms.last()) {
            (Some(block), _) | (None, Some((_, _, block))) => block.span,
            (None, None) => unreachable!("there is always a first `purrhaps`"),
        };
        let mut otherwise = last.map(Else::Block);
        for (start, cond, then) in arms.into_iter().rev() {
            otherwise = Some(Else::If(Expr {
                kind: ExprKind::If {
                    cond: Box::new(cond),
                    then,
                    otherwise: otherwise.map(Box::new),
                },
                span: start.to(end),
            }));
        }
        match otherwise {
            Some(Else::If(expr)) => Ok(expr),
            _ => unreachable!("there is always a first `purrhaps`"),
        }
    }

    fn switch_expr(&mut self) -> Result<Expr> {
        let start = self.advance().span;
        let subject = self.expression(0)?;
        let open = self.expect(&TokenKind::LBrace, "to start the `sniff` body")?;
        let mut arms: Vec<SwitchArm> = Vec::new();
        let mut seen = HashSet::new();
        let mut otherwise = None;
        while !self.at(&TokenKind::RBrace) {
            if self.at_eof() {
                return Err(
                    Error::syntax("this `sniff` never closes; it needs a `}`", open.span)
                        .incomplete(),
                );
            }
            if self.eat(&TokenKind::Meowtually).is_some() {
                otherwise = Some(self.block("after `meowtually`")?);
                if !self.at(&TokenKind::RBrace) && !self.at_eof() {
                    return Err(self.error_here("`meowtually` comes last in a `sniff`"));
                }
                continue;
            }
            let mut labels = vec![self.switch_label(&mut seen)?];
            while self.eat(&TokenKind::Comma).is_some() {
                labels.push(self.switch_label(&mut seen)?);
            }
            let body = self.block("after the scents to sniff for")?;
            arms.push(SwitchArm { labels, body });
        }
        let close = self.advance();
        Ok(Expr {
            kind: ExprKind::Switch {
                subject: Box::new(subject),
                arms,
                otherwise,
            },
            span: start.to(close.span),
        })
    }

    fn switch_label(&mut self, seen: &mut HashSet<String>) -> Result<Expr> {
        let minus = self.eat(&TokenKind::Minus);
        let tok = self.peek().clone();
        let kind = match (&minus, tok.kind) {
            (None, TokenKind::Str(s)) => ExprKind::Str(s.into()),
            (None, TokenKind::Number(n)) => ExprKind::Number(n),
            // Not `-n`: -0 is the same as 0 here.
            (Some(_), TokenKind::Number(n)) => ExprKind::Number(0.0 - n),
            (None, TokenKind::Purrfect) => ExprKind::Bool(true),
            (None, TokenKind::Clawful) => ExprKind::Bool(false),
            (None, TokenKind::Mew) => ExprKind::Null,
            (None, TokenKind::Ident(name)) => ExprKind::Ident(name.into()),
            (_, other) => {
                return Err(self.error_here(format!(
                    "`sniff` compares with plain values, such as \"tuna\" or 9, or with names, found {other}"
                )));
            }
        };
        self.advance();
        let label = Expr {
            kind,
            span: minus.map_or(tok.span, |m| m.span.to(tok.span)),
        };
        if !seen.insert(format!("{:?}", label.kind)) {
            return Err(Error::syntax(
                "this `sniff` already has a block for that",
                label.span,
            ));
        }
        Ok(label)
    }

    fn function_expr(&mut self) -> Result<Expr> {
        let start = self.advance().span;
        let name = match self.peek_kind() {
            TokenKind::Ident(_) => Some(self.expect_ident("")?.name),
            _ => None,
        };
        let func = self.function_from_params(name)?;
        let span = start.to(func.body.span);
        Ok(Expr {
            kind: ExprKind::Function(func),
            span,
        })
    }

    fn function_from_params(&mut self, name: Option<Str>) -> Result<Rc<FuncDef>> {
        let params = self.params()?;
        let returns = self.optional_type()?;
        let body = self.block("to start the pawction body")?;
        one_type_each(&params, &body.stmts)?;
        Ok(Rc::new(FuncDef {
            name,
            params,
            returns,
            body,
        }))
    }

    /// The type after a `:`, if there is one.
    fn optional_type(&mut self) -> Result<Option<(Type, Span)>> {
        if self.eat(&TokenKind::Colon).is_none() {
            return Ok(None);
        }
        let name = match self.peek_kind() {
            TokenKind::Ident(name) => name.clone(),
            keyword => keyword.symbol().to_string(),
        };
        let Some(kind) = Kind::ALL.into_iter().find(|kind| kind.name() == name) else {
            let known = Kind::ALL.map(|kind| format!("`{}`", kind.name()));
            return Err(self.error_here(format!(
                "expected a type after the `:`, found {}; the ones I know are {}",
                self.peek_kind(),
                known.join(", ")
            )));
        };
        let mut span = self.advance().span;
        let or_mew = self.eat(&TokenKind::Question);
        if let Some(mark) = &or_mew {
            span = span.to(mark.span);
        }
        let or_mew = or_mew.is_some();
        Ok(Some((Type { kind, or_mew }, span)))
    }

    fn params(&mut self) -> Result<Vec<Param>> {
        self.expect(&TokenKind::LParen, "to start the parameter list")?;
        let params = self.comma_list(&TokenKind::RParen, "to close the parameter list", |p| {
            let name = p.expect_ident("in the parameter list")?;
            let ty = p.optional_type()?.map(|(ty, _)| ty);
            let default = match p.eat(&TokenKind::Assign) {
                Some(_) => Some(p.expression(0)?),
                None => None,
            };
            Ok(Param { name, ty, default })
        })?;
        let mut seen: Vec<&str> = Vec::new();
        let mut optional = None;
        for Param { name, default, .. } in &params {
            if seen.contains(&&*name.name) {
                return Err(Error::syntax(
                    format!("parameter `{}` is listed twice", name.name),
                    name.span,
                ));
            }
            seen.push(&name.name);
            match (default, optional) {
                (Some(_), _) => optional = Some(name),
                (None, Some(optional)) => {
                    return Err(Error::syntax(
                        format!(
                            "`{}` needs a value of its own (`{} = ...`), because `{}` before it has one",
                            name.name, name.name, optional.name
                        ),
                        name.span,
                    ));
                }
                (None, None) => {}
            }
        }
        Ok(params)
    }

    fn object_literal(&mut self) -> Result<Expr> {
        let start = self.advance().span;
        let mut entries = Vec::new();
        loop {
            if self.at(&TokenKind::RBrace) {
                break;
            }
            let key_tok = self.advance();
            let key = match key_tok.kind {
                TokenKind::Ident(name) => {
                    // `{ name }` is shorthand for `{ name: name }`.
                    if self.at(&TokenKind::Comma) || self.at(&TokenKind::RBrace) {
                        let key = Expr {
                            kind: ExprKind::Str(name.clone().into()),
                            span: key_tok.span,
                        };
                        let value = Expr {
                            kind: ExprKind::Ident(name.into()),
                            span: key_tok.span,
                        };
                        entries.push((key, value));
                        if self.eat(&TokenKind::Comma).is_none() {
                            break;
                        }
                        continue;
                    }
                    Expr {
                        kind: ExprKind::Str(name.into()),
                        span: key_tok.span,
                    }
                }
                TokenKind::Str(s) => Expr {
                    kind: ExprKind::Str(s.into()),
                    span: key_tok.span,
                },
                ref word
                    if self.at(&TokenKind::Colon)
                        && TokenKind::keyword(word.symbol()).is_some() =>
                {
                    Expr {
                        kind: ExprKind::Str(word.symbol().into()),
                        span: key_tok.span,
                    }
                }
                TokenKind::Number(n) => Expr {
                    kind: ExprKind::Str(crate::value::format_number(n).into()),
                    span: key_tok.span,
                },
                TokenKind::LBracket => {
                    let mut inner = self.expression(0)?;
                    let close = self.expect(&TokenKind::RBracket, "to close the computed key")?;
                    inner.span = key_tok.span.to(close.span);
                    inner
                }
                TokenKind::Eof => {
                    return Err(
                        Error::syntax("this object never closes; it needs a `}`", start)
                            .incomplete(),
                    );
                }
                other => {
                    return Err(Error::syntax(
                        format!("object keys are names or strings, found {other}"),
                        key_tok.span,
                    ));
                }
            };
            self.expect(&TokenKind::Colon, "after the object key")?;
            let value = self.expression(0)?;
            entries.push((key, value));
            if self.eat(&TokenKind::Comma).is_none() {
                break;
            }
        }
        let close = self.expect(&TokenKind::RBrace, "to close the object")?;
        Ok(Expr {
            kind: ExprKind::Object(entries),
            span: start.to(close.span),
        })
    }

    // Allows a trailing comma and an empty list.
    fn comma_list<T>(
        &mut self,
        close: &TokenKind,
        context: &str,
        mut item: impl FnMut(&mut Self) -> Result<T>,
    ) -> Result<Vec<T>> {
        let mut items = Vec::new();
        loop {
            if self.eat(close).is_some() {
                return Ok(items);
            }
            if self.at_eof() {
                return Err(self.error_here(format!("expected `{}` {context}", close.symbol())));
            }
            items.push(item(self)?);
            if self.eat(&TokenKind::Comma).is_none() {
                self.expect(close, context)?;
                return Ok(items);
            }
        }
    }
}

fn binary_op(kind: &TokenKind) -> Option<BinaryOp> {
    Some(match kind {
        TokenKind::Plus => BinaryOp::Add,
        TokenKind::Minus => BinaryOp::Sub,
        TokenKind::Star => BinaryOp::Mul,
        TokenKind::Slash => BinaryOp::Div,
        TokenKind::Percent => BinaryOp::Rem,
        TokenKind::Eq => BinaryOp::Eq,
        TokenKind::NotEq => BinaryOp::NotEq,
        TokenKind::Lt => BinaryOp::Lt,
        TokenKind::Gt => BinaryOp::Gt,
        TokenKind::LtEq => BinaryOp::LtEq,
        TokenKind::GtEq => BinaryOp::GtEq,
        TokenKind::Amp => BinaryOp::BitAnd,
        TokenKind::Pipe => BinaryOp::BitOr,
        TokenKind::Caret => BinaryOp::BitXor,
        TokenKind::Shl => BinaryOp::Shl,
        TokenKind::Shr => BinaryOp::Shr,
        TokenKind::AndAnd => BinaryOp::And,
        TokenKind::OrOr => BinaryOp::Or,
        TokenKind::Tilde => BinaryOp::In,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_expr(src: &str) -> Expr {
        let program = parse(src).unwrap();
        match program.stmts.into_iter().next().unwrap().kind {
            StmtKind::Expr(e) => e,
            other => panic!("expected expression statement, got {other:?}"),
        }
    }

    fn show(e: &Expr) -> String {
        match &e.kind {
            ExprKind::Number(n) => crate::value::format_number(*n),
            ExprKind::Ident(i) => i.to_string(),
            ExprKind::Str(s) => format!("{s:?}"),
            ExprKind::Bool(b) => b.to_string(),
            ExprKind::Null => "mew".into(),
            ExprKind::Unary { op, operand } => format!("({op} {})", show(operand)),
            ExprKind::Binary { op, left, right } => {
                format!("({} {op} {})", show(left), show(right))
            }
            ExprKind::Call { callee, args } => {
                let args: Vec<_> = args.iter().map(show).collect();
                format!("{}({})", show(callee), args.join(", "))
            }
            ExprKind::Index { object, index } => format!("{}[{}]", show(object), show(index)),
            ExprKind::Member { object, name } => format!("{}'s {}", show(object), name.name),
            ExprKind::Array(items) => {
                let items: Vec<_> = items.iter().map(show).collect();
                format!("[{}]", items.join(", "))
            }
            other => format!("{other:?}"),
        }
    }

    #[test]
    fn precedence_matches_python_not_c() {
        assert_eq!(show(&parse_expr("1 + 2 * 3;")), "(1 + (2 * 3))");
        assert_eq!(show(&parse_expr("1 & 2 == 3;")), "((1 & 2) == 3)");
        assert_eq!(show(&parse_expr("1 + 2 << 3;")), "((1 + 2) << 3)");
        assert_eq!(show(&parse_expr("a || b && c;")), "(a || (b && c))");
        assert_eq!(show(&parse_expr("a < b == c > d;")), "((a < b) == (c > d))");
        assert_eq!(show(&parse_expr("1 - 2 - 3;")), "((1 - 2) - 3)");
        assert_eq!(show(&parse_expr("x ~ xs && y;")), "((x ~ xs) && y)");
    }

    #[test]
    fn unary_binds_tighter_than_binary_but_looser_than_postfix() {
        assert_eq!(show(&parse_expr("-a[0] + 1;")), "((- a[0]) + 1)");
        assert_eq!(show(&parse_expr("!f(x)'s ok;")), "(! f(x)'s ok)");
        assert_eq!(show(&parse_expr("furreal x + 1;")), "((furreal x) + 1)");
    }

    #[test]
    fn postfix_chains() {
        assert_eq!(
            show(&parse_expr("cats[0]'s toys[1](2);")),
            "cats[0]'s toys[1](2)"
        );
    }

    #[test]
    fn statements_need_semicolons_except_before_brace_or_eof() {
        assert!(parse("scratch x = 1").is_ok());
        assert!(parse("scratch x = 1; scratch y = 2").is_ok());
        let err = parse("scratch x = 1 scratch y = 2;").unwrap_err();
        assert!(err.message.contains("expected `;`"), "{}", err.message);
        assert!(parse("pawction f() { tail 1 }").is_ok());
        assert!(parse("purrhaps (x) { 1 } meowtually { 2 } meow(1);").is_ok());
    }

    #[test]
    fn if_else_chains() {
        let e = parse_expr("purrhaps a { 1 } meowtually purrhaps b { 2 } meowtually { 3 }");
        let ExprKind::If {
            otherwise: Some(else1),
            ..
        } = &e.kind
        else {
            panic!()
        };
        let Else::If(nested) = &**else1 else { panic!() };
        let ExprKind::If {
            otherwise: Some(else2),
            ..
        } = &nested.kind
        else {
            panic!()
        };
        assert!(matches!(**else2, Else::Block(_)));
    }

    #[test]
    fn function_declaration_and_expression() {
        let p = parse("pawction add(a, b) { tail a + b; } scratch f = pawction(x) { x };").unwrap();
        assert!(matches!(p.stmts[0].kind, StmtKind::FnDecl { .. }));
        assert!(matches!(p.stmts[1].kind, StmtKind::Let { .. }));
        assert!(
            parse("pawction f(a, a) {}")
                .unwrap_err()
                .message
                .contains("twice")
        );
    }

    #[test]
    fn assignment_targets() {
        assert!(parse("amew x = 1;").is_ok());
        assert!(parse("amew cat's age = 4;").is_ok());
        assert!(parse("amew arr[0] = 4;").is_ok());
        assert!(parse("amew f() = 4;").is_err());
        assert!(parse("amew 1 = 4;").is_err());
    }

    #[test]
    fn loops() {
        assert!(parse("furrever { hiss; }").is_ok());
        assert!(parse("furrever i < 3 { amew i = i + 1; }").is_ok());
        assert!(parse("furrever (i < 3) { continue; }").is_ok());
        assert!(parse("fur x ~ xs { meow(x); }").is_ok());
        assert!(parse("fur (x ~ xs) { meow(x); }").is_ok());
        assert!(parse("fur x in xs {}").unwrap_err().message.contains("`~`"));
    }

    #[test]
    fn curious_with_and_without_a_name() {
        let p = parse("curious { risky(); } caught err { meow(err); }").unwrap();
        let StmtKind::Expr(e) = &p.stmts[0].kind else {
            panic!("expected curious, got {:?}", p.stmts[0].kind)
        };
        let ExprKind::Try {
            body,
            binding,
            handler,
        } = &e.kind
        else {
            panic!("expected curious, got {:?}", e.kind)
        };
        assert_eq!(body.stmts.len(), 1);
        assert_eq!(binding.as_ref().map(|b| &*b.name), Some("err"));
        assert_eq!(handler.stmts.len(), 1);

        let p = parse("curious { risky(); } caught { meow(1); }; meow(2);").unwrap();
        let StmtKind::Expr(e) = &p.stmts[0].kind else {
            panic!("expected curious, got {:?}", p.stmts[0].kind)
        };
        assert!(matches!(e.kind, ExprKind::Try { binding: None, .. }));
        assert_eq!(p.stmts.len(), 2);
    }

    #[test]
    fn curious_needs_caught() {
        let err = parse("curious { risky(); } meow(1);").unwrap_err();
        assert!(err.message.contains("`caught`"), "{}", err.message);
        assert!(parse("curious { risky(); }").unwrap_err().incomplete);
        let err = parse("caught { meow(1); }").unwrap_err();
        assert!(err.message.contains("`curious`"), "{}", err.message);
        let err = parse("curious {} caught 5 {}").unwrap_err();
        assert!(err.message.contains("a name or `{`"), "{}", err.message);
    }

    #[test]
    fn yowl_takes_any_expression() {
        let p = parse(r#"yowl "out of kibble"; yowl { code: 1 }"#).unwrap();
        assert!(matches!(p.stmts[0].kind, StmtKind::Throw { .. }));
        let StmtKind::Throw { value } = &p.stmts[1].kind else {
            panic!()
        };
        assert!(matches!(value.kind, ExprKind::Object(_)));
        let err = parse("yowl;").unwrap_err();
        assert!(err.message.contains("needs a value"), "{}", err.message);
    }

    #[test]
    fn parameters_with_defaults_come_last() {
        assert!(parse("pawction f(a, b = 1, c = a + b,) {}").is_ok());
        let err = parse("pawction f(a = 1, b) {}").unwrap_err();
        assert!(err.message.contains("needs a value"), "{}", err.message);
        assert_eq!(err.span, Some(Span::new(18, 19)));
        assert!(parse("pawction f(a = ) {}").is_err());
    }

    #[test]
    fn a_template_that_goes_wrong_says_so() {
        for unfinished in ["`abc", "`${", "`${1", "`${1}", "`${`", "`a ${ { b: 1 "] {
            assert!(parse(unfinished).unwrap_err().incomplete, "{unfinished}");
        }
        for wrong in ["`${}`", "`${1 2}`", "`${1;}`", "`${ ) }`", "}", "`\\q`"] {
            let err = parse(wrong).unwrap_err();
            assert!(!err.incomplete && err.span.is_some(), "{wrong}: {err}");
        }
    }

    #[test]
    fn self_cant_be_declared_or_assigned() {
        for src in [
            "scratch self = 1;",
            "amew self = 1;",
            "amew self += 1;",
            "pawction self() {}",
            "pawction f(self) {}",
            "fur self ~ [] {}",
        ] {
            assert!(parse(src).is_err(), "{src}");
        }
        assert!(parse("amew self's x = 1; amew self[0] += 1;").is_ok());
    }

    #[test]
    fn object_literals() {
        assert!(parse(r#"scratch c = { name: "Tom", "age": 3, 1: 2, [k]: v, short, };"#).is_ok());
        assert!(parse("scratch c = {};").is_ok());
        assert!(parse("scratch c = { 1 + 1: 2 };").is_err());
    }

    #[test]
    fn sniff_takes_each_label_once() {
        let e = parse_expr("sniff x { 1, -2 { a } \"b\", mew { c } meowtually { d } }");
        let ExprKind::Switch {
            arms, otherwise, ..
        } = &e.kind
        else {
            panic!()
        };
        assert_eq!(arms[0].labels[1].kind, ExprKind::Number(-2.0));
        assert_eq!((arms.len(), otherwise.is_some()), (2, true));
        let message = |src: &str| parse(src).unwrap_err().message;
        assert!(message("sniff x { 1 {} 1.0 {} }").contains("already"));
        assert!(message("sniff x { 0 {} -0 {} }").contains("already"));
        assert!(parse("sniff x { y, z {} }").is_ok());
        assert!(message("sniff x { y {} y {} }").contains("already"));
        assert!(message("sniff x { [] {} }").contains("plain values"));
        assert!(message("sniff x { meowtually {} 1 {} }").contains("last"));
        assert!(parse("sniff x { 1 { a }").unwrap_err().incomplete);
        assert!(parse("sniff x {} meow(1);").is_ok());
    }

    #[test]
    fn nesting_has_a_limit_and_chains_have_none() {
        // Frames are several times as large without optimization.
        let thread = std::thread::Builder::new().stack_size(16 << 20);
        let test = thread.spawn(check_nesting_and_chains).unwrap();
        test.join().unwrap();
    }

    fn check_nesting_and_chains() {
        let deep = |open: &str, close: &str, n: usize| open.repeat(n) + "1" + &close.repeat(n);
        for (open, close) in [
            ("(", ")"),
            ("[", "]"),
            ("!", ""),
            ("purrhaps 1 {", "}"),
            ("f(", ")"),
        ] {
            assert!(parse(&deep(open, close, 90)).is_ok());
            let e = parse(&deep(open, close, 100_000)).unwrap_err();
            assert!(e.message.contains("nested"), "{}", e.message);
        }
        for link in ["+1", "[0]", "()", "'s x", " purrhaps 1 {} meowtually"] {
            let chain = |n: usize| match link.ends_with("meowtually") {
                true => link.repeat(n) + "{}",
                false => "f".to_string() + &link.repeat(n),
            };
            assert!(parse(&chain(100_000)).is_ok(), "{link}");
        }
    }

    #[test]
    fn incomplete_input_is_flagged() {
        assert!(parse("pawction f() {").unwrap_err().incomplete);
        assert!(parse("scratch x = [1, 2").unwrap_err().incomplete);
        assert!(parse("scratch x = ").unwrap_err().incomplete);
        assert!(!parse("scratch x = )").unwrap_err().incomplete);
    }

    #[test]
    fn keyword_as_name_gets_a_hint() {
        let err = parse("scratch tail = 1;").unwrap_err();
        assert!(err.message.contains("keyword"), "{}", err.message);
    }
}
