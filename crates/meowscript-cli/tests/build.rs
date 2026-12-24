//! Compiles programs and checks that they do what the interpreter does with them: the same
//! output, the same errors in the same places, and the same exit code.
#![cfg(unix)]

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};

fn meowscript() -> Command {
    Command::new(env!("CARGO_BIN_EXE_meowscript"))
}

/// A folder that is gone when the test is over.
struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Folder {
        static MADE: AtomicUsize = AtomicUsize::new(0);
        let made = MADE.fetch_add(1, Ordering::Relaxed);
        let name = format!("meowscript-build-{name}-{}-{made}", std::process::id());
        let path = std::env::temp_dir().join(name);
        fs::create_dir_all(&path).unwrap();
        Folder(path)
    }

    fn write(&self, name: &str, source: &str) -> PathBuf {
        let path = self.0.join(name);
        fs::write(&path, source).unwrap();
        path
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run(command: &mut Command) -> Output {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let _ = child
        .stdin
        .take()
        .unwrap()
        .write_all("7\nTom ünd Mia\n".as_bytes());
    child.wait_with_output().unwrap()
}

/// Compiles a program and runs it.
fn compiled(program: &Path, args: &[&str]) -> Output {
    let folder = Folder::new(&format!(
        "{}-out",
        program.file_stem().unwrap().to_string_lossy()
    ));
    let out = folder.0.join("program");
    let built = meowscript()
        .arg("build")
        .arg(program)
        .arg("-o")
        .arg(&out)
        .output()
        .unwrap();
    assert!(
        built.status.success(),
        "{} didn't compile:\n{}",
        program.display(),
        String::from_utf8_lossy(&built.stderr)
    );
    run(Command::new(&out).args(args))
}

/// What a program printed and how it ended. The interpreter has more to say about an error than a
/// compiled program has: which calls led there, and what a name may have been meant to be.
fn said(out: &Output) -> String {
    let text = |bytes| String::from_utf8_lossy(bytes).into_owned();
    let mut said = format!(
        "{}{}{:?}",
        text(&out.stdout),
        text(&out.stderr),
        out.status.code()
    );
    while let Some((before, rest)) = said.split_once("; did you mean `") {
        said = format!("{before}{}", rest.split_once("`?").unwrap().1);
    }
    let is_call = |line: &&str| {
        ["= in ", "= and "]
            .iter()
            .any(|s| line.trim_start().starts_with(s))
    };
    let lines: Vec<&str> = said.lines().filter(|line| !is_call(line)).collect();
    lines.join("\n")
}

fn check_file(program: &Path, args: &[&str]) -> String {
    let wanted = said(&run(meowscript().arg("run").arg(program).args(args)));
    let got = said(&compiled(program, args));
    if got != wanted {
        let differs = wanted.lines().zip(got.lines()).find(|(a, b)| a != b);
        panic!(
            "{} differs, first in {differs:#?}\n--- interpreted\n{wanted}\n--- compiled\n{got}",
            program.display()
        );
    }
    got
}

/// Checks a program, which is a folder and a name in the errors that it prints.
fn check(name: &str, source: &str) -> String {
    let folder = Folder::new(name);
    check_file(
        &folder.write(&format!("{name}.meow"), source),
        &["one", "zwölf"],
    )
}

fn examples() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples")
}

#[test]
fn examples_print_what_they_should() {
    let mut checked = 0;
    for entry in fs::read_dir(examples()).unwrap() {
        let snapshot = entry.unwrap().path();
        // `sightings` reads JSON, which compiled programs can't yet.
        if snapshot.extension().is_none_or(|x| x != "out") || snapshot.ends_with("sightings.out") {
            continue;
        }
        let out = compiled(&snapshot.with_extension("meow"), &[]);
        let printed = String::from_utf8_lossy(&out.stdout);
        assert_eq!(
            printed,
            fs::read_to_string(&snapshot).unwrap(),
            "{}",
            snapshot.display()
        );
        checked += 1;
    }
    assert!(checked >= 9, "only {checked} examples were compiled");
}

#[test]
fn the_typescript_scanner_agrees_with_typescript() {
    let test = examples().join("ts_scanner/test/test.meow");
    let out = compiled(&test, &[]);
    let printed = String::from_utf8_lossy(&out.stdout);
    assert!(
        printed.trim_end().ends_with("the same as TypeScript"),
        "{}",
        said(&out)
    );
}

#[test]
fn the_typescript_parser_agrees_with_tsrs() {
    let out = compiled(&examples().join("ts_parser/test/test.meow"), &[]);
    let printed = String::from_utf8_lossy(&out.stdout);
    assert!(
        printed.ends_with("all the same as tsrs\n"),
        "{}",
        said(&out)
    );
}

/// Interpreted, since compiling this much takes a while.
#[test]
fn the_typescript_checker_agrees_with_typescript() {
    let sample = examples().join("ts_checker/test/sample");
    let out = run(meowscript()
        .args(["run", "../../main.meow", "--lib=.", "-p", "."])
        .current_dir(&sample));
    let printed = String::from_utf8_lossy(&out.stdout);
    let wanted = fs::read_to_string(sample.join("expected.txt")).unwrap();
    assert_eq!(printed, wanted, "{}", said(&out));
}

#[test]
fn values() {
    check("values", include_str!("build/values.meow"));
}

#[test]
fn whiskers() {
    check("whiskers", include_str!("build/whiskers.meow"));
}

#[test]
fn skipping() {
    check("skipping", include_str!("build/skipping.meow"));
}

#[test]
fn sniffing() {
    check("sniffing", include_str!("build/sniffing.meow"));
}

#[test]
fn pawctions() {
    check("pawctions", include_str!("build/pawctions.meow"));
    check("captures", include_str!("build/captures.meow"));
}

#[test]
fn copies_of_the_program() {
    check("litter", include_str!("build/litter.meow"));
}

#[test]
fn caught_errors() {
    check("caught", include_str!("build/caught.meow"));
}

#[test]
fn numbers_and_objects_of_every_size() {
    check("memory_layout", include_str!("build/memory_layout.meow"));
}

#[test]
fn types() {
    let said = check("types", include_str!("build/types.meow"));
    assert!(said.contains("`bad` should be whiskers, but got number"));
}

#[test]
fn many_at_once() {
    check("together", include_str!("build/together.meow"));
}

/// Every thread makes far more than stays, while the others do too.
#[test]
fn threads_share_the_memory() {
    let source = r#"
        pawckage "nya:clowder";
        pawckage "nya:furrball";
        pawckage "nya:whiskers";
        scratch names = map(range(64), pawction(i) { `cat ${i}` });
        fur round ~ 6 {
          scratch counts = map_together(range(64), pawction(i) {
            scratch seen = {};
            scratch kept = [];
            fur j ~ 20000 {
              scratch toy = { name: names[(i + j) % 64] + "'s toy", number: j };
              purrhaps j % 200 == 0 { push(kept, toy); }
              amew seen[toy's name] = (seen[toy's name] || 0) + 1;
            }
            [length(keys(seen)), length(kept), kept[-1], seen[names[i] + "'s toy"]]
          });
          purr(counts[0], counts[63], length(join(map(counts, pawction(c) { c[2]'s name }), " ")));
        }
    "#;
    check("threads", source);
}

/// A practice run may only change how fast a program is.
#[test]
fn practice_changes_nothing_but_the_speed() {
    let folder = Folder::new("practice");
    let program = folder.write(
        "practice.meow",
        "pawckage \"nya:clawtility\";\npawckage \"nya:clowder\";\npawckage \"nya:furrball\";\n\
         purrhaps args() == [\"--bad\"] { yowl 1; }\n\
         purr(args(), map_together(range(40), pawction(n) { n * n })[-1]);\n",
    );
    let out = folder.0.join("practised");
    let build = |args: &[&str]| {
        let mut build = meowscript();
        build.current_dir(&folder.0).arg("build").arg(&program);
        run(build.arg("-o").arg(&out).arg("--practice").args(args))
    };
    // An older program in the same place must not get in the way of a new one.
    for _ in 0..2 {
        let built = build(&["--fast", "Tom"]);
        assert!(built.status.success(), "{}", said(&built));
        assert_eq!(
            String::from_utf8_lossy(&built.stdout),
            "[\"--fast\", \"Tom\"] 1521\n"
        );
        let ran = run(Command::new(&out).arg("Mia"));
        assert_eq!(said(&ran), "[\"Mia\"] 1521\nSome(0)");
    }
    fs::remove_file(&out).unwrap();
    let built = build(&["--bad"]);
    assert_eq!(built.status.code(), Some(1));
    assert!(said(&built).contains("the practice run ended with an error"));
    assert!(!out.exists());
}

/// Building says which calls it leaves one at a time, and why.
#[test]
fn what_stays_in_order_is_said() {
    let folder = Folder::new("notes");
    let built = |source: &str| {
        let program = folder.write(
            "notes.meow",
            &format!("pawckage \"nya:clowder\";\n{source}"),
        );
        let out = folder.0.join("notes");
        let mut build = meowscript();
        build.arg("build").arg(program).arg("-o").arg(out);
        let built = build.output().unwrap();
        assert!(built.status.success(), "{source}");
        String::from_utf8_lossy(&built.stderr).into_owned()
    };
    let said = built("map_together([1, 2], pawction(n) { purr(n) });");
    assert!(said.contains("works on one item at a time"), "{said}");
    assert!(said.contains("notes.meow:2:36"), "{said}");
    let said = built("purr(map_together([1, 2], pawction(n) { n * 2 }));");
    assert!(!said.contains("one item at a time"), "{said}");
}

#[test]
fn errors_point_at_the_same_place() {
    let programs = [
        "scratch cats = [1];\namew cats[4] = 2;",
        "scratch cat = { name: \"Tom\" };\namew cat's name's first = 2;",
        "scratch cats = [1, \"b\"];\nfur cat ~ cats {\n  purr(\"é\", cat - 1);\n}",
        "pawction pet(cat) { cat's name }\npurr(pet({ name: 1 }), pet(3));",
        "purr(\"before\");\nnope;",
        "pawction f() { later }\nf();\nscratch later = 1;",
        "pawckage \"nya:whiskers\";\nscratch change = purrhaps furreal(1) == \"number\" { upper } \
         meowtually { lower };\nchange(1);",
        "yowl { cat: \"Tom\" };",
        "curious { mew + 1 } caught e { yowl e; }",
        "scratch s = \"cat\";\namew s[0] += \"h\";",
        "scratch cats = [1];\namew cats[1] += 2;",
        "purr(1 / 0);",
        "1 << 64;",
        "scratch f = pawction(a, b = 1) { a };\nf(1, 2, 3);",
        "fur x ~ 1.5 {}",
        "scratch lives: whole = 9;\namew lives /= 2;",
        "pawction pet(cat: object, times: number = \"twice\") { times }\npet({ name: \"Tom\" });",
        "pawction name(cat): whiskers {\n  cat's name\n}\nname({ age: 3 });",
        &format!(
            "scratch s = \"{}\"; s - 1; \"{}\";",
            "é".repeat(100),
            "x".repeat(200)
        ),
    ];
    for (i, source) in programs.iter().enumerate() {
        let said = check(&format!("error{i}"), source);
        assert!(said.ends_with("Some(1)"), "{source} ended well:\n{said}");
    }
}

#[test]
fn pawckages_from_files() {
    let folder = Folder::new("files");
    folder.write(
        "cats.meow",
        "purr(\"read once\");\nscratch cats = [\"Tom\"];\n\
         pawction adopt(name) { amew cats = cats + [name]; name's first }\n",
    );
    folder.write("both.meow", "pawckage \"cats\";\npawction all() { cats }\n");
    let program = folder.write(
        "files.meow",
        "pawckage \"cats\";\npawckage \"both\";\npurr(cats, all());\nadopt(1);\n",
    );
    check_file(&program, &[]);
}

/// A file can have names of its own for what it imports, from the moment that they are there.
#[test]
fn names_that_replace_imported_ones() {
    let folder = Folder::new("replaced");
    folder.write(
        "cats.meow",
        "scratch LIVES = 9;\nscratch SOUND = \"meow\";\nscratch toys = [\"yarn\"];\n\
         pawction speak() { SOUND }\npawction count() { LIVES }\n",
    );
    folder.write(
        "more.meow",
        "scratch SOUND = \"purr\";\npawction count() { 1 }\n",
    );
    let program = folder.write(
        "replaced.meow",
        r#"pawckage "cats";
pawction early() { [SOUND, LIVES, count(), toys] }
scratch LIVES = 7;
scratch toys = toys + ["box"];
pawction count() { LIVES * 2 }
purr(early(), speak(), count());
pawckage "more";
purr(early(), speak(), count());
scratch SOUND = "hiss";
purr(early(), speak());
pawction later() { LATER }
curious { later() } caught e { purr(e's message) }
scratch LATER = "now";
purr(later());
"#,
    );
    check_file(&program, &[]);
    for (name, source) in [
        (
            "above",
            "pawckage \"cats\";\npurr(count(), LIVES);\nscratch LIVES = 7;\npawction count() { LIVES }\npurr(count(), LIVES);\n",
        ),
        (
            "late",
            "pawction all() { [LIVES, SOUND] }\nscratch LIVES = 1;\nscratch SOUND = \"mrrp\";\npawckage \"cats\";\npurr(all());\nscratch LIVES = 2;\npurr(all());\n",
        ),
        (
            "changes",
            "pawction all() { [LIVES, OTHER] }\nscratch LIVES = 1;\nscratch OTHER = mew;\npurr(all());\namew LIVES = 2;\nscratch OTHER = 3;\npurr(all());\n",
        ),
    ] {
        check_file(&folder.write(&format!("{name}.meow"), source), &[]);
    }
}

/// Far more goes to waste here than stays, and what stays is held in every way there is.
#[test]
fn memory_is_used_again() {
    let source = r#"
        pawckage "nya:furrball";
        scratch kept = [];
        scratch by_name = {};
        pawction counter(n) { scratch count = [n]; pawction() { amew count[0] += 1; count[0] } }
        scratch counters = [];
        fur i ~ 3000000 {
          scratch cat = { name: `cat ${i}`, toys: [i, i + 1], next: mew };
          purrhaps i % 100000 == 0 {
            push(kept, cat);
            amew by_name[cat's name] = cat;
            push(counters, counter(i));
          }
        }
        fur cat ~ kept { purr(cat, by_name[cat's name] == cat); }
        fur count ~ counters { count(); purr(count()); }
    "#;
    check("memory", source);
}

#[test]
fn too_much_is_an_error() {
    let source = r#"
        pawckage "nya:furrball";
        pawckage "nya:whiskers";
        pawction say(e) { purr(e's kind, e's message, e's line); }
        curious { repeat("cat", 100000000); } caught e { say(e); }
        curious { range(100000000); } caught e { say(e); }
        curious {
          scratch s = "cat";
          furrever { amew s = s + s; }
        } caught e { purr(e's kind, e's message); }
        scratch nested = ["a long name for a cat"];
        fur i ~ 40 { amew nested = [nested, nested]; }
        curious { purr(length(`${nested}`)); } caught e { purr(e's kind, e's message); }
    "#;
    check("too-much", source);
}

/// The interpreter counts calls and a compiled program doesn't, so they only agree that it ends.
#[test]
fn endless_recursion_is_an_error() {
    let folder = Folder::new("endless");
    let source = "pawction dig(n) { purrhaps n < 0 { 0 } meowtually { dig(n + 1) } }\n\
                  curious { dig(0); } caught e { purr(e's kind, e's line); }\n\
                  pawction down(n) { purrhaps n == 0 { 0 } meowtually { 1 + down(n - 1) } }\n\
                  purr(down(9000));\ndig(0);\n";
    let out = compiled(&folder.write("endless.meow", source), &[]);
    let errors = String::from_utf8_lossy(&out.stderr);
    assert!(
        String::from_utf8_lossy(&out.stdout).ends_with("9000\n"),
        "{}",
        said(&out)
    );
    assert!(
        errors.contains("is there a recursion with no way out?"),
        "{errors}"
    );
    assert_eq!(out.status.code(), Some(1));
}

#[test]
fn what_it_cant_compile_it_refuses() {
    let folder = Folder::new("refused");
    folder.write("cats.meow", "1;");
    folder.write("counts.meow", "pawction count() { 9 }");
    let programs = [
        "pawckage \"nya:jsonya\";\nfrom_json(\"1\");",
        "purrhaps purrfect { pawckage \"cats\"; }",
        "pawckage \"nowhere\";",
        "scratch = 1;",
        "pawction early() { count() }\npawckage \"counts\";\nearly();",
        "pawction early() { floor(1.5) }\npawckage \"nya:catculator\";\nearly();",
    ];
    for source in programs {
        let program = folder.write("refused.meow", source);
        let out = folder.0.join("refused");
        let built = meowscript()
            .arg("build")
            .arg(&program)
            .arg("-o")
            .arg(&out)
            .output()
            .unwrap();
        let errors = String::from_utf8_lossy(&built.stderr);
        assert_eq!(built.status.code(), Some(1), "{source}\n{errors}");
        assert!(
            errors.contains("refused.meow:"),
            "it doesn't say where:\n{errors}"
        );
        assert!(!out.exists(), "{source}");
    }
}

#[test]
fn a_program_never_replaces_its_source() {
    let folder = Folder::new("replace");
    folder.write("cat", "purr(1);");
    let built = meowscript()
        .args(["build", "cat"])
        .current_dir(&folder.0)
        .output()
        .unwrap();
    assert_eq!(built.status.code(), Some(1));
    assert_eq!(
        fs::read_to_string(folder.0.join("cat")).unwrap(),
        "purr(1);"
    );
}

#[test]
fn directories_and_when_files_changed() {
    let folder = Folder::new("directory");
    fs::create_dir_all(folder.0.join("box/nap")).unwrap();
    fs::create_dir_all(folder.0.join("empty")).unwrap();
    for name in ["box/tom.ts", "box/Mia.ts", "box/zwölf", "box/a"] {
        folder.write(name, "purr");
    }
    std::os::unix::fs::symlink("nap", folder.0.join("box/link")).unwrap();
    std::os::unix::fs::symlink("nowhere", folder.0.join("box/lost")).unwrap();
    let old = std::time::UNIX_EPOCH + std::time::Duration::from_millis(1_234_567_890_123);
    let tom = fs::File::options()
        .write(true)
        .open(folder.0.join("box/tom.ts"))
        .unwrap();
    tom.set_modified(old).unwrap();
    let program = folder.write(
        "directory.meow",
        r#"
        pawckage "nya:scratchpad";
        scratch box = kibble() + "/box";
        fur name ~ list_files(box) { purr(name); }
        purr(list_files(box + "/nap"));
        purr(changed_at(box + "/tom.ts"), changed_at(box + "/no.ts") == mew);
        scratch times = {};
        amew times["tom"] = changed_at(box + "/tom.ts");
        purr(times);
        purr(changed_at(box + "/Mia.ts") > changed_at(box + "/tom.ts"));
        purr(full_path(box + "/link/../tom.ts") == full_path(box) + "/tom.ts", full_path("no"));
        curious { list_files("no/such/box"); } caught e { purr(e); }
        "#
        .replace("kibble()", &format!("{:?}", folder.0))
        .as_str(),
    );
    let said = check_file(&program, &[]);
    let names = "Mia.ts\na\nlink/\nlost\nnap/\ntom.ts\nzwölf\n[]\n1234567890123 purrfect\n{tom: 1234567890123}\npurrfect\npurrfect mew";
    assert!(said.starts_with(names), "{said}");
}
