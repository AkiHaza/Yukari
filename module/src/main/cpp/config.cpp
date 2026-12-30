#include "config.h"

#include <array>
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <unistd.h>

namespace {
constexpr size_t kMaximumConfigSize = 65536;

struct OwnedFileDescriptor {
    int value;
    explicit OwnedFileDescriptor(int fd) : value(fd) {}
    OwnedFileDescriptor(const OwnedFileDescriptor &) = delete;
    OwnedFileDescriptor &operator=(const OwnedFileDescriptor &) = delete;
    int get() const { return value; }
    ~OwnedFileDescriptor() {
        const int saved_errno = errno;
        if (value >= 0) close(value);
        errno = saved_errno;
    }
};

bool read_config(int module_dir_fd, std::string &out) {
    // Zygote cannot traverse /data/adb on enforcing devices. Zygisk supplies
    // an already-open module directory so only the config file is accessed.
    if (module_dir_fd < 0) {
        errno = EBADF;
        return false;
    }
    const int fd = openat(module_dir_fd, "config.json", O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) return false;
    OwnedFileDescriptor owned_fd{fd};

    struct stat info{};
    if (fstat(owned_fd.get(), &info) < 0) return false;
    if (!S_ISREG(info.st_mode)) {
        errno = S_ISDIR(info.st_mode) ? EISDIR : EINVAL;
        return false;
    }
    if (info.st_size > static_cast<off_t>(kMaximumConfigSize)) {
        errno = EFBIG;
        return false;
    }
    if (info.st_size > 0) out.reserve(static_cast<size_t>(info.st_size));

    std::array<char, 4096> buffer{};
    while (true) {
        const ssize_t count = read(owned_fd.get(), buffer.data(), buffer.size());
        if (count < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (count == 0) return true;
        if (out.size() + static_cast<size_t>(count) > kMaximumConfigSize) {
            errno = EFBIG;
            return false;
        }
        out.append(buffer.data(), static_cast<size_t>(count));
    }
}

class ConfigParser {
public:
    explicit ConfigParser(std::string_view text) : text_(text) {}

    bool parse(YukariConfig &config) {
        skip_ws();
        if (!consume('{')) return fail();
        skip_ws();
        bool has_targets = false;
        struct Flag {
            std::string_view key;
            bool &value;
            bool seen = false;
        };
        Flag flags[] = {{"enabled", config.enabled}, {"hide_features", config.hide_features},
                        {"hide_resources", config.hide_resources}};
        while (true) {
            std::string_view key;
            if (!parse_string(key)) return fail();

            skip_ws();
            if (!consume(':')) return fail();
            skip_ws();

            if (key == "targets") {
                if (has_targets || !parse_targets(config.targets)) return fail();
                has_targets = true;
            } else {
                Flag *matched = nullptr;
                for (auto &flag : flags) {
                    if (flag.key == key) matched = &flag;
                }
                if (!matched || matched->seen || !parse_boolean(matched->value)) return fail();
                matched->seen = true;
            }

            skip_ws();
            if (consume('}')) break;
            if (!consume(',')) return fail();
            skip_ws();
        }

        skip_ws();
        if (!has_targets || position_ != text_.size()) return fail();
        return true;
    }

private:
    void skip_ws() {
        while (position_ < text_.size()) {
            const char c = text_[position_];
            if (c != ' ' && c != '\t' && c != '\n' && c != '\r') break;
            ++position_;
        }
    }

    bool consume(char expected) {
        if (position_ >= text_.size() || text_[position_] != expected) return false;
        ++position_;
        return true;
    }

    // Keys and target names have a restricted ASCII grammar that excludes
    // escapes, quotes and controls. Validate the borrowed slice at the caller.
    bool parse_string(std::string_view &out) {
        if (!consume('"')) return false;
        const size_t end = text_.find('"', position_);
        if (end == std::string_view::npos) return false;
        out = text_.substr(position_, end - position_);
        position_ = end + 1;
        return true;
    }

    bool parse_boolean(bool &out) {
        if (text_.substr(position_, 4) == "true") {
            position_ += 4;
            out = true;
            return true;
        }
        if (text_.substr(position_, 5) == "false") {
            position_ += 5;
            out = false;
            return true;
        }
        return false;
    }

    bool parse_targets(std::vector<std::string> &out) {
        if (!consume('[')) return false;
        skip_ws();
        if (consume(']')) return true;

        std::unordered_set<std::string_view> seen;
        while (true) {
            std::string_view target;
            if (!parse_string(target) || !valid_target(target)) return false;
            if (!seen.insert(target).second) return false;
            out.emplace_back(target);

            skip_ws();
            if (consume(']')) return true;
            if (!consume(',')) return false;
            skip_ws();
        }
    }

    static bool ascii_letter(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    }

    static bool ascii_digit(char c) { return c >= '0' && c <= '9'; }

    static bool valid_target(std::string_view target) {
        size_t position = 0;
        auto parse_package_segment = [&]() {
            if (position >= target.size() || !ascii_letter(target[position])) return false;
            ++position;
            while (position < target.size() &&
                   (ascii_letter(target[position]) || ascii_digit(target[position]) || target[position] == '_')) {
                ++position;
            }
            return true;
        };

        if (!parse_package_segment()) return false;
        size_t segments = 1;
        while (position < target.size() && target[position] == '.') {
            ++position;
            if (!parse_package_segment()) return false;
            ++segments;
        }
        if (segments < 2) return false;

        if (position < target.size() && target[position] == ':') {
            ++position;
            const size_t process_start = position;
            while (position < target.size() &&
                   (ascii_letter(target[position]) || ascii_digit(target[position]) ||
                    target[position] == '.' || target[position] == '_')) {
                ++position;
            }
            if (position == process_start) return false;
        }
        return position == target.size();
    }

    static bool fail() {
        errno = EINVAL;
        return false;
    }

    std::string_view text_;
    size_t position_ = 0;
};
} // namespace

bool load_config(YukariConfig &out, int module_dir_fd) {
    out = {};
    std::string text;
    if (!read_config(module_dir_fd, text)) return false;
    YukariConfig parsed{true, {}, true, true};
    ConfigParser parser(text);
    if (!parser.parse(parsed)) return false;
    out = std::move(parsed);
    return true;
}

bool is_target(const YukariConfig &config, const std::string &process_name) {
    if (!config.enabled || process_name.empty()) return false;
    const std::string_view process(process_name);
    const auto colon = process.find(':');
    const auto package = process.substr(0, colon);
    if (package.empty()) return false;
    static constexpr std::string_view protected_packages[] = {
        "android",
        "system",
        "system_server",
        "com.android.systemui",
        "com.android.settings",
    };
    for (const auto protected_package : protected_packages) {
        if (protected_package == package) return false;
    }
    for (const auto &target : config.targets) {
        // A package rule includes its private processes. An explicit process
        // rule remains exact, so com.example:worker does not match :remote.
        if (target == process || (target.find(':') == std::string::npos && target == package)) {
            return true;
        }
    }
    return false;
}
