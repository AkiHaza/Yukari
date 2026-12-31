// SPDX-License-Identifier: GPL-2.0-only
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "yukari_susfs_lineage.h"

static void check(const char *context, size_t size, bool expected, int line)
{
#ifndef CONFIG_KSU_YUKARI_LINEAGE
    expected = false;
#endif
    if (yukari_susfs_lineage_context_hidden(10000, context, size) != expected) {
        fprintf(stderr, "%s:%d: context of size %zu: expected match=%d\n",
                __FILE__, line, size, expected);
        exit(EXIT_FAILURE);
    }
}

#define CHECK(text, expected) check(text, sizeof(text) - 1, expected, __LINE__)

int main(void)
{
    /* The kernel supplies a byte count, not necessarily a C string. */
    static const char context[] = "u:r:lineage:s0";
    char bounded[sizeof(context) - 1];
    memcpy(bounded, context, sizeof(bounded));
    check(bounded, sizeof(bounded), true, __LINE__);
    check(bounded, sizeof("u:r:lineage") - 1, false, __LINE__);
    check(NULL, 0, false, __LINE__);
    CHECK("", false);
    CHECK(":r:lineage:s0", false);
    CHECK("u::lineage:s0", false);
    CHECK("u:r:lineage:", false);
    CHECK("u:r:lineage\0:s0", false);
    CHECK("u:r:lineage:s0\0", true);
    CHECK("u:r:lineage:s0:c1,c2", true);
    CHECK("lineage:r:system_server:s0", false);
    CHECK("u:lineage:system_server:s0", false);
    CHECK("u:r:system_server:lineage", false);
    return EXIT_SUCCESS;
}
