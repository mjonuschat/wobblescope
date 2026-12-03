//! The daemon's config file: the storage settings and where Moonraker is.

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use axum::http::Uri;
use serde::Deserialize;

use crate::access::policy::{Net, NetError};
use crate::moonraker::tls::TlsOptions;

const MIB: u64 = 1024 * 1024;
const DEFAULT_CAP_MIB: u64 = 2048;
const DEFAULT_HEADROOM_MIB: u64 = 256;
const DEFAULT_MAX_SEGMENT_SECONDS: u32 = 600;
const DEFAULT_LISTEN: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 7140);
/// The Moonraker URL used when the config names none.
pub const DEFAULT_MOONRAKER_URL: &str = "http://127.0.0.1:7125";

/// Why the config could not be used.
#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    /// The file could not be read.
    #[error("cannot read config {}: {source}", path.display())]
    Read {
        /// The config file.
        path: PathBuf,
        /// The I/O error.
        source: std::io::Error,
    },
    /// The file is not valid TOML, has an unknown key or a value of the wrong type. The text is
    /// the parser's message with its position, never the offending line, which could hold the
    /// API key.
    #[error("invalid config {}: {message} at line {line}, column {column}{}", path.display(), key_note(key))]
    Parse {
        /// The config file.
        path: PathBuf,
        /// The parser's message.
        message: String,
        /// The 1-based line of the error.
        line: usize,
        /// The 1-based column of the error.
        column: usize,
        /// The key on that line, when the line starts with one.
        key: Option<String>,
    },
    /// A value is out of range.
    #[error("invalid config {}: {key} {reason}", path.display())]
    Invalid {
        /// The config file.
        path: PathBuf,
        /// The key.
        key: &'static str,
        /// What is wrong with it.
        reason: &'static str,
    },
    /// One entry of a list is out of range. The text is the entry, which holds no secret.
    #[error("invalid config {}: {key} entry {entry:?} {reason}", path.display())]
    InvalidEntry {
        /// The config file.
        path: PathBuf,
        /// The key.
        key: &'static str,
        /// The entry's text.
        entry: String,
        /// What is wrong with it.
        reason: &'static str,
    },
    /// The config root has no parent directory to put the data directory beside.
    #[error("cannot derive a data directory from config root {:?}: it has no parent", .0)]
    NoParent(PathBuf),
}

fn key_note(key: &Option<String>) -> String {
    key.as_ref()
        .map_or_else(String::new, |k| format!(" (key {k})"))
}

/// Builds the parse error from the parser's, keeping only its message, its position and the
/// line's key.
fn parse_error(path: &Path, text: &str, e: &toml::de::Error) -> ConfigError {
    let offset = e.span().map_or(0, |s| s.start).min(text.len());
    let before = &text[..offset];
    let line = before.matches('\n').count() + 1;
    let line_start = before.rfind('\n').map_or(0, |i| i + 1);
    let column = text[line_start..offset].chars().count() + 1;
    let line_text = text[line_start..].lines().next().unwrap_or_default();
    let key = line_text
        .split_once('=')
        .map(|(k, _)| k.trim())
        .filter(|k| {
            !k.is_empty()
                && k.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        })
        .map(str::to_owned);
    ConfigError::Parse {
        path: path.to_owned(),
        message: e.message().to_owned(),
        line,
        column,
        key,
    }
}

/// The keys of the file, in the units a person writes.
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    storage_dir: Option<PathBuf>,
    retention_cap_mib: Option<u64>,
    free_space_headroom_mib: Option<u64>,
    moonraker_url: Option<String>,
    moonraker_api_key: Option<String>,
    moonraker_ca_file: Option<PathBuf>,
    moonraker_insecure_skip_verify: Option<bool>,
    max_segment_seconds: Option<u32>,
    stream_idle_updates_per_second: Option<f64>,
    stream_printing_updates_per_second: Option<f64>,
    stream_max_updates_per_second: Option<f64>,
    stream_default_max_hz: Option<f64>,
    stream_max_hz: Option<f64>,
    listen: Option<String>,
    trusted_proxies: Option<Vec<String>>,
    allowed_hosts: Option<Vec<String>>,
    check_host_header: Option<bool>,
    level_command: Option<String>,
    before_test_command: Option<String>,
    after_test_command: Option<String>,
}

/// The storage settings, with sizes in bytes.
#[derive(Clone, PartialEq)]
pub struct Settings {
    /// Where sessions and pins live, when the config names it.
    pub storage_dir: Option<PathBuf>,
    /// Total size of retained sessions above which retention evicts.
    pub retention_cap_bytes: u64,
    /// Free space that must remain on the sessions filesystem after a test's estimate.
    pub free_space_headroom_bytes: u64,
    /// The base URL of Moonraker: `http` or `https`, a host, and a path that is its route prefix.
    pub moonraker_url: Uri,
    /// What to trust when `moonraker_url` is `https`.
    pub moonraker_tls: TlsOptions,
    /// The API key sent when identifying to Moonraker, when the config sets one.
    pub moonraker_api_key: Option<String>,
    /// The longest one `TEST_RESONANCES` command may be expected to run, in seconds.
    pub max_segment_seconds: u32,
    /// The stream view's display updates per second while no test or print runs.
    pub stream_idle_updates_per_second: f64,
    /// The stream view's display updates per second while a print runs.
    pub stream_printing_updates_per_second: f64,
    /// The most display updates per second a viewer may ask for.
    pub stream_max_updates_per_second: f64,
    /// The top of the stream view's frequency range when the viewer does not set one, in Hz.
    pub stream_default_max_hz: f64,
    /// The highest top of the frequency range a viewer may ask for, in Hz.
    pub stream_max_hz: f64,
    /// The address the daemon listens on.
    pub listen: SocketAddr,
    /// The addresses and networks whose `Forwarded`, `X-Forwarded-For` and `X-Real-IP` headers
    /// the daemon believes.
    pub trusted_proxies: Vec<Net>,
    /// The host names, lowercase, that the `Host` check admits besides the ones Moonraker's
    /// lists imply. They count only when `check_host_header` is on.
    pub allowed_hosts: Vec<String>,
    /// Whether a request whose `Host` is not a name the daemon knows is refused, which guards
    /// against DNS rebinding. Off by default.
    pub check_host_header: bool,
    /// The G-code command the Level button sends instead of `Z_TILT_ADJUST` or
    /// `QUAD_GANTRY_LEVEL`, for a printer that wraps levelling in its own macro.
    pub level_command: Option<String>,
    /// The G-code command sent once before each test, ahead of any positioning. A failure
    /// fails the test.
    pub before_test_command: Option<String>,
    /// The G-code command sent once after each test while Klipper is still ready. A failure is
    /// only logged.
    pub after_test_command: Option<String>,
}

impl Settings {
    /// The websocket URL of Moonraker: the base URL with the `ws` scheme and `/websocket`
    /// appended to its path.
    #[must_use]
    pub fn moonraker_ws_url(&self) -> String {
        format!("{}/websocket", self.moonraker_ws_base())
    }

    /// The URL of Moonraker's bridge to Klipper's own socket, without its token.
    #[must_use]
    pub fn moonraker_bridge_base(&self) -> String {
        format!("{}/klippysocket", self.moonraker_ws_base())
    }

    /// The URL of the bridge with the one-shot `token` in its query.
    #[must_use]
    pub fn moonraker_bridge_url(&self, token: &str) -> String {
        format!("{}?token={token}", self.moonraker_bridge_base())
    }

    #[must_use]
    pub fn moonraker_is_https(&self) -> bool {
        self.moonraker_url.scheme_str() == Some("https")
    }

    /// Whether Moonraker is on this host, by its URL: `localhost` or a loopback address.
    #[must_use]
    pub fn moonraker_is_loopback(&self) -> bool {
        let host = self.moonraker_url.host().unwrap_or_default();
        let host = host.trim_start_matches('[').trim_end_matches(']');
        host.eq_ignore_ascii_case("localhost")
            || host
                .parse::<std::net::IpAddr>()
                .is_ok_and(|address| address.is_loopback())
    }

    /// A warning for a config that lists `allowed_hosts` while the `Host` check is off, where
    /// the list has no effect.
    #[must_use]
    pub fn host_header_warning(&self) -> Option<String> {
        (!self.check_host_header && !self.allowed_hosts.is_empty()).then(|| {
            "allowed_hosts is set but check_host_header is off, so every Host is accepted and the \
             list has no effect; turn check_host_header on to use it"
                .to_owned()
        })
    }

    #[must_use]
    pub fn moonraker_warnings(&self) -> Vec<String> {
        let mut warnings = Vec::new();
        if !self.moonraker_is_loopback() {
            warnings.push(format!(
                "moonraker_url {} is not on this host. The daemon assumes it runs beside \
                 Moonraker: the default data directory comes from Moonraker's config root, a \
                 path on Moonraker's host.",
                self.moonraker_url
            ));
            if !self.moonraker_is_https() {
                warnings.push(
                    "moonraker_url uses plain http to a remote host, so Moonraker's traffic and \
                     the API key cross the network in cleartext. Use an https URL."
                        .to_owned(),
                );
            }
        }
        if self.moonraker_tls.insecure_skip_verify {
            warnings.push(
                "moonraker_insecure_skip_verify is set: Moonraker's certificate is not checked, \
                 so the connection is encrypted but the server is not authenticated."
                    .to_owned(),
            );
        }
        warnings
    }

    fn moonraker_ws_base(&self) -> String {
        let authority = self
            .moonraker_url
            .authority()
            .map_or("", axum::http::uri::Authority::as_str);
        let prefix = self.moonraker_url.path().trim_end_matches('/');
        let scheme = if self.moonraker_is_https() {
            "wss"
        } else {
            "ws"
        };
        format!("{scheme}://{authority}{prefix}")
    }
}

impl fmt::Debug for Settings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Settings")
            .field("storage_dir", &self.storage_dir)
            .field("retention_cap_bytes", &self.retention_cap_bytes)
            .field("free_space_headroom_bytes", &self.free_space_headroom_bytes)
            .field("moonraker_url", &self.moonraker_url)
            .field("moonraker_tls", &self.moonraker_tls)
            .field("max_segment_seconds", &self.max_segment_seconds)
            .field(
                "stream_idle_updates_per_second",
                &self.stream_idle_updates_per_second,
            )
            .field(
                "stream_printing_updates_per_second",
                &self.stream_printing_updates_per_second,
            )
            .field(
                "stream_max_updates_per_second",
                &self.stream_max_updates_per_second,
            )
            .field("stream_default_max_hz", &self.stream_default_max_hz)
            .field("stream_max_hz", &self.stream_max_hz)
            .field("listen", &self.listen)
            .field("trusted_proxies", &self.trusted_proxies)
            .field("allowed_hosts", &self.allowed_hosts)
            .field("check_host_header", &self.check_host_header)
            .field(
                "moonraker_api_key",
                &self.moonraker_api_key.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            storage_dir: None,
            retention_cap_bytes: DEFAULT_CAP_MIB * MIB,
            free_space_headroom_bytes: DEFAULT_HEADROOM_MIB * MIB,
            moonraker_url: Uri::from_static(DEFAULT_MOONRAKER_URL),
            moonraker_tls: TlsOptions::default(),
            moonraker_api_key: None,
            max_segment_seconds: DEFAULT_MAX_SEGMENT_SECONDS,
            stream_idle_updates_per_second: 10.0,
            stream_printing_updates_per_second: 5.0,
            stream_max_updates_per_second: 20.0,
            stream_default_max_hz: 200.0,
            stream_max_hz: 1600.0,
            listen: DEFAULT_LISTEN,
            trusted_proxies: Vec::new(),
            allowed_hosts: Vec::new(),
            check_host_header: false,
            level_command: None,
            before_test_command: None,
            after_test_command: None,
        }
    }
}

/// Checks that `text` is one G-code command name. It starts with a letter and has only ASCII
/// letters, digits and `_`. A value with a space cannot carry parameters or a second command.
fn gcode_command(text: &str) -> Result<(), &'static str> {
    let mut chars = text.chars();
    let valid = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
    if valid && text.len() <= 64 {
        Ok(())
    } else {
        Err("must be one G-code command name, such as LEVEL_BED")
    }
}

/// Checks `moonraker_url` and returns it parsed.
pub fn moonraker_url(text: &str) -> Result<Uri, &'static str> {
    if text.contains('#') {
        return Err("must not have a fragment");
    }
    let uri: Uri = text
        .parse()
        .map_err(|_| "must be a URL like http://127.0.0.1:7125")?;
    match uri.scheme_str() {
        Some("http" | "https") => {}
        _ => return Err("must start with http:// or https://"),
    }
    let Some(authority) = uri.authority() else {
        return Err("must name a host");
    };
    if authority.as_str().contains('@') {
        return Err("must not contain credentials");
    }
    if authority.host().is_empty() {
        return Err("must name a host");
    }
    if uri.query().is_some() {
        return Err("must not have a query");
    }
    Ok(uri)
}

/// A host name for the allowlist: letters, digits, `-` and `.`, lowercased.
fn allowed_host(text: &str) -> Result<String, &'static str> {
    if text.is_empty() {
        return Err("must not be empty");
    }
    if !text
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
    {
        return Err("must be a bare host name: no scheme, port or path");
    }
    Ok(text.to_lowercase())
}

/// The least display update rate, shared by config validation and the stream clamp.
pub const MIN_UPDATES_PER_SECOND: f64 = 0.5;

/// The value or its default, which must be finite and at least `min`. `too_small` is the
/// reason given when it is not.
fn finite_at_least(
    value: Option<f64>,
    default: f64,
    min: f64,
    too_small: &'static str,
) -> Result<f64, &'static str> {
    let value = value.unwrap_or(default);
    if !value.is_finite() {
        return Err("must be a finite number");
    }
    if value < min {
        return Err(too_small);
    }
    Ok(value)
}

/// A display update rate. It must be finite and at least [`MIN_UPDATES_PER_SECOND`].
fn rate(value: Option<f64>, default: f64) -> Result<f64, &'static str> {
    finite_at_least(
        value,
        default,
        MIN_UPDATES_PER_SECOND,
        "must be at least 0.5",
    )
}

/// Loads the settings from `path`, or returns the defaults when there is no path.
///
/// # Errors
/// A [`ConfigError`] naming the file, and the key for a bad value.
pub fn load(path: Option<&Path>) -> Result<Settings, ConfigError> {
    let Some(path) = path else {
        return Ok(Settings::default());
    };
    let text = std::fs::read_to_string(path).map_err(|source| ConfigError::Read {
        path: path.to_owned(),
        source,
    })?;
    let raw: RawConfig = toml::from_str(&text).map_err(|e| parse_error(path, &text, &e))?;
    settings_from_raw(raw, path)
}

/// The Moonraker address and what to trust on it, checked against each other.
fn moonraker_connection(
    raw: &RawConfig,
    default_url: Uri,
    path: &Path,
) -> Result<(Uri, TlsOptions), ConfigError> {
    let url = match &raw.moonraker_url {
        Some(text) => moonraker_url(text).map_err(|reason| ConfigError::Invalid {
            path: path.to_owned(),
            key: "moonraker_url",
            reason,
        })?,
        None => default_url,
    };
    let tls = TlsOptions {
        ca_file: raw.moonraker_ca_file.clone(),
        insecure_skip_verify: raw.moonraker_insecure_skip_verify.unwrap_or(false),
    };
    validate_tls(&tls, &url, path)?;
    Ok((url, tls))
}

fn mib_or(mib: Option<u64>, default: u64) -> u64 {
    mib.map_or(default, |m| m.saturating_mul(MIB))
}

fn settings_from_raw(raw: RawConfig, path: &Path) -> Result<Settings, ConfigError> {
    validate_storage(&raw, path)?;
    let defaults = Settings::default();
    let stream = stream_settings(&raw, &defaults, path)?;
    validate_api_key(&raw, path)?;
    let (listen, trusted_proxies, allowed_hosts) = network_settings(&raw, path)?;
    validate_commands(&raw, path)?;
    let (moonraker_url, moonraker_tls) = moonraker_connection(&raw, defaults.moonraker_url, path)?;
    Ok(Settings {
        listen,
        trusted_proxies,
        allowed_hosts,
        check_host_header: raw.check_host_header.unwrap_or(defaults.check_host_header),
        level_command: raw.level_command,
        before_test_command: raw.before_test_command,
        after_test_command: raw.after_test_command,
        moonraker_url,
        moonraker_tls,
        moonraker_api_key: raw.moonraker_api_key,
        max_segment_seconds: raw
            .max_segment_seconds
            .unwrap_or(defaults.max_segment_seconds),
        stream_idle_updates_per_second: stream.idle,
        stream_printing_updates_per_second: stream.printing,
        stream_max_updates_per_second: stream.max_rate,
        stream_default_max_hz: stream.default_hz,
        stream_max_hz: stream.max_hz,
        storage_dir: raw.storage_dir,
        retention_cap_bytes: mib_or(raw.retention_cap_mib, defaults.retention_cap_bytes),
        free_space_headroom_bytes: mib_or(
            raw.free_space_headroom_mib,
            defaults.free_space_headroom_bytes,
        ),
    })
}

fn validate_api_key(raw: &RawConfig, path: &Path) -> Result<(), ConfigError> {
    if raw.moonraker_api_key.as_deref() == Some("") {
        return Err(ConfigError::Invalid {
            path: path.to_owned(),
            key: "moonraker_api_key",
            reason: "must not be empty",
        });
    }
    Ok(())
}

fn validate_storage(raw: &RawConfig, path: &Path) -> Result<(), ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    if raw.storage_dir.as_deref().is_some_and(|d| !d.is_absolute()) {
        return Err(invalid("storage_dir", "must be an absolute path"));
    }
    if raw.retention_cap_mib == Some(0) {
        return Err(invalid("retention_cap_mib", "must be above 0"));
    }
    if raw.max_segment_seconds == Some(0) {
        return Err(invalid("max_segment_seconds", "must be above 0"));
    }
    Ok(())
}

struct StreamSettings {
    idle: f64,
    printing: f64,
    max_rate: f64,
    default_hz: f64,
    max_hz: f64,
}

fn stream_settings(
    raw: &RawConfig,
    defaults: &Settings,
    path: &Path,
) -> Result<StreamSettings, ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    let stream = read_stream_values(raw, defaults, path)?;
    if stream.max_rate < stream.idle.max(stream.printing) {
        return Err(invalid(
            "stream_max_updates_per_second",
            "must be at least the idle and printing update rates",
        ));
    }
    if stream.max_hz < stream.default_hz {
        return Err(invalid(
            "stream_max_hz",
            "must be at least stream_default_max_hz",
        ));
    }
    Ok(stream)
}

fn read_stream_values(
    raw: &RawConfig,
    defaults: &Settings,
    path: &Path,
) -> Result<StreamSettings, ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    let stream_idle = rate(
        raw.stream_idle_updates_per_second,
        defaults.stream_idle_updates_per_second,
    )
    .map_err(|reason| invalid("stream_idle_updates_per_second", reason))?;
    let stream_printing = rate(
        raw.stream_printing_updates_per_second,
        defaults.stream_printing_updates_per_second,
    )
    .map_err(|reason| invalid("stream_printing_updates_per_second", reason))?;
    let stream_max_rate = rate(
        raw.stream_max_updates_per_second,
        defaults.stream_max_updates_per_second,
    )
    .map_err(|reason| invalid("stream_max_updates_per_second", reason))?;
    let (stream_default_hz, stream_max_hz) = read_stream_frequency_limits(raw, defaults, path)?;
    Ok(StreamSettings {
        idle: stream_idle,
        printing: stream_printing,
        max_rate: stream_max_rate,
        default_hz: stream_default_hz,
        max_hz: stream_max_hz,
    })
}

fn read_stream_frequency_limits(
    raw: &RawConfig,
    defaults: &Settings,
    path: &Path,
) -> Result<(f64, f64), ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    let stream_default_hz = finite_at_least(
        raw.stream_default_max_hz,
        defaults.stream_default_max_hz,
        1.0,
        "must be at least 1",
    )
    .map_err(|reason| invalid("stream_default_max_hz", reason))?;
    let stream_max_hz = finite_at_least(
        raw.stream_max_hz,
        defaults.stream_max_hz,
        1.0,
        "must be at least 1",
    )
    .map_err(|reason| invalid("stream_max_hz", reason))?;
    Ok((stream_default_hz, stream_max_hz))
}

fn network_settings(
    raw: &RawConfig,
    path: &Path,
) -> Result<(SocketAddr, Vec<Net>, Vec<String>), ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    let listen = match &raw.listen {
        Some(text) => text.parse().map_err(|_| {
            invalid(
                "listen",
                "must be an IP address and port like 0.0.0.0:7140; a host name is not allowed",
            )
        })?,
        None => DEFAULT_LISTEN,
    };
    let trusted_proxies = parse_trusted_proxies(raw, path)?;
    let mut allowed_hosts = Vec::new();
    for text in raw.allowed_hosts.iter().flatten() {
        allowed_hosts.push(
            allowed_host(text)
                .map_err(|reason| invalid_entry(path, "allowed_hosts", text, reason))?,
        );
    }
    Ok((listen, trusted_proxies, allowed_hosts))
}

fn invalid_entry(path: &Path, key: &'static str, entry: &str, reason: &'static str) -> ConfigError {
    ConfigError::InvalidEntry {
        path: path.to_owned(),
        key,
        entry: entry.to_owned(),
        reason,
    }
}

fn parse_trusted_proxies(raw: &RawConfig, path: &Path) -> Result<Vec<Net>, ConfigError> {
    let mut trusted_proxies = Vec::new();
    for text in raw.trusted_proxies.iter().flatten() {
        trusted_proxies.push(Net::parse(text).map_err(|e| {
            invalid_entry(
                path,
                "trusted_proxies",
                text,
                match e {
                    NetError::HostBits => "is a network with host bits set",
                    NetError::Invalid => "is not an IP address or network",
                },
            )
        })?);
    }
    Ok(trusted_proxies)
}

fn validate_commands(raw: &RawConfig, path: &Path) -> Result<(), ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    if let Some(command) = &raw.level_command {
        gcode_command(command).map_err(|reason| invalid("level_command", reason))?;
    }
    for (key, command) in [
        ("before_test_command", &raw.before_test_command),
        ("after_test_command", &raw.after_test_command),
    ] {
        if let Some(command) = command {
            gcode_command(command).map_err(|reason| invalid(key, reason))?;
        }
    }
    Ok(())
}

fn validate_tls(
    moonraker_tls: &TlsOptions,
    moonraker_url: &Uri,
    path: &Path,
) -> Result<(), ConfigError> {
    let invalid = |key, reason| ConfigError::Invalid {
        path: path.to_owned(),
        key,
        reason,
    };
    if moonraker_tls.ca_file.is_some() && moonraker_tls.insecure_skip_verify {
        return Err(invalid(
            "moonraker_ca_file",
            "cannot be combined with moonraker_insecure_skip_verify",
        ));
    }
    if moonraker_tls.is_set() && moonraker_url.scheme_str() != Some("https") {
        let key = if moonraker_tls.ca_file.is_some() {
            "moonraker_ca_file"
        } else {
            "moonraker_insecure_skip_verify"
        };
        return Err(invalid(key, "only applies when moonraker_url is https"));
    }
    Ok(())
}

/// The data directory Moonraker's layout implies: `wobblescope` beside the config root, which
/// Moonraker reports as e.g. `~/printer_data/config`.
///
/// # Errors
/// [`ConfigError::NoParent`] for `/` or an empty path.
pub fn default_data_dir(config_root: &Path) -> Result<PathBuf, ConfigError> {
    config_root
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.join("wobblescope"))
        .ok_or_else(|| ConfigError::NoParent(config_root.to_owned()))
}
