// SPDX-License-Identifier: GPL-2.0-only
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef TEST_SUSFS
#include "yukari_susfs_lineage.h"
#else
#include "yukari_lineage.h"
#endif

static void check(unsigned int uid, const char *type, bool match)
{
#ifdef CONFIG_KSU_YUKARI_LINEAGE
    bool expected = match;
#else
    bool expected = false;
    (void)match;
#endif
#ifdef TEST_SUSFS
    char context[128];
    int len = snprintf(context, sizeof(context), "u:object_r:%s:s0", type);
    if (len < 0 || (size_t)len >= sizeof(context))
        abort();
    bool actual = yukari_susfs_lineage_context_hidden(uid, context, (size_t)len);
#else
    bool actual = yukari_lineage_type(uid, type);
#endif
    if (actual != expected) {
        fprintf(stderr, "uid=%u type=%s expected match=%d\n", uid, type, expected);
        exit(EXIT_FAILURE);
    }
}

int main(void)
{
    static const char *const hidden[] = {
        "lineage", "lineageos", "lineage_profile_service", "vendor_lineageos_prop",
        "hal_lineage_accessories_default_exec", "hal_lineage_backend_radio_hwservice",
        "hal_lineage_health_default_exec", "hal_lineage_powershare_default_exec",
        "hal_lineage_touch_default_exec", "lineage_health_interface_service",
        "adbroot", "adbroot_exec", "adbroot_data_file", "adbroot_service",
        "livedisplay", "lineage_livedisplay_service", "hal_lineage_livedisplay_qti_exec",
        "hal_lineage_livedisplay_exynos_exec", "sysfs_livedisplay_tuneable",
        "custom_version_prop", "legal_url_prop",
    };
    static const char *const visible[] = {
        "", "_", "line", "adbd", "adb_data_file", "system_server", "untrusted_app",
        "sysfs_graphics", "hal_camera_default_exec", "hal_health_default_exec",
        "vendor_qcom_gpu_device", "hal_Lineage_health_default_exec", "ADBROOT",
        "xlineage_health_service", "lineagex_health_service", "lineageosx_prop",
        "adbrootx_exec", "hal_livedisplayx_sysfs_exec", "vendor_custom_version_prop",
        "legal_url_prop_backup", "custom_version", "profile", "updater_app",
    };
    size_t i;

    for (i = 0; i < sizeof(hidden) / sizeof(hidden[0]); ++i) {
        check(10000, hidden[i], true);
        check(110000, hidden[i], true);
        check(99999, hidden[i], true);
        check(0, hidden[i], false);
        check(9999, hidden[i], false);
        check(101000, hidden[i], false);
        check(109999, hidden[i], false);
    }
    for (i = 0; i < sizeof(visible) / sizeof(visible[0]); ++i)
        check(10000, visible[i], false);
    return EXIT_SUCCESS;
}
