# Yukari

[English](README.md) | [中文](README.zh-CN.md)

---

Zygisk module that hides selected custom-ROM service signals from configured target applications.

### Fixed service keywords

Matching is ASCII case-insensitive and built into the module:

- `lineage`
- `crdroid`
- `aospa`
- `pixelexperience`
- `omnirom`
- `protonaosp`
- `profile`

Users configure target applications and optional filtering channels. The module does not stop or unregister services globally; filtering is scoped to selected application processes.

### Current native behavior

- Zygisk app specialization matches configured target packages.
- A package target also covers private processes such as `com.example.app:remote`;
  an explicit process target remains an exact match. System app IDs and protected
  framework packages are excluded, including their private processes.
- Java `ServiceManager.sCache` entries containing fixed ROM keywords are removed.
- Binder request filtering verifies the ServiceManager interface and rewrites
  only the first service-name argument in a private copy. Original request
  bytes and write commands remain unchanged, including partial-write retries.
- Binder reply filtering uses a safe buffer swap mechanism to scan and filter all ServiceManager replies (including `listServices` and `getServiceDebugInfo`). This prevents apps from enumerating hidden services.
- Binder interception uses Zygisk's standard PLT hook API instead of patching libc inline.

Request/reply filtering uses same-length placeholders instead of changing Parcel size.

Service names are matched in place without temporary strings. Replies without
hidden services retain their original Binder buffers; matching replies use a
reusable thread-local buffer that grows on demand, up to 256 KiB. Releasing a
filtered reply also returns its original buffer to the Binder driver.

### Configuration

```json
{
  "enabled": true,
  "hide_features": true,
  "hide_resources": true,
  "targets": [
    "com.example.app"
  ]
}
```

All three switches default to `true`. Set any switch explicitly to `false` to disable
the corresponding behavior. A config must contain one `targets` array (possibly
empty) and fit in 64 KiB. Use unescaped ASCII keys and package/process names.
Unknown fields, duplicate keys or targets and incomplete JSON invalidate the
whole file. In that case, new processes skip setup and the WebUI reports an
error. Repair the file and refresh the WebUI.

`hide_features` enables exact Lineage feature filtering for selected processes
by default.
Queries use a private Parcel; enumeration replaces returned strings only for a
tracked PackageManager feature reply. Query and enumeration support are reported
separately. Missing JNI methods or unsupported lifecycle ABIs leave the affected
capability visible. This covers Java calls and the initial enumeration reply;
deferred ParceledListSlice chunks, unknown reply headers, and explicit Parcel
repositioning are conservatively left visible.

`hide_resources` independently hides `lineageos.platform` resource identifiers,
single values and name lookups. Resource IDs are filtered only after the current
AssetManager confirms their package mapping; an unrelated `0x3f` package remains
untouched. Missing mappings leave ID access visible. Arrays, themes and package
map enumeration are outside this channel. This option also defaults to true.

### Upgrades and recovery

The installer uses English or Chinese according to the device locale. Upgrading
keeps targets and explicit switches and fills in missing switches automatically.
If normalization would exceed the size limit, the validated file stays unchanged.

An invalid configuration is backed up in the new module directory as
`config.json.invalid` or a numbered copy. The installer then uses the packaged
defaults with no selected apps. Read, write or backup failures stop installation.
Use the backup to repair your settings or select targets again in the WebUI.

### WebUI

Yukari includes an offline WebUI. Open it from the module card in
**KernelSU / APatch**. On **Magisk**, open Yukari in KSU WebUI Standalone or
WebUI X.

- **Module** shows the main switch, module status, version, target count and the
  last available setup report from this boot. You can disable an affected optional
  channel after confirmation and restore your choices in the same session.
- **Apps** lets you search and filter the target list and add a package or a
  process such as `com.example.app:remote`.
- **Settings** contains the feature and resource switches, activity logs, diagnostics,
  force-stop, reset and the About dialog.

Use the bottom navigation to switch views. Changes to the configuration save
automatically, with a retry option if a save fails. The top bar switches between
English and Simplified Chinese and cycles through system, light and dark themes.
The initial language follows the WebView: Chinese uses Simplified Chinese and
other languages use English. The WebUI remembers a manual language choice when
local storage is available.

See the [WebUI guide](docs/webui.md) for manager integration, saving and local preview.

### Optional kernel patches

Kernel builders can use the [SELinux patch guide](patches/selinux/README.md)
for KernelSU, BakaSU, KernelSU Next and FinaSU. It covers the separate SUSFS
adapter, tested source revisions and rollback. These patches are not included
in `Yukari.zip` and do not use the WebUI target list.

### Build

```bash
bash scripts/build.sh test     # Host tests; no Android SDK required
bash scripts/build.sh android  # SDK preparation, Gradle release, verified ZIP
# Or run both: bash scripts/build.sh all
```

Android builds require JDK 17 and the Android SDK command-line tools. Set
`JAVA_HOME` and `ANDROID_HOME` (or `ANDROID_SDK_ROOT`). The module ZIP is
`out/Yukari.zip`. See the [build guide](docs/build.md) for prerequisites, packaging and CI.

Test guides cover [native](tests/native/README.md), [build infrastructure](tests/build/README.md)
and [WebUI](tests/webui/README.md) tests.

Channels install independently before specialization. After specialization,
Yukari reports `services`, `cache`, `feature_query`, `feature_enum` and `resources`
as `off`, `ready`, `partial` (resources only), or `unavailable`. These are setup
states, not proof that a device check passed. Cache failure does not disable
the other installed channels.

For read-only loading diagnostics run
`bash scripts/diagnose_device.sh package.name [adb-serial]`. Follow the
[device acceptance checklist](tests/device/README.md) to verify real API behavior.

### License

Yukari's original code is licensed under [GNU GPL version 2 only](LICENSE)
(`GPL-2.0-only`). See [LICENSING.md](LICENSING.md) for the additional permission
covering two Apache-2.0 WebUI packages. The adapted Magisk Zygisk API header
and other third-party components retain their own permissions. The WebUI
[third-party notices](module/webroot/assets/NOTICE.txt) ship with the module.
