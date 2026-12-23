use crate::ast::BinaryOp;
use crate::span::Span;
use std::fmt;

#[derive(Clone, Debug, PartialEq)]
pub enum TokenKind {
    Ident(String),
    Number(f64),
    Str(String),
    /// The text before the first `${` of a template, between two values, and after the last.
    /// A template without any `${` is a `Str`.
    TemplateStart(String),
    TemplateMiddle(String),
    TemplateEnd(String),

    /// `scratch`: declare
    Scratch,
    /// `amew`: assign
    Amew,
    /// `pawction`: function
    Pawction,
    /// `purrhaps`: if
    Purrhaps,
    /// `meowtually`: else
    Meowtually,
    /// `sniff`: switch
    Sniff,
    /// `tail`: return
    Tail,
    /// `pawckage`: import
    Pawckage,
    /// `purrfect`: true
    Purrfect,
    /// `clawful`: false
    Clawful,
    /// `mew`: null
    Mew,
    /// `furreal`: typeof
    Furreal,
    /// `furrever`: loop
    Furrever,
    /// `fur`: for-each
    Fur,
    /// `hiss`: break
    Hiss,
    Continue,
    /// `curious`: try
    Curious,
    /// `caught`: catch
    Caught,
    /// `yowl`: throw
    Yowl,
    /// `self`
    Itself,

    Assign,
    /// `+=` and the like.
    AssignWith(BinaryOp),
    Eq,
    NotEq,
    Lt,
    Gt,
    LtEq,
    GtEq,
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    Bang,
    Amp,
    Pipe,
    Caret,
    Shl,
    Shr,
    AndAnd,
    OrOr,
    /// `~`: membership
    Tilde,
    /// `'s`: property access
    Possessive,

    LParen,
    RParen,
    LBrace,
    RBrace,
    LBracket,
    RBracket,
    Comma,
    Colon,
    Question,
    Semicolon,

    Eof,
}

impl TokenKind {
    pub fn keyword(ident: &str) -> Option<TokenKind> {
        Some(match ident {
            "scratch" => TokenKind::Scratch,
            "amew" => TokenKind::Amew,
            "pawction" => TokenKind::Pawction,
            "purrhaps" => TokenKind::Purrhaps,
            "meowtually" => TokenKind::Meowtually,
            "sniff" => TokenKind::Sniff,
            "tail" => TokenKind::Tail,
            "pawckage" => TokenKind::Pawckage,
            "purrfect" => TokenKind::Purrfect,
            "clawful" => TokenKind::Clawful,
            "mew" => TokenKind::Mew,
            "furreal" => TokenKind::Furreal,
            "furrever" => TokenKind::Furrever,
            "fur" => TokenKind::Fur,
            "hiss" => TokenKind::Hiss,
            "continue" => TokenKind::Continue,
            "curious" => TokenKind::Curious,
            "caught" => TokenKind::Caught,
            "yowl" => TokenKind::Yowl,
            "self" => TokenKind::Itself,
            _ => return None,
        })
    }

    pub const KEYWORDS: &'static [&'static str] = &[
        "scratch",
        "amew",
        "pawction",
        "purrhaps",
        "meowtually",
        "sniff",
        "tail",
        "pawckage",
        "purrfect",
        "clawful",
        "mew",
        "furreal",
        "furrever",
        "fur",
        "hiss",
        "continue",
        "curious",
        "caught",
        "yowl",
        "self",
    ];

    pub fn describe(&self) -> String {
        match self {
            TokenKind::Ident(name) => format!("identifier `{name}`"),
            TokenKind::Number(n) => format!("number `{n}`"),
            TokenKind::Str(_) | TokenKind::TemplateStart(_) => "a string".to_string(),
            TokenKind::TemplateMiddle(_) | TokenKind::TemplateEnd(_) => {
                "the `}` that ends a `${`".to_string()
            }
            TokenKind::Eof => "end of input".to_string(),
            other => format!("`{}`", other.symbol()),
        }
    }

    pub fn symbol(&self) -> &'static str {
        match self {
            TokenKind::Ident(_) => "identifier",
            TokenKind::Number(_) => "number",
            TokenKind::Str(_) | TokenKind::TemplateStart(_) => "string",
            TokenKind::TemplateMiddle(_) | TokenKind::TemplateEnd(_) => "}",
            TokenKind::Scratch => "scratch",
            TokenKind::Amew => "amew",
            TokenKind::Pawction => "pawction",
            TokenKind::Purrhaps => "purrhaps",
            TokenKind::Meowtually => "meowtually",
            TokenKind::Sniff => "sniff",
            TokenKind::Tail => "tail",
            TokenKind::Pawckage => "pawckage",
            TokenKind::Purrfect => "purrfect",
            TokenKind::Clawful => "clawful",
            TokenKind::Mew => "mew",
            TokenKind::Furreal => "furreal",
            TokenKind::Furrever => "furrever",
            TokenKind::Fur => "fur",
            TokenKind::Hiss => "hiss",
            TokenKind::Continue => "continue",
            TokenKind::Curious => "curious",
            TokenKind::Caught => "caught",
            TokenKind::Yowl => "yowl",
            TokenKind::Itself => "self",
            TokenKind::Assign => "=",
            TokenKind::AssignWith(op) => op.assign_symbol().unwrap_or(op.symbol()),
            TokenKind::Eq => "==",
            TokenKind::NotEq => "!=",
            TokenKind::Lt => "<",
            TokenKind::Gt => ">",
            TokenKind::LtEq => "<=",
            TokenKind::GtEq => ">=",
            TokenKind::Plus => "+",
            TokenKind::Minus => "-",
            TokenKind::Star => "*",
            TokenKind::Slash => "/",
            TokenKind::Percent => "%",
            TokenKind::Bang => "!",
            TokenKind::Amp => "&",
            TokenKind::Pipe => "|",
            TokenKind::Caret => "^",
            TokenKind::Shl => "<<",
            TokenKind::Shr => ">>",
            TokenKind::AndAnd => "&&",
            TokenKind::OrOr => "||",
            TokenKind::Tilde => "~",
            TokenKind::Possessive => "'s",
            TokenKind::LParen => "(",
            TokenKind::RParen => ")",
            TokenKind::LBrace => "{",
            TokenKind::RBrace => "}",
            TokenKind::LBracket => "[",
            TokenKind::RBracket => "]",
            TokenKind::Comma => ",",
            TokenKind::Colon => ":",
            TokenKind::Question => "?",
            TokenKind::Semicolon => ";",
            TokenKind::Eof => "end of input",
        }
    }
}

impl fmt::Display for TokenKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.describe())
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub span: Span,
}
