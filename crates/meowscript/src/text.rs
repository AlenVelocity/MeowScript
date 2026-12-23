//! Whiskers. Immutable and shared, with positions counted in characters. Plain ASCII finds a
//! position directly; anything else builds a small index the first time it is asked.

use std::cell::{Cell, OnceCell};
use std::fmt;
use std::hash::{BuildHasherDefault, Hash, Hasher};
use std::ops::Deref;
use std::rc::Rc;

/// The longest whiskers a program may build. Past this, a typo such as `"ab" * 1e18` gets an error
/// rather than taking the machine's memory.
pub const MAX_BYTES: usize = 1 << 28;

const STRIDE: usize = 16;

#[derive(Clone)]
pub struct Str(Rc<Inner>);

struct Inner {
    text: String,
    ascii: bool,
    // 0 until it is asked for.
    hash: Cell<u64>,
    index: OnceCell<Index>,
}

struct Index {
    chars: usize,
    /// The byte offset of every `STRIDE`th character.
    marks: Box<[u32]>,
}

impl Str {
    pub fn new(text: String) -> Str {
        Str(Rc::new(Inner {
            ascii: text.is_ascii(),
            text,
            hash: Cell::new(0),
            index: OnceCell::new(),
        }))
    }

    /// ASCII characters are shared, since walking over text makes a great many of them.
    pub fn from_char(c: char) -> Str {
        thread_local! {
            static ASCII: [Str; 128] =
                std::array::from_fn(|i| Str::new(char::from(i as u8).to_string()));
        }
        if c.is_ascii() {
            ASCII.with(|table| table[c as usize].clone())
        } else {
            Str::new(c.to_string())
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0.text
    }

    pub fn ptr_eq(a: &Str, b: &Str) -> bool {
        Rc::ptr_eq(&a.0, &b.0)
    }

    fn index(&self) -> &Index {
        self.0.index.get_or_init(|| {
            let mut marks = Vec::with_capacity(self.0.text.len() / STRIDE + 1);
            let mut chars = 0;
            for (byte, _) in self.0.text.char_indices() {
                if chars % STRIDE == 0 {
                    marks.push(byte as u32);
                }
                chars += 1;
            }
            Index {
                chars,
                marks: marks.into(),
            }
        })
    }

    pub fn char_len(&self) -> usize {
        if self.0.ascii {
            self.0.text.len()
        } else {
            self.index().chars
        }
    }

    /// The byte offset of a character; the end of the text for `char_len()` and beyond.
    fn byte_of(&self, at: usize) -> usize {
        let text = &self.0.text;
        if self.0.ascii {
            return at.min(text.len());
        }
        let index = self.index();
        if at >= index.chars {
            return text.len();
        }
        let mark = index.marks[at / STRIDE] as usize;
        text[mark..]
            .char_indices()
            .nth(at % STRIDE)
            .map_or(text.len(), |(byte, _)| mark + byte)
    }

    pub fn char_at(&self, at: usize) -> Option<char> {
        if self.0.ascii {
            return self.0.text.as_bytes().get(at).map(|&b| char::from(b));
        }
        self.0.text[self.byte_of(at)..].chars().next()
    }

    /// What there is from a character on.
    pub fn rest(&self, at: usize) -> &str {
        &self.0.text[self.byte_of(at)..]
    }

    /// Characters `lo..hi`. Bounds past the end are cut off there.
    pub fn slice(&self, lo: usize, hi: usize) -> Str {
        if lo >= hi {
            return Str::from("");
        }
        if hi - lo == 1
            && let Some(c) = self.char_at(lo)
        {
            return Str::from_char(c);
        }
        Str::from(&self.0.text[self.byte_of(lo)..self.byte_of(hi)])
    }

    /// The character position of a byte offset that `find` returned.
    pub fn char_of(&self, byte: usize) -> usize {
        if self.0.ascii {
            return byte;
        }
        let marks = &self.index().marks;
        let block = marks.partition_point(|&m| m as usize <= byte) - 1;
        block * STRIDE + self.0.text[marks[block] as usize..byte].chars().count()
    }

    /// Adds to the end, in place when nobody else holds these whiskers. That makes building text
    /// in a loop take time in proportion to its length.
    pub fn append(&mut self, write: impl FnOnce(&mut String)) {
        if let Some(inner) = Rc::get_mut(&mut self.0) {
            let before = inner.text.len();
            write(&mut inner.text);
            inner.ascii = inner.ascii && inner.text[before..].is_ascii();
            inner.hash.set(0);
            inner.index = OnceCell::new();
            return;
        }
        let mut text = String::with_capacity(self.0.text.len() * 2);
        text.push_str(&self.0.text);
        write(&mut text);
        *self = Str::new(text);
    }

    fn hash_value(&self) -> u64 {
        let known = self.0.hash.get();
        if known != 0 {
            return known;
        }
        const K: u64 = 0x9E37_79B9_7F4A_7C15;
        let mut h = self.0.text.len() as u64;
        for chunk in self.0.text.as_bytes().chunks(8) {
            let mut word = [0; 8];
            word[..chunk.len()].copy_from_slice(chunk);
            h = (h.rotate_left(23) ^ u64::from_le_bytes(word)).wrapping_mul(K);
        }
        // The table takes its bits from both ends, and a product is weak at the low one.
        h = (h ^ (h >> 32)).max(1);
        self.0.hash.set(h);
        h
    }
}

impl Deref for Str {
    type Target = str;
    fn deref(&self) -> &str {
        &self.0.text
    }
}

impl PartialEq for Str {
    fn eq(&self, other: &Str) -> bool {
        Str::ptr_eq(self, other) || self.0.text == other.0.text
    }
}

impl Eq for Str {}

impl PartialOrd for Str {
    fn partial_cmp(&self, other: &Str) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Str {
    fn cmp(&self, other: &Str) -> std::cmp::Ordering {
        self.0.text.cmp(&other.0.text)
    }
}

impl Hash for Str {
    fn hash<H: Hasher>(&self, state: &mut H) {
        state.write_u64(self.hash_value());
    }
}

impl fmt::Display for Str {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.pad(&self.0.text)
    }
}

impl fmt::Debug for Str {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0.text)
    }
}

impl From<&str> for Str {
    fn from(s: &str) -> Str {
        Str::new(s.to_string())
    }
}

impl From<String> for Str {
    fn from(s: String) -> Str {
        Str::new(s)
    }
}

/// Passes on the hash that [`Str`] has already worked out.
#[derive(Clone, Copy, Default)]
pub struct Known(u64);

impl Hasher for Known {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(u64::from(b));
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = self.0.rotate_left(5) ^ n;
    }
}

pub type StrHasher = BuildHasherDefault<Known>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_count_characters() {
        let text = "aé🐱".repeat(40);
        let s = Str::from(&*text);
        let chars: Vec<char> = text.chars().collect();
        assert_eq!(s.char_len(), chars.len());
        for (i, &c) in chars.iter().enumerate() {
            assert_eq!(s.char_at(i), Some(c));
            let byte: usize = chars[..i].iter().map(|c| c.len_utf8()).sum();
            assert_eq!(s.char_of(byte), i);
        }
        assert_eq!(s.char_at(chars.len()), None);
        assert_eq!(&*s.slice(1, 4), "é🐱a");
        assert_eq!(&*s.slice(118, 500), "é🐱");
        assert_eq!(&*s.slice(5, 2), "");
    }

    #[test]
    fn append_leaves_other_holders_alone() {
        let mut a = Str::from("purr");
        let b = a.clone();
        a.append(|t| t.push('é'));
        assert_eq!((&*a, &*b), ("purré", "purr"));
        assert_eq!((a.char_len(), b.char_len()), (5, 4));
        a.append(|t| t.push_str("!!"));
        assert_eq!(&*a, "purré!!");
        assert_eq!((a.char_len(), a.char_at(4)), (7, Some('é')));
        assert_eq!(a, Str::from("purré!!"));
    }
}
