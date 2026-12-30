#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
for script in "$root"/module/*.sh "$root"/scripts/*.sh "$root"/tests/build/*.sh \
    "$root"/tests/device/*.sh "$root/gradlew"; do
    bash -n "$script"
done
bash "$root/tests/kernel/run.sh"
bash "$root/tests/build/android_sdk_test.sh"
bash "$root/tests/build/package_test.sh"
bash "$root/tests/build/coordinator_test.sh"
bash "$root/tests/build/installer_test.sh" bash
bash "$root/tests/build/config_test.sh" bash
node --test "$root/tests/webui/app.test.cjs"
echo 'Build infrastructure tests passed'
