#!/system/bin/sh
# Yukari WebUI backend.
#
# Returns key=value metadata and newline-separated package names to the WebUI.

export LC_ALL=C
MODDIR=${0%/*}
CONFIG="$MODDIR/config.json"
PROP="$MODDIR/module.prop"

say() {
    printf '%s\n' "$1"
}

fail() {
    printf 'error: %s\n' "$1" >&2
    exit 1
}

# shellcheck source=module/config.sh
. "$MODDIR/config.sh" || fail "cannot load configuration reader"

read_config() {
    yukari_read_config "$CONFIG" "$1" || fail "cannot read or validate $CONFIG"
}

prop_of() {
    [ -f "$PROP" ] || return 0
    sed -n "s/^$1=//p" "$PROP" | head -n 1
}

current_user() (
    user=$(am get-current-user 2>/dev/null)
    [ -n "$user" ] || user=0
    say "$user"
)

valid_target() {
    printf '%s\n' "$1" | grep -Eq '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+(:[A-Za-z0-9._]+)?$'
}

case "${1:-info}" in
    info)
        snapshot=$(read_config info) || exit 1
        say "config=ready"
        if [ -f "$MODDIR/disable" ]; then
            say 'module=disabled'
        elif [ "${MODDIR%/*}" = /data/adb/modules_update ]; then
            say 'module=pending'
        else
            say 'module=installed'
        fi
        say "$snapshot"
        backup=false
        for file in "$MODDIR/config.json.invalid" "$MODDIR"/config.json.invalid.[0-9]*; do
            if [ -f "$file" ]; then backup=true; break; fi
        done
        say "backup=$backup"
        say "user=$(current_user)"
        say "version=$(prop_of version)"
        say "code=$(prop_of versionCode)"
        say "author=$(prop_of author)"
        say "path=$CONFIG"
        ;;
    targets)
        read_config targets
        ;;
    status)
        # Only the newest setup report in the current main buffer. The WebUI
        # validates the entire line. A logcat failure differs from no record.
        # shellcheck disable=SC3040  # Android mksh and BusyBox ash support pipefail.
        set -o pipefail
        logcat -d -b main -v time -s 'Yukari:I' '*:S' |
            awk '/: active process=/ { last = $0 } END { if (last != "") print last }' ||
            fail "cannot read Yukari status"
        ;;
    diagnostics)
        # Explicitly requested from the log dialog. Return only selected process
        # names, timestamps and counts. Never return exception messages or stacks.
        selected=$(read_config targets) || exit 1
        say "Yukari $(prop_of version)"
        say "api=$(getprop ro.build.version.sdk) abi=$(getprop ro.product.cpu.abi)"
        [ -n "$selected" ] || { say 'targets=0'; exit 0; }
        # shellcheck disable=SC3040  # Android mksh and BusyBox ash support pipefail.
        set -o pipefail
        user=$(am get-current-user 2>/dev/null) || user=unknown
        case "$user" in ''|*[!0-9]*) user=unknown ;; esac
        # Android's One True Awk rejects literal newlines in -v assignments.
        logcat -d -b main -b events -v time -s 'Yukari:I' 'am_crash:I' '*:S' |
            YUKARI_TARGETS="$selected" awk -v user="$user" '
                BEGIN {
                    n = split(ENVIRON["YUKARI_TARGETS"], list, "\n")
                    for (i = 1; i <= n; i++) selected[list[i]] = 1
                }
                function wanted(name,    pkg) {
                    if (name !~ /^[A-Za-z0-9_.]+(:[A-Za-z0-9_.]+)?$/) return 0
                    pkg = name
                    sub(/:.*/, "", pkg)
                    return (name in selected || pkg in selected)
                }
                { time = $1 " " $2 }
                /^[0-9][0-9]-[0-9][0-9] [0-9:.]+ I\/Yukari *\( *[0-9]+\): active process=/ {
                    sub(/^.*: active process=/, "", $0)
                    if (wanted($1) && $0 ~ / services=ready cache=ready feature_query=(off|ready) feature_enum=(off|ready) resources=(off|ready)$/)
                        ready = time " " $1
                }
                /^[0-9][0-9]-[0-9][0-9] [0-9:.]+ I\/am_crash *\( *[0-9]+\): \[/ {
                    sub(/^[^)]*\): \[/, "", $0)
                    split($0, fields, ",")
                    if (user != "unknown" && fields[1] == user && fields[2] ~ /^[0-9]+$/ && wanted(fields[3])) {
                        crashes[fields[3]]++
                        recent = time " " fields[3]
                    }
                }
                END {
                    print "last_ready_setup=" (ready != "" ? ready : "unknown")
                    print "last_crash_event=" (recent != "" ? recent : "unknown")
                    for (name in crashes) print "am_crash[" name "]=" crashes[name]
                }
            ' || fail "cannot read diagnostic events"
        ;;
    logs)
        # Android mksh: surface logcat failures instead of reporting an empty log.
        # shellcheck disable=SC3040  # Android mksh and BusyBox ash support pipefail.
        set -o pipefail
        logcat -d -v time -s 'Yukari:I' '*:S' | sed '/^---------/d' | tail -n 150 || fail "cannot read Yukari logs"
        ;;
    apps)
        # Third-party packages only: system app IDs are excluded by the hook.
        packages=$(pm list packages -3 --user "$(current_user)") || fail "cannot list installed apps"
        printf '%s\n' "$packages" |
            sed -n 's/^package://p' |
            sort -u
        ;;
    save)
        payload=${2:-}
        # The saved representation includes a final newline.
        [ "${#payload}" -lt 65536 ] || fail "config exceeds 64 KiB"
        printf '%s' "$payload" | yukari_parse_config save || fail "payload does not match the config schema"
        tmp="$MODDIR/.config.json.$$"
        rm -f "$tmp"
        printf '%s\n' "$payload" > "$tmp" || { rm -f "$tmp"; fail "cannot write temporary config"; }
        chmod 0644 "$tmp" || { rm -f "$tmp"; fail "cannot chmod temporary config"; }
        chown 0:0 "$tmp" 2>/dev/null || { rm -f "$tmp"; fail "cannot chown temporary config"; }
        chcon u:object_r:system_file:s0 "$tmp" 2>/dev/null || { rm -f "$tmp"; fail "cannot label temporary config"; }
        mv -f "$tmp" "$CONFIG" || { rm -f "$tmp"; fail "cannot replace $CONFIG"; }
        say "saved"
        ;;
    force-stop)
        user=$(current_user)
        stopped=0
        seen=' '
        if [ "$#" -gt 1 ]; then
            shift
            [ "${1:-}" = -- ] && shift
            targets="$*"
        else
            targets=$(read_config targets) || exit 1
        fi
        for target in $targets; do
            valid_target "$target" || fail "invalid force-stop target"
            package=${target%%:*}
            case "$seen" in *" $package "*) continue ;; esac
            seen="$seen$package "
            if am force-stop --user "$user" "$package" >/dev/null 2>&1; then
                stopped=$((stopped + 1))
            fi
        done
        say "stopped=$stopped"
        ;;
    *)
        fail "unknown command: $1"
        ;;
esac
