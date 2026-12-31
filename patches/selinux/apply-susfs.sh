#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail

usage() {
    echo 'Usage: bash apply-susfs.sh [--check | --revert] <kernel-source-root>'
}

die() {
    printf 'Yukari SUSFS: %s\n' "$*" >&2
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
selinuxfs=$root/security/selinux/selinuxfs.c
header=$root/security/selinux/yukari_susfs_lineage.h
patch=$patches/0003-susfs-context.patch
[[ -s $selinuxfs ]] || die "Missing $selinuxfs"
[[ -s $patch ]] || die "Missing $patch"

# Like apply.sh, address the actual worktree prefix. Otherwise git apply can
# skip every path in a nested source archive and still return success.
cd -- "$root"
prefix=$(git rev-parse --show-prefix 2>/dev/null || true)
args=(-p1 --whitespace=error)
if [[ -n $prefix ]]; then args+=(--directory="${prefix%/}"); fi
apply_patch() { git apply "${args[@]}" "$@" "$patch"; }

has_config() {
    local config
    for config in drivers/*/Kconfig drivers/*/kernel/Kconfig \
        {KernelSU,KernelSU-Next,BakaSU,FinaSU}/kernel/Kconfig kernel/Kconfig; do
        if [[ -f $config ]] && grep -qx 'config KSU_YUKARI_LINEAGE' "$config"; then
            return 0
        fi
    done
    return 1
}

# Reverting an intact adapter must also work after removing the driver.
if [[ $mode != revert ]]; then
    has_config || die 'Apply patches/selinux/apply.sh first so KSU_YUKARI_LINEAGE exists.'

    # Only support the existing runtime-gated SUSFS context dispatcher.
    # Do not fall back to the normal SELinux handler on unknown layouts.
    awk '
        /^static ssize_t susfs_sel_write_context\(/ { handler = 1 }
        /^static ssize_t handle_sel_write_context\(/ { dispatcher = 1 }
        /^}/ { handler = dispatcher = 0 }
        /length = susfs_security_context_to_sid\(/ {
            if (!handler) exit 1
            conversions++
        }
        /return susfs_sel_write_context\(/ {
            calls++
            if (dispatcher && previous ~ /&&[[:space:]]*ksu_selinux_hide_running[[:space:]]*\)+[[:space:]]*$/)
                gated++
        }
        { previous = $0 }
        END { if (conversions != 1 || calls != 1 || gated != 1) exit 1 }
    ' "$selinuxfs" || die 'Unsupported SUSFS SELinux context dispatcher; source was not changed.'
fi

if [[ -e $header || -L $header ]] || grep -q 'yukari_susfs_lineage' "$selinuxfs"; then
    if [[ ! -s $header ]] || ! grep -q 'yukari_susfs_lineage_context_hidden' "$selinuxfs" ||
        ! apply_patch --check --reverse 2>/dev/null; then
        die 'Partial or locally modified SUSFS adapter; inspect it before continuing.'
    fi
    if [[ $mode == revert ]]; then
        apply_patch --reverse
        echo 'Yukari SUSFS: reverted.'
    else
        echo 'Yukari SUSFS: already applied.'
    fi
    exit 0
fi

apply_patch --check || die 'Patch does not match this SUSFS source.'
case $mode in
    check) echo 'Yukari SUSFS: ready to apply.' ;;
    revert) echo 'Yukari SUSFS: already unpatched.' ;;
    apply) apply_patch; echo 'Yukari SUSFS: applied.' ;;
esac
