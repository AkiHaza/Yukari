#!/system/bin/sh
# Yukari Guard - Installation Script

locale=$(getprop persist.sys.locale 2>/dev/null) || locale=
locale=${locale%%,*}
case "$locale" in
    ''|C|POSIX)
        locale=$(getprop ro.product.locale 2>/dev/null) || locale=
        locale=${locale%%,*}
        ;;
esac
case "$locale" in
    [Zz][Hh]|[Zz][Hh][-_]*) INSTALL_LANGUAGE=zh ;;
    *) INSTALL_LANGUAGE=en ;;
esac

msg() {
    if [ "$INSTALL_LANGUAGE" = zh ]; then
        ui_print "$2"
    else
        ui_print "$1"
    fi
}

installer_error() {
    error_message=$1
    [ "$INSTALL_LANGUAGE" != zh ] || error_message=$2
    if command -v abort >/dev/null 2>&1; then
        abort "$error_message"
    else
        ui_print "$error_message"
    fi
    exit 1
}

is_invalid_backup() {
    backup_basename=${1##*/}
    case "$backup_basename" in
        config.json.invalid) ;;
        config.json.invalid.*)
            case "${backup_basename#config.json.invalid.}" in
                ''|*[!0123456789]*) return 1 ;;
            esac
            ;;
        *) return 1 ;;
    esac
    [ ! -L "$1" ] && [ -f "$1" ]
}

copy_backup_to_staging() (
    backup_destination="$MODPATH/$2"
    backup_index=0
    backup_temporary=$(mktemp "$MODPATH/.config.json.invalid.XXXXXX") || exit 1
    trap 'rm -f "$backup_temporary"' EXIT
    cp "$1" "$backup_temporary" && chmod 0600 "$backup_temporary" || exit 1

    # Publish the complete file without overwriting an occupied name. -T also
    # prevents treating a directory or directory symlink as a backup location.
    while ! ln -T "$backup_temporary" "$backup_destination" 2>/dev/null; do
        [ -e "$backup_destination" ] || [ -L "$backup_destination" ] || exit 1
        backup_index=$((backup_index + 1))
        backup_destination="$MODPATH/config.json.invalid.$backup_index"
    done
    rm -f "$backup_temporary" || exit 1
    trap - EXIT
    printf '%s\n' "$backup_destination"
)

replace_staged_config() (
    config_temporary=$(mktemp "$MODPATH/.config.json.XXXXXX") || exit 1
    trap 'rm -f "$config_temporary"' EXIT
    if [ -n "$1" ]; then
        cp "$1" "$config_temporary" || exit 1
    else
        printf '%s\n' "$2" > "$config_temporary" || exit 1
    fi
    mv -fT "$config_temporary" "$MODPATH/config.json"
)

ui_print "==============================="
msg " Yukari Guard Installer" " Yukari Guard 安装程序"
ui_print "==============================="

if [ ! -r "$MODPATH/config.sh" ]; then
    installer_error "! Config parser is missing: $MODPATH/config.sh" "! 缺少配置解析器：$MODPATH/config.sh"
fi
# shellcheck source=module/config.sh
. "$MODPATH/config.sh" ||
    installer_error "! Cannot load config parser: $MODPATH/config.sh" "! 无法加载配置解析器：$MODPATH/config.sh"
if ! command -v yukari_read_config >/dev/null 2>&1; then
    installer_error "! Config parser interface is unavailable" "! 配置解析器接口不可用"
fi

yukari_read_config "$MODPATH/config.json" json >/dev/null || {
    case "$?" in
        1)
            installer_error "! The packaged default config is invalid; installation aborted" \
                "! 模块中打包的默认配置无效，安装已中止"
            ;;
        *)
            installer_error "! Cannot read or process the packaged default config; installation aborted" \
                "! 无法读取或处理模块中打包的默认配置，安装已中止"
            ;;
    esac
}

OLD_MODULE_DIR="/data/adb/modules/Yukari"
OLD_CONFIG="$OLD_MODULE_DIR/config.json"
if [ -e "$OLD_MODULE_DIR" ] || [ -L "$OLD_MODULE_DIR" ]; then
    if ! { [ -d "$OLD_MODULE_DIR" ] && [ -r "$OLD_MODULE_DIR" ] && [ -x "$OLD_MODULE_DIR" ]; }; then
        installer_error "! Cannot access previous installation; installation aborted" \
            "! 无法访问之前安装的模块，安装已中止"
    fi
fi

if [ -e "$OLD_CONFIG" ] || [ -L "$OLD_CONFIG" ]; then
    msg "- Previous Yukari installation detected, migrating config" \
        "- 检测到之前安装的 Yukari，正在迁移配置"
    if OLD_NORMALIZED=$(yukari_read_config "$OLD_CONFIG" json); then
        CONFIG_STATUS=valid
    else
        case "$?" in
            1) CONFIG_STATUS=invalid ;;
            *)
                installer_error "! I/O or runtime error while reading old config; installation aborted" \
                    "! 读取旧配置时发生 I/O 或运行时错误，安装已中止"
                ;;
        esac
    fi
else
    CONFIG_STATUS=default
    msg "- No previous config found; using the packaged default" "- 未找到旧配置，使用模块中打包的默认配置"
fi

# Apply the package permissions before creating new private backups.
if ! set_perm_recursive "$MODPATH" 0 0 0755 0644; then
    installer_error "! Cannot set module permissions; installation aborted" "! 无法设置模块权限，安装已中止"
fi
for executable in customize.sh post-fs-data.sh service.sh webui.sh; do
    if ! set_perm "$MODPATH/$executable" 0 0 0755; then
        installer_error "! Cannot set module permissions; installation aborted" "! 无法设置模块权限，安装已中止"
    fi
done
for backup_file in "$MODPATH"/config.json.invalid "$MODPATH"/config.json.invalid.*; do
    is_invalid_backup "$backup_file" || continue
    if ! set_perm "$backup_file" 0 0 0600; then
        installer_error "! Cannot set backup permissions; installation aborted" \
            "! 无法设置配置备份权限，安装已中止"
    fi
done

for backup_file in "$OLD_MODULE_DIR"/config.json.invalid "$OLD_MODULE_DIR"/config.json.invalid.*; do
    is_invalid_backup "$backup_file" || continue
    if ! copy_backup_to_staging "$backup_file" "${backup_file##*/}" >/dev/null; then
        installer_error "! Cannot preserve an existing invalid config backup; installation aborted" \
            "! 无法保留现有的无效配置备份，安装已中止"
    fi
done

case "$CONFIG_STATUS" in
    valid)
        # The parser accepts ASCII JSON, so the shell length is a byte count.
        # Command substitution strips the parser's newline. Count it back in.
        CONFIG_SOURCE=
        if [ "$((${#OLD_NORMALIZED} + 1))" -gt 65536 ]; then
            CONFIG_SOURCE=$OLD_CONFIG
        fi
        if ! replace_staged_config "$CONFIG_SOURCE" "$OLD_NORMALIZED"; then
            installer_error "! Cannot write new config; installation aborted" "! 无法写入新配置，安装已中止"
        fi
        if [ -n "$CONFIG_SOURCE" ]; then
            msg "- Normalized config exceeds 65536 bytes; kept the validated old config unchanged" \
                "- 规范化配置超过 65536 字节，已原样保留有效旧配置"
        else
            msg "- Previous config preserved" "- 已保留之前的配置"
        fi
        ;;
    invalid)
        if ! BACKUP_DEST=$(copy_backup_to_staging "$OLD_CONFIG" config.json.invalid); then
            installer_error "! Cannot back up invalid old config; installation aborted and original retained" \
                "! 无法备份无效旧配置，安装已中止，原文件仍保留"
        fi
        msg "- Old config is invalid and was backed up to: ${BACKUP_DEST##*/}" \
            "- 旧配置无效，已备份为：${BACKUP_DEST##*/}"
        msg "  Using the default config packaged with the module" "  正在使用模块中打包的默认配置"
        ;;
esac
if ! rm -f "$MODPATH/action.sh"; then
    installer_error "! Cannot remove obsolete module file; installation aborted" \
        "! 无法移除过时的模块文件，安装已中止"
fi
if ! set_perm "$MODPATH/config.json" 0 0 0644; then
    installer_error "! Cannot set module permissions; installation aborted" "! 无法设置模块权限，安装已中止"
fi

msg "- Installation complete" "- 安装完成"
msg "- Open Yukari from your manager's WebUI entry" "- 请从管理器的 WebUI 入口打开 Yukari"
msg "  (on Magisk, open Yukari in KSU WebUI Standalone or WebUI X)" \
    "  (Magisk 用户可在 KSU WebUI Standalone 或 WebUI X 中打开)"
msg "- Or manually edit:" "- 也可手动编辑："
ui_print "  /data/adb/modules/Yukari/config.json"
