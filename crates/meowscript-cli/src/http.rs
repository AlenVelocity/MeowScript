use meowscript::{
    Error, Host, Result,
    host::{HttpRequest, HttpResponse, NativeHost},
    text::MAX_BYTES,
};
use std::time::{Duration, Instant};
use ureq::{
    Agent, Body,
    http::{Method, Request, Response, Uri, header, request::Parts},
};

/// The terminal and the disk of [`NativeHost`], and the internet.
pub struct CliHost {
    native: NativeHost,
    agent: Option<Agent>,
}

impl CliHost {
    pub fn new(native: NativeHost) -> Self {
        Self {
            native,
            agent: None,
        }
    }
}

impl Host for CliHost {
    fn print(&mut self, line: &str) {
        self.native.print(line)
    }
    fn args(&mut self) -> Vec<String> {
        self.native.args()
    }
    fn read_line(&mut self, prompt: &str) -> Result<String> {
        self.native.read_line(prompt)
    }
    fn sleep(&mut self, ms: f64) {
        self.native.sleep(ms)
    }
    fn now_millis(&mut self) -> f64 {
        self.native.now_millis()
    }
    fn local_offset(&mut self, ms: i64) -> Option<i32> {
        self.native.local_offset(ms)
    }
    fn random_seed(&mut self) -> u64 {
        self.native.random_seed()
    }
    fn read_file(&mut self, path: &str) -> Result<String> {
        self.native.read_file(path)
    }
    fn write_file(&mut self, path: &str, contents: &str, append: bool) -> Result<()> {
        self.native.write_file(path, contents, append)
    }
    fn file_exists(&mut self, path: &str) -> bool {
        self.native.file_exists(path)
    }
    fn list_files(&mut self, path: &str) -> Result<Vec<String>> {
        self.native.list_files(path)
    }
    fn full_path(&mut self, path: &str) -> Option<String> {
        self.native.full_path(path)
    }
    fn changed_at(&mut self, path: &str) -> Option<f64> {
        self.native.changed_at(path)
    }
    fn canonical_path(&mut self, path: &str) -> String {
        self.native.canonical_path(path)
    }

    fn fetch(&mut self, request: HttpRequest) -> Result<HttpResponse> {
        const FULL_URL: &str = "give `fetch` a full http:// or https:// URL";
        let url: Uri = request
            .url
            .parse()
            .map_err(|e| Error::io(format!("{FULL_URL}: {e}")))?;
        if !is_web(&url) {
            return Err(Error::io(FULL_URL));
        }
        let mut builder = Request::builder().method(request.method.as_str()).uri(url);
        for (key, value) in request.headers {
            builder = builder.header(key, value);
        }
        let (mut parts, mut body) = builder
            .body(request.body)
            .map_err(|e| Error::io(format!("invalid HTTP request: {e}")))?
            .into_parts();
        let explain = |e| {
            Error::io(match e {
                ureq::Error::Timeout(_) => {
                    format!("that URL took longer than {} ms", request.timeout_ms)
                }
                ureq::Error::BodyExceedsLimit(_) => {
                    "the response is longer than whiskers can be, which is 256 MB".into()
                }
                ureq::Error::Io(e) => format!("couldn't fetch that URL: {e}"),
                e => format!("couldn't fetch that URL: {e}"),
            })
        };
        let agent = self.agent.get_or_insert_with(agent);
        let deadline = Instant::now() + Duration::from_millis(request.timeout_ms);
        let mut redirects = 0;
        let mut response = loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let mut response = send(agent, &parts, body.as_deref(), left).map_err(explain)?;
            if !redirect(&mut parts, &mut body, &response)? {
                break response;
            }
            redirects += 1;
            if redirects > MOST_REDIRECTS {
                return Err(Error::io(format!(
                    "that URL redirects more than {MOST_REDIRECTS} times"
                )));
            }
            // Once it is read to its end, the connection can be used again.
            let _ = response
                .body_mut()
                .with_config()
                .limit(64 * 1024)
                .read_to_vec();
        };
        let headers = response
            .headers()
            .iter()
            .map(|(k, v)| {
                (
                    k.as_str().to_owned(),
                    String::from_utf8_lossy(v.as_bytes()).into_owned(),
                )
            })
            .collect();
        let body = response
            .body_mut()
            .with_config()
            .limit(MAX_BYTES as u64)
            .read_to_vec()
            .map_err(explain)?;
        let body =
            String::from_utf8(body).map_err(|_| Error::io("the response isn't UTF-8 text"))?;
        Ok(HttpResponse {
            status: response.status().as_u16(),
            headers,
            body,
        })
    }
}

const MOST_REDIRECTS: usize = 5;

fn is_web(url: &Uri) -> bool {
    matches!(url.scheme_str(), Some("http" | "https")) && url.host().is_some()
}

fn send(
    agent: &Agent,
    parts: &Parts,
    body: Option<&str>,
    timeout: Duration,
) -> std::result::Result<Response<Body>, ureq::Error> {
    let timeout = Some(timeout);
    match body {
        Some(body) => {
            let request = agent.configure_request(Request::from_parts(parts.clone(), body));
            agent.run(request.timeout_global(timeout).build())
        }
        None => {
            let request = agent.configure_request(Request::from_parts(parts.clone(), ()));
            agent.run(request.timeout_global(timeout).build())
        }
    }
}

/// If the response is a redirect, changes the request into the one that it asks for, by the same
/// rules as a browser. `ureq` would turn a PUT into a GET, and not send a body for a second time.
fn redirect(
    parts: &mut Parts,
    body: &mut Option<String>,
    response: &Response<Body>,
) -> Result<bool> {
    let status = response.status().as_u16();
    let Some(location) = response.headers().get(header::LOCATION) else {
        return Ok(false);
    };
    if !matches!(status, 301 | 302 | 303 | 307 | 308) {
        return Ok(false);
    }
    let url = resolve(&parts.uri, location.as_bytes())
        .filter(is_web)
        .ok_or_else(|| {
            let location = String::from_utf8_lossy(location.as_bytes());
            Error::io(format!(
                "that URL redirects to `{location}`, which isn't an http:// or https:// URL"
            ))
        })?;
    let becomes_get = match status {
        301 | 302 => parts.method == Method::POST,
        303 => !matches!(parts.method, Method::GET | Method::HEAD),
        _ => false,
    };
    if becomes_get {
        parts.method = Method::GET;
        *body = None;
        for name in [
            header::CONTENT_TYPE,
            header::CONTENT_LENGTH,
            header::CONTENT_ENCODING,
            header::CONTENT_LANGUAGE,
            header::CONTENT_LOCATION,
            header::TRANSFER_ENCODING,
        ] {
            parts.headers.remove(name);
        }
    }
    if origin(&parts.uri) != origin(&url) {
        // These were meant for the first site only.
        for name in [
            header::AUTHORIZATION,
            header::PROXY_AUTHORIZATION,
            header::COOKIE,
            header::HOST,
        ] {
            parts.headers.remove(name);
        }
    }
    parts.uri = url;
    Ok(true)
}

fn origin(url: &Uri) -> (Option<&str>, Option<String>, u16) {
    let scheme = url.scheme_str();
    let default = if scheme == Some("https") { 443 } else { 80 };
    (
        scheme,
        url.host().map(str::to_ascii_lowercase),
        url.port_u16().unwrap_or(default),
    )
}

/// The URL that a `Location` stands for on the page at `base`: a full one, or only its end.
fn resolve(base: &Uri, location: &[u8]) -> Option<Uri> {
    let mut to = String::new();
    for &byte in location.split(|&b| b == b'#').next()? {
        if byte.is_ascii_graphic() {
            to.push(byte.into());
        } else {
            to.push_str(&format!("%{byte:02X}"));
        }
    }
    let (scheme, authority) = (base.scheme_str()?, base.authority()?);
    let start = to.split(['/', '?']).next()?;
    let full = if start.contains(':') {
        to
    } else if to.starts_with("//") {
        format!("{scheme}:{to}")
    } else if to.starts_with('/') {
        format!("{scheme}://{authority}{to}")
    } else if to.is_empty() {
        format!("{scheme}://{authority}{}", base.path_and_query()?)
    } else if to.starts_with('?') {
        format!("{scheme}://{authority}{}{to}", base.path())
    } else {
        let folder = base
            .path()
            .rsplit_once('/')
            .map_or("", |(folder, _)| folder);
        format!("{scheme}://{authority}{folder}/{to}")
    };
    let url = full.parse::<Uri>().ok()?.into_parts();
    let ends = url.path_and_query?;
    let mut path = without_dots(ends.path());
    if let Some(query) = ends.query() {
        path = format!("{path}?{query}");
    }
    let builder = Uri::builder().scheme(url.scheme?).authority(url.authority?);
    builder.path_and_query(path).build().ok()
}

/// Works out the `.` and `..` in a path that starts with `/`.
fn without_dots(path: &str) -> String {
    let mut kept = Vec::new();
    for part in path.split('/').skip(1) {
        match part {
            "." => {}
            ".." => {
                kept.pop();
            }
            part => kept.push(part),
        }
    }
    if path.ends_with("/.") || path.ends_with("/..") {
        kept.push("");
    }
    format!("/{}", kept.join("/"))
}

/// Keeps connections open between requests, so it is made once.
fn agent() -> Agent {
    let tls = ureq::tls::TlsConfig::builder();
    #[cfg(any(windows, target_os = "macos"))]
    let tls = tls
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .provider(ureq::tls::TlsProvider::NativeTls);
    #[cfg(not(any(windows, target_os = "macos")))]
    // ring builds without CMake on both Linux architectures.
    #[allow(deprecated, reason = "ring lacks post-quantum key exchange")]
    let tls = {
        let roots = rustls_native_certs::load_native_certs()
            .certs
            .iter()
            .map(|cert| ureq::tls::Certificate::from_der(cert).to_owned())
            .collect::<Vec<_>>();
        tls.root_certs(roots.into())
            .unversioned_rustls_crypto_provider(std::sync::Arc::new(
                rustls::crypto::ring::default_provider(),
            ))
    };
    Agent::config_builder()
        .http_status_as_error(false)
        // `fetch` follows them itself.
        .max_redirects(0)
        .tls_config(tls.build())
        .build()
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_location_may_be_only_the_end_of_a_url() {
        let base: Uri = "http://cats.test:81/a/b?c=1".parse().unwrap();
        for (location, url) in [
            ("https://dogs.test/x?y#z", "https://dogs.test/x?y"),
            ("https://[::1]:8/x/../y?../z", "https://[::1]:8/y?../z"),
            ("https://dogs.test", "https://dogs.test/"),
            ("//dogs.test/a/./b", "http://dogs.test/a/b"),
            ("/a/../b?x=../", "http://cats.test:81/b?x=../"),
            ("//dogs.test/x", "http://dogs.test/x"),
            ("/x?u=http://y", "http://cats.test:81/x?u=http://y"),
            ("x", "http://cats.test:81/a/x"),
            ("x/?y=../z", "http://cats.test:81/a/x/?y=../z"),
            ("../../x/./y", "http://cats.test:81/x/y"),
            ("..", "http://cats.test:81/"),
            (".", "http://cats.test:81/a/"),
            ("?d", "http://cats.test:81/a/b?d"),
            ("#top", "http://cats.test:81/a/b?c=1"),
            ("/m\u{e4}h x", "http://cats.test:81/m%C3%A4h%20x"),
        ] {
            let found = resolve(&base, location.as_bytes()).unwrap();
            assert_eq!(found.to_string(), url, "{location}");
        }
        for location in ["mailto:tom@cats.test", "file:///etc/hosts", "http://"] {
            let found = resolve(&base, location.as_bytes());
            assert!(!found.as_ref().is_some_and(is_web), "{found:?}");
        }
    }

    #[test]
    fn an_origin_is_a_scheme_a_host_and_a_port() {
        let same = |a: &str, b: &str| origin(&a.parse().unwrap()) == origin(&b.parse().unwrap());
        assert!(same("http://Cats.test/a", "http://cats.test:80/b"));
        assert!(same("https://cats.test", "https://cats.test:443"));
        assert!(!same("http://cats.test", "https://cats.test"));
        assert!(!same("http://cats.test", "http://cats.test:81"));
        assert!(!same("http://cats.test", "http://cats.test.dogs.test"));
    }
}
