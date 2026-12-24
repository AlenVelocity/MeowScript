use super::{Package, array, callable, number};
use crate::error::{Error, Result};
use crate::interpreter::Interpreter;
use crate::value::{Arity, Builtin, Value, format_number};
use std::collections::HashSet;
use std::rc::Rc;

pub static PACKAGE: Package = Package {
    name: "nya:clowder",
    doc: "Many cats at once. A clowder is a group of cats.",
    constants: &[],
    builtins: &[
        Builtin {
            name: "map_together",
            arity: Arity::Exact(2),
            func: map_together,
            doc: "The same as `map`. A compiled program works on several items at once if that can't change what comes out.",
        },
        Builtin {
            name: "litter",
            arity: Arity::Exact(2),
            func: litter,
            doc: "Calls a pawction with 0, 1, 2 and so on, that many times, and gives a furrball of what came out. Every call has a copy of the whole program to itself, so nothing that it changes is seen by the others or afterwards. In a compiled program they all run at once.",
        },
        Builtin {
            name: "dibs",
            arity: Arity::Exact(0),
            func: dibs,
            doc: "For the pawctions that `litter` calls: gives 0 to whoever asks first, then 1, 2 and so on, so that they can share out work while they are at it. Nobody else in the litter gets the same number.",
        },
        Builtin {
            name: "cores",
            arity: Arity::Exact(0),
            func: cores,
            doc: "How many things the computer can do at once.",
        },
    ],
};

fn map_together(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let items = array("map_together", args, 0)?.borrow().clone();
    let f = callable("map_together", args, 1)?;
    let results = items.into_iter().map(|item| interp.call(&f, &[item], None));
    Ok(Value::array(results.collect::<Result<_>>()?))
}

fn litter(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let count = number("litter", args, 0)?;
    if count < 0.0 || count.fract() != 0.0 || count > f64::from(u32::MAX) {
        return Err(Error::type_(format!(
            "`litter` needs a whole number of kittens, not {}",
            format_number(count)
        )));
    }
    let f = callable("litter", args, 1)?;
    interp.litters.push(0);
    let results = (0..count as u32).map(|i| {
        let result = interp.call_apart(&f, &[Value::Number(f64::from(i))]);
        let brought = match &result {
            Ok(value) => Some(value),
            Err(error) => error.thrown.as_ref(),
        };
        brought.map_or(Ok(()), check_result)?;
        result
    });
    let results = results.collect::<Result<_>>();
    interp.litters.pop();
    Ok(Value::array(results?))
}

/// A pawction can't leave the copy of the program that it belongs to.
fn check_result(result: &Value) -> Result<()> {
    let mut seen: HashSet<*const ()> = HashSet::new();
    let mut todo = vec![result.clone()];
    while let Some(value) = todo.pop() {
        match value {
            Value::Function(_) | Value::Builtin(_) => {
                return Err(Error::type_(
                    "a kitten of `litter` can't bring back a pawction",
                ));
            }
            Value::Array(items) if seen.insert(Rc::as_ptr(&items).cast()) => {
                todo.extend(items.borrow().iter().cloned());
            }
            Value::Object(map) if seen.insert(Rc::as_ptr(&map).cast()) => {
                todo.extend(map.borrow().values().cloned());
            }
            _ => {}
        }
    }
    Ok(())
}

fn dibs(interp: &mut Interpreter, _: &[Value]) -> Result<Value> {
    let Some(next) = interp.litters.last_mut() else {
        return Err(Error::runtime(
            "`dibs` is only for the kittens of a `litter`",
        ));
    };
    let number = *next;
    *next = number.wrapping_add(1);
    Ok(Value::Number(f64::from(number)))
}

fn cores(interp: &mut Interpreter, _: &[Value]) -> Result<Value> {
    Ok(Value::Number(interp.host().cores() as f64))
}
