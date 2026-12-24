//! Programs that are wrong, huge, or unlucky must end in an error that says what happened. None
//! of them may crash the interpreter or quietly give a wrong answer.

use meowscript::rng::Rng;
use meowscript::stdlib::{PACKAGES, PRELUDE};
use meowscript::value::{Builtin, Map};
use meowscript::{BufferHost, Error, ErrorKind, Host, Interpreter, Result, Value, parser};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// Files in memory, so a test can say what a pawckage has in it.
#[derive(Clone, Default)]
struct Files {
    screen: BufferHost,
    files: Rc<RefCell<HashMap<String, String>>>,
}

impl Files {
    fn with(files: &[(&str, &str)]) -> Self {
        let host = Self::default();
        for (name, text) in files {
            host.write(name, text);
        }
        host
    }

    fn write(&self, name: &str, text: &str) {
        self.files.borrow_mut().insert(name.into(), text.into());
    }
}

impl Host for Files {
    fn print(&mut self, line: &str) {
        self.screen.print(line);
    }

    fn read_file(&mut self, path: &str) -> Result<String> {
        let found = self.files.borrow().get(path).cloned();
        found.ok_or_else(|| Error::io(format!("no file `{path}`")))
    }

    fn args(&mut self) -> Vec<String> {
        vec!["tuna".into(), "--fresh".into()]
    }
}

const PACKED: &str =
    r#"pawckage "nya:furrball"; pawckage "nya:whiskers"; pawckage "nya:clawtility"; "#;

fn try_run(source: &str) -> Result<Value> {
    Interpreter::new(BufferHost::new()).run(source)
}

fn eval(source: &str) -> Value {
    try_run(source).unwrap_or_else(|e| panic!("{}", e.render(source, None)))
}

/// The value of a program that starts by importing the common packages.
fn packed(source: &str) -> Value {
    eval(&format!("{PACKED}{source}"))
}

fn error(source: &str) -> Error {
    match try_run(source) {
        Err(e) => e,
        Ok(value) => panic!("`{source}` should fail, but gave {value}"),
    }
}

fn built_ins() -> impl Iterator<Item = &'static Builtin> {
    PRELUDE
        .iter()
        .chain(PACKAGES.iter().flat_map(|p| p.builtins))
}

fn built_in(name: &str) -> Value {
    Value::Builtin(built_ins().find(|b| b.name == name).unwrap())
}

fn number(n: f64) -> Value {
    Value::from(n)
}

// ---- built-ins ---------------------------------------------------------------------------------

fn pick<'a, T>(rng: &mut Rng, items: &'a [T]) -> &'a T {
    &items[rng.index(items.len())]
}

/// A value of any type, with a liking for the ones that break things.
fn odd_value(rng: &mut Rng, pawctions: &[Value], depth: usize) -> Value {
    const NUMBERS: &[f64] = &[
        0.0,
        -0.0,
        1.0,
        -1.0,
        2.0,
        3.0,
        2.5,
        64.0,
        1e5,
        2147483648.0,
        9007199254740993.0,
        9223372036854775807.0,
        -9223372036854775808.0,
        1e19,
        1e308,
        5e-324,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NAN,
    ];
    const TEXTS: &[&str] = &[
        "", "a", "cat", "é", "🐱", "a🐱b", "\n", " x ", "1", "1e999", "ß",
    ];
    match rng.index(if depth > 1 { 6 } else { 9 }) {
        0 => Value::Null,
        1 => Value::from(rng.index(2) == 0),
        2 | 3 => number(*pick(rng, NUMBERS)),
        4 | 5 => Value::from(*pick(rng, TEXTS)),
        6 => {
            let items = (0..rng.index(5)).map(|_| odd_value(rng, pawctions, depth + 1));
            let list = Value::array(items.collect());
            if let (Value::Array(items), 0) = (&list, rng.index(5)) {
                items.borrow_mut().push(list.clone());
            }
            list
        }
        7 => {
            let mut map = Map::default();
            for _ in 0..rng.index(3) {
                let value = odd_value(rng, pawctions, depth + 1);
                map.insert((*pick(rng, TEXTS)).into(), value);
            }
            Value::object(map)
        }
        _ => pick(rng, pawctions).clone(),
    }
}

#[test]
fn built_ins_take_any_arguments_without_crashing() {
    let mut rng = Rng::seeded(9);
    let mut interp = Interpreter::new(Files::default());
    let every: Vec<&'static Builtin> = built_ins().collect();
    // Some that misbehave: they fail, contradict themselves, and change what is being walked.
    let mut pawctions: Vec<Value> = [
        "pawction () { 1 }",
        "pawction (a) { a }",
        "pawction (a) { a's x }",
        "pawction (a, b) { 1 }",
        "pawction (a, b) { a - b }",
        "pawction (a, b) { push(a, b); 0 }",
        "pawction (a) { amew shared = [shared]; push(shared, a); pounce(shared); a }",
    ]
    .map(|source| {
        interp
            .run(&format!("{PACKED}scratch shared = []; {source}"))
            .unwrap()
    })
    .to_vec();
    pawctions.extend(every.iter().map(|b| Value::Builtin(b)));

    let mut worked = 0;
    for builtin in &every {
        let callee = Value::Builtin(builtin);
        for _ in 0..400 {
            let args: Vec<Value> = (0..rng.index(5))
                .map(|_| odd_value(&mut rng, &pawctions, 0))
                .collect();
            match interp.call(&callee, &args, None) {
                Ok(value) => {
                    worked += 1;
                    let _ = (value.repr(), value == callee);
                }
                Err(e) => assert!(!e.message.is_empty()),
            }
        }
    }
    assert!(worked > 2_000, "only {worked} calls got past the checks");
}

#[test]
fn built_ins_take_any_numbers_without_crashing() {
    let numbers = [f64::NAN, f64::NEG_INFINITY, -1.0, -0.0, 2.5, 1e19].map(number);
    let mut interp = Interpreter::new(Files::default());
    for builtin in PACKAGES.iter().flat_map(|p| p.builtins) {
        let callee = Value::Builtin(builtin);
        for a in &numbers {
            let _ = interp.call(&callee, std::slice::from_ref(a), None);
            for b in &numbers {
                let _ = interp.call(&callee, &[a.clone(), b.clone()], None);
                for c in &numbers {
                    let _ = interp.call(&callee, &[a.clone(), b.clone(), c.clone()], None);
                }
            }
        }
    }
    let e = error(r#"pawckage "nya:catculator"; clamp(0, sqrt(-1), 1)"#);
    assert!(e.message.contains("`low`"), "{e}");
}

#[test]
fn padding_is_measured_by_what_it_adds() {
    assert_eq!(
        packed(r#"length(pad_end("", 16385, "x" * 16384))"#),
        number(16385.0)
    );
    assert_eq!(
        packed(r#"[pad_start("a", 6, "é🐱"), pad_end("a", 4, "é🐱"), pad_end("é", 3)]"#),
        Value::array(vec!["é🐱é🐱éa".into(), "aé🐱é".into(), "é  ".into()])
    );
    error(&format!(r#"{PACKED}pad_end("", 200000000, "é🐱")"#));
}

// ---- source text -------------------------------------------------------------------------------

#[test]
fn any_text_parses_or_says_why_not() {
    const PIECES: &[&str] = &[
        "scratch",
        "amew",
        "pawction",
        "purrhaps",
        "meowtually",
        "tail",
        "fur",
        "furrever",
        "hiss",
        "continue",
        "sniff",
        "furreal",
        "pawckage",
        "purrfect",
        "clawful",
        "mew",
        "x",
        "'s",
        "'",
        "\"",
        "\"a\"",
        "`",
        "${",
        "$",
        "curious",
        "caught",
        "yowl",
        "self",
        "+=",
        "<<=",
        "\\",
        "(",
        ")",
        "[",
        "]",
        "{",
        "}",
        ",",
        ";",
        ":",
        "=",
        "==",
        "=>",
        "!",
        "+",
        "-",
        "*",
        "/",
        "//",
        "/*",
        "*/",
        "%",
        "~",
        "&&",
        "||",
        "&",
        "|",
        "^",
        "<<",
        ">>",
        "<",
        ">",
        "1",
        "1.",
        ".5",
        "0x",
        "1e",
        "1e9",
        "99999999999999999999999999",
        "é",
        "🐱",
        "\u{feff}",
        "\0",
        "\n",
        "#!",
        "#",
        "$",
        "...",
        "\\u{",
        "\\u{110000}",
    ];
    let mut rng = Rng::seeded(4);
    for _ in 0..30_000 {
        let mut text = String::new();
        for _ in 0..rng.index(24) {
            text.push_str(pick(&mut rng, PIECES));
            if rng.index(3) > 0 {
                text.push(' ');
            }
        }
        if let Err(e) = parser::parse(&text) {
            e.render(&text, Some("soup.meow"));
        }
    }
}

#[test]
fn broken_examples_parse_or_say_why_not() {
    let mut rng = Rng::seeded(5);
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples");
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|x| x != "meow") {
            continue;
        }
        let whole: Vec<char> = std::fs::read_to_string(&path).unwrap().chars().collect();
        for _ in 0..150 {
            let mut broken = whole.clone();
            for _ in 0..1 + rng.index(3) {
                let at = rng.index(broken.len());
                match rng.index(3) {
                    0 => drop(broken.remove(at)),
                    1 => broken.insert(
                        at,
                        *pick(
                            &mut rng,
                            &['"', '{', '\'', '(', '🐱', '/', '*', '`', '$', '='],
                        ),
                    ),
                    _ => broken.truncate(at.max(3)),
                }
            }
            let text: String = broken.into_iter().collect();
            if let Err(e) = parser::parse(&text) {
                e.render(&text, None);
            }
        }
    }
}

#[test]
fn a_first_line_for_the_shell_and_a_byte_order_mark_are_skipped() {
    assert_eq!(eval("#!/usr/bin/env meowscript\n1 + 1"), number(2.0));
    assert_eq!(eval("\u{feff}1 + 1"), number(2.0));
}

// ---- limits ------------------------------------------------------------------------------------

#[test]
fn enormous_results_are_refused() {
    for source in [
        r#""ab" * 1000000000000000000"#,
        r#"repeat("ab", 1000000000000)"#,
        r#"pad_start("a", 1000000000000, "🐱")"#,
        r#"pad_end("a", 1000000000000)"#,
        r#"join([1, 2, 3], "a" * 200000000)"#,
        r#"replace("a" * 100000, "a", "b" * 100000)"#,
        "scratch s = \"cat\"; furrever { amew s = s + s; }",
        "scratch s = \"cat\"; furrever { amew s = [s, s] + \"\"; }",
        "scratch a = [1]; furrever { amew a = a + a; }",
        "scratch a = [1]; furrever { amew a = concat(a, a, a, a); }",
        "range(1000000000000)",
        // No cycle in it, but written out it would be 3^64 long.
        "scratch a = []; fur i ~ 64 { amew a = [a, a, a]; } purr(a);",
    ] {
        let e = error(&format!("{PACKED}{source}"));
        assert!(e.message.contains("willing to hold"), "{source}: {e}");
        assert!(e.span.is_some(), "{source}: {e}");
    }
}

#[test]
fn splitting_long_whiskers_is_fine_when_there_are_few_pieces() {
    assert_eq!(
        packed(r#"length(split("cat" * 40000000 + ",dog", ","))"#),
        number(2.0)
    );
}

#[test]
fn containers_may_hold_themselves() {
    let source = "scratch a = [1]; push(a, a); scratch b = [1]; push(b, b); ";
    assert_eq!(packed(&format!("{source} a == b")), Value::from(true));
    assert_eq!(
        packed(&format!("{source} \"\" + a")).to_string(),
        "[1, [...]]"
    );
    assert_eq!(
        eval("scratch o = {}; amew o's me = o; \"\" + o").to_string(),
        "{me: {...}}"
    );
}

#[test]
fn very_deep_containers_are_compared_and_dropped() {
    let deep =
        |name: &str| format!("scratch {name} = []; fur i ~ 300000 {{ amew {name} = [{name}]; }} ");
    let source = format!("{}{} a == b", deep("a"), deep("b"));
    assert_eq!(eval(&source), Value::from(true));
    let chain = "scratch f = mew; fur i ~ 300000 { scratch g = f; amew f = pawction () { g }; } 1";
    assert_eq!(eval(chain), number(1.0));
}

#[test]
fn pawctions_dont_use_the_stack_to_call_each_other() {
    let run = |source: &str| {
        let mut interp = Interpreter::new(BufferHost::new());
        interp.set_stack_budget(0);
        interp.run(source)
    };
    let count = "pawction count(n) { purrhaps n == 0 { tail 0; } fur i ~ 1 { tail [1 + count(n - 1)][0]; } }";
    assert_eq!(
        run(&format!("{count} count(9000)")).unwrap(),
        number(9000.0)
    );
    let e = run("pawction down(n) { tail 1 + down(n + 1); } down(0)").unwrap_err();
    assert!(e.message.contains("no way out"), "{e}");
}

#[test]
fn recursion_through_a_built_in_stops_at_the_stack_it_was_given() {
    let source = format!("{PACKED}pawction f(x) {{ tail map([x], f); }} f(1)");
    let mut interp = Interpreter::new(BufferHost::new());
    interp.set_stack_budget(100_000);
    let e = interp.run(&source).unwrap_err();
    assert!(e.message.contains("more stack"), "{e}");
    assert!(e.span.is_some(), "{e}");
    // It is still usable afterwards, and as deep as before.
    let again = interp.run(&source).unwrap_err();
    assert_eq!(e.message, again.message);
    assert_eq!(interp.run("1 + 1").unwrap(), number(2.0));
}

#[test]
fn recursion_from_built_in_to_built_in_stops_too() {
    let source = format!(
        "{PACKED}scratch a = [apply, mew]; amew a[1] = a; pawction go() {{ apply(apply, a) }}"
    );
    let mut interp = Interpreter::new(BufferHost::new());
    interp.set_stack_budget(100_000);
    interp.run(&source).unwrap();
    for _ in 0..2 {
        let e = interp.run("go()").unwrap_err();
        assert!(e.message.contains("more stack"), "{e}");
    }
    assert_eq!(
        interp.run("apply(max, [1, 2])").unwrap_err().kind,
        ErrorKind::Name
    );
    assert_eq!(interp.run("apply(length, [[1, 2]])").unwrap(), number(2.0));
}

#[test]
fn a_program_that_embeds_meowscript_can_start_with_a_built_in() {
    let apply = built_in("apply");
    let endless = Value::array(vec![apply.clone()]);
    if let Value::Array(items) = &endless {
        items.borrow_mut().push(endless.clone());
    }
    let mut interp = Interpreter::new(BufferHost::new());
    let e = interp
        .call(&apply, &[apply.clone(), endless.clone()], None)
        .unwrap_err();
    assert!(e.message.contains("more stack"), "{e}");
    let args = Value::array(vec![Value::array(vec![Value::Null; 3])]);
    let length = interp.call(&apply, &[built_in("length"), args], None);
    assert_eq!(length.unwrap(), number(3.0));
    if let Value::Array(items) = &endless {
        items.borrow_mut().clear();
    }
}

#[test]
fn calls_go_exactly_as_deep_as_the_docs_say() {
    const DOWN: &str = "pawction down(n) { purrhaps n > 1 { down(n - 1) } meowtually { 42 } }";
    assert_eq!(eval(&format!("{DOWN} down(10000)")), number(42.0));
    error(&format!("{DOWN} down(10001)"));
    let host = Files::with(&[("deep.meow", &format!("{DOWN} scratch end = down(10000);"))]);
    let mut interp = Interpreter::new(host);
    assert_eq!(interp.run(r#"pawckage "deep"; end"#).unwrap(), number(42.0));
}

#[test]
fn long_chains_run() {
    let n = 50_000;
    assert_eq!(eval(&vec!["1"; n].join(" + ")), number(n as f64));
    let inside = "[0]".repeat(n);
    assert_eq!(
        packed(&format!("scratch a = []; push(a, a); a{inside} == a")),
        Value::from(true)
    );
    let elses = " meowtually purrhaps clawful { 1 }".repeat(n);
    assert_eq!(
        eval(&format!(
            "purrhaps clawful {{ 1 }}{elses} meowtually {{ 2 }}"
        )),
        number(2.0)
    );
}

#[test]
fn leaving_a_loop_from_inside_an_expression_drops_what_was_begun() {
    let source = "scratch out = [];
        fur i ~ 5 {
            fur j ~ [7, 8] {
                scratch x = [i, { a: 1 + purrhaps j == 8 { hiss; } meowtually purrhaps i == 2 { continue; } meowtually { j } }];
                push(out, x[1]'s a);
            }
        }
        out";
    assert_eq!(packed(source).to_string(), "[8, 8, 8, 8]");
    let source = "pawction f() { fur i ~ 3 { scratch x = [1, 2, purrhaps i == 1 { tail i; } meowtually { 3 }]; } } [f(), f()]";
    assert_eq!(eval(source).to_string(), "[1, 1]");
}

#[test]
fn counting_far_doesnt_need_memory() {
    let source = "scratch n = 0; fur i ~ 1000000000000 { purrhaps i == 5 { hiss; } amew n = i; } n";
    assert_eq!(eval(source), number(4.0));
}

#[test]
fn bitwise_operators_dont_wrap() {
    assert_eq!(eval("1 << 40"), number(1099511627776.0));
    assert_eq!(eval("-8 >> 1"), number(-4.0));
    assert_eq!(eval("5 >> 63"), number(0.0));
    let least = number(-9223372036854775808.0);
    assert_eq!(eval("-1 << 63"), least);
    assert_eq!(eval("(-1 << 63) | 0"), least);
    for source in [
        "1 << 64",
        "1 << -1",
        "1 >> 64",
        "3 << 62",
        "1 << 63",
        "-4611686018427387905 << 2",
        "9223372036854775808 | 0",
        "1 | 1e30",
        "1 & (0 - 1e30)",
    ] {
        assert_eq!(error(source).kind, ErrorKind::Runtime, "{source}");
    }
}

#[test]
fn sort_copes_with_a_pawction_that_contradicts_itself() {
    let source = r#"pawckage "nya:rundamn"; pawckage "nya:furrball";
        scratch cats = range(2000);
        scratch mixed = sort(cats, pawction (a, b) { uniform(-1, 1) });
        sort(mixed) == cats"#;
    assert_eq!(eval(source), Value::from(true));
    assert_eq!(
        packed(
            r#"join(sort(["b2", "a1", "b1", "a2"], pawction (x, y) {
            purrhaps x[0] < y[0] { -1 } meowtually purrhaps x[0] > y[0] { 1 } meowtually { 0 }
        }), " ")"#
        ),
        Value::from("a1 a2 b2 b1"),
        "equal ones keep their order"
    );
    let e = error(&format!("{PACKED}sort([2, 1], pawction (a, b) {{ nope }})"));
    assert_eq!(e.kind, ErrorKind::Name);
}

// ---- pawckages ---------------------------------------------------------------------------------

#[test]
fn a_pawckage_runs_once_however_it_is_reached() {
    let host = Files::with(&[
        ("a.meow", r#"purr("loading a"); scratch cats = [1];"#),
        ("lib/b.meow", r#"pawckage "../a"; pawction same() { cats }"#),
    ]);
    let mut interp = Interpreter::new(host.clone());
    // The host is asked for `lib/../a.meow` here.
    host.write("lib/../a.meow", r#"purr("loading a"); scratch cats = [1];"#);
    let source =
        r#"pawckage "./a"; pawckage "./lib/b"; pawckage "a.meow"; amew cats[0] = 9; same()"#;
    assert_eq!(interp.run(source).unwrap(), Value::array(vec![number(9.0)]));
    assert_eq!(host.screen.take(), ["loading a"]);

    // At the prompt, a file that was edited in between is read again.
    host.write("a.meow", "scratch cats = 2;");
    assert_eq!(interp.run(r#"pawckage "./a"; cats"#).unwrap(), number(2.0));
}

#[test]
fn a_program_that_imports_itself_runs_once() {
    let source = r#"purr("ran"); pawckage "./b";"#;
    let host = Files::with(&[("a.meow", source), ("b.meow", r#"pawckage "./a";"#)]);
    let mut interp = Interpreter::new(host.clone());
    let e = interp.run_as("a.meow", source).unwrap_err();
    assert!(e.message.contains("a.meow -> ./b -> ./a"), "{e}");
    assert_eq!(host.screen.take(), ["ran"]);
}

#[test]
fn a_pawckage_is_looked_for_next_to_the_file_that_asks() {
    let host = Files::with(&[
        ("lib.meow", "scratch x = 0;"),
        ("a/lib.meow", "scratch x = 1;"),
        ("b/lib.meow", "scratch x = 2;"),
        ("c/lib.meow", "scratch x = 3;"),
    ]);
    let get = |name: &str| format!(r#"pawction {name}() {{ pawckage "./lib"; x }}"#);
    let mut interp = Interpreter::new(host);
    interp.run_as("a/main.meow", &get("a")).unwrap();
    interp.run_as("b/main.meow", &get("b")).unwrap();
    interp.run_as("main.meow", &get("top")).unwrap();
    interp.set_base_dir(Some("c".into()));
    interp.run(&get("loose")).unwrap();
    let found = interp.run_as("b/other.meow", "[a(), b(), top(), loose()]");
    assert_eq!(found.unwrap().to_string(), "[1, 2, 0, 3]");
}

#[test]
fn a_circle_of_pawckages_is_spelled_out() {
    let host = Files::with(&[
        ("a.meow", r#"pawckage "./b";"#),
        ("b.meow", r#"pawckage "./a";"#),
    ]);
    let e = Interpreter::new(host)
        .run(r#"pawckage "./a";"#)
        .unwrap_err();
    assert_eq!(e.kind, ErrorKind::Import);
    assert!(e.message.contains("./a -> ./b -> ./a"), "{e}");
}

#[test]
fn errors_point_into_the_file_they_happened_in() {
    let host = Files::with(&[(
        "lib.meow",
        "// 🐱🐱🐱\npawction boom(x) {\n    tail x's y / 0;\n}\n",
    )]);
    let source = "pawckage \"./lib\";\npawction go() { boom({ y: 1 }) }\ngo();";
    let mut interp = Interpreter::new(host);
    let text = interp
        .run(source)
        .unwrap_err()
        .render(source, Some("main.meow"));
    assert_eq!(
        text,
        "Hiss! runtime error: can't divide by zero
  --> lib.meow:3:10
   |
 3 |     tail x's y / 0;
   |          ^^^^^^^^^
   = in `boom`, called at main.meow:2:17
   = in `go`, called at main.meow:3:1"
    );
    // An earlier line at the prompt is not the line that failed.
    interp.run("pawction bad() {\n nope }").unwrap();
    let text = interp.run("bad()").unwrap_err().render("bad()", None);
    assert!(
        text.contains("<input>:2:2") && text.contains("nope }"),
        "{text}"
    );
}

#[test]
fn a_runaway_recursion_has_a_short_trace() {
    let source = "pawction down(n) { tail down(n + 1); } down(0)";
    let text = error(source).render(source, None);
    assert!(text.lines().count() < 16, "{text}");
    assert!(text.contains("calls before that"), "{text}");
}

// ---- names -------------------------------------------------------------------------------------

#[test]
fn a_name_means_the_outer_one_until_it_is_scratched() {
    for (source, expected) in [
        (
            "scratch x = 1; pawction f() { scratch y = x; scratch x = 2; [y, x] } f()",
            "[1, 2]",
        ),
        (
            "scratch x = 1; { a: 1 }; purrhaps purrfect { amew x = 5; scratch x = 6; } x",
            "5",
        ),
        (
            "scratch x = 1; scratch out = []; fur i ~ 2 { scratch before = x; scratch x = i + 10; amew out = out + [before, x]; } out",
            "[1, 10, 1, 11]",
        ),
        // The pawction was made before the inner `x`, and sees it once it is there.
        (
            "scratch x = 1; pawction f() { pawction g() { x } scratch a = g(); scratch x = 2; [a, g()] } f()",
            "[1, 2]",
        ),
        ("pawction f() { later() } pawction later() { 7 } f()", "7"),
        (
            "pawction even(n) { purrhaps n == 0 { tail purrfect; } odd(n - 1) } pawction odd(n) { purrhaps n == 0 { tail clawful; } even(n - 1) } even(10)",
            "purrfect",
        ),
        ("pawction f(length) { length } f(3)", "3"),
        ("scratch length = 4; length", "4"),
    ] {
        assert_eq!(eval(source).to_string(), expected, "{source}");
    }
}

#[test]
fn each_round_of_a_loop_has_its_own_variables() {
    let source = "scratch fs = []; fur i ~ 3 { scratch n = i * 10; push(fs, pawction () { amew n = n + 1; n + i }); }
        [fs[0](), fs[1](), fs[2](), fs[0]()]";
    assert_eq!(packed(source).to_string(), "[1, 12, 23, 2]");
}

#[test]
fn a_pawckage_inside_a_block_stays_in_it() {
    let host = Files::with(&[("a.meow", "scratch cat = 1; pawction pet() { cat }")]);
    let mut interp = Interpreter::new(host);
    let source = r#"pawction f() { pawckage "./a"; amew cat = 5; [cat, pet()] } f()"#;
    assert_eq!(interp.run(source).unwrap().to_string(), "[5, 1]");
    assert_eq!(interp.run("cat").unwrap_err().kind, ErrorKind::Name);
}

#[test]
fn adding_to_whiskers_leaves_the_other_holders_alone() {
    let source = r#"scratch a = "x"; scratch b = a; scratch list = [a];
        amew a = a + "y" + 1; amew b = b + b; amew a = a + a;
        [a, b, list[0]]"#;
    assert_eq!(eval(source).to_string(), r#"["xy1xy1", "xx", "x"]"#);
    // The right side can change the variable before it is added to.
    let source = r#"scratch a = "x"; pawction f() { amew a = "new"; "!" } amew a = a + f(); a"#;
    assert_eq!(eval(source), Value::from("x!"));
}

// ---- memory ------------------------------------------------------------------------------------

#[test]
fn pawctions_let_go_of_what_they_captured() {
    for source in [
        "pawction make() { scratch a = [1]; pawction inner() { a; inner } inner(); tail a; } make()",
        "pawction make() { scratch a = [1]; pawction one() { pawction two() { a; one } two } one()(); tail a; } make()",
        "pawction make(a) { scratch f = pawction () { a }; f(); tail a; } make([1])",
    ] {
        let value = eval(source);
        let Value::Array(items) = &value else {
            panic!("{source} gave {value}");
        };
        assert_eq!(Rc::strong_count(items), 1, "{source}");
    }
}

#[test]
fn a_pawckage_that_fails_leaves_nothing_behind() {
    let host = Files::with(&[
        ("shared.meow", "scratch cats = [1];"),
        (
            "bad.meow",
            r#"pawckage "./shared"; scratch mine = cats; pawction f() {} 1 / 0;"#,
        ),
        (
            "worse.meow",
            r#"pawckage "nya:furrball"; pawckage "./shared"; scratch n = 7; push(cats, pawction() { n }); 1 / 0;"#,
        ),
    ]);
    let mut interp = Interpreter::new(host);
    let cats = interp.run(r#"pawckage "./shared"; cats"#).unwrap();
    let Value::Array(items) = &cats else {
        panic!("{cats}")
    };
    let before = Rc::strong_count(items);
    for _ in 0..3 {
        interp.run(r#"pawckage "./bad";"#).unwrap_err();
    }
    assert_eq!(Rc::strong_count(items), before);
    // Unless somebody else got hold of a pawction of it, which still needs its names.
    interp.run(r#"pawckage "./worse";"#).unwrap_err();
    assert_eq!(interp.run("cats[1]()").unwrap(), number(7.0));
}

// ---- newer parts of the language ---------------------------------------------------------------

#[test]
fn sniff_picks_the_arm_that_matches() {
    let source = r#"pawction kind(c) { sniff c {
            "a", "e", "i" { "vowel" }
            1 { "one" }
            -1 { "minus one" }
            mew { "nothing" }
            purrfect { tail "early"; }
            meowtually { "other" }
        } }
        scratch out = []; fur c ~ ["e", 1, -1, mew, purrfect, "1", clawful, []] { amew out = out + [kind(c)]; } out"#;
    assert_eq!(
        eval(source).to_string(),
        r#"["vowel", "one", "minus one", "nothing", "early", "other", "other", "other"]"#
    );
    assert_eq!(eval("sniff 5 { 1 { 2 } }"), Value::Null);
    let source =
        "scratch n = 0; furrever { amew n = n + 1; sniff n { 2 { continue; } 5 { hiss; } } } n";
    assert_eq!(eval(source), number(5.0));
}

#[test]
fn sniff_compares_with_names() {
    let source = r#"scratch ONE = 1; scratch TWO = "two";
        pawction kind(x, y) { scratch inner = pawction(z) { sniff z {
            ONE, TWO { "known" }
            3, y { "given" }
            meowtually { "other" }
        } }; inner(x) }
        [kind(1, 0), kind("two", 0), kind(3, 0), kind(4, 4), kind(4, 5)]"#;
    assert_eq!(
        eval(source).to_string(),
        r#"["known", "known", "given", "given", "other"]"#
    );
    // Only the names that it gets to have to be there.
    assert_eq!(
        eval("scratch a = 1; 1 + sniff a { a, later { 2 } } + 0; scratch later = 1; 5"),
        number(5.0)
    );
    let source = "scratch two = 2; scratch n = 0;
        furrever { amew n += 1; sniff n { two { continue; } 5 { hiss; } } } n";
    assert_eq!(eval(source), number(5.0));
    assert!(
        error("scratch a = 1; sniff 1 { a { } a { } }")
            .to_string()
            .contains("already has a block for that")
    );
    assert!(
        error("sniff 1 { a + 1 { } }")
            .to_string()
            .contains("expected")
    );
}

#[test]
fn characters_and_their_codes() {
    assert_eq!(packed(r#"code_at("a🐱", 1)"#), number(128049.0));
    assert_eq!(packed(r#"code_at("a🐱", 2)"#), Value::Null);
    assert_eq!(packed("from_code(128049)"), Value::from("🐱"));
    assert_eq!(packed("from_code(55296)"), Value::Null);
    assert_eq!(packed("from_code(-1)"), Value::Null);
    assert_eq!(
        packed(r#"slice("a🐱é🐱b" * 20, 41, 44)"#),
        Value::from("🐱é🐱")
    );
}

#[test]
fn a_program_can_read_its_arguments() {
    let value = Interpreter::new(Files::default())
        .run(r#"pawckage "nya:clawtility"; args()"#)
        .unwrap();
    assert_eq!(value.to_string(), r#"["tuna", "--fresh"]"#);
}

// ---- errors that are caught --------------------------------------------------------------------

#[test]
fn a_caught_error_says_which_file_it_is_from() {
    let host = Files::with(&[(
        "lib.meow",
        "scratch x = 1;\npawction boom() {\n    x / 0\n}\npawction ask(f) { f() }\n",
    )]);
    let mut interp = Interpreter::new(host);
    let source = r#"pawckage "./lib";
        [curious { boom() } caught e { [e's file, e's line] },
         curious { ask(pawction() { nope }) } caught e { [e's file, e's line] }]"#;
    let found = interp.run_as("main.meow", source).unwrap();
    assert_eq!(found.to_string(), r#"[["lib.meow", 3], ["main.meow", 3]]"#);
    let e = interp
        .run_as("main.meow", "curious { boom() } caught e { yowl e; }")
        .unwrap_err();
    assert_eq!(
        e.message,
        "can't divide by zero (runtime error at lib.meow:3)"
    );
    let found = interp.run("curious { nope } caught e { e's file }");
    assert_eq!(found.unwrap(), Value::Null);
}

#[test]
fn a_program_that_embeds_meowscript_gets_what_was_yowled() {
    let mut interp = Interpreter::new(Files::default());
    let f = interp.run("pawction(x) { yowl { x }; }").unwrap();
    let e = interp.call(&f, &[number(5.0)], None).unwrap_err();
    assert_eq!(e.message, "{x: 5}");
    assert_eq!(e.thrown.unwrap().to_string(), "{x: 5}");
}

#[test]
fn a_pawckage_that_failed_can_be_tried_again() {
    let host = Files::with(&[("lib.meow", "yowl [1, 2];")]);
    let mut interp = Interpreter::new(host.clone());
    let source = r#"curious { pawckage "./lib"; x } caught e { [e's kind, e's message] }"#;
    let failed = interp.run(source).unwrap().to_string();
    assert!(
        failed.starts_with(r#"["import", "inside pawckage"#),
        "{failed}"
    );
    assert!(failed.contains("uncaught yowl: [1, 2]"), "{failed}");
    let missing = interp.run(r#"curious { pawckage "./no"; } caught e { e's kind }"#);
    assert_eq!(missing.unwrap(), Value::from("import"));
    host.write("lib.meow", "scratch x = 5;");
    assert_eq!(interp.run(source).unwrap(), number(5.0));
}

#[test]
fn running_out_can_be_caught_and_the_program_goes_on() {
    let source = r#"
        scratch caught_ones = [];
        pawction forever(n) { 1 + forever(n + 1) }
        pawction through_map(n) { map([n], pawction(n) { through_map(n + 1) }) }
        scratch endless = [apply, mew]; amew endless[1] = endless;
        fur try ~ [
            pawction() { forever(0) },
            pawction() { through_map(0) },
            pawction() { apply(apply, endless) },
            pawction() { "a" * 1000000000 },
            pawction() { range(1000000000) },
            pawction() { 1 << 64 },
        ] {
            fur i ~ 3 { push(caught_ones, curious { try() } caught e { e's kind }); }
        }
        caught_ones"#;
    let found = packed(source).to_string();
    assert_eq!(found, format!("[{}]", [r#""runtime""#; 18].join(", ")));
}

#[test]
fn a_recursion_can_catch_at_every_level() {
    let source = "scratch n = 0;
        pawction down(d) { curious { down(d + 1) } caught { amew n += 1; yowl d; } }
        curious { down(0); } caught d { [n, d] }";
    assert_eq!(eval(source).to_string(), "[10000, 0]");
}

#[test]
fn an_error_can_carry_something_that_holds_itself() {
    let source = "scratch a = [1]; amew a[0] = a; curious { yowl a; } caught e { e[0][0] == a }";
    assert_eq!(eval(source), Value::from(true));
    let e = error("scratch a = [1]; amew a[0] = a; yowl a;");
    assert_eq!(e.kind, ErrorKind::Thrown);
    assert_eq!(e.message, "[[...]]");
}

#[test]
fn adding_to_whiskers_in_an_object_doesnt_copy_them() {
    let source = r#"scratch o = { text: "" }; scratch xs = [""];
        fur i ~ 300000 { amew o's text += "ab"; amew xs[0] += "ab"; }
        [length(o's text), length(xs[0])]"#;
    assert_eq!(eval(source).to_string(), "[600000, 600000]");
    let e = error(r#"scratch o = { t: "a" * 200000000 }; amew o's t += "b" * 200000000;"#);
    assert!(e.message.contains("400000000 bytes"), "{e}");
}
