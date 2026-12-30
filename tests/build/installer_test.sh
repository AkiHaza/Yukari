#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
mode=${1:-bash}
case "$mode" in
    bash) installer=(bash) ;;
    busybox) installer=(env ASH_STANDALONE=0 "${BUSYBOX:-busybox}" sh) ;;
    standalone) installer=(env ASH_STANDALONE=1 "${BUSYBOX:-busybox}" sh) ;;
    *)
        echo 'usage: bash tests/build/installer_test.sh [bash|busybox|standalone]' >&2
        exit 2
        ;;
esac

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

fail() {
    printf 'installer test failed (%s, %s): %s\n' "$mode" "${case_name:-setup}" "$*" >&2
    if [[ -f ${log:-} ]]; then cat -- "$log" >&2; fi
    exit 1
}

# The only production path used for filesystem access is rewritten in a copy
# of the installer. Keep the manual-edit path in the UI unchanged.
assignment='OLD_MODULE_DIR="/data/adb/modules/Yukari"'
grep -Fxq -- "$assignment" "$root/module/customize.sh" || fail 'cannot redirect installed module path'
sed 's|^OLD_MODULE_DIR="/data/adb/modules/Yukari"$|OLD_MODULE_DIR="./data/adb/modules/Yukari"|' \
    "$root/module/customize.sh" > "$work/customize.sh"

cat > "$work/runner.sh" <<'EOF'
#!/bin/sh
set -eu

getprop() {
    case "$1" in
        persist.sys.locale)
            [ "$TEST_LOCALE" != unavailable ] || return 1
            printf '%s\n' "$TEST_LOCALE"
            ;;
        ro.product.locale) printf '%s\n' "$TEST_PRODUCT_LOCALE" ;;
    esac
}
getevent() {
    : > "$TEST_INTERACTION"
    exit 97
}
ui_print() { printf '%s\n' "$1"; }
if [ "$TEST_ABORT" = 1 ]; then
    abort() { ui_print "$1"; exit 73; }
fi
set_perm_recursive() {
    [ "$2:$3:$4:$5" = 0:0:0755:0644 ] &&
        find "$1" -type d -exec chmod "$4" {} + &&
        find "$1" -type f -exec chmod "$5" {} +
}
set_perm() {
    [ "$2:$3" = 0:0 ] && chmod "$4" "$1"
}
cp() {
    case "$TEST_FAILURE:$2" in
        backup:*/.config.json.invalid.* | raw:*/.config.json.*)
            printf 'partial copy\n' > "$2"
            return 1
            ;;
    esac
    command cp "$@"
}
mv() {
    [ "$TEST_FAILURE" != replace ] || return 1
    command mv "$@"
}
MODPATH=$TEST_STAGING
# shellcheck disable=SC1091
. "$MODPATH/customize.sh"
EOF

default_config="$root/module/config.json"
old_rel=data/adb/modules/Yukari
stage_rel='data/adb/modules_update/Yukari'
new_case() {
    case_name=$1
    fixture="$work/$case_name with spaces"
    old="$fixture/$old_rel"
    stage="$fixture/$stage_rel"
    log="$fixture/installer.log"
    mkdir -p -- "$old" "$stage"
    cp -- "$default_config" "$root/module/config.sh" "$work/customize.sh" "$stage/"
    touch -- "$stage/"{action,post-fs-data,service,webui}.sh
    locale=en-US
    product_locale=en-US
    failure=
    use_abort=1
}

invoke() (
    cd -- "$fixture"
    TEST_STAGING="$stage" TEST_LOCALE="$locale" TEST_PRODUCT_LOCALE="$product_locale" \
        TEST_FAILURE="$failure" TEST_ABORT="$use_abort" TEST_INTERACTION="$fixture/getevent-called" \
        "${installer[@]}" "$work/runner.sh"
)

success() {
    invoke > "$log" 2>&1 || fail 'installation failed'
    [[ ! -e $fixture/getevent-called && ! -e $stage/action.sh ]] || fail 'obsolete installer behavior'
    local script
    for script in customize post-fs-data service webui; do
        expect_mode 755 "$stage/$script.sh"
    done
    expect_mode 644 "$stage/config.sh"
    expect_mode 644 "$stage/config.json"
}

expect_failure() {
    local expected=${1:-73} status=0
    invoke > "$log" 2>&1 || status=$?
    [[ $status == "$expected" ]] || fail "expected exit $expected, got $status"
    if grep -Eq 'Installation complete|安装完成' "$log"; then fail 'reported success after failure'; fi
    [[ -f $stage/action.sh ]] || fail 'continued installation after failure'
    no_temporary_files
}

expect_message() { grep -Fq -- "$1" "$log" || fail "missing message: $1"; }
expect_mode() {
    [[ $(stat -c %a -- "$2") == "$1" ]] || fail "expected mode $1 for $2"
}
expect_config() {
    printf '%s\n' "$1" > "$fixture/expected.json"
    cmp -s -- "$fixture/expected.json" "$stage/config.json" || fail 'unexpected installed config'
}
no_temporary_files() {
    local leftovers=("$stage"/.config.json.*)
    [[ ! -e ${leftovers[0]} ]] || fail 'left a temporary config file behind'
}
expect_backup() {
    local name=$1 source=$2
    cmp -s -- "$source" "$stage/$name" || fail "unexpected contents for $name"
    expect_mode 600 "$stage/$name"
}

new_case fresh
rmdir -- "$old"
success
cmp -s -- "$default_config" "$stage/config.json" || fail 'changed packaged default'
expect_message 'using the packaged default'
expect_message 'Installation complete'
expect_message '/data/adb/modules/Yukari/config.json'

new_case valid
cat > "$old/config.json" <<'EOF'
{
    "targets": ["com.Zed.app:Worker.1", "com.Zed.app", "com.alpha.app"],
    "hide_features": false,
    "enabled": false,
    "hide_resources": false
}
EOF
cp -- "$old/config.json" "$fixture/original"
success
expect_config '{"enabled":false,"hide_features":false,"hide_resources":false,"targets":["com.Zed.app:Worker.1","com.Zed.app","com.alpha.app"]}'
expect_message 'Previous config preserved'
cmp -s -- "$old/config.json" "$fixture/original" || fail 'modified the old config'

new_case legacy
printf '%s' '{"hide_resources":false,"targets":["com.example.app:worker"]}' > "$old/config.json"
locale='zh-Hant-TW,en-US'
success
expect_config '{"enabled":true,"hide_features":true,"hide_resources":false,"targets":["com.example.app:worker"]}'
expect_message 'Yukari Guard 安装程序'
expect_message '已保留之前的配置'
expect_message '安装完成'

new_case invalid
printf 'broken config\0with no final newline' > "$old/config.json"
cp -- "$old/config.json" "$fixture/malformed"
locale=unavailable
product_locale=zh_CN
success
expect_message '旧配置无效'
expect_message 'config.json.invalid'
cmp -s -- "$default_config" "$stage/config.json" || fail 'invalid config did not use packaged default'
expect_backup config.json.invalid "$fixture/malformed"
cmp -s -- "$old/config.json" "$fixture/malformed" || fail 'modified the malformed config'
[[ ! -e $old/config.json.invalid ]] || fail 'wrote a backup into the old installation'

# Simulate the manager promoting the staged module. Its backup must survive
# the next upgrade, including a collision in the new staging directory.
promoted="$stage"
new_case subsequent-upgrade
cp -- "$promoted/config.json.invalid" "$old/config.json.invalid"
printf 'existing numbered backup\n' > "$old/config.json.invalid.4"
printf 'unrelated staged backup\n' > "$stage/config.json.invalid"
cp -- "$stage/config.json.invalid" "$fixture/staged-original"
printf 'a second broken config\n' > "$old/config.json"
cp -- "$old/config.json" "$fixture/malformed"
ln -s config.json "$old/config.json.invalid.8"
ln -s missing "$old/config.json.invalid.9"
printf 'ignore me\n' > "$old/config.json.invalid.other"
mkdir -- "$old/config.json.invalid.22"
cp -a -- "$old" "$fixture/old-before"
success
expect_backup config.json.invalid "$fixture/staged-original"
expect_backup config.json.invalid.1 "$promoted/config.json.invalid"
expect_backup config.json.invalid.2 "$fixture/malformed"
expect_backup config.json.invalid.4 "$old/config.json.invalid.4"
expect_message 'Old config is invalid and was backed up to: config.json.invalid.2'
expect_message 'Using the default config packaged with the module'
for name in .8 .9 .other .22; do
    [[ ! -e $stage/config.json.invalid$name && ! -L $stage/config.json.invalid$name ]] ||
        fail "copied a non-backup entry: $name"
done
diff -r --no-dereference -- "$fixture/old-before" "$old" || fail 'modified the old installation'

# A user can restore a valid configuration and retain earlier backups across
# another upgrade.
promoted="$stage"
new_case restored
cp -- "$promoted"/config.json.invalid* "$old/"
restored='{"enabled":false,"hide_features":true,"hide_resources":false,"targets":["com.restore.app"]}'
printf '%s\n' "$restored" > "$old/config.json"
success
expect_config "$restored"
for prior in "$old"/config.json.invalid*; do expect_backup "${prior##*/}" "$prior"; done

new_case occupied-backup-paths
printf 'invalid config\n' > "$old/config.json"
printf 'staging symlink target\n' > "$fixture/unchanged"
ln -s "$fixture/unchanged" "$stage/config.json.invalid"
mkdir -- "$stage/config.json.invalid.1"
success
expect_backup config.json.invalid.2 "$old/config.json"
[[ -L $stage/config.json.invalid && -d $stage/config.json.invalid.1 ]] || fail 'replaced an occupied backup path'
[[ $(cat -- "$fixture/unchanged") == 'staging symlink target' ]] || fail 'wrote through a staging symlink'
[[ -z $(ls -A -- "$stage/config.json.invalid.1") ]] || fail 'wrote into a staging directory'

new_case old-read-failure
ln -s missing "$old/config.json"
expect_failure
expect_message 'I/O or runtime error while reading old config'
[[ -L $old/config.json && ! -e $stage/config.json.invalid ]] || fail 'misclassified an I/O error'

new_case default-read-failure
rm -- "$stage/config.json"
use_abort=0
expect_failure 1
expect_message 'Cannot read or process the packaged default config'

new_case backup-write-failure
printf 'invalid JSON\n' > "$old/config.json"
failure=backup
expect_failure
expect_message 'Cannot back up invalid old config'
[[ ! -e $stage/config.json.invalid ]] || fail 'published a partial backup'
cmp -s -- "$default_config" "$stage/config.json" || fail 'changed staged default after a backup failure'

new_case prior-backup-write-failure
printf 'previous backup\n' > "$old/config.json.invalid.7"
failure=backup
expect_failure
expect_message 'Cannot preserve an existing invalid config backup'
[[ ! -e $stage/config.json.invalid.7 ]] || fail 'published a partial prior backup'

new_case config-replace-failure
printf '%s' '{"enabled":false,"targets":[]}' > "$old/config.json"
failure=replace
expect_failure
expect_message 'Cannot write new config'
cmp -s -- "$default_config" "$stage/config.json" || fail 'changed staged default after a write failure'

# Test exactly 65536 normalized bytes, then one byte over with an original
# that still fits. The latter must survive byte for byte, including no LF.
prefix='{"enabled":true,"hide_features":true,"hide_resources":true,"targets":["a.'
name=$(awk -v size="$((65536 - ${#prefix} - 4))" 'BEGIN { for (i=0; i<size; i++) printf "a" }')
new_case normalized-at-limit
printf '{"targets":["a.%s"]}' "$name" > "$old/config.json"
success
expect_config "$prefix$name\"]}"
[[ $(wc -c < "$stage/config.json") -eq 65536 ]] || fail 'incorrect boundary fixture size'

new_case normalized-over-limit
printf '{"targets":["a.%sa"]}' "$name" > "$old/config.json"
success
cmp -s -- "$old/config.json" "$stage/config.json" || fail 'did not retain original JSON at size limit'
expect_message 'Normalized config exceeds 65536 bytes'
no_temporary_files

new_case raw-config-copy-failure
printf '{"targets":["a.%sa"]}' "$name" > "$old/config.json"
cp -- "$old/config.json" "$fixture/original"
failure=raw
expect_failure
expect_message 'Cannot write new config'
cmp -s -- "$default_config" "$stage/config.json" || fail 'replaced default with a partial config'
cmp -s -- "$fixture/original" "$old/config.json" || fail 'modified old config after a copy failure'

printf 'Installer migration tests passed (%s)\n' "$mode"
