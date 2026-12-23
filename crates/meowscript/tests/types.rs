//! Types are checked when a value gets to the place that has one, and nowhere else.

use meowscript::{BufferHost, Error, ErrorKind, Interpreter, Value};

fn eval(source: &str) -> Value {
    let result = Interpreter::new(BufferHost::new()).run(source);
    result.unwrap_or_else(|error| panic!("{source}: {error}"))
}

fn error(source: &str) -> Error {
    match Interpreter::new(BufferHost::new()).run(source) {
        Ok(value) => panic!("{source} gave {value}"),
        Err(error) => error,
    }
}

fn check(source: &str) {
    assert_eq!(eval(source), Value::Bool(true), "{source}");
}

fn rejects(source: &str, message: &str) {
    let error = error(source);
    assert_eq!(error.kind, ErrorKind::Type, "{source}: {error}");
    assert_eq!(error.message, message, "{source}");
}

#[test]
fn every_type_takes_its_own_values_only() {
    let values = [
        ("number", "1.5"),
        ("whiskers", "\"cat\""),
        ("boolean", "clawful"),
        ("mew", "mew"),
        ("furrball", "[1]"),
        ("object", "{ a: 1 }"),
        ("pawction", "length"),
    ];
    for (ty, _) in values {
        for (other, value) in values {
            let source = format!("scratch x: {ty} = {value}; furreal x == \"{other}\"");
            if ty == other {
                check(&source);
            } else {
                assert_eq!(error(&source).kind, ErrorKind::Type, "{source}");
            }
            let source = format!("scratch x: {ty}? = {value}; furreal x == \"{other}\"");
            if ty == other || other == "mew" {
                check(&source);
            } else {
                assert_eq!(error(&source).kind, ErrorKind::Type, "{source}");
            }
        }
    }
}

#[test]
fn whole_numbers_have_a_size() {
    check("scratch n: whole = 281474976710655; n == 281474976710655");
    check("scratch n: whole = -281474976710655; n == -281474976710655");
    check("scratch n: whole32 = -2147483647; n == -2147483647");
    let message = |bits, got| format!("`n` should be a whole number below 2^{bits}, but got {got}");
    for (ty, bits, value, got) in [
        ("whole", 48, "281474976710656", "281474976710656"),
        ("whole", 48, "0.5", "0.5"),
        ("whole", 48, "1e999", "Infinity"),
        ("whole32", 31, "2147483648", "2147483648"),
        ("whole32", 31, "-2147483648", "-2147483648"),
        ("whole32", 31, "\"1\"", "whiskers"),
    ] {
        rejects(&format!("scratch n: {ty} = {value};"), &message(bits, got));
    }
    // There is only one whole 0.
    assert_eq!(eval("scratch n: whole = -0.0; n").to_string(), "0");
}

#[test]
fn variables_keep_their_type() {
    rejects(
        "scratch n: number = 1; amew n = \"a\";",
        "`n` should be a number, but got whiskers",
    );
    rejects(
        "scratch n: number = 1; amew n += \"a\";",
        "`n` should be a number, but got whiskers",
    );
    rejects(
        "pawction f() { scratch n: whole = 1; pawction() { amew n /= 2; } } f()();",
        "`n` should be a whole number below 2^48, but got 0.5",
    );
    // A value of the wrong type never gets there.
    check("scratch n: number = 1; curious { amew n = mew; } caught { } n == 1");
    // An inner variable of the same name has nothing to do with it.
    check("scratch n: number = 1; purrhaps purrfect { scratch n = \"a\"; n == \"a\" }");
}

#[test]
fn parameters_and_results() {
    let f = "pawction f(a: whole, b: whiskers? = \"b\"): furrball { [a, b] }";
    check(&format!(
        "{f} f(1) == [1, \"b\"] && f(1, mew) == [1, mew] && f(1, \"c\") == [1, \"c\"]"
    ));
    rejects(
        &format!("{f} f(\"a\");"),
        "`a` should be a whole number below 2^48, but got whiskers",
    );
    rejects(
        &format!("{f} f(1, 2);"),
        "`b` should be whiskers or mew, but got number",
    );
    rejects(
        "pawction f(a: number = \"x\") { a } f();",
        "`a` should be a number, but got whiskers",
    );
    rejects(
        "pawction f(a: number) { amew a = mew; } f(1);",
        "`a` should be a number, but got mew",
    );
    rejects(
        "pawction f(): number { \"x\" } f();",
        "`f` should give a number, but got whiskers",
    );
    rejects(
        "pawction f(): number { tail; } f();",
        "`f` should give a number, but got mew",
    );
    rejects(
        "[pawction(): mew { 1 }][0]();",
        "this pawction should give mew, but got number",
    );
}

#[test]
fn a_bad_result_is_an_error_where_it_is_given() {
    check("pawction f(): number { curious { tail mew; } caught { 2 } } f() == 2");
    rejects(
        "pawction f(): number { curious { mew } caught { 2 } } f();",
        "`f` should give a number, but got mew",
    );
}

#[test]
fn errors_point_at_what_was_wrong() {
    let at = |source: &str| {
        let error = error(source);
        let span = error.span.expect("it says where");
        source[span.start..span.end].to_string()
    };
    assert_eq!(at("scratch lives: number = \"nine\";"), "lives");
    assert_eq!(at("scratch n: number = 1; fur i ~ 2 { } amew n = [];"), "n");
    assert_eq!(at("pawction f(cat: object) { } f(1);"), "cat");
    assert_eq!(at("pawction f(cat): object? { 1 } f(1);"), "object?");
}

#[test]
fn a_name_has_one_type_in_a_scope() {
    for source in [
        "scratch n: number = 1; scratch n = 2;",
        "scratch n = 1; scratch n: number = 2;",
        "pawction f(n: number) { scratch n: whole = 2; }",
        "pawction f(f2) { scratch f2: number = 1; }",
        "purrhaps purrfect { scratch n: number = 1; pawction n() { } }",
    ] {
        let error = error(source);
        assert_eq!(error.kind, ErrorKind::Syntax, "{source}: {error}");
        assert!(error.message.contains("another type"), "{source}: {error}");
    }
    check("scratch n: number = 1; scratch n: number = 2; n == 2");
}

#[test]
fn a_line_later_may_change_the_type() {
    let mut interp = Interpreter::new(BufferHost::new());
    interp.run("scratch n: number = 1;").unwrap();
    assert!(interp.run("amew n = \"a\";").is_err());
    interp.run("scratch n = \"a\";").unwrap();
    interp.run("amew n = [];").unwrap();
}

#[test]
fn unknown_types_are_listed() {
    let error = error("scratch n: string = 1;");
    assert_eq!(error.kind, ErrorKind::Syntax);
    assert!(error.message.contains("`whiskers`"), "{error}");
}

#[test]
fn types_are_still_names() {
    check("scratch number = 1; scratch whole: whole = number; whole == 1");
}
