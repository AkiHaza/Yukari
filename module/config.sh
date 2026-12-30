#!/system/bin/sh
# Shared by the installer and WebUI. A read may omit legacy boolean fields.
# Return 1 for invalid input and 2 when the file or an interpreter is unavailable.
yukari_read_config() (
    export LC_ALL=C
    [ -f "$1" ] && [ -r "$1" ] || return 2
    size=$(wc -c < "$1") || return 2
    [ "$size" -le 65536 ] || return 1
    # BusyBox awk may stop at NUL. Map it to a byte invalid everywhere in this
    # schema. The sentinel preserves final line breaks in command substitution.
    data=$(tr '\000' '?' < "$1" && printf '.') || return 2
    data=${data%.}
    [ "${#data}" -eq "$size" ] || return 2
    printf '%s' "$data" | yukari_parse_config "${2:-json}"
)

yukari_parse_config() {
    LC_ALL=C awk -F '"' -v mode="$1" '
        function reject() { invalid = 1; exit 42 }
        function take(expected) {
            if (pos > size || tokens[pos] != expected) return 0
            pos++
            return 1
        }
        function word(    token) {
            token = tokens[pos++]
            if (substr(token, 1, 1) != "\"") reject()
            return substr(token, 2)
        }
        function boolean() {
            if (take("true")) return "true"
            if (take("false")) return "false"
            reject()
        }
        function targets(    name) {
            if (!take("[")) reject()
            if (take("]")) return
            do {
                name = word()
                if (name !~ /^[A-Za-z][A-Za-z0-9_]*([.][A-Za-z][A-Za-z0-9_]*)+(:[A-Za-z0-9._]+)?$/ || used[name]++) reject()
                names[++count] = name
            } while (take(","))
            if (!take("]")) reject()
        }
        # This schema has no escapes or multiline strings. Split on quotes,
        # keeping string contents separate from punctuation and booleans.
        # Repeated substr calls on the whole file are quadratic on Android awk.
        {
            if (NF && NF % 2 == 0) reject()
            for (field = 1; field <= NF; field++) {
                if (field % 2 == 0) {
                    tokens[++size] = "\"" $field
                    continue
                }
                part = $field
                gsub(/[][{},:]/, " & ", part)
                n = split(part, pieces, /[ \t\r]+/)
                for (j = 1; j <= n; j++) if (pieces[j] != "") tokens[++size] = pieces[j]
            }
        }
        END {
            if (invalid) exit 42
            pos = 1
            flags["enabled"] = flags["hide_features"] = flags["hide_resources"] = "true"
            if (!take("{")) reject()
            do {
                key = word()
                if (seen[key]++ || !take(":")) reject()
                if (key == "targets") targets()
                else if (key in flags) flags[key] = boolean()
                else reject()
            } while (take(","))
            if (!take("}") || !seen["targets"]) reject()
            if (pos <= size) reject()
            if (mode == "save") {
                for (key in flags) if (!seen[key]) reject()
                exit 0
            }
            if (mode == "targets") {
                for (i = 1; i <= count; i++) print names[i]
                exit 0
            }
            if (mode == "info") {
                for (key in flags) print key "=" flags[key]
                print "targets=" (count+0)
                printf "target_list="
                for (i = 1; i <= count; i++) printf "%s%s", (i > 1 ? "," : ""), names[i]
                print ""
                exit 0
            }
            if (mode != "json") exit 2
            printf "{\"enabled\":%s,\"hide_features\":%s,\"hide_resources\":%s,\"targets\":[", flags["enabled"], flags["hide_features"], flags["hide_resources"]
            for (i = 1; i <= count; i++) printf "%s\"%s\"", (i > 1 ? "," : ""), names[i]
            print "]}"
        }
    ' && return 0
    [ "$?" -eq 42 ] && return 1
    return 2
}
