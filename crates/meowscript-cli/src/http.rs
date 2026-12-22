use meowscript::{
    Error, Host, Result,
    host::{HttpRequest, HttpResponse, NativeHost},
    text::MAX_BYTES,
};
use std::time::Duration;
use ureq::{
    Agent,
    http::{Request, Uri},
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
    fn canonical_path(&mut self, path: &str) -> String {
        self.native.canonical_path(path)
    }

    fn fetch(&mut self, request: HttpRequest) -> Result<HttpResponse> {
        const FULL_URL: &str = "give `fetch` a full http:// or https:// URL";
        let url: Uri = request
            .url
            .parse()
            .map_err(|e| Error::io(format!("{FULL_URL}: {e}")))?;
        if !matches!(url.scheme_str(), Some("http" | "https")) || url.host().is_none() {
            return Err(Error::io(FULL_URL));
        }
        let mut builder = Request::builder().method(request.method.as_str()).uri(url);
        for (key, value) in request.headers {
            builder = builder.header(key, value);
        }
        let ready = builder
            .body(request.body)
            .map_err(|e| Error::io(format!("invalid HTTP request: {e}")))?;
        let agent = self.agent.get_or_insert_with(agent);
        let timeout = Some(Duration::from_millis(request.timeout_ms));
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
        let (parts, body) = ready.into_parts();
        let mut response = match body {
            Some(body) => {
                let ready = agent.configure_request(Request::from_parts(parts, body));
                agent.run(ready.timeout_global(timeout).build())
            }
            None => {
                let ready = agent.configure_request(Request::from_parts(parts, ()));
                agent.run(ready.timeout_global(timeout).build())
            }
        }
        .map_err(explain)?;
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
        .max_redirects(5)
        .tls_config(tls.build())
        .build()
        .into()
}
