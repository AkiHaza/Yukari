#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail

if (( $# > 2 )); then
    echo 'Usage: bash tests/kernel/run.sh [KSU-repository [selinuxfs.c]]' >&2
    exit 2
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
apply=$root/patches/selinux/apply.sh
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
repo="$tmp/KSU source"
src=$repo/kernel
mkdir -p "$src/feature" "$tmp/android/common/drivers"
ln -s "$src" "$tmp/android/common/drivers/kernelsu"

# A small dual-parser fixture keeps normal host tests offline. CI also passes
# real checkouts. Work on copies so local changes in a checkout are safe.
if (( $# == 0 )); then
    cat > "$src/Kconfig" <<'KCONFIG'
config KSU
    tristate "KernelSU"

config KSU_X86_PATCH_SYSCALL_DISPATCHER
    bool "x86"
KCONFIG
    cat > "$src/Kbuild" <<'KBUILD'
obj-$(CONFIG_KSU) += kernelsu.o

ccflags-y += -I$(srctree)/security/selinux -I$(srctree)/security/selinux/include
KBUILD
    cat > "$src/feature/selinux_hide.c" <<'PARSER'
#include "selinux_hide.h"
#include "infra/symbol_resolver.h"

static int string_to_context_struct(void)
{
    typdatum = symtab_search(&pol->p_types, scontextp);
    if (!typdatum || typdatum->attribute) {
        live_valid = false;
    }
}
static int backup_string_to_context_struct(void)
{
    typdatum = symtab_search(&pol->p_types, scontextp);
    if (!typdatum || typdatum->attribute)
        goto out;
}
PARSER
else
    cp -R -- "$1/kernel/feature" "$1/kernel/Kconfig" "$1/kernel/Kbuild" "$src/"
    if [[ -f $1/kernel/tools/susfs_compat.mk ]]; then
        mkdir "$src/tools"
        cp -- "$1/kernel/tools/susfs_compat.mk" "$src/tools/"
    fi
fi
parser=$src/feature/selinux_hide.c
if [[ ! -f $parser ]]; then parser=$src/feature/selinux_hide/selinux_hide_auto.c; fi
count=$(grep -Fc 'typdatum = symtab_search(&pol->p_types, scontextp);' "$parser")
cp -R -- "$src" "$tmp/original"

expect_failure() {
    if bash "$apply" "$@" > "$tmp/log" 2>&1; then
        cat "$tmp/log" >&2
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}

# An unpacked source archive has no .git directory.
bash "$apply" "$repo"
test -s "$src/feature/yukari_lineage.h"
bash "$apply" --revert "$repo"
diff -ru "$tmp/original" "$src"

git init -q "$repo"
bash "$apply" --check "$tmp/android"
diff -ru "$tmp/original" "$src"
bash "$apply" "$repo"
grep -qx 'config KSU_YUKARI_LINEAGE' "$src/Kconfig"
grep -Fq 'ccflags-$(CONFIG_KSU_YUKARI_LINEAGE)' "$src/Kbuild"
[[ $(grep -c 'yukari_lineage_type(' "$parser") == "$count" ]]
cp -R -- "$src" "$tmp/patched"
bash "$apply" "$src"
bash "$apply" --check "$repo"
diff -ru "$tmp/patched" "$src"

for enabled in n y; do
    flags=()
    if [[ $enabled == y ]]; then flags+=(-DCONFIG_KSU_YUKARI_LINEAGE=1); fi
    "${CC:-cc}" -std=c11 -O2 -Wall -Wextra -Werror "${flags[@]}" \
        -I"$root/tests/kernel/stubs" -I"$src/feature" \
        "$root/tests/kernel/lineage_types_test.c" -o "$tmp/types"
    "$tmp/types"
done

# Exercise the adapter against the patched Kconfig, without modifying upstream.
bash "$root/tests/kernel/susfs.sh" "${2:-}" "$src"

# Refuse to delete a locally edited header during reversal.
printf '\n/* local edit */\n' >> "$src/feature/yukari_lineage.h"
expect_failure --revert "$src"
grep -Fq 'local edit' "$src/feature/yukari_lineage.h"
cp "$tmp/patched/feature/yukari_lineage.h" "$src/feature/"
bash "$apply" --revert "$tmp/android/common"
bash "$apply" --revert "$src"
diff -ru "$tmp/original" "$src"

# A partially applied series must be reported, never silently completed.
git -C "$repo" apply "$root/patches/selinux/0001-lineage-types.patch"
expect_failure "$repo"
expect_failure --revert "$repo"
git -C "$repo" apply --reverse "$root/patches/selinux/0001-lineage-types.patch"
diff -ru "$tmp/original" "$src"

# Make only the second patch fail. The common patch must stay unapplied.
sed -i 's/!typdatum || typdatum->attribute/!typdatum/' "$parser"
cp -R -- "$src" "$tmp/drift"
expect_failure --check "$repo"
expect_failure "$repo"
diff -ru "$tmp/drift" "$src"
expect_failure "$tmp/missing"
echo 'SELinux patch tests passed'
