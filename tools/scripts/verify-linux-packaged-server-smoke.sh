#!/usr/bin/env bash
set -euo pipefail

# Headless HTTP smoke for the Velopack Linux server AppImage.
# It always runs the AppImage with --appimage-extract-and-run, which extracts it to a temp dir and runs the payload, so FUSE isn't needed.

usage() {
  echo "Usage: $0 [path/to/ReelRoulette.Server-*.AppImage]" >&2
  echo "  With no argument: builds a local Velopack server AppImage (publish + WebUI stage + vpk pack), then smokes it." >&2
  exit 1
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
VPK_VERSION="${VPK_VERSION:-1.2.161}"

appimage=""
if [[ $# -gt 1 ]]; then
  usage
fi
if [[ $# -eq 1 ]]; then
  appimage="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
fi

build_velopack_server_appimage() {
  if ! command -v dotnet >/dev/null 2>&1; then
    echo "dotnet is required on PATH to build the Velopack server AppImage." >&2
    exit 1
  fi
  if ! command -v pwsh >/dev/null 2>&1; then
    echo "pwsh is required on PATH for WebUI staging." >&2
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "npm is required on PATH for WebUI staging." >&2
    exit 1
  fi

  local version_file bare assembly publish_dir out_dir
  version_file="$(tr -d '\r\n' < "$REPO_ROOT/.version" | xargs)"
  if [[ -z "$version_file" ]]; then
    echo ".version is empty; cannot determine pack version." >&2
    exit 1
  fi
  bare="${version_file#v}"
  assembly="$(printf '%s' "$bare" | sed -E 's/^([0-9]+\.[0-9]+\.[0-9]+).*/\1/').0"

  # A versioned tool path, so the pack always uses VPK_VERSION whatever vpk is installed globally.
  local vpk_dir="$REPO_ROOT/artifacts/velopack-smoke/tools/vpk-$VPK_VERSION"
  if [[ ! -x "$vpk_dir/vpk" ]]; then
    dotnet tool install vpk --version "$VPK_VERSION" --tool-path "$vpk_dir" >/dev/null
  fi

  publish_dir="$(mktemp -d)"
  out_dir="$(mktemp -d)"
  trap 'rm -rf "$publish_dir" "$out_dir"' RETURN

  dotnet publish "$REPO_ROOT/src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj" \
    -c Release -r linux-x64 --self-contained true \
    -f net11.0 \
    -p:PublishSingleFile=false -p:PublishTrimmed=false \
    -p:Version="$bare" -p:AssemblyVersion="$assembly" -p:FileVersion="$assembly" \
    -o "$publish_dir"

  pwsh "$REPO_ROOT/tools/scripts/stage-webui-assets.ps1" -RepoRoot "$REPO_ROOT" -PublishDir "$publish_dir"

  # vpk has no .NET 11 build, so it runs on .NET 11 where .NET 10 isn't installed. Remove once vpk ships one.
  DOTNET_ROLL_FORWARD=Major "$vpk_dir/vpk" pack \
    -o "$out_dir" \
    --channel linux-server-smoke \
    --packId ReelRoulette.Server \
    --packVersion "$bare" \
    --packDir "$publish_dir" \
    --runtime linux-x64 \
    --mainExe ReelRoulette.ServerApp \
    --packTitle "ReelRoulette Server" \
    --icon "$REPO_ROOT/assets/logo/png/icon-256.png"

  shopt -s nullglob
  local built=("$out_dir"/ReelRoulette.Server*.AppImage)
  shopt -u nullglob
  if [[ ${#built[@]} -eq 0 ]]; then
    echo "vpk pack did not produce a ReelRoulette.Server AppImage under $out_dir" >&2
    ls -la "$out_dir" >&2 || true
    exit 1
  fi

  appimage="${built[0]}"
  local dest_dir="$REPO_ROOT/artifacts/velopack-smoke"
  mkdir -p "$dest_dir"
  local dest="$dest_dir/$(basename "$appimage")"
  cp -f "$appimage" "$dest"
  appimage="$dest"
  trap - RETURN
  rm -rf "$publish_dir" "$out_dir"
}

if [[ -z "$appimage" ]]; then
  build_velopack_server_appimage
fi

if [[ ! -f "$appimage" ]]; then
  echo "AppImage not found: $appimage" >&2
  exit 1
fi
if [[ ! -x "$appimage" ]]; then
  chmod +x "$appimage"
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required on PATH." >&2
  exit 1
fi

port="$(python3 -c "import socket; s=socket.socket(); s.bind(('127.0.0.1', 0)); print(s.getsockname()[1]); s.close()")"
listen_url="http://127.0.0.1:${port}"
health_url="${listen_url}/health"
version_url="${listen_url}/api/version"
status_url="${listen_url}/control/status"
webui_url="${listen_url}/"
access_url="${listen_url}/control/access"

work="$(mktemp -d)"
out_log="$work/server.out"
err_log="$work/server.err"

# Verification scripts must not read or write the developer's real data folders.
# REELROULETTE_DATA_DIR moves the server's settings, catalog, backups, logs, and thumbnails.
# XDG_CONFIG_HOME and XDG_DATA_HOME also keep autostart and menu entries out of ~/.config and ~/.local/share.
isolated_data_dir="$work/isolated-data"
isolated_config_home="$work/isolated-config-home"
isolated_data_home="$work/isolated-data-home"
mkdir -p "$isolated_data_dir" "$isolated_config_home" "$isolated_data_home"

real_user_data_snapshot="$work/real-user-data-snapshot.txt"
real_applications_dir="${HOME}/.local/share/applications"
real_icons_root="${HOME}/.local/share/icons"
{
  find "$real_applications_dir" -maxdepth 1 -name 'reelroulette-*.desktop' 2>/dev/null | sort || true
  find "$real_icons_root" -path '*/reelroulette-*' 2>/dev/null | sort || true
} >"$real_user_data_snapshot"

server_pid=""
server_listen_pid=""

get_tcp_listener_pid() {
  local port="$1"
  local line
  while IFS= read -r line; do
    if [[ "$line" =~ :${port}([^0-9]|$|\*) ]]; then
      if [[ "$line" =~ pid=([0-9]+) ]]; then
        echo "${BASH_REMATCH[1]}"
        return 0
      fi
    fi
  done < <(ss -tlnp 2>/dev/null || true)
  return 1
}

stop_process_gracefully() {
  local pid="$1"
  if [[ -z "$pid" ]]; then
    return 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    wait "$pid" 2>/dev/null || true
    return 0
  fi
  kill -TERM "$pid" 2>/dev/null || true
  local i
  for i in $(seq 1 50); do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid" 2>/dev/null || true
      return 0
    fi
    sleep 0.1
  done
  kill -KILL "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}

stop_started_server() {
  if [[ -z "${server_listen_pid}" ]]; then
    server_listen_pid="$(get_tcp_listener_pid "$port" 2>/dev/null || true)"
  fi
  if [[ -n "${server_listen_pid}" ]]; then
    stop_process_gracefully "$server_listen_pid"
  fi
  if [[ -n "${server_pid}" && "${server_pid}" != "${server_listen_pid}" ]]; then
    stop_process_gracefully "$server_pid"
  fi
}

cleanup() {
  stop_started_server
  rm -rf "$work"
}
trap cleanup EXIT

# The AppImage extracts itself into TMPDIR, so cleanup deletes its files with $work even if the AppImage leaves them.
(
  exec env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
    TMPDIR="$work" \
    REELROULETTE_DATA_DIR="$isolated_data_dir" \
    XDG_CONFIG_HOME="$isolated_config_home" \
    XDG_DATA_HOME="$isolated_data_home" \
    "$appimage" --appimage-extract-and-run --CoreServer:ListenUrl="$listen_url"
) >"$out_log" 2>"$err_log" &
server_pid=$!

ready=false
for _ in $(seq 1 120); do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "Server process exited before health check. stdout:" >&2
    cat "$out_log" >&2 || true
    echo "stderr:" >&2
    cat "$err_log" >&2 || true
    exit 1
  fi
  if curl -sfS --max-time 2 "$health_url" >/dev/null; then
    ready=true
    break
  fi
  sleep 0.5
done

if [[ "$ready" != true ]]; then
  echo "Timed out waiting for GET $health_url" >&2
  cat "$out_log" >&2 || true
  cat "$err_log" >&2 || true
  exit 1
fi

server_listen_pid="$(get_tcp_listener_pid "$port" 2>/dev/null || true)"

if ! curl -sfS --max-time 5 "$version_url" >/dev/null; then
  echo "Expected GET $version_url to succeed." >&2
  exit 1
fi

if ! curl -sfS --max-time 5 "$status_url" >/dev/null; then
  echo "Expected GET $status_url to succeed." >&2
  exit 1
fi

# The WebUI's main page, from which admin opens, and the control check admin asks first, which this machine passes.
webui_page="$(curl -sfS --max-time 5 "$webui_url" || true)"
if [[ "$webui_page" != *'<div id="app">'* ]]; then
  echo "Expected GET $webui_url to serve the WebUI's main page." >&2
  exit 1
fi

access_status="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$access_url" || true)"
if [[ "$access_status" != "204" ]]; then
  echo "Expected GET $access_url to answer 204 for this machine, got $access_status." >&2
  exit 1
fi

# A library import's upload larger than Kestrel's default request limit, about 30 MB, gets the answer for a file that
# isn't a library rather than a refusal for its size, since the import route sets its own limit.
import_url="${listen_url}/api/library/import/upload"
large_upload="$work/not-a-library.bin"
import_answer="$work/import-upload.json"
head -c 31457280 /dev/zero >"$large_upload"
import_status="$(curl -sS --max-time 60 -o "$import_answer" -w '%{http_code}' -H 'Content-Type: application/octet-stream' --data-binary "@$large_upload" "$import_url" || true)"
if [[ "$import_status" != "422" ]] || ! grep -q '"not_a_library"' "$import_answer"; then
  echo "Expected POST $import_url with a 30 MB file that isn't a library to answer 422 with not_a_library, got $import_status: $(cat "$import_answer" 2>/dev/null || true)" >&2
  exit 1
fi
rm -f "$large_upload"

for _ in $(seq 1 30); do
  if [[ -f "$isolated_data_home/applications/reelroulette-server.desktop" ]]; then
    break
  fi
  sleep 0.2
done

{
  find "$real_applications_dir" -maxdepth 1 -name 'reelroulette-*.desktop' 2>/dev/null | sort || true
  find "$real_icons_root" -path '*/reelroulette-*' 2>/dev/null | sort || true
} >"$work/real-user-data-after.txt"

if ! diff -q "$real_user_data_snapshot" "$work/real-user-data-after.txt" >/dev/null 2>&1; then
  echo "Smoke run changed real user menu/icon files under ~/.local/share (expected isolated XDG_DATA_HOME)." >&2
  diff -u "$real_user_data_snapshot" "$work/real-user-data-after.txt" >&2 || true
  exit 1
fi

if [[ ! -f "$isolated_data_home/applications/reelroulette-server.desktop" ]]; then
  echo "Expected isolated menu entry at $isolated_data_home/applications/reelroulette-server.desktop" >&2
  exit 1
fi

# Registration installs the icons before writing the .desktop entry, so they are in place once the entry exists.
isolated_hicolor="$isolated_data_home/icons/hicolor"
for expected in 256x256/apps/reelroulette-server.png scalable/apps/reelroulette-server.svg; do
  if [[ ! -f "$isolated_hicolor/$expected" ]]; then
    echo "Expected isolated menu icon at $isolated_hicolor/$expected" >&2
    exit 1
  fi
done

if [[ -e "$isolated_hicolor/512x512/apps/reelroulette-server.png" ]]; then
  echo "Unexpected 512 px menu icon at $isolated_hicolor/512x512/apps/reelroulette-server.png" >&2
  exit 1
fi

for expected in last.log library.db core-settings.json; do
  if [[ ! -f "$isolated_data_dir/$expected" ]]; then
    echo "Expected server data file '$expected' under REELROULETTE_DATA_DIR ($isolated_data_dir)." >&2
    exit 1
  fi
done

stray_config="$(find "$isolated_config_home" -name 'ReelRoulette' -print -quit 2>/dev/null || true)"
if [[ -n "$stray_config" ]]; then
  echo "Server wrote $stray_config under XDG_CONFIG_HOME instead of REELROULETTE_DATA_DIR." >&2
  exit 1
fi

echo "Packaged server smoke OK ($appimage @ $listen_url)."
