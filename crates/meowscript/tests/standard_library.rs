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
    rejects(r#"from_json("[" * 100000)"#, "48 levels");
    rejects(
        "scratch a = []; fur i ~ 100000 { amew a = [a]; } to_json(a)",
        "48 levels",
    );
    rejects("scratch a = {}; amew a's loop = [a]; to_json(a)", "itself");
    rejects("to_json([meow])", "pawction");
    rejects("to_json(1e300 * 1e300)", "finite");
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
    rejects(r#"regex_split("x" * 100000,"x")"#, "smaller pieces");
    check(r#"!regex_test("a"*100000,"(a+)+b")"#);
}

#[test]
fn calendar() {
    check(
        r#"format_date(-1)=="1969-12-31T23:59:59.999Z" && parse_date("1970-01-01T01:00:00+01:00")==0"#,
    );
    check(
        r#"make_date(date_parts(-123456789))==-123456789 && make_date({year:2024,month:2,day:29})==parse_date("2024-02-29")"#,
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
    fn local_offset(&mut self, _: i64) -> Option<i32> {
        Some(19800)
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
            headers: vec![("X-Cat".into(), "Tom".into())],
        })
    }
}

#[test]
fn host_controls_network_and_time() {
    let mut interp = Interpreter::new(TestHost);
    let script = r#"scratch r=fetch("http://test",{body:[1,2],timeout:250}); !r's ok && r's status==404 && r's headers["x-cat"]=="Tom" && r's body=="missing" && format_date(0,purrfect)=="1970-01-01T05:30:00.000+05:30" && make_date(date_parts(0,purrfect),purrfect)==0"#;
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
