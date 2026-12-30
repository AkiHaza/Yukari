#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail

usage() {
    echo 'Usage: bash apply.sh [--check | --revert] <kernel-tree | KSU-repository | KSU-source-directory>'
}

die() {
    printf 'Yukari: %s\n' "$*" >&2
    exit 1
}

mode=apply
case ${1:-} in
    --check|--revert) mode=${1#--}; shift ;;
    -h|--help) usage; exit 0 ;;
esac
if [[ $# != 1 || $1 == -* ]]; then usage >&2; exit 2; fi

patches=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(cd -P -- "$1" && pwd) || die "No such directory: $1"
src=
for path in "$root" "$root/kernel" "$root/drivers/kernelsu" "$root/common/drivers/kernelsu"; do
    [[ -f $path/Kconfig && -f $path/Kbuild ]] || continue
    [[ -f $path/feature/selinux_hide.c || -f $path/feature/selinux_hide/selinux_hide_auto.c ]] || continue
    path=$(cd -P -- "$path" && pwd)
    [[ -z $src || $src == "$path" ]] || die 'Multiple KSU trees found. Pass the intended KSU directory.'
    src=$path
done
[[ -n $src ]] || die 'No supported SELinux Hide sources found. Integrate KSU first.'

parser=$src/feature/selinux_hide.c
split=$src/feature/selinux_hide/selinux_hide_auto.c
if [[ -f $split ]]; then
    [[ ! -f $parser ]] || die 'Mixed SELinux Hide layouts. Check the source checkout.'
    parser=$split
    adapter=bakasu
    expected=2
elif grep -q '^static int backup_string_to_context_struct(' "$parser"; then
    adapter=ksu
    expected=2
else
    adapter=ksu-legacy
    expected=1
fi
# Reject unexpected parser layouts instead of patching only a subset of lookups.
[[ $(grep -Fc 'typdatum = symtab_search(&pol->p_types, scontextp);' "$parser") == "$expected" ]] ||
    die "Unexpected type lookups in $parser"
files=("$patches/0001-lineage-types.patch" "$patches/0002-$adapter.patch")
for patch in "${files[@]}"; do [[ -s $patch ]] || die "Missing patch: $patch"; done
printf 'Yukari: %s (%s)\n' "$src" "$adapter"

# git apply resolves paths from the worktree root and silently skips paths
# outside its current directory. Also handle unpacked, non-Git sources.
cd -- "$src"
prefix=$(git rev-parse --show-prefix 2>/dev/null || true)
args=(-p2 --whitespace=error)
if [[ -n $prefix ]]; then args+=(--directory="${prefix%/}"); fi
series() {
    # One input makes Git validate both patches before writing any file.
    cat "${files[@]}" | git apply "${args[@]}" "$@" -
}

if series --check --reverse 2>/dev/null; then
    if [[ $mode == revert ]]; then
        series --reverse
        echo 'Yukari: reverted.'
    else
        echo 'Yukari: already applied.'
    fi
else
    if grep -q 'KSU_YUKARI_LINEAGE' Kconfig Kbuild || grep -q 'yukari_lineage' "$parser" ||
        [[ -e feature/yukari_lineage.h ]]; then
        die 'Partial or modified Yukari patch. Resolve existing changes first.'
    fi
    series --check || die 'Patches do not match these sources.'
    case $mode in
        check) echo 'Yukari: ready to apply.' ;;
        revert) echo 'Yukari: already unpatched.' ;;
        apply) series; echo 'Yukari: applied.' ;;
    esac
fi
