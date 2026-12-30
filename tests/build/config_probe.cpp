// Print the same canonical JSON as the installer, using the production loader.
#include "config.h"

#include <cstdio>
#include <fcntl.h>
#include <unistd.h>

int main() {
    const int fd = open(".", O_RDONLY | O_DIRECTORY);
    if (fd < 0) return 2;
    YukariConfig config;
    const bool ok = load_config(config, fd);
    close(fd);
    if (!ok) return config.enabled || !config.targets.empty() ? 2 : 1;
    const auto flag = [](bool value) { return value ? "true" : "false"; };
    std::printf("{\"enabled\":%s,\"hide_features\":%s,\"hide_resources\":%s,\"targets\":[",
                flag(config.enabled), flag(config.hide_features), flag(config.hide_resources));
    bool first = true;
    for (const auto &name : config.targets) {
        std::printf("%s\"%s\"", first ? "" : ",", name.c_str());
        first = false;
    }
    std::puts("]}");
}
