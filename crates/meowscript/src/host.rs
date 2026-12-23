//! The interpreter reaches the outside world only through a `Host`, which is what lets the same
//! crate run on the command line, in tests, and in a browser.

use crate::error::{Error, Result};
#[cfg(not(target_arch = "wasm32"))]
use crate::text::MAX_BYTES;
use std::cell::RefCell;
use std::rc::Rc;

/// What a program asks of [`Host::fetch`].
pub struct HttpRequest {
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout_ms: u64,
}

/// What came back, whatever its status is.
pub struct HttpResponse {
    pub status: u16,
    /// In the order they came. A name may be there more than once.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

pub trait Host {
    /// A 404 is a response like any other. It is an error if there is none, or if its body isn't
    /// UTF-8 or is too long.
    fn fetch(&mut self, _request: HttpRequest) -> Result<HttpResponse> {
        Err(Error::io("there's no internet here, try the command line"))
    }

    /// `line` has no trailing newline.
    fn print(&mut self, line: &str);

    fn read_line(&mut self, prompt: &str) -> Result<String> {
        let _ = prompt;
        Err(Error::io("there is no keyboard to read from here"))
    }

    fn sleep(&mut self, millis: f64) {
        let _ = millis;
    }

    /// Seconds east of UTC at this instant.
    fn local_offset(&mut self, _millis: i64) -> Option<i32> {
        None
    }

    fn now_millis(&mut self) -> f64 {
        0.0
    }

    fn read_file(&mut self, path: &str) -> Result<String> {
        let _ = path;
        Err(Error::io("there is no scratchpad (filesystem) here"))
    }

    fn write_file(&mut self, path: &str, contents: &str, append: bool) -> Result<()> {
        let _ = (path, contents, append);
        Err(Error::io("there is no scratchpad (filesystem) here"))
    }

    fn file_exists(&mut self, path: &str) -> bool {
        let _ = path;
        false
    }

    /// The sorted names of what's in a directory. Those of directories end with `/`.
    fn list_files(&mut self, path: &str) -> Result<Vec<String>> {
        let _ = path;
        Err(Error::io("there is no scratchpad (filesystem) here"))
    }

    /// Where a file really is, from the root and without links.
    fn full_path(&mut self, path: &str) -> Option<String> {
        let _ = path;
        None
    }

    /// When a file last changed, in whole milliseconds since 1970.
    fn changed_at(&mut self, path: &str) -> Option<f64> {
        let _ = path;
        None
    }

    /// One spelling for all the paths to a file, so that a pawckage imported as both `./cat.meow`
    /// and `../cats/cat.meow` is loaded once.
    fn canonical_path(&mut self, path: &str) -> String {
        let mut parts: Vec<&str> = Vec::new();
        for part in path.split('/') {
            match part {
                "" if !parts.is_empty() => {}
                "." => {}
                ".." if parts.last().is_some_and(|p| *p != ".." && !p.is_empty()) => {
                    parts.pop();
                }
                part => parts.push(part),
            }
        }
        parts.join("/")
    }

    /// What was written after the file name on the command line.
    fn args(&mut self) -> Vec<String> {
        Vec::new()
    }

    fn random_seed(&mut self) -> u64 {
        0x9E37_79B9_7F4A_7C15
    }

    /// How many threads can run at the same time.
    fn cores(&mut self) -> usize {
        1
    }
}

/// Collects output in memory. Clones share the buffer, so keep one and give the other to the
/// interpreter.
#[derive(Clone, Default)]
pub struct BufferHost {
    lines: Rc<RefCell<Vec<String>>>,
    seed: u64,
}

impl BufferHost {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_seed(seed: u64) -> Self {
        Self {
            seed,
            ..Self::default()
        }
    }

    pub fn lines(&self) -> Vec<String> {
        self.lines.borrow().clone()
    }

    pub fn output(&self) -> String {
        self.lines.borrow().join("\n")
    }

    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.lines.borrow_mut())
    }
}

impl Host for BufferHost {
    fn print(&mut self, line: &str) {
        self.lines.borrow_mut().push(line.to_string());
    }

    fn random_seed(&mut self) -> u64 {
        self.seed
    }
}

/// What was read, up to one byte more than whiskers can hold.
#[cfg(not(target_arch = "wasm32"))]
fn text(bytes: Vec<u8>) -> std::result::Result<String, String> {
    if bytes.len() > MAX_BYTES {
        return Err("it is longer than whiskers can be, which is 256 MB".into());
    }
    String::from_utf8(bytes).map_err(|_| "it isn't UTF-8 text".into())
}

#[cfg(not(target_arch = "wasm32"))]
#[derive(Default)]
pub struct NativeHost {
    pub args: Vec<String>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Host for NativeHost {
    fn print(&mut self, line: &str) {
        use std::io::Write;
        let stdout = std::io::stdout();
        let mut lock = stdout.lock();
        let written = writeln!(lock, "{line}").and_then(|()| lock.flush());
        // Nobody is listening any more, as in `meowscript cats.meow | head`.
        if written.is_err_and(|e| e.kind() == std::io::ErrorKind::BrokenPipe) {
            std::process::exit(0);
        }
    }

    fn read_line(&mut self, prompt: &str) -> Result<String> {
        use std::io::{BufRead, Read, Write};
        let mut stdout = std::io::stdout();
        let _ = write!(stdout, "{prompt}");
        let _ = stdout.flush();
        let failed = |why: String| Error::io(format!("could not read input: {why}"));
        let mut line = Vec::new();
        std::io::stdin()
            .lock()
            .take(MAX_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)
            .map_err(|e| failed(e.to_string()))?;
        let mut line = text(line).map_err(failed)?;
        while line.ends_with(['\n', '\r']) {
            line.pop();
        }
        Ok(line)
    }

    fn sleep(&mut self, millis: f64) {
        if millis > 0.0 {
            let nap = std::time::Duration::try_from_secs_f64(millis / 1000.0);
            std::thread::sleep(nap.unwrap_or(std::time::Duration::MAX));
        }
    }

    fn local_offset(&mut self, millis: i64) -> Option<i32> {
        let instant = chrono::DateTime::from_timestamp_millis(millis)?;
        Some(
            instant
                .with_timezone(&chrono::Local)
                .offset()
                .local_minus_utc(),
        )
    }

    fn now_millis(&mut self) -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }

    fn read_file(&mut self, path: &str) -> Result<String> {
        use std::io::Read;
        let failed = |why: String| Error::io(format!("could not read `{path}`: {why}"));
        let file = std::fs::File::open(path).map_err(|e| failed(e.to_string()))?;
        let size = file.metadata().map_or(0, |about| about.len());
        let mut bytes = Vec::with_capacity(size.min(MAX_BYTES as u64) as usize + 1);
        file.take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| failed(e.to_string()))?;
        text(bytes).map_err(failed)
    }

    fn write_file(&mut self, path: &str, contents: &str, append: bool) -> Result<()> {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(path)
            .map_err(|e| Error::io(format!("could not open `{path}`: {e}")))?;
        file.write_all(contents.as_bytes())
            .map_err(|e| Error::io(format!("could not write `{path}`: {e}")))
    }

    fn file_exists(&mut self, path: &str) -> bool {
        std::path::Path::new(path).exists()
    }

    fn list_files(&mut self, path: &str) -> Result<Vec<String>> {
        let failed = |e| Error::io(format!("could not list `{path}`: {e}"));
        let mut names = Vec::new();
        for entry in std::fs::read_dir(path).map_err(failed)? {
            let entry = entry.map_err(failed)?;
            // A name that isn't text can't be whiskers.
            if let Ok(mut name) = entry.file_name().into_string() {
                if entry.path().is_dir() {
                    name.push('/');
                }
                names.push(name);
            }
        }
        names.sort_unstable();
        Ok(names)
    }

    fn full_path(&mut self, path: &str) -> Option<String> {
        std::fs::canonicalize(path)
            .ok()?
            .into_os_string()
            .into_string()
            .ok()
    }

    fn changed_at(&mut self, path: &str) -> Option<f64> {
        let changed = std::fs::metadata(path).ok()?.modified().ok()?;
        let millis = match changed.duration_since(std::time::UNIX_EPOCH) {
            Ok(after) => after.as_millis() as f64,
            Err(before) => -before.duration().as_secs_f64() * 1000.0,
        };
        Some(millis.floor())
    }

    fn canonical_path(&mut self, path: &str) -> String {
        match std::fs::canonicalize(path) {
            Ok(full) => full.to_string_lossy().into_owned(),
            Err(_) => path.to_string(),
        }
    }

    fn args(&mut self) -> Vec<String> {
        self.args.clone()
    }

    fn cores(&mut self) -> usize {
        std::thread::available_parallelism().map_or(1, |cores| cores.get())
    }

    fn random_seed(&mut self) -> u64 {
        use std::hash::{BuildHasher, Hasher};
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        hasher.finish()
    }
}
