# Yukari kernel patches

[English](README.md) | [简体中文](README.zh-CN.md)

These optional patches are for **kernel builders**. They are not part of
`Yukari.zip`. Installing the Zygisk module, editing `config.json` or changing
WebUI targets does not install or configure the kernel patches.

## Choose the source tree

Use a clean Linux or WSL checkout with LF line endings, Bash, Git, `grep` and
`awk`. Integrate your KernelSU driver and any existing SUSFS changes first.
Run the examples from the Yukari repository root, before configuring the kernel.

```bash
# The directory with drivers/kernelsu (often the common/ subdirectory).
KERNEL=/path/to/android/common
DRIVER="$KERNEL/drivers/kernelsu"
bash patches/selinux/apply.sh --check "$DRIVER"
bash patches/selinux/apply.sh "$DRIVER"
```

`DRIVER` can also be a standalone KSU repository or its `kernel/` directory.
The script also accepts a kernel tree with `drivers/kernelsu` or
`common/drivers/kernelsu`. If it finds multiple drivers, pass just one driver
path. Use the same path when reverting.

`apply.sh` combines `0001-lineage-types.patch` with **one** `0002` patch
selected by the source layout. Do not apply every patch in numeric order.

| Driver | Source revision tested | Selected layout |
| --- | --- | --- |
| KernelSU | v3.3.2 · `fdd2012` | `ksu` |
| BakaSU | v1.0.0 · `5a0e8dd` | `bakasu` (automatic hook) |
| KernelSU Next | v3.4.2 · `4c706b5` | `ksu-legacy` |
| KernelSU Next | development · `c62f8b0` | `ksu` |
| FinaSU | v2.2.3 · `b044a46` | `ksu` |

These are **source and host test results**, not certified kernel builds or
on-device results. Full revision IDs are in the [kernel workflow](../../.github/workflows/kernel.yml).

## Optional SUSFS adapter

Skip this step for a normal KSU build. Use it only if the **kernel itself**
already dispatches SELinux context queries through the supported SUSFS handler.
For example, BakaSU can select a manual SUSFS hook instead of its automatic
parser. In that case a missing adapter produces a build warning, not a build
failure. The presence of SUSFS alone does not establish compatibility.

```bash
# KERNEL must contain security/selinux/selinuxfs.c and the integrated driver.
bash patches/selinux/apply-susfs.sh --check "$KERNEL"
bash patches/selinux/apply-susfs.sh "$KERNEL"
```

`0003-susfs-context.patch` targets only the existing, runtime-gated
`susfs_sel_write_context` path. It does not install SUSFS, change the normal
SELinux handler, or add filesystem redirects. The driver patch must have
introduced `KSU_YUKARI_LINEAGE` in a Kconfig visible under the kernel tree.
The tested input is [one pinned selinuxfs.c](https://github.com/FlopKernel-Series/flop_s5e8825_kernel/blob/45efa35eead73a2d8331cd8efa422174a4da4563/security/selinux/selinuxfs.c).
Other layouts, including external modules without that source path, are not
covered. Do not force the patch if the check fails.

## Build and scope

Regenerate the kernel configuration using the device's build process. Check
`CONFIG_KSU_YUKARI_LINEAGE` in the resulting `.config`. It depends on `KSU`
and `SECURITY_SELINUX` and defaults to `y` when available. Set it to `n` to
compile out the filter. Rebuild the kernel after changes. Building just the
Android module or a standalone driver cannot update the kernel's `selinuxfs.c`.

The patch does not enable KernelSU SELinux Hide at runtime, change the loaded
policy or grant permissions. Within the covered paths it treats matching types
as unknown for Android app IDs at or above 10000 (`uid % 100000`). This scope
is **not** the WebUI package list. System IDs remain excluded on secondary users.

- Only the type field is considered. Matching is case-sensitive. `lineage`,
  `lineageos`, `adbroot` and `livedisplay` match whole underscore-separated
  components. `hal_lineage_health_default` matches; `lineagex_prop` does not.
- `custom_version_prop` and `legal_url_prop` must match the full type name.

## Check and roll back

Both scripts return success for `ready to apply` **and** `already applied`.
`--check` never writes files; read the message to distinguish those states.
A nonzero exit means stop and inspect the source path, LF line endings and local
diff. Preserve local edits before resolving a partial or modified patch.

```bash
# Skip the first command if you skipped the SUSFS adapter.
bash patches/selinux/apply-susfs.sh --revert "$KERNEL"
bash patches/selinux/apply.sh --revert "$DRIVER"
```

Reverting source files does not change a running kernel. Keep a known-good
boot image available for device testing.

## Reproduce the host checks

Use a C11 compiler, `diff` and standard Linux tools. Tests work on temporary
copies; the first command needs no network access.

```bash
bash tests/kernel/run.sh
bash tests/kernel/run.sh /path/to/KernelSU "$KERNEL/security/selinux/selinuxfs.c"
```

Use unpatched inputs for the second command, with SUSFS already integrated in
`selinuxfs.c`. Tests cover dry runs, repeated application, rollback, refusal of
modified sources, and the installed headers with the option on and off. They do
not compile the full kernel. Device validation still needs a successful build,
boot, SELinux enforcement and normal system-service behavior with both settings.

Yukari's original patches and scripts are [GPL-2.0-only](../../LICENSE).
Design reference: [Lineage_Hide](https://github.com/3515615107/Lineage_Hide) and
its [raw branch history](https://github.com/3515615107/Lineage_Hide/commits/raw/).
