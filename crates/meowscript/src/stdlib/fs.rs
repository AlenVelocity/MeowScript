use super::{Package, string};
use crate::error::Result;
use crate::interpreter::Interpreter;
use crate::value::{Arity, Builtin, Value};

pub static PACKAGE: Package = Package {
    name: "nya:scratchpad",
    doc: "Reading and writing files. Not available in the browser.",
    builtins: &[
        Builtin {
            name: "read_file",
            arity: Arity::Exact(1),
            func: read_file,
            doc: "The whole contents of a file as whiskers.",
        },
        Builtin {
            name: "write_file",
            arity: Arity::Exact(2),
            func: write_file,
            doc: "Write whiskers to a file, replacing what was there.",
        },
        Builtin {
            name: "append_file",
            arity: Arity::Exact(2),
            func: append_file,
            doc: "Add whiskers to the end of a file.",
        },
        Builtin {
            name: "exists",
            arity: Arity::Exact(1),
            func: exists,
            doc: "Whether a file or directory is there.",
        },
        Builtin {
            name: "list_files",
            arity: Arity::Exact(1),
            func: list_files,
            doc: "The names of what's in a directory, in order. Those of directories end with `/`.",
        },
        Builtin {
            name: "full_path",
            arity: Arity::Exact(1),
            func: full_path,
            doc: "Where a file really is, from the root and without links, or mew if it isn't there.",
        },
        Builtin {
            name: "changed_at",
            arity: Arity::Exact(1),
            func: changed_at,
            doc: "When a file last changed, in milliseconds since 1970, or mew if it isn't there.",
        },
    ],
    constants: &[],
};

fn read_file(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("read_file", args, 0)?;
    interp.host().read_file(&path).map(Value::from)
}

fn write_file(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("write_file", args, 0)?;
    let contents = args[1].to_string();
    interp.host().write_file(&path, &contents, false)?;
    Ok(Value::Null)
}

fn append_file(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("append_file", args, 0)?;
    let contents = args[1].to_string();
    interp.host().write_file(&path, &contents, true)?;
    Ok(Value::Null)
}

fn exists(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("exists", args, 0)?;
    Ok(Value::Bool(interp.host().file_exists(&path)))
}

fn list_files(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("list_files", args, 0)?;
    let names = interp.host().list_files(&path)?;
    Ok(Value::array(names.into_iter().map(Value::from).collect()))
}

fn full_path(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("full_path", args, 0)?;
    let full = interp.host().full_path(&path);
    Ok(full.map_or(Value::Null, Value::from))
}

fn changed_at(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let path = string("changed_at", args, 0)?;
    let millis = interp.host().changed_at(&path);
    Ok(millis.map_or(Value::Null, Value::from))
}
