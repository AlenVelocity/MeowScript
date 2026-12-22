use super::{Package, json, object, string};
use crate::{
    Error, Interpreter, Result, Value,
    host::HttpRequest,
    text::Str,
    value::{Arity, Builtin, Map, check_text_size},
};

pub static PACKAGE: Package = Package {
    name: "nya:prowl",
    doc: "HTTP and HTTPS on the command line.",
    constants: &[],
    builtins: &[Builtin {
        name: "fetch",
        arity: Arity::Between(1, 2),
        func: fetch,
        doc: "Fetch a URL with optional method, headers, body and timeout in milliseconds. Gives { status, ok, headers, body }.",
    }],
};

fn fetch(interp: &mut Interpreter, args: &[Value]) -> Result<Value> {
    let url = string("fetch", args, 0)?;
    if url.len() > 16384 {
        return Err(Error::runtime("try a URL shorter than 16 KB"));
    }
    let mut request = HttpRequest {
        url: url.to_string(),
        method: String::new(),
        headers: Vec::new(),
        body: None,
        timeout_ms: 30000,
    };
    let mut json_body = false;
    if args.len() == 2 {
        let options = object("fetch", args, 1)?;
        for (key, value) in options.borrow().iter() {
            match (key.as_str(), value) {
                ("method", Value::Str(s)) if !s.is_empty() && s.len() <= 64 => {
                    request.method = s.to_ascii_uppercase()
                }
                ("method", _) => {
                    return Err(Error::type_("give `fetch` a short method like GET or POST"));
                }
                ("timeout", Value::Number(n))
                    if n.fract() == 0.0 && (1.0..=86400000.0).contains(n) =>
                {
                    request.timeout_ms = *n as u64
                }
                ("timeout", _) => {
                    return Err(Error::type_(
                        "give `fetch` a timeout of 1 to 86400000 whole milliseconds",
                    ));
                }
                ("body", Value::Str(s)) => request.body = Some(s.to_string()),
                ("body", Value::Array(_) | Value::Object(_)) => {
                    json_body = true;
                    request.body = Some(json::encode(value, 0)?)
                }
                ("body", _) => {
                    return Err(Error::type_(
                        "give `fetch` whiskers, a furrball or an object as the body",
                    ));
                }
                ("headers", Value::Object(headers)) => {
                    let mut size = 0;
                    for (name, v) in headers.borrow().iter() {
                        let Value::Str(s) = v else {
                            return Err(Error::type_("HTTP header values must be whiskers"));
                        };
                        size += name.len() + s.len() + 4;
                        if size > 32768 || request.headers.len() >= 100 {
                            return Err(Error::runtime("send at most 100 headers totalling 32 KB"));
                        }
                        let name = name.to_ascii_lowercase();
                        if matches!(
                            name.as_str(),
                            "content-length" | "transfer-encoding" | "host"
                        ) {
                            return Err(Error::runtime(format!(
                                "leave the {name} header to `fetch`"
                            )));
                        }
                        request.headers.push((name, s.to_string()));
                    }
                }
                ("headers", _) => return Err(Error::type_("give `fetch` an object of headers")),
                _ => {
                    return Err(Error::runtime(
                        "unknown `fetch` option, use method, headers, body or timeout",
                    ));
                }
            }
        }
    }
    if request.method.is_empty() {
        request.method = if request.body.is_some() {
            "POST"
        } else {
            "GET"
        }
        .into()
    }
    if json_body && !request.headers.iter().any(|(k, _)| k == "content-type") {
        request
            .headers
            .push(("content-type".into(), "application/json".into()));
    }
    let response = interp.host().fetch(request)?;
    check_text_size(response.body.len() as f64)?;
    let mut headers = Map::default();
    for (name, value) in response.headers {
        let name = Str::from(name.to_ascii_lowercase());
        // A header that is there more than once is one list, as far as HTTP is concerned.
        let value = match headers.get(&name) {
            Some(earlier) => format!("{earlier}, {value}"),
            None => value,
        };
        headers.insert(name, Value::from(value));
    }
    let mut result = Map::default();
    result.insert("status".into(), Value::from(response.status as usize));
    result.insert(
        "ok".into(),
        Value::Bool((200..300).contains(&response.status)),
    );
    result.insert("headers".into(), Value::object(headers));
    result.insert("body".into(), Value::from(response.body));
    Ok(Value::object(result))
}
