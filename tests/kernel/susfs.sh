#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail

if (( $# > 2 )); then
    echo 'Usage: bash tests/kernel/susfs.sh [selinuxfs.c [patched-KSU-source]]' >&2
    exit 2
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
apply=$root/patches/selinux/apply-susfs.sh
input=${1:-$root/tests/kernel/selinuxfs_susfs_fixture.c}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
kernel="$tmp/worktree/kernel source"
config=$kernel/drivers/kernelsu/Kconfig
selinux=$kernel/security/selinux
source_file=$selinux/selinuxfs.c
header=$selinux/yukari_susfs_lineage.h
mkdir -p "$selinux" "${config%/*}"
cp -- "$input" "$source_file"
if [[ -n ${2:-} ]]; then
    cp -- "$2/Kconfig" "$config"
else
    printf 'config KSU_YUKARI_LINEAGE\n\tbool\n' > "$config"
fi
cp -R -- "$kernel" "$tmp/original"

expect_status() {
    local expected=$1 actual
    shift
    actual=$(bash "$apply" "$@" "$kernel")
    if [[ $actual != "Yukari SUSFS: $expected." ]]; then
        echo "Expected '$expected', got '$actual'" >&2
        exit 1
    fi
}

expect_refusal() {
    local before
    before=$(mktemp -d "$tmp/before.XXXXXX")
    cp -R -- "$kernel" "$before/tree"
    if bash "$apply" "$@" "$kernel" > "$tmp/log" 2>&1; then
        cat "$tmp/log" >&2
        echo "Unexpected SUSFS success: $*" >&2
        exit 1
    fi
    diff -ru "$before/tree" "$kernel"
}

# An unpacked kernel, then the same source inside an unrelated Git worktree.
# Git can otherwise report a successful reverse check after skipping all paths.
expect_status 'ready to apply' --check
diff -ru "$tmp/original" "$kernel"
expect_status applied
test -s "$header"
expect_status reverted --revert
diff -ru "$tmp/original" "$kernel"

git init -q "$tmp/worktree"
expect_status 'ready to apply' --check
diff -ru "$tmp/original" "$kernel"
expect_status applied
[[ $(grep -Fc 'yukari_susfs_lineage_context_hidden(current_uid().val, buf, size)' "$source_file") == 1 ]]
test -s "$header"
cp -R -- "$kernel" "$tmp/patched"
expect_status 'already applied' --check
expect_status 'already applied'
diff -ru "$tmp/patched" "$kernel"

# Compile what git actually installed. Run the same UID and type vectors as
# the KSU parser, plus tests specific to bounded SELinux context buffers.
for enabled in n y; do
    flags=(-DTEST_SUSFS=1)
    if [[ $enabled == y ]]; then flags+=(-DCONFIG_KSU_YUKARI_LINEAGE=1); fi
    for test in lineage_types_test susfs_lineage_test; do
        "${CC:-cc}" -std=c11 -O2 -Wall -Wextra -Werror "${flags[@]}" \
            -I"$root/tests/kernel/stubs" -I"$selinux" \
            "$root/tests/kernel/$test.c" -o "$tmp/$test"
        "$tmp/$test"
    done
done

printf '\n/* local changes */\n' >> "$header"
expect_refusal --revert
cp -- "$tmp/patched/security/selinux/yukari_susfs_lineage.h" "$header"
cp -- "$input" "$source_file"
expect_refusal --check
expect_refusal
expect_refusal --revert
cp -- "$tmp/patched/security/selinux/selinuxfs.c" "$source_file"

# Allow recovery even if the user removed the KSU patch first.
: > "$config"
expect_status reverted --revert
expect_status 'already unpatched' --revert
expect_refusal --check
expect_refusal
cp -- "$tmp/original/drivers/kernelsu/Kconfig" "$config"
diff -ru "$tmp/original" "$kernel"

sed -i 's/ksu_selinux_hide_running/unsupported_gate/g' "$source_file"
expect_refusal
cp -- "$input" "$source_file"
sed -i 's/static ssize_t susfs_sel_write_context/static ssize_t changed_context_handler/' "$source_file"
expect_refusal
cp -- "$input" "$source_file"
sed -i 's/GFP_KERNEL);/GFP_CHANGED);/' "$source_file"
expect_refusal --check
expect_refusal
printf 'static ssize_t sel_write_context(void) { return 0; }\n' > "$source_file"
expect_refusal
echo "SUSFS SELinux adapter tests passed: $input"
