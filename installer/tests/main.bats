setup() {
  TEST_ROOT="$(mktemp -d "${BATS_TMPDIR:-/tmp}/wobblescope-main.XXXXXX")"
  export TEST_ROOT
  export HOME="$TEST_ROOT/home"
  mkdir -p "$HOME" "$TEST_ROOT/fixture"
  : >"$TEST_ROOT/calls.log"
  export WOBBLESCOPE_RELEASE_API="https://api.test/releases/latest"
  export WOBBLESCOPE_DOWNLOAD_BASE="https://dl.test/releases/download"
  MOONRAKER_CONF="$TEST_ROOT/moonraker.conf"
  export MOONRAKER_CONF

  printf 'binary-v1' >"$TEST_ROOT/fixture/wobblescope-armv7"
  write_sums "$(digest_of "$TEST_ROOT/fixture/wobblescope-armv7")"
  printf '[server]\nhost: 0.0.0.0\n' >"$MOONRAKER_CONF"

  # shellcheck source=../kpi.sh
  source "$BATS_TEST_DIRNAME/../kpi.sh"
  source "$BATS_TEST_DIRNAME/../installer.sh"

  discover_klipper_env() { MOONRAKER_CONFIG="$MOONRAKER_CONF"; }
  check_no_active_print() {
    echo print_check >>"$TEST_ROOT/calls.log"
    local n
    n="$(grep -c '^print_check$' "$TEST_ROOT/calls.log")"
    [ "$n" != "$(cat "$TEST_ROOT/print_fail_at" 2>/dev/null)" ]
  }
  require_not_root() { :; }
  service_restart_if() { echo "restart:$1" >>"$TEST_ROOT/calls.log"; }
  uname() { echo armv7l; }
  log() { printf '%s\n' "$1" >&2; }
  curl() {
    local out="" url=""
    while [ $# -gt 0 ]; do
      case "$1" in
        -o) out="$2"; shift ;;
        -*) ;;
        *) url="$1" ;;
      esac
      shift
    done
    case "$url" in
      "$WOBBLESCOPE_RELEASE_API") echo release_api >>"$TEST_ROOT/calls.log"; echo '{"tag_name": "v1.2.3"}' ;;
      "$WOBBLESCOPE_DOWNLOAD_BASE/v1.2.3/SHA256SUMS") echo download >>"$TEST_ROOT/calls.log"; cp "$TEST_ROOT/fixture/SHA256SUMS" "$out" ;;
      "$WOBBLESCOPE_DOWNLOAD_BASE/v1.2.3/wobblescope-armv7") echo download >>"$TEST_ROOT/calls.log"; cp "$TEST_ROOT/fixture/wobblescope-armv7" "$out" ;;
      */server/info) return 22 ;;
      *) echo "unexpected:$url" >>"$TEST_ROOT/calls.log"; return 22 ;;
    esac
  }
  sudo() {
    echo "sudo:$*" >>"$TEST_ROOT/calls.log"
    [ ! -e "$TEST_ROOT/sudo_fail" ]
  }
  wrap verify wobblescope_verify_checksum
  wrap install wobblescope_install_files
  wrap block config_block_ensure
}
teardown() { rm -rf "$TEST_ROOT"; }

digest_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

write_sums() { printf '%s  wobblescope-armv7\n' "$1" >"$TEST_ROOT/fixture/SHA256SUMS"; }

wrap() {
  local label="$1" fn="$2"
  eval "_orig_$(declare -f "$fn")"
  eval "$fn() { echo $label >>\"\$TEST_ROOT/calls.log\"; _orig_$fn \"\$@\"; }"
}

calls() { tr '\n' ' ' <"$TEST_ROOT/calls.log" | sed 's/ $//'; }

@test "main_runs_the_steps_in_spec_order" {
  run wobblescope_main
  [ "$status" -eq 0 ]
  [ "$(sed 's/^sudo:.*/sudo/' "$TEST_ROOT/calls.log" | tr '\n' ' ')" = \
    "print_check release_api download download verify install print_check sudo block print_check restart:moonraker " ]
  grep -qx "sudo:$HOME/wobblescope/wobblescope setup" "$TEST_ROOT/calls.log"
  [ -x "$HOME/wobblescope/wobblescope-armv7" ]
  [ "$(readlink "$HOME/wobblescope/wobblescope")" = "wobblescope-armv7" ]
  grep -q '"version": "v1.2.3"' "$HOME/wobblescope/release_info.json"
}

@test "an_active_print_aborts_before_any_download" {
  echo 1 >"$TEST_ROOT/print_fail_at"
  run wobblescope_main
  [ "$status" -ne 0 ]
  [ "$(calls)" = "print_check" ]
  [ ! -e "$HOME/wobblescope" ]
}

@test "a_print_that_starts_before_sudo_setup_aborts_before_setup_runs" {
  echo 2 >"$TEST_ROOT/print_fail_at"
  run wobblescope_main
  [ "$status" -ne 0 ]
  ! grep -q '^sudo:' "$TEST_ROOT/calls.log"
  ! grep -q '^block$' "$TEST_ROOT/calls.log"
  ! grep -q '^restart:' "$TEST_ROOT/calls.log"
}

@test "a_print_that_starts_before_the_moonraker_restart_aborts_before_the_restart" {
  echo 3 >"$TEST_ROOT/print_fail_at"
  run wobblescope_main
  [ "$status" -ne 0 ]
  grep -q '^block$' "$TEST_ROOT/calls.log"
  ! grep -q '^restart:' "$TEST_ROOT/calls.log"
}

@test "an_indeterminate_print_state_aborts_like_a_print" {
  check_no_active_print() { echo print_check >>"$TEST_ROOT/calls.log"; return 1; }
  run wobblescope_main
  [ "$status" -ne 0 ]
  [ "$(calls)" = "print_check" ]
}

@test "a_klippy_that_is_not_ready_does_not_block_the_install" {
  check_no_active_print() { echo print_check >>"$TEST_ROOT/calls.log"; return 2; }
  run wobblescope_main
  [ "$status" -eq 0 ]
  [[ "$output" == *"nothing is printing"* ]]
  grep -q '^install$' "$TEST_ROOT/calls.log"
}

@test "a_checksum_failure_leaves_the_install_dir_untouched" {
  mkdir -p "$HOME/wobblescope"
  printf 'old' >"$HOME/wobblescope/wobblescope-armv7"
  write_sums "$(printf '0%.0s' {1..64})"
  run wobblescope_main
  [ "$status" -ne 0 ]
  [ "$(cat "$HOME/wobblescope/wobblescope-armv7")" = "old" ]
  [ ! -e "$HOME/wobblescope/release_info.json" ]
  ! grep -q '^install$' "$TEST_ROOT/calls.log"
  ! grep -q '^sudo:' "$TEST_ROOT/calls.log"
}

@test "a_failed_setup_leaves_files_in_place_and_prints_the_retry_command" {
  touch "$TEST_ROOT/sudo_fail"
  run wobblescope_main
  [ "$status" -ne 0 ]
  [ -x "$HOME/wobblescope/wobblescope-armv7" ]
  [ -f "$HOME/wobblescope/release_info.json" ]
  [[ "$output" == *"sudo $HOME/wobblescope/wobblescope setup"* ]]
  ! grep -q '^block$' "$TEST_ROOT/calls.log"
  ! grep -q '^restart:' "$TEST_ROOT/calls.log"
}

@test "an_unmanaged_update_manager_wobblescope_section_is_refused_before_anything_is_touched" {
  printf '[update_manager wobblescope]\ntype: web\n' >>"$MOONRAKER_CONF"
  cp "$MOONRAKER_CONF" "$TEST_ROOT/conf.before"
  run wobblescope_main
  [ "$status" -ne 0 ]
  [[ "$output" == *"update_manager wobblescope"* ]]
  [[ "$output" == *"$MOONRAKER_CONF"* ]]
  cmp -s "$MOONRAKER_CONF" "$TEST_ROOT/conf.before"
  ! grep -q -e '^sudo:' -e '^install$' -e '^download$' -e '^restart:' "$TEST_ROOT/calls.log"
  [ ! -e "$HOME/wobblescope" ]
}

@test "a_managed_block_from_a_previous_run_is_refreshed_not_refused" {
  wobblescope_main
  sed -i.bak 's/channel: stable/channel: beta/' "$MOONRAKER_CONF" && rm -f "$MOONRAKER_CONF.bak"
  run wobblescope_main
  [ "$status" -eq 0 ]
  grep -q 'channel: stable' "$MOONRAKER_CONF"
  ! grep -q 'channel: beta' "$MOONRAKER_CONF"
  [ "$(grep -c '^\[update_manager wobblescope\]' "$MOONRAKER_CONF")" -eq 1 ]
}

@test "a_rerun_installs_the_new_binary_and_keeps_one_update_manager_block" {
  wobblescope_main
  printf 'binary-v2' >"$TEST_ROOT/fixture/wobblescope-armv7"
  write_sums "$(digest_of "$TEST_ROOT/fixture/wobblescope-armv7")"
  run wobblescope_main
  [ "$status" -eq 0 ]
  [ "$(cat "$HOME/wobblescope/wobblescope-armv7")" = "binary-v2" ]
  [ "$(grep -c '^\[update_manager wobblescope\]' "$MOONRAKER_CONF")" -eq 1 ]
}

@test "running_as_root_is_refused" {
  require_not_root() { echo "must not be root" >&2; exit 1; }
  run wobblescope_main
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
}

@test "an_unsupported_architecture_fails_before_any_download" {
  uname() { echo armv6l; }
  run wobblescope_main
  [ "$status" -ne 0 ]
  ! grep -q -e '^release_api$' -e '^download$' "$TEST_ROOT/calls.log"
}

@test "the_moonraker_block_has_the_spec_fields" {
  run wobblescope_main
  [ "$status" -eq 0 ]
  local section
  section="$(awk '/^\[update_manager wobblescope\]/{f=1;next} /^\[|^# ---/{f=0} f' "$MOONRAKER_CONF")"
  [ "$section" = "type: executable
channel: stable
repo: mjonuschat/wobblescope
path: ~/wobblescope
managed_services: wobblescope" ]
  grep -q '^host: 0.0.0.0$' "$MOONRAKER_CONF"
}

@test "an_unknown_argument_is_refused_before_anything_is_touched" {
  run wobblescope_main --bogus
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
}

@test "help_exits_zero_without_touching_anything" {
  run wobblescope_main --help
  [ "$status" -eq 0 ]
  [ -z "$(calls)" ]
}

@test "custom_moonraker_host_is_passed_to_setup" {
  export MOONRAKER_HOST="http://127.0.0.1:7126"
  run wobblescope_main --no-nginx
  [ "$status" -eq 0 ]
  grep -qx "sudo:$HOME/wobblescope/wobblescope setup --no-nginx --moonraker http://127.0.0.1:7126" "$TEST_ROOT/calls.log"
}

@test "custom_moonraker_host_is_included_in_retry_command" {
  export MOONRAKER_HOST="http://127.0.0.1:7126"
  touch "$TEST_ROOT/sudo_fail"
  run wobblescope_main
  [ "$status" -ne 0 ]
  [[ "$output" == *"setup --moonraker http://127.0.0.1:7126"* ]]
}

@test "no_nginx_is_passed_through_to_setup" {
  run wobblescope_main --no-nginx
  [ "$status" -eq 0 ]
  grep -qx "sudo:$HOME/wobblescope/wobblescope setup --no-nginx" "$TEST_ROOT/calls.log"
}

@test "setup_gets_no_extra_arguments_without_the_flag" {
  run wobblescope_main
  [ "$status" -eq 0 ]
  grep -qx "sudo:$HOME/wobblescope/wobblescope setup" "$TEST_ROOT/calls.log"
}

@test "the_retry_command_after_a_failed_setup_keeps_no_nginx" {
  touch "$TEST_ROOT/sudo_fail"
  run wobblescope_main --no-nginx
  [ "$status" -ne 0 ]
  [[ "$output" == *"sudo $HOME/wobblescope/wobblescope setup --no-nginx"* ]]
}

@test "usage_lists_no_nginx" {
  run wobblescope_main --help
  [[ "$output" == *"--no-nginx"* ]]
}

@test "an_unknown_argument_after_no_nginx_is_still_refused" {
  run wobblescope_main --no-nginx --bogus
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
}

@test "a_401_from_moonraker_gets_an_authentication_hint" {
  check_no_active_print() { return 1; }
  curl() { echo "curl: (22) The requested URL returned error: 401"; return 22; }
  run wobblescope_main
  [ "$status" -ne 0 ]
  [[ "$output" == *"requires authentication"* ]]
  [[ "$output" == *"MOONRAKER_API_KEY"* ]]
}

@test "skipping_the_print_check_lets_the_install_continue" {
  export WOBBLESCOPE_SKIP_PRINT_CHECK=1
  check_no_active_print() { return 1; }
  run wobblescope_main
  [ "$status" -eq 0 ]
}

@test "the_api_key_is_sent_as_a_header_on_stdin_not_in_argv" {
  export MOONRAKER_API_KEY=sekrit
  curl() { echo "args:$*" >"$TEST_ROOT/args"; cat >"$TEST_ROOT/stdin"; }
  run moonraker_query /server/info
  [ "$status" -eq 0 ]
  ! grep -q sekrit "$TEST_ROOT/args"
  grep -q 'X-Api-Key: sekrit' "$TEST_ROOT/stdin"
}

@test "the_api_key_reaches_setup_on_stdin_not_in_argv" {
  export MOONRAKER_API_KEY=sekrit
  sudo() { echo "sudo:$*" >>"$TEST_ROOT/calls.log"; cat >"$TEST_ROOT/setup_stdin"; }
  run wobblescope_main
  [ "$status" -eq 0 ]
  grep -qx "sudo:$HOME/wobblescope/wobblescope setup --api-key -" "$TEST_ROOT/calls.log"
  ! grep -q sekrit "$TEST_ROOT/calls.log"
  [ "$(cat "$TEST_ROOT/setup_stdin")" = "sekrit" ]
}
