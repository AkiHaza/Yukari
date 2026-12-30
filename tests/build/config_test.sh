#!/usr/bin/env bash
# Use exactly the same bytes for native, installer and WebUI reads. No Android
# commands are run on the host, including when the shell prefers applets to PATH.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
cp "$root/module/"{config.sh,webui.sh,module.prop} "$fixture/"
cpp="$root/module/src/main/cpp"
"${CXX:-g++}" -std=c++20 -Wall -Wextra -Werror -I"$cpp" \
    "$root/tests/build/config_probe.cpp" "$cpp/config.cpp" -o "$fixture/probe"
cd "$fixture"
mode=${1:-bash}
case "$mode" in
    bash) shell=(bash) ;;
    mksh) shell=(mksh) ;;
    android)
        # Keep host build tools on the normal PATH. Only the backend runs
        # with Android-style utilities. Some distro Toybox builds omit tr.
        mkdir applets
        awk_bin=$(command -v original-awk)
        toybox_bin=$(command -v toybox)
        ln -s "$awk_bin" applets/awk
        for applet in wc chmod sed head tail rm cat mv sort grep; do
            ln -s "$toybox_bin" "applets/$applet"
        done
        if toybox tr a b </dev/null 2>/dev/null; then ln -s "$toybox_bin" applets/tr; fi
        shell=(env "PATH=$fixture/applets:$PATH" mksh)
        ;;
    busybox) shell=(busybox sh) ;;
    standalone) shell=(env ASH_STANDALONE=1 busybox sh) ;;
    *) echo 'expected bash, mksh, android, busybox or standalone' >&2; exit 2 ;;
esac
cat > driver.sh <<'SH'
#!/bin/sh
am() { [ "$1" = get-current-user ] && echo 0; }
chown() { return 0; }
chcon() { return "${LABEL_RESULT:-0}"; }
getprop() { case "$1" in ro.build.version.sdk) echo 35 ;; ro.product.cpu.abi) echo arm64-v8a ;; esac; }
logcat() {
    case "$*" in
        '-d -b main -v time -s Yukari:I *:S'|'-d -b main -b events -v time -s Yukari:I am_crash:I *:S') ;;
        *) return 1 ;;
    esac
    cat buffer
    return "${LOG_RESULT:-0}"
}
if [ "$1" = normalize ]; then
    . ./config.sh
    yukari_read_config ./config.json
else
    . ./webui.sh
fi
SH
backend() { "${shell[@]}" ./driver.sh "$@"; }
fail() { echo "config test ($mode): $*" >&2; exit 1; }
reject() {
    local code=0
    "$@" > actual 2> error || code=$?
    [[ $code == 1 && ! -s actual ]] || fail "unexpected result $code from $1 for $(head -c 120 config.json)"
}
check_valid() {
    local expected=$1
    [[ $(./probe) == "$expected" ]] || fail 'native read differs'
    [[ $(backend normalize) == "$expected" ]] || fail 'installer read differs'
    backend info > metadata || fail 'WebUI read failed'
    grep -qx 'config=ready' metadata || fail 'config status'
}
check_invalid() {
    reject ./probe
    reject backend normalize
    reject backend info
    reject backend targets
}
empty='{"enabled":true,"hide_features":true,"hide_resources":true,"targets":[]}'
printf '%s' '{"targets":[]}' > config.json
check_valid "$empty"
grep -qx 'target_list=' metadata || fail 'empty target list'
cat > config.json <<'JSON'
{
    "targets": ["com.example.app", "com.a_2.Example:worker_2"],
    "hide_resources": false,
    "enabled":
        false
}
JSON
check_valid '{"enabled":false,"hide_features":true,"hide_resources":false,"targets":["com.example.app","com.a_2.Example:worker_2"]}'
grep -qx 'enabled=false' metadata || fail 'multiline boolean mismatch'
grep -qx 'target_list=com.example.app,com.a_2.Example:worker_2' metadata || fail 'inconsistent snapshot'
[[ $(backend targets) == $'com.example.app\ncom.a_2.Example:worker_2' ]] || fail 'process list'
touch config.json.invalid
backend info > metadata
grep -qx 'backup=true' metadata || fail 'upgrade backup marker'
for bad in '' '{}' '[]' '{"targets":["com.example.app",' '{"targets":[],' \
    '{"targets":[],}' '{"targets":[],"targets":[]}' '{"targets":[],"enabled":truex}' \
    '{"targets":[],"other":false}' '{"targets":[],"enabled":0}' '{"targets":null}' \
    '{"targets":["com.example","com.example"]}' '{"targets":["a.b",]}' \
    '{"targets":["com..a"]}' '{"targets":["com.example:"]}' '{"targets":["a.b:c:d"]}' \
    '{"targets":["com.\u0061"]}' '{"targets":["com.é"]}' '{"targets":[]} {}' \
    '{"enabled":true,"targets":[],"enabled":false}' $'{"targets":[]}\v' \
    '{"enabled":tr ue,"targets":[]}' '{"enabled":"true","targets":[]}' \
    '{"targets":["a.b""c.d"]}' '{"targets":["a. b"]}' $'{"targets":["a.\nb"]}' \
    '{"targets":[]}"' $'{"targets":[]}\n"'; do
    printf '%s' "$bad" > config.json
    check_invalid
done
printf '{"targets":[]}\000' > config.json
check_invalid
printf '%-65536s' '{"targets":[]}' > config.json
check_valid "$empty"
printf ' ' >> config.json
check_invalid
printf '%s\n' "$empty" > config.json
cp config.json original
reject backend save '{"targets":[]}'
reject backend save '{"enabled":true,"hide_features":false,"hide_resources":true,"targets":["a.b","a.b"]}'
reject backend save "$(printf '%-65536s' "$empty")"
changed=${empty/true/false}
LABEL_RESULT=1 reject backend save "$changed"
cmp original config.json
[[ $(backend save "$changed") == saved ]] || fail 'save result'
check_valid "$changed"
[[ $(stat -c %a config.json) == 644 ]] || fail 'config permissions'
if compgen -G '.config.json.*' >/dev/null; then fail 'temporary config left behind'; fi
: > buffer
[[ -z $(backend status) ]] || fail 'empty status'
record='12-29 19:41:22.310 I/Yukari  ( 8427): active process=com.example.app services=ready cache=ready feature_query=ready feature_enum=ready resources=partial'
printf '%s\n' "${record/8427/101}" "$record" '12-29 19:41:25.123 I/Yukari  ( 8427): other text' > buffer
[[ $(backend status) == "$record" ]] || fail 'latest setup record'
: > buffer
LOG_RESULT=1 reject backend status
printf '%s\n' '{"targets":["com.example.app","org.test.only:worker"]}' > config.json
printf '%s\n' "${record/partial/ready}" "$record" > buffer
cat >> buffer <<'LOG'
12-29 19:42:22.310 I/am_crash( 1500): [0,8427,com.example.app,0,Exception,sensitive message,File,1,0]
12-29 19:42:22.311 I/am_crash( 1500): [0,9212,com.example.app,0,Exception,second,File,1,0]
12-29 19:42:22.312 I/am_crash( 1500): [0,9302,com.example.app:remote,0,Exception,child,File,1,0]
12-29 19:42:22.313 I/am_crash( 1500): [0,9303,org.test.only:worker,0,Exception,child,File,1,0]
12-29 19:42:22.314 I/am_crash( 1500): [0,9111,org.test.only,0,Exception,other,File,1,0]
12-29 19:42:22.315 I/am_crash( 1500): [0,9111,com.example.application,0,Exception,other,File,1,0]
12-29 19:42:22.316 I/am_crash( 1500): [10,9111,com.example.app,0,Exception,crossUser,File,1,0]
LOG
backend diagnostics > summary || fail 'diagnostics failed'
grep -Fqx 'last_ready_setup=12-29 19:41:22.310 com.example.app' summary || { cat summary; fail 'last ready record'; }
grep -Fqx 'last_crash_event=12-29 19:42:22.313 org.test.only:worker' summary || fail 'last crash record'
grep -Fqx 'am_crash[com.example.app]=2' summary || fail 'crash count'
grep -Fqx 'am_crash[com.example.app:remote]=1' summary || fail 'private process count'
[[ $(grep -c '^am_crash' summary) == 3 ]] || fail 'unexpected crash record'
if grep -Eq 'Exception|sensitive|crossUser|application' summary; then fail 'unrelated content in diagnostics'; fi
echo "Shared config and WebUI shell tests passed ($mode)"
