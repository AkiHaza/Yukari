# Build infrastructure regression tests

From the repository root, run `bash tests/build/run.sh` on Linux/WSL with Bash,
Git, Python 3.9+, a C++20 compiler and binutils. The WebUI Node tests require
Node.js 20+ locally. Use Node.js 24 LTS to match CI. The shell fixtures use
temporary projects and remove them on exit. SDK and Gradle operations use fixtures.

- SDK fixtures check package selection, roots containing spaces, version attributes,
  package metadata, missing or corrupt tools, installation errors, SDK license
  handling and GitHub environment output.
- The packager and ZIP verifier share `scripts/package-files.txt`. The ZIP test
  independently asserts the exact set of entries. It also checks library selection,
  paths, CRC, metadata and atomic output replacement. Packaging requires no npm.
  The ELF fixture uses a host library with a modified machine header. Android ABI
  validation uses the SDK/NDK build via `bash scripts/build.sh android`.
- Coordinator fixtures check phase order, failure propagation, checkout SHA
  validation, JDK selection and CI version overrides in the staging copy.

- The installer fixtures exercise English and Chinese messages, automatic upgrade,
  invalid backup retention, size limits, and read, write and backup failures.
- `config_test.sh` compares the production native reader with installer and
  WebUI reads of the same bytes. It also exercises atomic saves, setup records
  and the selection and privacy boundaries of crash summaries. Android commands
  run against fixtures.

For the optional CI checks, install `busybox`, `mksh`, `original-awk`, `toybox`
and `shellcheck`. The `android` fixture runs the backend with host builds of
mksh, One True Awk and Toybox. It uses the host `tr` if Toybox omits that applet.
Use `mksh` alone to exercise that shell with the default host utilities.

```sh
bash tests/build/shell_check.sh
bash tests/build/config_test.sh android
for mode in busybox standalone; do
    bash tests/build/installer_test.sh "$mode"
    bash tests/build/config_test.sh "$mode"
done
```

For WebUI-specific checks, see the [WebUI test guide](../webui/README.md).
