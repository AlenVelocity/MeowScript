use crate::span::{SourceFile, Span, line_text, position};
use crate::text::Str;
use crate::value::Value;
use std::fmt;
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorKind {
    Syntax,
    Name,
    Type,
    Arity,
    Import,
    Io,
    Runtime,
    /// A `yowl` that nothing caught.
    Thrown,
}

impl ErrorKind {
    pub fn label(self) -> &'static str {
        match self {
            ErrorKind::Syntax => "syntax error",
            ErrorKind::Name => "name error",
            ErrorKind::Type => "type error",
            ErrorKind::Arity => "arity error",
            ErrorKind::Import => "import error",
            ErrorKind::Io => "io error",
            ErrorKind::Runtime => "runtime error",
            ErrorKind::Thrown => "uncaught yowl",
        }
    }

    /// The ones that the interpreter finds while a program runs.
    const CAUGHT: [ErrorKind; 6] = [
        ErrorKind::Name,
        ErrorKind::Type,
        ErrorKind::Arity,
        ErrorKind::Import,
        ErrorKind::Io,
        ErrorKind::Runtime,
    ];

    /// What `caught` sees as the error's `kind`.
    pub fn word(self) -> &'static str {
        match self {
            ErrorKind::Syntax => "syntax",
            ErrorKind::Name => "name",
            ErrorKind::Type => "type",
            ErrorKind::Arity => "arity",
            ErrorKind::Import => "import",
            ErrorKind::Io => "io",
            ErrorKind::Runtime => "runtime",
            ErrorKind::Thrown => "yowl",
        }
    }

    pub fn exclamation(self) -> &'static str {
        match self {
            ErrorKind::Syntax => "Meowch!",
            ErrorKind::Name => "Meow-sterious!",
            ErrorKind::Type => "Furbidden!",
            ErrorKind::Arity => "Paws off!",
            ErrorKind::Import => "Lost kitten!",
            ErrorKind::Io => "Scratched!",
            ErrorKind::Runtime => "Hiss!",
            ErrorKind::Thrown => "Yowl!",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
    pub span: Option<Span>,
    /// The parser ran out of input mid-construct. The REPL keeps reading lines when it sees this.
    pub incomplete: bool,
    /// What `span` points into. `None` until the error leaves the pawction or file it happened in.
    pub file: Option<Rc<SourceFile>>,
    /// The calls that led here, the innermost first.
    pub trace: Trace,
    /// What was `yowl`ed.
    pub thrown: Option<Value>,
}

/// How many calls an error remembers. A runaway recursion has a thousand that all look alike.
const TRACE_KEPT: usize = 6;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Trace {
    pub calls: Vec<TracedCall>,
    /// Calls further out than the ones in `calls`.
    pub more: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TracedCall {
    pub name: Option<Str>,
    pub at: Span,
    pub file: Option<Rc<SourceFile>>,
}

/// The text for an error that was caught and then `yowl`ed as it was. An object of the program's
/// own is not that, even if it has a `kind` and a `message` too.
fn yowled_again(value: &Value) -> Option<String> {
    let Value::Object(map) = value else {
        return None;
    };
    let map = map.borrow();
    let mut parts = map.iter();
    let mut part = |wanted: &str| parts.next().filter(|(key, _)| ***key == *wanted);
    let (_, Value::Str(kind)) = part("kind")? else {
        return None;
    };
    let (_, Value::Str(message)) = part("message")? else {
        return None;
    };
    let place = match (part("line")?.1, part("file")?.1) {
        (Value::Number(line), Value::Str(file)) => format!(" at {file}:{line}"),
        (Value::Number(line), Value::Null) => format!(" on line {line}"),
        (Value::Null, Value::Null) => String::new(),
        _ => return None,
    };
    let whole = map.len() == 4 && ErrorKind::CAUGHT.iter().any(|k| k.word() == &**kind);
    whole.then(|| format!("{message} ({kind} error{place})"))
}

impl Error {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            span: None,
            incomplete: false,
            file: None,
            trace: Trace::default(),
            thrown: None,
        }
    }

    pub(crate) fn thrown(value: Value) -> Self {
        Self {
            thrown: Some(value),
            ..Self::new(ErrorKind::Thrown, "")
        }
    }

    /// Writes the value of a `yowl` into the message, once it's certain that nothing catches it.
    pub(crate) fn spelled_out(mut self) -> Self {
        if let (Some(value), true) = (&self.thrown, self.message.is_empty()) {
            self.message = yowled_again(value).unwrap_or_else(|| value.to_string());
        }
        self
    }

    pub fn syntax(message: impl Into<String>, span: Span) -> Self {
        Self::new(ErrorKind::Syntax, message).at(span)
    }

    pub fn name(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Name, message)
    }

    pub fn type_(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Type, message)
    }

    pub fn arity(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Arity, message)
    }

    pub fn import(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Import, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Io, message)
    }

    pub fn runtime(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Runtime, message)
    }

    pub fn at(mut self, span: Span) -> Self {
        self.span = Some(span);
        self
    }

    /// Only fills in a missing span, so the innermost expression keeps its position.
    pub fn or_at(mut self, span: Span) -> Self {
        self.span.get_or_insert(span);
        self
    }

    /// Says which file the spans that don't have one yet belong to.
    pub(crate) fn or_in(&mut self, file: &Rc<SourceFile>) {
        if self.span.is_some() {
            self.file.get_or_insert_with(|| file.clone());
        }
        if let Some(call) = self.trace.calls.last_mut() {
            call.file.get_or_insert_with(|| file.clone());
        }
    }

    /// Notes the call that this error is passing through.
    pub(crate) fn passed(&mut self, name: Option<Str>, at: Span) {
        if self.trace.calls.len() < TRACE_KEPT {
            self.trace.calls.push(TracedCall {
                name,
                at,
                file: None,
            });
        } else {
            self.trace.more += 1;
        }
    }

    pub fn incomplete(mut self) -> Self {
        self.incomplete = true;
        self
    }

    /// The error with the line it happened on. `source` and `filename` are for errors that don't
    /// know their own file.
    pub fn render(&self, source: &str, filename: Option<&str>) -> String {
        let mut out = self.to_string();
        let Some(span) = self.span else {
            return out;
        };
        let own = |file: &Option<Rc<SourceFile>>| {
            file.as_ref()
                .and_then(|f| f.name.clone())
                .or(filename.map(str::to_string))
                .unwrap_or("<input>".to_string())
        };
        let source = self.file.as_ref().map_or(source, |f| &f.text);
        let pos = position(source, span.start);
        let line = line_text(source, span.start);
        let gutter = pos.line.to_string();
        let pad = " ".repeat(gutter.len());
        let name = own(&self.file);
        let (line, before) = excerpt(line, pos.column - 1);
        let remaining = line.chars().count().saturating_sub(before).max(1);
        let width = span.len().clamp(1, remaining);
        out.push_str(&format!(
            "\n {pad}--> {name}:{pos}\n {pad} |\n {gutter} | {line}\n {pad} | {caret_pad}{carets}",
            caret_pad = " ".repeat(before),
            carets = "^".repeat(width),
        ));
        for call in &self.trace.calls {
            let called = match &call.name {
                Some(name) => format!("`{name}`"),
                None => "a pawction".to_string(),
            };
            let text = call.file.as_ref().map_or(source, |f| &f.text);
            let pos = position(text, call.at.start);
            out.push_str(&format!(
                "\n {pad} = in {called}, called at {}:{pos}",
                own(&call.file)
            ));
        }
        if self.trace.more > 0 {
            out.push_str(&format!(
                "\n {pad} = and {} calls before that",
                self.trace.more
            ));
        }
        out
    }
}

/// Cuts a very long line down to what is around the character at `at`. Returns it with the number
/// of characters that are now in front of that one.
fn excerpt(line: &str, at: usize) -> (String, usize) {
    const LONGEST: usize = 160;
    const BEFORE: usize = 60;
    let length = line.chars().count();
    if length <= LONGEST {
        return (line.to_string(), at);
    }
    let start = at.saturating_sub(BEFORE).min(length - LONGEST);
    let mut cut: String = line.chars().skip(start).take(LONGEST).collect();
    if start + LONGEST < length {
        cut.push('…');
    }
    match start {
        0 => (cut, at),
        _ => (format!("…{cut}"), at - start + 1),
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} {}: {}",
            self.kind.exclamation(),
            self.kind.label(),
            self.message
        )
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_points_at_the_span() {
        let src = "scratch x = ;";
        let err = Error::syntax("expected an expression, found `;`", Span::new(12, 13));
        let text = err.render(src, Some("test.meow"));
        assert!(text.contains("test.meow:1:13"), "{text}");
        assert!(text.ends_with('^'), "{text}");
    }

    #[test]
    fn render_cuts_very_long_lines() {
        let src = "x".repeat(50_000) + "!" + &"y".repeat(50_000);
        let text = Error::syntax("no", Span::new(50_000, 50_001)).render(&src, None);
        assert!(text.contains("<input>:1:50001"), "{text}");
        let mut lines = text.lines().rev();
        let (carets, line) = (lines.next().unwrap(), lines.next().unwrap());
        assert_eq!(
            line.chars().position(|c| c == '!'),
            carets.chars().position(|c| c == '^')
        );
        assert!(line.chars().count() < 200);
    }
}
