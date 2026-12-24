use std::fmt;

/// Half-open byte range `[start, end)` into the source text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

impl Span {
    pub const fn new(start: usize, end: usize) -> Self {
        Self { start, end }
    }

    pub fn to(self, other: Span) -> Span {
        Span::new(self.start, other.end.max(self.start))
    }

    pub fn len(self) -> usize {
        self.end.saturating_sub(self.start)
    }

    pub fn is_empty(self) -> bool {
        self.len() == 0
    }
}

/// The text a span points into.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceFile {
    /// `None` for text that isn't from a file, such as a line typed at the prompt.
    pub name: Option<String>,
    pub text: String,
}

/// 1-based line and column.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Position {
    pub line: usize,
    pub column: usize,
}

impl fmt::Display for Position {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", self.line, self.column)
    }
}

/// Columns count characters, not bytes, so they match what an editor shows.
pub fn position(source: &str, offset: usize) -> Position {
    let offset = floor_char_boundary(source, offset);
    let before = &source[..offset];
    let line = line_number(source, offset);
    let line_start = before.rfind('\n').map_or(0, |i| i + 1);
    let column = before[line_start..].chars().count() + 1;
    Position { line, column }
}

pub fn line_number(source: &str, offset: usize) -> usize {
    let before = &source.as_bytes()[..offset.min(source.len())];
    before.iter().filter(|&&b| b == b'\n').count() + 1
}

/// Where the lines of a text start, for when many of its positions are wanted.
pub struct Lines<'a> {
    source: &'a str,
    starts: Vec<usize>,
}

impl<'a> Lines<'a> {
    pub fn new(source: &'a str) -> Self {
        let ends = source.bytes().enumerate().filter(|&(_, b)| b == b'\n');
        let starts = std::iter::once(0).chain(ends.map(|(i, _)| i + 1)).collect();
        Lines { source, starts }
    }

    /// The same as [`position`].
    pub fn position(&self, offset: usize) -> Position {
        let offset = floor_char_boundary(self.source, offset);
        let line = self.starts.partition_point(|&start| start <= offset);
        let column = self.source[self.starts[line - 1]..offset].chars().count() + 1;
        Position { line, column }
    }
}

fn floor_char_boundary(source: &str, offset: usize) -> usize {
    let mut offset = offset.min(source.len());
    while !source.is_char_boundary(offset) {
        offset -= 1;
    }
    offset
}

pub fn line_text(source: &str, offset: usize) -> &str {
    let offset = floor_char_boundary(source, offset);
    let start = source[..offset].rfind('\n').map_or(0, |i| i + 1);
    let end = source[offset..]
        .find('\n')
        .map_or(source.len(), |i| offset + i);
    source[start..end].trim_end_matches('\r')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_give_the_same_positions() {
        for src in ["", "ab\ncd", "\n\n🐱x\r\nñ", "🐱\n"] {
            let lines = Lines::new(src);
            for offset in 0..src.len() + 2 {
                assert_eq!(lines.position(offset), position(src, offset));
            }
        }
    }

    #[test]
    fn positions_are_one_based() {
        let src = "ab\ncd";
        assert_eq!(position(src, 0), Position { line: 1, column: 1 });
        assert_eq!(position(src, 1), Position { line: 1, column: 2 });
        assert_eq!(position(src, 3), Position { line: 2, column: 1 });
        assert_eq!(position(src, 4), Position { line: 2, column: 2 });
    }

    #[test]
    fn columns_count_chars() {
        let src = "🐱x";
        assert_eq!(position(src, 4).column, 2);
    }

    #[test]
    fn an_offset_inside_a_character_does_not_panic() {
        assert_eq!(position("🐱x", 2).column, 1);
        assert_eq!(line_text("🐱x", 3), "🐱x");
    }

    #[test]
    fn line_text_strips_newline() {
        assert_eq!(line_text("one\ntwo\r\nthree", 5), "two");
    }
}
