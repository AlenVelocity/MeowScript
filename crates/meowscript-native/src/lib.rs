//! Compiles MeowScript to native programs. It goes over a whole program at once, works out what
//! each variable can hold, writes C for that and leaves the rest to a C compiler.
//!
//! A compiled program does what the interpreter would, or the compiler refuses it: [`Refusal`]
//! says why. Where the kind of a value can't be known, the program checks it while it runs, as the
//! interpreter does, only slower than usual.

mod builtins;
mod captures;
mod emit;
mod hir;
mod infer;
mod layout;
mod lower;
mod ranges;
mod together;
mod types;

use meowscript::span::{Span, line_text, position};
use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};

/// Why a program can't be compiled, with the line that is to blame.
#[derive(Debug)]
pub struct Refusal(String);

impl Refusal {
    fn new(message: impl fmt::Display, file: &str, source: &str, span: Span) -> Refusal {
        let message = format!("Not meow! compile error: {message}");
        Refusal(pointed_at(&message, file, source, span))
    }
}

/// A message with the line that it is about.
fn pointed_at(message: &str, file: &str, source: &str, span: Span) -> String {
    let place = position(source, span.start);
    let line = line_text(source, span.start);
    let pad = " ".repeat(place.line.to_string().len());
    let before = place.column - 1;
    let left = line.chars().count().saturating_sub(before).max(1);
    format!(
        "{message}\n {pad}--> {file}:{place}\n {pad} |\n {} | {line}\n {pad} | {}{}",
        place.line,
        " ".repeat(before),
        "^".repeat(span.len().clamp(1, left)),
    )
}

/// Something about a program that is good to know, though it can be compiled.
struct Note {
    message: String,
    at: hir::At,
}

/// What [`compile`] makes of a program.
pub struct Compiled {
    pub c: String,
    /// What will be slower than it looks, and why.
    pub notes: Vec<String>,
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refusal {}

/// Where the compiler finds the files that a program imports.
pub trait Files {
    fn read(&mut self, path: &str) -> std::result::Result<String, String>;

    /// One spelling for all the paths to a file.
    fn canonical(&mut self, path: &str) -> String;
}

/// The files on this machine.
pub struct Disk;

impl Files for Disk {
    fn read(&mut self, path: &str) -> std::result::Result<String, String> {
        std::fs::read_to_string(path).map_err(|e| e.to_string())
    }

    fn canonical(&mut self, path: &str) -> String {
        let full = std::fs::canonicalize(path);
        full.map_or(path.to_string(), |p| p.to_string_lossy().into_owned())
    }
}

/// The C for a program. `path` is where it is, which its imports start from.
pub fn compile(
    path: &str,
    source: &str,
    files: &mut dyn Files,
) -> std::result::Result<Compiled, Refusal> {
    let program = lower::lower(path, source, files)?;
    let inferred = infer::infer(&program)?;
    let together = together::judge(&program, &inferred);
    let notes = together.notes.iter().map(|note| {
        let file = &program.files[note.at.file];
        let span = Span::new(note.at.start, note.at.end);
        let message = format!("Psst! {}", note.message);
        pointed_at(&message, &file.name, &file.source, span)
    });
    Ok(Compiled {
        notes: notes.collect(),
        c: emit::emit(&program, inferred, together.calls),
    })
}

/// Turns C from [`compile`] into a program, with the C compiler in `CC` or else `clang` or `cc`.
///
/// With `practice`, it first makes a program that counts what it does and runs it with those
/// arguments. The C compiler then knows which parts have to be fast.
pub fn build(c: &str, out: &Path, practice: Option<&[String]>) -> std::result::Result<(), String> {
    if cfg!(windows) {
        return Err("compiled programs don't run on Windows yet".to_string());
    }
    let compiler = find_compiler()?;
    let workshop = Workshop::new().map_err(|e| format!("could not make a folder: {e}"))?;
    let source = workshop.0.join("program.c");
    std::fs::write(&source, c).map_err(|e| format!("could not write the C: {e}"))?;
    match practice {
        None => workshop.run(&compiler, &[])?,
        Some(args) => {
            workshop.run(&compiler, &["-fprofile-generate", "-DMW_PRACTICE"])?;
            let learned = workshop.practise(&compiler, args)?;
            let learned: Vec<&str> = learned.iter().map(String::as_str).collect();
            workshop.run(&compiler, &learned)?;
        }
    }
    // macOS remembers what it ran at a place, and kills a program that is written over it.
    let _ = std::fs::remove_file(out);
    std::fs::copy(workshop.0.join(PROGRAM), out)
        .map_err(|e| format!("could not write `{}`: {e}", out.display()))?;
    Ok(())
}

fn find_compiler() -> std::result::Result<String, String> {
    let named = std::env::var("CC").ok().filter(|name| !name.is_empty());
    let compilers = match &named {
        Some(name) => vec![name.as_str()],
        None => vec!["clang", "cc"],
    };
    for name in compilers {
        match output(Command::new(name).arg("--version")) {
            Ok(_) => return Ok(name.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("could not start `{name}`: {e}")),
        }
    }
    let missing = named.map_or("`clang` or `cc`".to_string(), |name| format!("`{name}`"));
    Err(format!(
        "compiling needs a C compiler, and I can't find {missing}; install one, or name yours in \
         the `CC` environment variable"
    ))
}

fn output(command: &mut Command) -> std::io::Result<Output> {
    command.stdin(Stdio::null()).output()
}

const PROGRAM: &str = "program";
const COUNTS: &str = "counts";
const LEARNED: &str = "program.profdata";

/// The folder where a program is put together. It is gone afterwards.
///
/// gcc finds what a practice run counted by the names of the files, so they are always the same.
struct Workshop(PathBuf);

impl Workshop {
    fn new() -> std::io::Result<Workshop> {
        static MADE: AtomicUsize = AtomicUsize::new(0);
        let made = MADE.fetch_add(1, Ordering::Relaxed);
        let name = format!("meowscript-{}-{made}", std::process::id());
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path)?;
        Ok(Workshop(path))
    }

    fn run(&self, compiler: &str, extra: &[&str]) -> std::result::Result<(), String> {
        let flags = ["-std=gnu11", "-O3", "-fno-stack-protector", "-w"];
        let mut command = Command::new(self.compiler_from_here(compiler));
        command.current_dir(&self.0).args(flags).args(extra).args([
            "-o",
            PROGRAM,
            "program.c",
            "-lm",
            "-lpthread",
        ]);
        let done =
            output(&mut command).map_err(|e| format!("could not start `{compiler}`: {e}"))?;
        match done.status.success() {
            true => Ok(()),
            false => Err(format!(
                "`{compiler}` could not compile the program:\n{}",
                String::from_utf8_lossy(&done.stderr).trim_end()
            )),
        }
    }

    /// `CC=./my-clang` is a path from where the user is.
    fn compiler_from_here(&self, compiler: &str) -> PathBuf {
        match compiler.contains('/') {
            true => std::fs::canonicalize(compiler).unwrap_or(compiler.into()),
            false => compiler.into(),
        }
    }

    /// Runs the program that counts, and gives the flags that make use of its counts.
    fn practise(
        &self,
        compiler: &str,
        args: &[String],
    ) -> std::result::Result<Vec<String>, String> {
        // `%m` has all copies of the program add to the same file.
        let status = Command::new(self.0.join(PROGRAM))
            .args(args)
            .env("LLVM_PROFILE_FILE", self.0.join(COUNTS).join("%m.profraw"))
            .status()
            .map_err(|e| format!("could not start the practice run: {e}"))?;
        if !status.success() {
            return Err("the practice run ended with an error, so I stopped there".to_string());
        }
        // Only clang writes this one. gcc looks for its counts where it left them.
        if !self.0.join(COUNTS).exists() {
            return Ok(vec![
                "-fprofile-use".to_string(),
                "-fprofile-correction".to_string(),
            ]);
        }
        let tool = output(Command::new(compiler).arg("-print-prog-name=llvm-profdata"))
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
            .unwrap_or_default();
        let merged = output(
            Command::new(&tool)
                .current_dir(&self.0)
                .args(["merge", "-o", LEARNED, COUNTS]),
        );
        match merged {
            Ok(done) if done.status.success() => Ok(vec![format!("-fprofile-use={LEARNED}")]),
            Ok(done) => Err(format!(
                "`llvm-profdata` could not read the practice run:\n{}",
                String::from_utf8_lossy(&done.stderr).trim_end()
            )),
            Err(_) => Err(format!(
                "a practice run needs `llvm-profdata`, and `{compiler}` came without it; it is \
                 in the `llvm` package of most systems"
            )),
        }
    }
}

impl Drop for Workshop {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Splits nodes into groups that lead to each other in circles, each after the groups that it
/// leads to. This is Tarjan's algorithm, with a stack of its own instead of recursion.
fn groups<'a>(nodes: &[usize], next: impl Fn(usize) -> &'a [usize]) -> Vec<Vec<usize>> {
    let mut number: HashMap<usize, usize> = HashMap::new();
    let mut low: HashMap<usize, usize> = HashMap::new();
    let mut waiting: Vec<usize> = Vec::new();
    let mut is_waiting: HashMap<usize, bool> = HashMap::new();
    let mut out = Vec::new();
    for &start in nodes {
        if number.contains_key(&start) {
            continue;
        }
        let mut path = vec![(start, 0)];
        while let Some((node, at)) = path.pop() {
            if at == 0 {
                let count = number.len();
                number.insert(node, count);
                low.insert(node, count);
                waiting.push(node);
                is_waiting.insert(node, true);
            } else {
                let child = next(node)[at - 1];
                low.insert(node, low[&node].min(low[&child]));
            }
            let mut deeper = false;
            for (i, &child) in next(node).iter().enumerate().skip(at) {
                if !number.contains_key(&child) {
                    path.push((node, i + 1));
                    path.push((child, 0));
                    deeper = true;
                    break;
                }
                if is_waiting[&child] {
                    low.insert(node, low[&node].min(number[&child]));
                }
            }
            if !deeper && low[&node] == number[&node] {
                let from = waiting.iter().rposition(|n| *n == node);
                let group = waiting.split_off(from.expect("it was put there"));
                for node in &group {
                    is_waiting.insert(*node, false);
                }
                out.push(group);
            }
        }
    }
    out
}
