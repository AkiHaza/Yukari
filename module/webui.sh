#!/system/bin/sh
# Yukari WebUI backend.
#
# Returns key=value metadata and newline-separated package names to the WebUI.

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

bool_of() {
    # Prints false only for an explicit `"key": false`, matching the loader.
    if [ -f "$CONFIG" ] && grep -q "\"$1\"[[:space:]]*:[[:space:]]*false" "$CONFIG" 2>/dev/null; then
        say false
    else
        say true
    fi
}

prop_of() {
    [ -f "$PROP" ] || return 0
    sed -n "s/^$1=//p" "$PROP" | head -n 1
}

list_targets() {
    [ -f "$CONFIG" ] && [ -r "$CONFIG" ] || fail "cannot read $CONFIG"
    # Works for both pretty-printed and single-line configs: flatten, take the
    # targets array, then emit one quoted entry per line.
    tr '\n' ' ' < "$CONFIG" |
        sed -n 's/.*"targets"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' |
        tr ',' '\n' |
        sed -n 's/^[[:space:]]*"\([^"]*\)".*/\1/p'
}

current_user() {
    local user
    user=$(am get-current-user 2>/dev/null)
    [ -n "$user" ] || user=0
    say "$user"
}

valid_target() {
    printf '%s\n' "$1" | grep -Eq '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+(:[A-Za-z0-9._]+)?$'
}

validate_save_payload() {
    awk '
        function skip_ws(    c) {
            while (pos <= len) {
                c = substr(json, pos, 1)
                if (c != " " && c != "\t" && c != "\r" && c != "\n") break
                pos++
            }
        }
        function reject() { exit 1 }
        function expect(ch) {
            skip_ws()
            if (substr(json, pos, 1) != ch) reject()
            pos++
        }
        function parse_key(    start, value, c) {
            skip_ws()
            if (substr(json, pos, 1) != "\"") reject()
            pos++
            start = pos
            while (pos <= len) {
                c = substr(json, pos, 1)
                if (c == "\"") {
                    value = substr(json, start, pos - start)
                    pos++
                    return value
                }
                if (c == "\\" || c == "\r" || c == "\n") reject()
                pos++
            }
            reject()
        }
        function parse_bool() {
            skip_ws()
            if (substr(json, pos, 4) == "true") { pos += 4; return }
            if (substr(json, pos, 5) == "false") { pos += 5; return }
            reject()
        }
        function parse_target(    start, value, c) {
            skip_ws()
            if (substr(json, pos, 1) != "\"") reject()
            pos++
            start = pos
            while (pos <= len) {
                c = substr(json, pos, 1)
                if (c == "\"") {
                    value = substr(json, start, pos - start)
                    pos++
                    if (value !~ target_re || target_seen[value]++) reject()
                    return
                }
                if (c == "\\" || c == "\r" || c == "\n") reject()
                pos++
            }
            reject()
        }
        function parse_targets() {
            expect("[")
            skip_ws()
            if (substr(json, pos, 1) == "]") { pos++; return }
            while (1) {
                parse_target()
                skip_ws()
                if (substr(json, pos, 1) == "]") { pos++; return }
                if (substr(json, pos, 1) != ",") reject()
                pos++
            }
        }
        {
            json = json $0 "\n"
        }
        END {
            len = length(json)
            pos = 1
            target_re = "^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+(:[A-Za-z0-9._]+)?$"
            expect("{")
            skip_ws()
            if (substr(json, pos, 1) == "}") reject()
            while (1) {
                key = parse_key()
                if (key != "enabled" && key != "hide_features" && key != "hide_resources" && key != "targets") reject()
                if (seen[key]++) reject()
                expect(":")
                if (key == "targets") parse_targets()
                else parse_bool()
                skip_ws()
                if (substr(json, pos, 1) == "}") { pos++; break }
                if (substr(json, pos, 1) != ",") reject()
                pos++
            }
            if (!seen["enabled"] || !seen["hide_features"] || !seen["hide_resources"] || !seen["targets"]) reject()
            skip_ws()
            if (pos <= len) reject()
        }
    '
}

case "${1:-info}" in
    info)
        [ -f "$CONFIG" ] && [ -r "$CONFIG" ] || fail "cannot read $CONFIG"
        say "config=ready"
        if [ -f "$MODDIR/disable" ]; then
            say 'module=disabled'
        elif [ "${MODDIR%/*}" = /data/adb/modules_update ]; then
            say 'module=pending'
        else
            say 'module=installed'
        fi
        say "enabled=$(bool_of enabled)"
        say "hide_features=$(bool_of hide_features)"
        say "hide_resources=$(bool_of hide_resources)"
        say "targets=$(list_targets | grep -c .)"
        say "user=$(current_user)"
        say "version=$(prop_of version)"
        say "code=$(prop_of versionCode)"
        say "author=$(prop_of author)"
        say "path=$CONFIG"
        ;;
    targets)
        list_targets
        ;;
    logs)
        # Android mksh: surface logcat failures instead of reporting an empty log.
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
        case "$payload" in
            \{*) ;;
            *) fail "payload must be a JSON object" ;;
        esac
        case "$payload" in
            *"'"*) fail "payload must not contain single quotes" ;;
        esac
        printf '%s' "$payload" | grep -q '"targets"' || fail "payload requires a targets array"
        printf '%s' "$payload" | validate_save_payload || fail "payload does not match the config schema"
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
            targets=$(list_targets)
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
