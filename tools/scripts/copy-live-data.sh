#!/usr/bin/env bash
# Copies the data folder the server uses into a new artifacts/scratch/live-copies/.work/live-copy-<timestamp>/ folder in
# the repo's main checkout, so it can be measured or inspected without touching the original, and prints that folder's
# path. A .work folder holds what isn't worth keeping, so it can be cleaned up without looking. Run from a git worktree,
# it still copies into the main checkout, so removing the worktree doesn't remove the copy.
# It copies the catalog and the settings files; --thumbnails adds the thumbnails folder, --logs adds last.log and the
# rotated logs, last.log.1 and so on, and --backups adds the backups folder.
# It never changes the data, though SQLite's own files can be left beside the catalog, and takes no destination.
set -euo pipefail

copy_thumbnails=0
copy_logs=0
copy_backups=0
for arg in "$@"; do
    case "$arg" in
        --thumbnails) copy_thumbnails=1 ;;
        --logs) copy_logs=1 ;;
        --backups) copy_backups=1 ;;
        *)
            echo "Unknown argument '$arg'. Usage: $0 [--thumbnails] [--logs] [--backups]" >&2
            echo "The copy always goes to a new artifacts/scratch/live-copies/.work/live-copy-<timestamp>/ folder in the main checkout." >&2
            exit 2
            ;;
    esac
done

if ! command -v sqlite3 >/dev/null; then
    echo "sqlite3 is not installed." >&2
    exit 1
fi

# The server's own lookup: REELROULETTE_DATA_DIR, trimmed, holds the data and its thumbnails/ folder. Otherwise
# .NET's ApplicationData and LocalApplicationData, which follow XDG_CONFIG_HOME and XDG_DATA_HOME when they are absolute.
override="${REELROULETTE_DATA_DIR:-}"
override="${override#"${override%%[![:space:]]*}"}"
override="${override%"${override##*[![:space:]]}"}"
if [[ -n "$override" ]]; then
    source_dir="$(realpath -ms -- "$override")"
    thumbnails_dir="$source_dir/thumbnails"
else
    config_home="${XDG_CONFIG_HOME:-}"
    [[ "$config_home" == /* ]] || config_home="$HOME/.config"
    data_home="${XDG_DATA_HOME:-}"
    [[ "$data_home" == /* ]] || data_home="$HOME/.local/share"
    source_dir="$config_home/ReelRoulette"
    thumbnails_dir="$data_home/ReelRoulette/thumbnails"
fi

if [[ ! -d "$source_dir" ]]; then
    echo "No ReelRoulette data folder at $source_dir." >&2
    exit 1
fi

# The main checkout holds the git dir every worktree shares, the common dir. Two steps, so a git failure stops the
# script here rather than leaving an empty path.
common_git_dir="$(git -C "$(dirname -- "${BASH_SOURCE[0]}")" rev-parse --path-format=absolute --git-common-dir)"
main_checkout="$(dirname -- "$common_git_dir")"
copies_dir="$main_checkout/artifacts/scratch/live-copies/.work"
mkdir -p -- "$copies_dir"
destination="$copies_dir/live-copy-$(date +%Y-%m-%d-%H%M%S)"
if ! mkdir -- "$destination"; then
    echo "Could not create $destination." >&2
    exit 1
fi
# A failed run leaves no partial copy behind.
trap '[[ $? == 0 ]] || rm -rf -- "$destination"' EXIT
echo "Copying $source_dir" >&2

# While the server runs, it keeps the catalog open, so its -wal and -shm files exist. A read-only backup then takes
# SQLite's own locks, creates no file, and copies every committed write. It runs in a read transaction, since one
# without starts over whenever the server writes, and would never finish during a refresh.
# A connection that closes last locks the catalog while it empties the log and removes those files, so a read-only
# backup that fails then is tried again, from whatever state the files are in by then.
# With no server, a read-only open would leave -wal and -shm files behind, so the backup opens the catalog immutable,
# which writes nothing. That reads without locks, so it keeps the copy only if no server opened or changed the catalog
# meanwhile.
catalog="$source_dir/library.db"
# SQLite reads the path in a file: URI with %XX decoded and ending at ? or #.
catalog_uri="${catalog//\%/%25}"
catalog_uri="${catalog_uri//\?/%3F}"
catalog_uri="${catalog_uri//\#/%23}"
catalog_state() {
    if [[ -e "$catalog-wal" && -e "$catalog-shm" ]]; then
        echo open
    elif [[ -s "$catalog-wal" ]]; then
        # A log with writes in it and no -shm: the server is opening or closing the catalog.
        echo changing
    else
        stat -c '%i %s %.9Y' -- "$catalog"
    fi
}

if [[ -f "$catalog" ]]; then
    copied=0
    waiting=0
    backup_error=""
    for _ in $(seq 120); do
        before="$(catalog_state)"
        if [[ "$before" == open ]]; then
            if backup_error="$(sqlite3 -readonly "file:$catalog_uri?mode=ro" "BEGIN; SELECT 1 FROM sqlite_schema LIMIT 1;" ".backup '$destination/library.db'" 2>&1 >/dev/null)"; then
                copied=1
                break
            fi
            rm -f -- "$destination"/library.db*
        elif [[ "$before" != changing ]]; then
            sqlite3 -readonly "file:$catalog_uri?mode=ro&immutable=1" ".backup '$destination/library.db'"
            if [[ "$(catalog_state)" == "$before" ]]; then
                copied=1
                break
            fi
        fi
        if [[ "$waiting" == 0 ]]; then
            echo "Waiting for the server to finish with the catalog." >&2
            waiting=1
        fi
        sleep 0.25
    done
    if [[ "$copied" != 1 ]]; then
        echo "No consistent copy of the catalog could be made. Try again once the server is idle." >&2
        [[ -z "$backup_error" ]] || echo "SQLite's last error: $backup_error" >&2
        exit 1
    fi
    echo "  library.db" >&2
else
    echo "  No library.db to copy." >&2
fi

for settings in "$source_dir"/*.json; do
    [[ -f "$settings" ]] || continue
    cp -p -- "$settings" "$destination/"
    echo "  $(basename -- "$settings")" >&2
done

if [[ "$copy_logs" == 1 ]]; then
    copied_log=0
    for log in "$source_dir"/last.log "$source_dir"/last.log.[0-9]*; do
        [[ -f "$log" ]] || continue
        cp -p -- "$log" "$destination/"
        echo "  $(basename -- "$log")" >&2
        copied_log=1
    done
    [[ "$copied_log" == 1 ]] || echo "  No last.log to copy." >&2
fi

if [[ "$copy_thumbnails" == 1 ]]; then
    if [[ -d "$thumbnails_dir" ]]; then
        # -H copies the folder a symlinked thumbnails/ points to, not a link back to the live folder.
        cp -rpH -- "$thumbnails_dir" "$destination/thumbnails"
        echo "  thumbnails/ from $thumbnails_dir" >&2
    else
        echo "  No thumbnails folder at $thumbnails_dir." >&2
    fi
fi

if [[ "$copy_backups" == 1 ]]; then
    if [[ -d "$source_dir/backups" ]]; then
        # -H as for the thumbnails.
        cp -rpH -- "$source_dir/backups" "$destination/backups"
        echo "  backups/" >&2
    else
        echo "  No backups folder at $source_dir/backups." >&2
    fi
fi

echo "$destination"
