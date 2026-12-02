use std::path::{Path, PathBuf};

use tempfile::TempDir;
use wobblescope::config::{default_data_dir, load};

const MIB: u64 = 1024 * 1024;

fn load_text(text: &str) -> Result<wobblescope::config::Settings, String> {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("wobblescope.toml");
    std::fs::write(&path, text).unwrap();
    load(Some(&path)).map_err(|e| e.to_string())
}

fn refused_naming(text: &str, key: &str) {
    let err = load_text(text).expect_err("config must be refused");
    assert!(err.contains(key), "error does not name {key}: {err}");
}

#[test]
fn an_empty_file_gives_the_defaults() {
    let s = load_text("").unwrap();
    assert_eq!(s.storage_dir, None);
    assert_eq!(s.retention_cap_bytes, 2048 * MIB);
    assert_eq!(s.free_space_headroom_bytes, 256 * MIB);
}

#[test]
fn set_keys_are_converted_to_bytes() {
    let s = load_text(
        "storage_dir = \"/var/lib/ws\"\nretention_cap_mib = 512\nfree_space_headroom_mib = 0\n",
    )
    .unwrap();
    assert_eq!(s.storage_dir, Some(PathBuf::from("/var/lib/ws")));
    assert_eq!(s.retention_cap_bytes, 512 * MIB);
    assert_eq!(s.free_space_headroom_bytes, 0);
}

#[test]
fn an_unknown_key_is_refused_by_name() {
    refused_naming("retention_cap_mb = 100\n", "retention_cap_mb");
}

#[test]
fn a_zero_cap_is_refused_by_name() {
    refused_naming("retention_cap_mib = 0\n", "retention_cap_mib");
}

#[test]
fn a_cap_of_the_wrong_type_is_refused_by_name() {
    refused_naming("retention_cap_mib = \"big\"\n", "retention_cap_mib");
    refused_naming("retention_cap_mib = -1\n", "retention_cap_mib");
}

#[test]
fn a_relative_storage_dir_is_refused_by_name() {
    refused_naming("storage_dir = \"data\"\n", "storage_dir");
}

#[test]
fn a_missing_file_is_an_error_naming_the_path_and_no_path_gives_defaults() {
    let err = load(Some(Path::new("/nonexistent/ws.toml"))).unwrap_err();
    assert!(err.to_string().contains("/nonexistent/ws.toml"));
    let s = load(None).unwrap();
    assert_eq!(s.retention_cap_bytes, 2048 * MIB);
}

#[test]
fn the_default_data_dir_is_wobblescope_beside_the_config_root() {
    let want = PathBuf::from("/home/pi/printer_data/wobblescope");
    assert_eq!(
        default_data_dir(Path::new("/home/pi/printer_data/config")).unwrap(),
        want
    );
    assert_eq!(
        default_data_dir(Path::new("/home/pi/printer_data/config/")).unwrap(),
        want
    );
}

#[test]
fn a_config_root_without_a_parent_is_refused() {
    assert!(default_data_dir(Path::new("/")).is_err());
    assert!(default_data_dir(Path::new("")).is_err());
}

#[test]
fn the_moonraker_defaults_are_loopback_and_no_key() {
    let s = load_text("").unwrap();
    assert_eq!(s.moonraker_url.to_string(), "http://127.0.0.1:7125/");
    assert_eq!(s.moonraker_api_key, None);
    assert_eq!(s.moonraker_ws_url(), "ws://127.0.0.1:7125/websocket");
}

#[test]
fn the_url_path_is_moonrakers_route_prefix() {
    for url in [
        "http://printer.local:7125/moonraker/",
        "http://printer.local:7125/moonraker",
    ] {
        let s = load_text(&format!("moonraker_url = \"{url}\"\n")).unwrap();
        assert_eq!(
            s.moonraker_ws_url(),
            "ws://printer.local:7125/moonraker/websocket"
        );
    }
}

#[test]
fn a_url_without_a_port_or_with_an_ipv6_host_derives_its_websocket_url() {
    let s = load_text("moonraker_url = \"http://printer.local\"\n").unwrap();
    assert_eq!(s.moonraker_ws_url(), "ws://printer.local/websocket");
    let s = load_text("moonraker_url = \"http://[::1]:7125\"\n").unwrap();
    assert_eq!(s.moonraker_ws_url(), "ws://[::1]:7125/websocket");
}

#[test]
fn an_https_url_derives_a_wss_websocket_url() {
    let s = load_text("moonraker_url = \"https://printer.local:7130/moonraker\"\n").unwrap();
    assert!(s.moonraker_is_https());
    assert_eq!(
        s.moonraker_ws_url(),
        "wss://printer.local:7130/moonraker/websocket"
    );
    assert_eq!(
        s.moonraker_bridge_url("T"),
        "wss://printer.local:7130/moonraker/klippysocket?token=T"
    );
}

#[test]
fn the_trust_settings_are_read_for_an_https_url() {
    let s = load_text(
        "moonraker_url = \"https://printer.local\"\nmoonraker_ca_file = \"/etc/ws/ca.pem\"\n",
    )
    .unwrap();
    assert_eq!(
        s.moonraker_tls.ca_file,
        Some(PathBuf::from("/etc/ws/ca.pem"))
    );
    assert!(!s.moonraker_tls.insecure_skip_verify);
    let s = load_text(
        "moonraker_url = \"https://printer.local\"\nmoonraker_insecure_skip_verify = true\n",
    )
    .unwrap();
    assert!(s.moonraker_tls.insecure_skip_verify);
    assert_eq!(s.moonraker_tls.ca_file, None);
}

#[test]
fn trust_settings_that_conflict_or_do_not_apply_are_refused_by_name() {
    refused_naming(
        "moonraker_url = \"https://printer.local\"\nmoonraker_ca_file = \"/ca.pem\"\n\
         moonraker_insecure_skip_verify = true\n",
        "moonraker_ca_file",
    );
    refused_naming("moonraker_ca_file = \"/ca.pem\"\n", "moonraker_ca_file");
    refused_naming(
        "moonraker_insecure_skip_verify = true\n",
        "moonraker_insecure_skip_verify",
    );
}

#[test]
fn a_local_http_moonraker_gets_no_startup_warning() {
    for url in [
        "http://127.0.0.1:7125",
        "http://localhost:7125",
        "http://[::1]:7125",
    ] {
        let s = load_text(&format!("moonraker_url = \"{url}\"\n")).unwrap();
        assert!(s.moonraker_warnings().is_empty(), "{url}");
    }
}

#[test]
fn a_remote_moonraker_is_warned_about_and_plain_http_adds_the_cleartext_warning() {
    let s = load_text("moonraker_url = \"http://printer.local:7125\"\n").unwrap();
    let warnings = s.moonraker_warnings();
    assert_eq!(warnings.len(), 2, "{warnings:?}");
    assert!(warnings[0].contains("not on this host"), "{warnings:?}");
    assert!(warnings[1].contains("cleartext"), "{warnings:?}");

    let s = load_text("moonraker_url = \"https://printer.local\"\n").unwrap();
    let warnings = s.moonraker_warnings();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(warnings[0].contains("not on this host"), "{warnings:?}");
}

#[test]
fn skipping_verification_is_always_warned_about() {
    let s = load_text(
        "moonraker_url = \"https://127.0.0.1:7130\"\nmoonraker_insecure_skip_verify = true\n",
    )
    .unwrap();
    let warnings = s.moonraker_warnings();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(
        warnings[0].contains("moonraker_insecure_skip_verify"),
        "{warnings:?}"
    );
}

#[test]
fn urls_that_cannot_work_are_refused_by_name() {
    for url in [
        "ws://printer.local",
        "wss://printer.local",
        "printer.local:7125",
        "http://pi:secret@printer.local",
        "http://printer.local/?a=1",
        "http://printer.local/#x",
    ] {
        refused_naming(&format!("moonraker_url = \"{url}\"\n"), "moonraker_url");
    }
}

#[test]
fn an_empty_api_key_is_refused_by_name() {
    refused_naming("moonraker_api_key = \"\"\n", "moonraker_api_key");
}

#[test]
fn the_api_key_never_appears_in_debug_output_or_errors() {
    let s = load_text("moonraker_api_key = \"s3cret-key\"\n").unwrap();
    assert_eq!(s.moonraker_api_key.as_deref(), Some("s3cret-key"));
    let debug = format!("{s:?}");
    assert!(!debug.contains("s3cret-key"), "{debug}");
    assert!(debug.contains("redacted"), "{debug}");
    let err = load_text(
        "moonraker_api_key = \"s3cret-key\"\nmoonraker_url = \"http://u:p@printer.local\"\n",
    )
    .unwrap_err();
    assert!(!err.contains("s3cret-key"), "{err}");
}

#[test]
fn a_misspelled_moonraker_key_is_refused_by_name() {
    refused_naming("moonraker_uri = \"http://x\"\n", "moonraker_uri");
}

#[test]
fn a_parse_error_names_the_file_and_line_but_never_echoes_the_line() {
    let err = load_text("moonraker_api_key = \"s3cret-key\" trailing\n").unwrap_err();
    assert!(err.contains("wobblescope.toml"), "{err}");
    assert!(err.contains("line 1"), "{err}");
    assert!(!err.contains("s3cret-key"), "{err}");
}

#[test]
fn a_wrongly_typed_api_key_is_refused_by_name() {
    refused_naming("moonraker_api_key = 5\n", "moonraker_api_key");
}

#[test]
fn max_segment_seconds_defaults_to_600_and_zero_is_refused() {
    assert_eq!(load_text("").unwrap().max_segment_seconds, 600);
    assert_eq!(
        load_text("max_segment_seconds = 90\n")
            .unwrap()
            .max_segment_seconds,
        90
    );
    refused_naming("max_segment_seconds = 0\n", "max_segment_seconds");
}

#[test]
fn level_command_is_unset_by_default_and_must_be_one_command_name() {
    assert_eq!(load_text("").unwrap().level_command, None);
    assert_eq!(
        load_text("level_command = \"LEVEL_BED\"\n")
            .unwrap()
            .level_command
            .as_deref(),
        Some("LEVEL_BED")
    );
    for bad in ["", "Z TILT", "QGL; M112", "1QGL", "QGL X=1"] {
        refused_naming(&format!("level_command = \"{bad}\"\n"), "level_command");
    }
}

#[test]
fn the_host_header_check_is_off_unless_the_config_turns_it_on() {
    assert!(!load_text("").unwrap().check_host_header);
    assert!(
        !load_text("check_host_header = false\n")
            .unwrap()
            .check_host_header
    );
    assert!(
        load_text("check_host_header = true\n")
            .unwrap()
            .check_host_header
    );
    refused_naming("check_host_header = \"yes\"\n", "check_host_header");
}

#[test]
fn allowed_hosts_with_the_check_off_is_warned_about_and_otherwise_not() {
    let off = load_text("allowed_hosts = [\"uku.example\"]\n").unwrap();
    let warning = off.host_header_warning().expect("a warning");
    assert!(warning.contains("allowed_hosts") && warning.contains("check_host_header"));
    let on = load_text("allowed_hosts = [\"uku.example\"]\ncheck_host_header = true\n").unwrap();
    assert!(on.host_header_warning().is_none());
    assert!(load_text("").unwrap().host_header_warning().is_none());
}

#[test]
fn the_access_keys_default_to_every_interface_and_empty_lists() {
    let s = load_text("").unwrap();
    assert_eq!(s.listen, "0.0.0.0:7140".parse().unwrap());
    assert!(s.trusted_proxies.is_empty());
    assert!(s.allowed_hosts.is_empty());
}

#[test]
fn the_access_keys_parse_and_host_names_are_lowercased() {
    let s = load_text(
        "listen = \"[::]:8080\"\n\
         trusted_proxies = [\"127.0.0.1\", \"10.0.0.0/8\"]\n\
         allowed_hosts = [\"Printer.Example.COM\"]\n",
    )
    .unwrap();
    assert_eq!(s.listen, "[::]:8080".parse().unwrap());
    let proxies: Vec<String> = s.trusted_proxies.iter().map(ToString::to_string).collect();
    assert_eq!(proxies, ["127.0.0.1", "10.0.0.0/8"]);
    assert_eq!(s.allowed_hosts, ["printer.example.com"]);
}

#[test]
fn a_listen_value_that_is_not_an_address_and_port_is_refused_by_name() {
    for bad in ["printer.local:7140", "0.0.0.0", "0.0.0.0:99999"] {
        refused_naming(&format!("listen = \"{bad}\"\n"), "listen");
    }
}

#[test]
fn a_bad_proxy_is_refused_naming_the_key_and_the_entry() {
    for bad in ["10.0.0.1/8", "proxy.lan"] {
        let err = load_text(&format!("trusted_proxies = [\"{bad}\"]\n")).unwrap_err();
        assert!(
            err.contains("trusted_proxies") && err.contains(bad),
            "{err}"
        );
    }
}

#[test]
fn a_bad_allowed_host_is_refused_naming_the_key_and_the_entry() {
    for bad in ["http://x", "x:7140", ""] {
        let err = load_text(&format!("allowed_hosts = [\"{bad}\"]\n")).unwrap_err();
        assert!(
            err.contains("allowed_hosts") && err.contains(&format!("{bad:?}")),
            "{err}"
        );
    }
}

#[test]
fn a_misspelled_listen_key_is_still_refused_by_name() {
    refused_naming("listen_addr = \"0.0.0.0:7140\"\n", "listen_addr");
}

#[test]
fn the_stream_settings_default_and_can_be_set() {
    let s = load_text("").unwrap();
    assert_eq!(s.stream_idle_updates_per_second, 10.0);
    assert_eq!(s.stream_printing_updates_per_second, 5.0);
    assert_eq!(s.stream_max_updates_per_second, 20.0);
    assert_eq!(s.stream_default_max_hz, 200.0);
    assert_eq!(s.stream_max_hz, 1600.0);
    let s = load_text("stream_printing_updates_per_second = 2\n").unwrap();
    assert_eq!(s.stream_printing_updates_per_second, 2.0);
}

#[test]
fn stream_limits_below_their_defaults_are_refused_by_name() {
    refused_naming(
        "stream_max_updates_per_second = 3\n",
        "stream_max_updates_per_second",
    );
    refused_naming("stream_max_hz = 100\n", "stream_max_hz");
}

#[test]
fn stream_settings_out_of_range_are_refused_by_name() {
    for key in [
        "stream_idle_updates_per_second",
        "stream_printing_updates_per_second",
        "stream_max_updates_per_second",
    ] {
        refused_naming(&format!("{key} = 0.4\n"), key);
    }
    for key in [
        "stream_idle_updates_per_second",
        "stream_printing_updates_per_second",
        "stream_max_updates_per_second",
        "stream_default_max_hz",
        "stream_max_hz",
    ] {
        for value in ["0", "-1", "nan", "inf"] {
            refused_naming(&format!("{key} = {value}\n"), key);
        }
    }
}

#[test]
fn the_documented_defaults_hold() {
    let s = load_text("").unwrap();
    assert_eq!(s.listen.to_string(), "0.0.0.0:7140");
    assert_eq!(s.moonraker_url.to_string(), "http://127.0.0.1:7125/");
    assert_eq!(s.max_segment_seconds, 600);
    assert!(!s.check_host_header);
}

#[test]
fn hook_commands_are_unset_by_default_and_must_be_one_command_name() {
    let s = load_text("").unwrap();
    assert_eq!(s.before_test_command, None);
    assert_eq!(s.after_test_command, None);
    let s = load_text(
        "before_test_command = \"MY_BEFORE_TEST\"\nafter_test_command = \"MY_AFTER_TEST\"\n",
    )
    .unwrap();
    assert_eq!(s.before_test_command.as_deref(), Some("MY_BEFORE_TEST"));
    assert_eq!(s.after_test_command.as_deref(), Some("MY_AFTER_TEST"));
    for key in ["before_test_command", "after_test_command"] {
        for bad in ["", "A B", "X; M112", "1X", "X Y=1"] {
            refused_naming(&format!("{key} = \"{bad}\"\n"), key);
        }
    }
}
