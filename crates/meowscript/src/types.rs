//! The types that a variable, a parameter or the result of a pawction can be given. They are
//! checked when a value gets there, and only look at the value itself: a `furrball` can hold
//! anything.

use crate::error::{Error, Result};
use crate::value::{Value, format_number};
use std::fmt::Display;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Number,
    Whole,
    Whole32,
    Whiskers,
    Boolean,
    Mew,
    Furrball,
    Object,
    Pawction,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Type {
    pub kind: Kind,
    /// `number?` takes mew as well.
    pub or_mew: bool,
}

impl Kind {
    pub const ALL: [Kind; 9] = [
        Kind::Number,
        Kind::Whole,
        Kind::Whole32,
        Kind::Whiskers,
        Kind::Boolean,
        Kind::Mew,
        Kind::Furrball,
        Kind::Object,
        Kind::Pawction,
    ];

    /// How programs write it. For most it's also what `furreal` says.
    pub fn name(self) -> &'static str {
        match self {
            Kind::Number => "number",
            Kind::Whole => "whole",
            Kind::Whole32 => "whole32",
            Kind::Whiskers => "whiskers",
            Kind::Boolean => "boolean",
            Kind::Mew => "mew",
            Kind::Furrball => "furrball",
            Kind::Object => "object",
            Kind::Pawction => "pawction",
        }
    }

    /// Numbers of this type are whole and at most this far from 0. That is less than doubles can
    /// count to, so that adding a few of them up still gives an exact number.
    pub fn most(self) -> Option<f64> {
        match self {
            Kind::Whole => Some(281_474_976_710_655.0),
            Kind::Whole32 => Some(2_147_483_647.0),
            _ => None,
        }
    }
}

impl Type {
    /// What an error says that something should have been.
    pub fn wanted(self) -> String {
        let wanted = match self.kind {
            Kind::Number => "a number",
            Kind::Whole => "a whole number below 2^48",
            Kind::Whole32 => "a whole number below 2^31",
            Kind::Whiskers => "whiskers",
            Kind::Boolean => "a boolean",
            Kind::Mew => "mew",
            Kind::Furrball => "a furrball",
            Kind::Object => "an object",
            Kind::Pawction => "a pawction",
        };
        let or_mew = if self.or_mew { " or mew" } else { "" };
        format!("{wanted}{or_mew}")
    }

    /// The value as this type has it. `what` is the start of the error if it isn't one, such as
    /// "`lives` should be".
    pub(crate) fn check(self, value: Value, what: impl Display) -> Result<Value> {
        let fits = match (&value, self.kind) {
            (Value::Null, kind) => self.or_mew || kind == Kind::Mew,
            (Value::Number(n), Kind::Whole | Kind::Whole32) => {
                let most = self.kind.most().expect("it is one of the two");
                if n.fract() == 0.0 && n.abs() <= most {
                    // There is only one whole 0.
                    return Ok(Value::Number(n + 0.0));
                }
                false
            }
            (value, kind) => value.type_name() == kind.name(),
        };
        if fits {
            return Ok(value);
        }
        let got = match (&value, self.kind.most()) {
            (Value::Number(n), Some(_)) => format_number(*n),
            _ => value.type_name().to_string(),
        };
        Err(Error::type_(format!(
            "{what} {}, but got {got}",
            self.wanted()
        )))
    }
}
