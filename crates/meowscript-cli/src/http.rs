use meowscript::{
    Error, Host, Result,
    host::{HttpRequest, HttpResponse, NativeHost},
};
use std::time::Duration;
use ureq::{Agent, http::Request};

pub struct CliHost(pub NativeHost);

impl Host for CliHost {
    fn print(&mut self, line: &str) {
        self.0.print(line)
    }
    fn args(&mut self) -> Vec<String> {
        self.0.args()
    }
    fn read_line(&mut self, prompt: &str) -> Result<String> {
        self.0.read_line(prompt)
    }
    fn sleep(&mut self, ms: f64) {
        self.0.sleep(ms)
    }
    fn now_millis(&mut self) -> f64 {
        self.0.now_millis()
    }
    fn local_offset(&mut self, ms: i64) -> Option<i32> {
        self.0.local_offset(ms)
    }
    fn random_seed(&mut self) -> u64 {
        self.0.random_seed()
    }
    fn read_file(&mut self, path: &str) -> Result<String> {
        self.0.read_file(path)
    }
    fn write_file(&mut self, path: &str, contents: &str, append: bool) -> Result<()> {
        self.0.write_file(path, contents, append)
    }
    fn file_exists(&mut self, path: &str) -> bool {
        self.0.file_exists(path)
    }
    fn canonical_path(&mut self, path: &str) -> String {
        self.0.canonical_path(path)
    }

    fn fetch(&mut self, request: HttpRequest) -> Result<HttpResponse> {
        let config = Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_millis(request.timeout_ms)))
            .max_redirects(5);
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
        let config = config.tls_config(tls.build());
        let agent = Agent::new_with_config(config.build());
        let mut builder = Request::builder()
            .method(request.method.as_str())
            .uri(request.url);
        for (key, value) in request.headers {
            builder = builder.header(key, value);
        }
        let request = builder
            .body(request.body)
            .map_err(|e| Error::io(format!("invalid HTTP request: {e}")))?;
        if !matches!(request.uri().scheme_str(), Some("http" | "https"))
            || request.uri().host().is_none()
        {
            return Err(Error::io("give `fetch` a full http:// or https:// URL"));
        }
        let (parts, body) = request.into_parts();
        let mut response = match body {
            Some(body) => agent.run(Request::from_parts(parts, body)),
            None => agent.run(Request::from_parts(parts, ())),
        }
        .map_err(|e| Error::io(format!("couldn't fetch that URL: {e}")))?;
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
            .limit(16 * 1024 * 1024)
            .lossy_utf8(false)
            .read_to_string()
            .map_err(|e| {
                Error::io(format!(
                    "couldn't read the response as UTF-8 (16 MB limit): {e}"
                ))
            })?;
        Ok(HttpResponse {
            status: response.status().as_u16(),
            headers,
            body,
        })
    }
}
