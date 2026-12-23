use super::{Package, array, callable};
use crate::error::Result;
use crate::interpreter::Interpreter;
use crate::value::{Arity, Builtin, Value};

pub static PACKAGE: Package = Package {
    name: "nya:clowder",
    doc: "Many cats at once. A clowder is a group of cats.",
    constants: &[],
    builtins: &[Builtin {
        name: "map_together",
        arity: Arity::Exact(2),
        func: map_together,
        doc: "The same as `map`. A compiled program works on several items at once if that can't change what comes out.",
    }],
};

fn map_together(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let items = array("map_together", args, 0)?.borrow().clone();
    let f = callable("map_together", args, 1)?;
    let results = items.into_iter().map(|item| interp.call(&f, &[item], None));
    Ok(Value::array(results.collect::<Result<_>>()?))
}
