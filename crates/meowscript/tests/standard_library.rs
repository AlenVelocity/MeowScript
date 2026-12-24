use meowscript::{
    BufferHost, ErrorKind, Host, Interpreter, Result, Value,
    host::{HttpRequest, HttpResponse},
};

const IMPORTS: &str = r#"pawckage "nya:jsonya"; pawckage "nya:hunt"; pawckage "nya:meowment"; pawckage "nya:prowl"; "#;
fn run(script: &str) -> Result<Value> {
    Interpreter::new(BufferHost::new()).run(&format!("{IMPORTS}{script}"))
}

fn check(script: &str) {
    assert_eq!(run(script).unwrap(), Value::Bool(true), "{script}");
}

fn rejects(script: &str, why: &str) {
    let error = run(script).unwrap_err();
    assert!(error.message.contains(why), "{script}: {error}");
}

#[test]
fn json_round_trips() {
    check(r#"scratch s = "{\"z\":1,\"a\":[true,false,null,\"🐾\"]}"; to_json(from_json(s)) == s"#);
    check(r#"from_json("\"\\ud83d\\udc31\"") == "🐱""#);
    check(r#"scratch a = [1]; to_json([a,a],2) == "[\n  [\n    1\n  ],\n  [\n    1\n  ]\n]""#);
    check(r#"from_json(to_json(1.2345678901234567)) == 1.2345678901234567"#);
}

#[test]
fn json_fails_cleanly() {
    for s in [
        "01",
        "1.",
        "NaN",
        "true false",
        "[1,]",
        "1e999",
        "/* */1",
        "{a:1}",
        "\"\\ud800\"",
    ] {
        rejects(&format!("from_json({s:?})"), "column");
    }
    rejects(r#"from_json("[1,\n]")"#, "line 2 column 1");
    rejects(r#"from_json("[" * 100000)"#, "200 levels");
    rejects(
        "scratch a = []; fur i ~ 100000 { amew a = [a]; } to_json(a)",
        "200 levels",
    );
    rejects("scratch a = {}; amew a's loop = [a]; to_json(a)", "itself");
    rejects("to_json([meow])", "JSON has no pawctions");
    rejects("to_json(1e300 * 1e300)", "JSON has no");
    rejects("to_json(0,-1)", "indentation");
}

#[test]
fn matches_count_characters() {
    check(
        r#"scratch m=regex_all("🐾é猫猫3", "(?<pet>猫)([0-9])?"); m[0]'s index==2 && m[1]'s index==3 && m[0]'s groups==["猫","猫",mew] && m[1]'s named's pet=="猫" && m[1]'s text=="猫3""#,
    );
    check(r#"regex_find("cat","dog")==mew && regex_test("Cat","(?i)cat")"#);
    check(r#"regex_replace("a1b2","\\d","$1")=="a$1b$1""#);
    check(r#"regex_split("a,,b;", "[,;]+")==["a","b",""]"#);
    check(r#"regex_replace("🐱","","!")=="!🐱!""#);
}

#[test]
fn patterns_have_limits() {
    rejects(r#"regex_test("x","(" * 4000)"#, "regular expression");
    rejects(r#"regex_test("x","a{1000000000}")"#, "regular expression");
    rejects(r#"regex_test("x","a" * 100000)"#, "shorter");
    rejects(r#"regex_all("x" * 1000001, "x")"#, "1000000 matches");
    rejects(
        r#"regex_replace("x" * 100000, "x", "y" * 10000)"#,
        "bytes long",
    );
    check(r#"!regex_test("a"*100000,"(a+)+b")"#);
}

#[test]
fn what_one_call_makes_is_limited() {
    // A furrball of whiskers takes about 100 bytes for each, and a browser has 4 GB in all.
    let import = r#"pawckage "nya:whiskers"; "#;
    rejects(&format!(r#"{import}split("x" * 10000000, "x")"#), "pieces");
    rejects(r#"regex_split("x" * 10000000, "x")"#, "pieces");
    // `ΐ` takes two bytes and its capital six.
    rejects(&format!(r#"{import}upper("ΐ" * 50000000)"#), "bytes long");
    rejects(&format!(r#"{import}lower("İ" * 90000000)"#), "bytes long");
    let groups = "()".repeat(32);
    rejects(
        &format!(r#"regex_all("x" * 303030, "{groups}")"#),
        "more than 303030 matches",
    );
}

#[test]
fn long_texts_are_searched_whole() {
    let import = r#"pawckage "nya:clawtility"; "#;
    let all = |script: &str| check(&format!("{import}{script}"));
    all(r#"length(regex_split("the quick brown cat " * 5000, " +")) == 20001"#);
    all(r#"length(regex_split("x" * 100000, "x")) == 100001"#);
    all(
        r#"scratch hits = regex_all("GET /cats/12 é\n" * 20000, "cats/(\\d+)");
           length(hits) == 20000 && hits[19999]'s index == 19999 * 15 + 5"#,
    );
    all(r#"length(from_json("[" + "{\"a\": [1, 2]}, " * 200000 + "0]")) == 200001"#);
}

#[test]
fn a_pawction_can_say_what_replaces_a_match() {
    check(
        r#"regex_replace("Tom is 3, Luna is 12", "(?<name>\\w+) is (\\d+)", pawction(m) { `${m's groups[2]}: ${m's named's name}` }) == "3: Tom, 12: Luna""#,
    );
    check(r#"regex_replace("a1b2", "\\d", pawction(m) { m's index }) == "a1b3""#);
    check(
        r#"regex_replace("ab ab", "\\w+", pawction(m) { regex_replace(m's text, "a", "c") }) == "cb cb""#,
    );
    check(
        r#"(curious { regex_replace("ab", "b", pawction(m) { yowl m; }) } caught m { m's index }) == 1"#,
    );
    rejects(
        r#"regex_replace("ab", "b", pawction() { 1 })"#,
        "0 arguments",
    );
    rejects(r#"regex_replace("ab", "b", 1)"#, "whiskers");
}

#[test]
fn json_reaches_its_full_depth_where_the_stack_ends() {
    let nested = |n: usize| format!("{}{}", "[".repeat(n), "]".repeat(n));
    let deep = nested(200);
    check(&format!(r#"to_json(from_json("{deep}")) == "{deep}""#));
    rejects(&format!(r#"from_json("{}")"#, nested(201)), "200 levels");
    // Each level leaves less of the stack, and the last ones have hardly any to spare.
    check(&format!(
        r#"pawckage "nya:furrball"; scratch deep = "{deep}"; scratch levels = 0;
           pawction down(n) {{ map([n], pawction(n) {{ to_json(from_json(deep)); amew levels += 1; down(n) }}) }}
           curious {{ down(0); }} caught e {{ levels > 20 && "no way out" ~ e's message }}"#
    ));
}

#[test]
fn json_numbers_stay_short_and_exact() {
    check(
        r#"to_json([1e300, 5e-324, 1e21, 123456789012, 1e20, -0.5, 0.1, 0]) == "[1e300,5e-324,1e21,123456789012,100000000000000000000,-0.5,0.1,0]""#,
    );
    check(
        "scratch ns = [1e300, 5e-324, 1e21, 1.7976931348623157e308, 1e-7, 123456.789]; from_json(to_json(ns)) == ns",
    );
}

#[test]
fn calendar() {
    check(
        r#"format_date(-1)=="1969-12-31T23:59:59.999Z" && parse_date("1970-01-01T01:00:00+01:00")==0"#,
    );
    check(
        r#"make_date(date_parts(-123456789))==-123456789 && make_date({year:2024,month:2,day:29})==parse_date("2024-02-29")"#,
    );
    check(
        r#"date_parts(parse_date("2026-12-23"))'s weekday == 3 && date_parts(-1)'s weekday == 3"#,
    );
    check(r#"format_date(parse_date("2024-02-29T15:12:03"),"%d/%m/%Y %H:%M")=="29/02/2024 15:12""#);
    for script in [
        "make_date({year:1e99,month:1,day:1})",
        "make_date({year:2024,month:2,day:30})",
        "date_parts(1e99)",
        r#"parse_date("1900-02-29")"#,
        r#"format_date(0,"%Q")"#,
        "format_date(0,purrfect)",
    ] {
        assert!(run(script).is_err(), "{script}");
    }
}
struct TestHost;
impl Host for TestHost {
    fn print(&mut self, _: &str) {}
    fn local_offset(&mut self, ms: i64) -> Option<i32> {
        // Kolkata, before it had a time zone and since.
        Some(if ms < -2_019_705_670_000 {
            19270
        } else {
            19800
        })
    }
    fn fetch(&mut self, r: HttpRequest) -> Result<HttpResponse> {
        assert_eq!(r.method, "POST");
        assert_eq!(r.timeout_ms, 250);
        assert_eq!(r.body.unwrap(), "[1,2]");
        assert_eq!(
            r.headers,
            [("content-type".into(), "application/json".into())]
        );
        Ok(HttpResponse {
            status: 404,
            body: "missing".into(),
            headers: [("X-Cat", "Tom"), ("Vary", "a"), ("vary", "b")]
                .map(|(name, value)| (name.into(), value.into()))
                .into(),
        })
    }
}

#[test]
fn an_offset_may_have_seconds() {
    let mut interp = Interpreter::new(TestHost);
    let script = r#"
        scratch t = parse_date("1900-01-01");
        scratch s = format_date(t, purrfect);
        s == "1900-01-01T05:21:10.000+05:21:10" && parse_date(s) == t
            && make_date(date_parts(t, purrfect), purrfect) == t
    "#;
    assert_eq!(
        interp.run(&format!("{IMPORTS}{script}")).unwrap(),
        Value::Bool(true)
    );
    check(r#"parse_date("1840-01-01T00:00:00-00:01:15") == parse_date("1840-01-01T00:01:15Z")"#);
    check(r#"parse_date("1840-01-01T00:00:00−00:01:15") == parse_date("1840-01-01T00:01:15Z")"#);
    for text in [
        "1900-01-01T00:00:00Z:10",
        "1900-01-01T00:00:00+05:21:60",
        "1900-01-01T00:00:00+05:21:+1",
        "é:10",
    ] {
        rejects(&format!("parse_date({text:?})"), "ISO date");
    }
}

#[test]
fn leap_seconds_are_refused_with_any_offset() {
    for offset in ["Z", "+00:01", "+00:00:01", "-00:00:01"] {
        rejects(
            &format!(r#"parse_date("1970-01-01T00:00:60{offset}")"#),
            "seconds from 0 to 59",
        );
    }
}

#[test]
fn sorting_puts_what_is_not_a_number_last() {
    // More than 20 items, or the sort doesn't notice when the comparison contradicts itself.
    check(
        r#"
        pawckage "nya:furrball";
        scratch nan = 1e999 - 1e999;
        scratch sorted = sort([3, 4, 4, 1, 1, 3, 2, 5, 5, 4, 4, 4, 1, 3, 1, nan, 1, 5, 1, 5, 3, 3, nan, 1, 1, nan, 4, 1, nan, nan, 1, 3]);
        slice(sorted, 0, 12) == [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3] && sorted[26] == 5 && sorted[27] != sorted[27] && sorted[31] != sorted[31]
        "#,
    );
}

#[test]
fn host_controls_network_and_time() {
    let mut interp = Interpreter::new(TestHost);
    let script = r#"scratch r=fetch("http://test",{body:[1,2],timeout:250}); !r's ok && r's status==404 && r's headers=={"x-cat":"Tom",vary:"a, b"} && r's body=="missing" && format_date(0,purrfect)=="1970-01-01T05:30:00.000+05:30" && make_date(date_parts(0,purrfect),purrfect)==0"#;
    assert_eq!(
        interp.run(&format!("{IMPORTS}{script}")).unwrap(),
        Value::Bool(true)
    );
    assert_eq!(
        run(r#"fetch("https://test")"#).unwrap_err().kind,
        ErrorKind::Io
    );
    rejects(r#"fetch("x",{timeout:1e300})"#, "timeout");
    rejects(r#"fetch("x",{headers:{x:1}})"#, "whiskers");
    rejects(r#"fetch("x",{headers:{"Content-Length":"9"}})"#, "leave");
}

#[test]
fn a_clowder_works_like_map() {
    let imports = r#"pawckage "nya:clowder"; pawckage "nya:furrball";"#;
    check(&format!(
        "{imports} scratch f = pawction(n) {{ n * n }}; map_together(range(9), f) == map(range(9), f)"
    ));
    check(&format!("{imports} map_together([], length) == []"));
    // In order, and on the items that there were at the start.
    check(&format!(
        "{imports} scratch seen = [1, 2]; \
         map_together(seen, pawction(n) {{ push(seen, n * 10); length(seen) }}) == [3, 4]"
    ));
    rejects(
        &format!("{imports} map_together([1, 2], pawction(n) {{ yowl n; }})"),
        "1",
    );
    rejects(&format!("{imports} map_together(1, length)"), "furrball");
    rejects(&format!("{imports} map_together([1], 1)"), "pawction");
}
