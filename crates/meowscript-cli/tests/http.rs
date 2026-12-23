use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    process::{Command, Output},
    thread,
    time::Duration,
};

fn eval(script: &str) -> Output {
    Command::new(env!("CARGO_BIN_EXE_meowscript"))
        .args(["eval", script])
        .env_remove("HTTP_PROXY")
        .env_remove("http_proxy")
        .env_remove("ALL_PROXY")
        .env_remove("all_proxy")
        .output()
        .unwrap()
}

fn server(options: &str, respond: impl FnOnce(TcpStream) + Send + 'static) -> Output {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let worker = thread::spawn(move || {
        let (socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        respond(socket)
    });
    let script = format!(
        r#"
        pawckage "nya:prowl";
        scratch r = fetch("http://{addr}/cats"{options});
        purr(r's status, r's ok, r's headers["x-cat"], r's body);
    "#
    );
    let output = eval(&script);
    worker.join().unwrap();
    output
}

#[test]
fn sends_json_and_returns_error_responses() {
    let out = server(
        r#", {method:"put",headers:{"X-Test":"hi"},body:{x:3}}"#,
        |mut socket| {
            let mut reader = BufReader::new(&socket);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut headers).unwrap() > 0)
            }
            assert!(headers.starts_with("PUT /cats HTTP/1.1"));
            let headers = headers.to_ascii_lowercase();
            assert!(headers.contains("content-type: application/json"));
            assert!(headers.contains("x-test: hi"));
            let mut body = [0; 7];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(&body, br#"{"x":3}"#);
            socket
                .write_all(b"HTTP/1.1 404 Missing\r\nX-Cat: Tom\r\nContent-Length: 4\r\n\r\ngone")
                .unwrap();
        },
    );
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "404 clawful Tom gone"
    );
}

/// Reads up to the end of a request that has no body.
fn hear(reader: &mut impl BufRead) -> String {
    let mut request = String::new();
    while !request.ends_with("\r\n\r\n") {
        assert!(reader.read_line(&mut request).unwrap() > 0)
    }
    request
}

#[test]
fn caps_streamed_bodies_without_a_content_length() {
    let out = server("", |mut socket| {
        hear(&mut BufReader::new(&socket));
        socket
            .write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n")
            .unwrap();
        for _ in 0..257 {
            if socket.write_all(&vec![b'a'; 1 << 20]).is_err() {
                break;
            }
        }
    });
    assert!(!out.status.success());
    let text = String::from_utf8_lossy(&out.stderr);
    assert!(text.contains("256 MB"), "{text}");
}

#[test]
fn a_second_request_uses_the_same_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let worker = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut reader = BufReader::new(socket.try_clone().unwrap());
        for answer in ["Tom", "Luna"] {
            hear(&mut reader);
            let length = answer.len();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\n\r\n{answer}"
            )
            .unwrap();
        }
    });
    let script = format!(
        r#"pawckage "nya:prowl"; fur i ~ 2 {{ purr(fetch("http://{addr}/", {{ timeout: 3000 }})'s body); }}"#
    );
    let out = eval(&script);
    assert_eq!(String::from_utf8_lossy(&out.stdout), "Tom\nLuna\n");
    worker.join().unwrap();
}

#[test]
fn timeout_is_io() {
    let out = server(", {timeout:150}", |_socket| {
        thread::sleep(Duration::from_millis(400))
    });
    assert!(!out.status.success());
    let text = String::from_utf8_lossy(&out.stderr);
    assert!(
        text.contains("io error: that URL took longer than 150 ms"),
        "{text}"
    );
}

#[test]
fn says_what_is_wrong_with_a_url() {
    for url in ["file:///etc/hosts", "example.com", "http://a b", ""] {
        let out = eval(&format!(r#"pawckage "nya:prowl"; fetch("{url}");"#));
        let text = String::from_utf8_lossy(&out.stderr);
        assert!(text.contains("a full http:// or https:// URL"), "{text}");
    }
}

/// Answers every request with a redirect to `to` and that status, or says what it was asked.
fn redirecting_site(to: String) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for socket in listener.incoming() {
            let mut socket = socket.unwrap();
            let to = to.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(socket.try_clone().unwrap());
                let mut head = String::new();
                while reader.read_line(&mut head).unwrap_or(0) > 0 {
                    if !head.ends_with("\r\n\r\n") {
                        continue;
                    }
                    let value = |name: &str| {
                        head.lines()
                            .find_map(|l| l.to_lowercase().strip_prefix(name).map(str::to_owned))
                            .unwrap_or("none".into())
                    };
                    let length = value("content-length: ").parse().unwrap_or(0);
                    let mut body = vec![0; length];
                    reader.read_exact(&mut body).unwrap();
                    let (method, path) = head.split_once(" /").unwrap();
                    let path = path.split(' ').next().unwrap();
                    let (status, location, answer) = match path.split_once('-') {
                        Some((status, "loop")) => (status, format!("/{path}"), String::new()),
                        Some((status, "away")) => (status, format!("{to}/end"), String::new()),
                        Some((status, _)) => (status, "end".into(), String::new()),
                        None => {
                            let body = String::from_utf8(body).unwrap();
                            let (kind, key) = (value("content-type: "), value("authorization: "));
                            (
                                "200",
                                String::new(),
                                format!("{method} {body} {kind} {key}"),
                            )
                        }
                    };
                    write!(
                        socket,
                        "HTTP/1.1 {status} X\r\nLocation: {location}\r\nContent-Length: {}\r\n\r\n{answer}",
                        answer.len()
                    )
                    .unwrap();
                    head.clear();
                }
            });
        }
    });
    format!("http://{addr}")
}

#[test]
fn redirects_keep_what_a_browser_would_keep() {
    let other = redirecting_site(String::new());
    let site = redirecting_site(other);
    let json = "application/json";
    let put = format!("PUT [1] {json}");
    let post = format!("POST [1] {json}");
    for (method, path, expected) in [
        ("POST", "301-here", "GET  none key".to_owned()),
        ("POST", "302-here", "GET  none key".into()),
        ("POST", "303-here", "GET  none key".into()),
        ("POST", "307-here", format!("{post} key")),
        ("POST", "308-here", format!("{post} key")),
        ("PUT", "301-here", format!("{put} key")),
        ("PUT", "302-here", format!("{put} key")),
        ("PUT", "303-here", "GET  none key".into()),
        ("PUT", "308-here", format!("{put} key")),
        ("GET", "303-here", format!("GET [1] {json} key")),
        ("PUT", "307-away", format!("{put} none")),
        ("POST", "302-away", "GET  none none".into()),
    ] {
        let out = eval(&format!(
            r#"pawckage "nya:prowl"; purr(fetch("{site}/{path}", {{ method: "{method}", headers: {{ authorization: "key" }}, body: [1], timeout: 3000 }})'s body);"#
        ));
        let text = String::from_utf8_lossy(&out.stdout);
        let error = String::from_utf8_lossy(&out.stderr);
        assert_eq!(text.trim_end(), expected, "{method} {path} {error}");
    }
    let out = eval(&format!(
        r#"pawckage "nya:prowl"; fetch("{site}/302-loop");"#
    ));
    let error = String::from_utf8_lossy(&out.stderr);
    assert!(error.contains("redirects more than 5 times"), "{error}");
}
