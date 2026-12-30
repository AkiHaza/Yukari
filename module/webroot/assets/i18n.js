'use strict';

const YUKARI_LANGUAGE_KEY = 'yukari.language';
const YUKARI_LANGUAGES = ['en', 'zh'];

function readLanguage() {
    try {
        const stored = localStorage.getItem(YUKARI_LANGUAGE_KEY);
        if (YUKARI_LANGUAGES.includes(stored)) return stored;
    } catch (_) {
        // Browser locale remains available when storage is restricted.
    }

    const browserLanguages = typeof navigator === 'undefined' ? [] : navigator.languages || [];
    const preferredLanguage = typeof navigator === 'undefined'
        ? ''
        : navigator.language || browserLanguages[0] || '';
    return /^zh(?:[-_]|$)/i.test(preferredLanguage) ? 'zh' : 'en';
}

let language = readLanguage();

const messages = {
    preview: ['Preview', '预览'],
    moduleNav: ['Module', '模块'],
    appsNav: ['Apps', '应用'],
    settings: ['Settings', '设置'],
    moduleControl: ['Module control', '模块控制'],
    moduleControlHelp: ['Manage Yukari and review its current state.', '管理 Yukari 并查看当前状态。'],
    backupNotice: ['An invalid configuration backup from an upgrade was retained (config.json.invalid or a numbered copy).', '发现升级时保留的无效配置备份（config.json.invalid 或带编号的副本）。'],
    runtimeTitle: ['Runtime status', '运行时状态'],
    runtimeHistory: ['Historical record from this boot. It does not confirm live state or successful behavior.', '本次启动的历史记录，不代表当前实时状态或功能已成功运行。'],
    runtimeChannels: ['Runtime channels', '运行时通道'],
    runtimeTime: ['Record time', '记录时间'],
    runtimeProcess: ['Process', '进程'],
    runtimeServices: ['Services', '服务'],
    runtimeCache: ['Cache', '缓存'],
    runtimeFeatureQuery: ['Feature query', '特性查询'],
    runtimeFeatureEnum: ['Feature enumeration', '特性枚举'],
    runtimeResources: ['Resources', '资源'],
    disableFeatures: ['Disable feature filtering', '停用特性过滤'],
    disableResources: ['Disable resource filtering', '停用资源过滤'],
    restoreFilters: ['Restore filter choices', '恢复过滤选项'],
    moduleToggleHelp: ['Turn Yukari filtering on or off.', '开启或关闭 Yukari 过滤。'],
    moduleVersion: ['Version', '版本'],
    selectedTargets: ['Selected targets', '已选目标'],
    appsHelp: ['Choose which apps Yukari should filter.', '选择需要由 Yukari 过滤的应用。'],
    settingsHelp: ['Fine-tune filtering and module tools.', '调整过滤选项与模块工具。'],
    refresh: ['Refresh', '刷新'],
    language: ['Switch language', '切换语言'],
    theme: ['Change theme', '切换主题'],
    master: ['Enable filtering', '启用过滤'],
    retry: ['Retry', '重试'],
    filtering: ['Filtering', '过滤'],
    hideFeatures: ['Hide ROM features', '隐藏 ROM 特性'],
    featuresHelp: ['Filter Lineage feature queries and lists.', '过滤 Lineage 特性查询和列表。'],
    hideResources: ['Hide resources', '隐藏资源'],
    resourcesHelp: ['Filter Lineage resource names, IDs and values.', '过滤 Lineage 资源名、ID 和值。'],
    tools: ['Tools', '工具'],
    logs: ['Activity logs', '运行日志'],
    forceStop: ['Force stop targets', '强制停止目标应用'],
    reset: ['Reset to defaults', '恢复默认设置'],
    about: ['About Yukari', '关于 Yukari'],
    license: [
        'GPL-2.0-only. See LICENSE and LICENSING.md in the module ZIP for the license and additional WebUI permission.',
        'Yukari 使用 GPL-2.0-only。许可全文和 WebUI 附加许可见安装包中的 LICENSE 和 LICENSING.md。'
    ],
    apps: ['Target apps', '目标应用'],
    add: ['Add', '添加'],
    search: ['Search apps or packages', '搜索应用或包名'],
    clearSearch: ['Clear search', '清空搜索'],
    all: ['All', '全部'],
    selected: ['Selected', '已选'],
    stale: ['Stale', '失效'],
    bulk: ['Bulk', '批量'],
    selectAll: ['Select all', '全选'],
    clearAll: ['Clear all', '清空'],
    manualTitle: ['Add a target', '添加目标'],
    manualHelp: ['Enter a package name, or package:process for one process.', '输入包名，或使用 包名:进程名 指定单个进程。'],
    packageHint: ['Package or process name', '包名或进程名'],
    cancel: ['Cancel', '取消'],
    copyLogs: ['Copy logs', '复制日志'],
    refreshLogs: ['Refresh logs', '刷新日志'],
    close: ['Close', '关闭'],
    intro: ['Yukari hides custom ROM services, features and resources from selected apps.', 'Yukari 向已选应用隐藏自定义 ROM 的服务、特性与资源。'],
    keywords: ['Service keywords', '服务关键词'],
    copyPath: ['Copy configuration path', '复制配置路径'],
    github: ['GitHub project', 'GitHub 项目'],
    config: ['Config', '配置'],

    auto: ['System', '跟随系统'],
    light: ['Light', '浅色'],
    dark: ['Dark', '深色'],
    moduleEnabled: ['Module enabled', '模块已启用'],
    moduleDisabled: ['Module disabled', '模块已停用'],
    restartNeeded: ['Restart needed', '需要重启'],
    filteringOff: ['Filtering off', '过滤已关闭'],
    unavailable: ['Unavailable', '不可用'],
    runtimeReading: ['Reading boot record…', '正在读取启动记录…'],
    runtimeRecord: ['Boot record available', '有本次启动记录'],
    runtimeEmpty: ['No record from this boot', '本次启动暂无记录'],
    runtimeUnavailable: ['Runtime status unavailable', '运行时状态不可用'],
    runtimeChannel_off: ['Off', '未启用'],
    runtimeChannel_ready: ['Ready', '就绪'],
    runtimeChannel_partial: ['Partial', '部分可用'],
    runtimeChannel_unavailable: ['Unavailable', '不可用'],
    loading: ['Loading…', '正在加载…'],
    loadErrorText: ['Could not load module configuration. Try again.', '无法读取模块配置，请重试。'],
    invalidConfig: ['The runtime returned an invalid configuration.', '运行时返回的配置无效。'],
    invalidTargets: ['The configuration contains invalid targets.', '配置中包含无效目标。'],
    targetCount: [
        function (n) { return n + ' ' + (Number(n) === 1 ? 'target' : 'targets'); },
        function (n) { return n + ' 个目标'; }
    ],
    noVersion: ['Version unavailable', '版本不可用'],
    versionBuild: [
        function (version, code) {
            return code ? 'Version ' + version + ' · Build ' + code : 'Version ' + version;
        },
        function (version, code) {
            return code ? '版本 ' + version + ' · 构建 ' + code : '版本 ' + version;
        }
    ],
    authorValue: [
        function (value) { return 'Author · ' + value; },
        function (value) { return '作者 · ' + value; }
    ],
    noAuthor: ['Author unavailable', '作者信息不可用'],

    noApps: ['No apps found.', '没有找到应用。'],
    noSelected: ['No targets selected.', '尚未选择目标。'],
    noStale: ['No stale targets.', '没有失效目标。'],
    noMatch: ['No matching apps or packages.', '没有匹配的应用或包名。'],
    targetLabel: [
        function (label, pkg) { return 'Filter ' + label + ' (' + pkg + ')'; },
        function (label, pkg) { return '过滤 ' + label + '（' + pkg + '）'; }
    ],
    invalidTarget: [
        'Use a package name like com.example.app. Each dot-separated part must start with a letter. To target one process, add :process.',
        '请输入类似 com.example.app 的包名。每个点分段必须以字母开头。如需指定单个进程，请添加 :进程名。'
    ],
    duplicateTarget: ['That target is already selected.', '该目标已在列表中。'],
    addedTarget: [
        function (value) { return 'Added ' + value; },
        function (value) { return '已添加 ' + value; }
    ],
    selectedCount: [
        function (n) { return 'Selected ' + n + ' ' + (Number(n) === 1 ? 'target' : 'targets'); },
        function (n) { return '已选择 ' + n + ' 个目标'; }
    ],
    clearedCount: [
        function (n) { return 'Cleared ' + n + ' ' + (Number(n) === 1 ? 'target' : 'targets'); },
        function (n) { return '已清空 ' + n + ' 个目标'; }
    ],
    nothingToSelect: ['Everything shown is already selected.', '当前显示的目标均已选择。'],
    nothingToClear: ['There are no targets to clear.', '没有可清空的目标。'],
    undo: ['Undo', '撤销'],

    saving: ['Saving…', '正在保存…'],
    saved: ['Saved', '已保存'],
    saveFailed: ['Save failed', '保存失败'],
    saveError: [
        function (value) { return 'Could not save configuration. ' + value; },
        function (value) { return '无法保存配置。' + value; }
    ],
    readError: [
        function (value) { return 'Could not load configuration. ' + value; },
        function (value) { return '无法加载配置。' + value; }
    ],
    refreshed: ['Configuration refreshed.', '配置已刷新。'],
    retrySave: ['Retry save', '重试保存'],

    confirmClearTitle: ['Clear all targets?', '清空所有目标？'],
    confirmClearMessage: ['This removes every selected target from the configuration.', '这会从配置中移除所有已选目标。'],
    confirmResetTitle: ['Reset to defaults?', '恢复默认设置？'],
    confirmResetMessage: ['Filtering and both filters will be enabled, and all targets will be removed.', '将启用过滤及两个过滤项，并移除所有目标。'],
    confirmStopTitle: ['Force stop targets?', '强制停止目标应用？'],
    confirmStopMessage: ['Selected target apps will be stopped immediately.', '将立即停止已选目标应用。'],
    confirmDisable_featuresTitle: ['Disable feature filtering?', '停用特性过滤？'],
    confirmDisable_featuresMessage: ['Feature filtering will be turned off for all selected apps, and the current settings will be saved.', '将为所有已选应用关闭特性过滤并保存当前设置。'],
    confirmDisable_resourcesTitle: ['Disable resource filtering?', '停用资源过滤？'],
    confirmDisable_resourcesMessage: ['Resource filtering will be turned off for all selected apps, and the current settings will be saved.', '将为所有已选应用关闭资源过滤并保存当前设置。'],
    confirm: ['Confirm', '确认'],
    resetDone: ['Defaults restored.', '已恢复默认设置。'],
    noTargets: ['No targets selected.', '尚未选择目标。'],
    stopped: [
        function (n) { return 'Stopped ' + n + ' ' + (Number(n) === 1 ? 'target' : 'targets') + '.'; },
        function (n) { return '已停止 ' + n + ' 个目标。'; }
    ],
    stopFailed: [
        function (value) { return 'Force stop failed. ' + value; },
        function (value) { return '强制停止失败。' + value; }
    ],

    showDiagnostics: ['Diagnostics', '诊断摘要'],
    showLogs: ['Back to logs', '返回日志'],
    diagnosticNote: ['Includes process names and available crash events for selected apps. Events do not establish a cause.', '摘要含已选应用的进程名和可查到的崩溃记录，无法据此确定崩溃原因。'],
    readingLogs: ['Loading logs…', '正在读取日志…'],
    logLines: [
        function (n) { return n + ' ' + (Number(n) === 1 ? 'line' : 'lines'); },
        function (n) { return n + ' 行'; }
    ],
    noLogs: ['No Yukari logs yet.', '暂无 Yukari 日志。'],
    logFailed: [
        function (value) { return 'Could not read logs. ' + value; },
        function (value) { return '无法读取日志。' + value; }
    ],
    copiedLogs: ['Logs copied.', '日志已复制。'],
    copiedPath: ['Configuration path copied.', '配置路径已复制。'],
    copyFailed: ['Clipboard access failed.', '无法访问剪贴板。'],
    themeChanged: [
        function (value) { return 'Theme · ' + value; },
        function (value) { return '主题 · ' + value; }
    ],
    languageChanged: ['Language · English', '语言 · 简体中文']
};

function t(key) {
    const pair = messages[key];
    if (!pair) return key;
    const args = Array.prototype.slice.call(arguments, 1);
    const value = pair[language === 'zh' ? 1 : 0];
    return typeof value === 'function' ? value.apply(null, args) : value;
}

function translatePage() {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';

    document.querySelectorAll('[data-i18n]').forEach(function (node) {
        node.textContent = t(node.dataset.i18n);
    });

    document.querySelectorAll('[data-aria-label]').forEach(function (node) {
        node.setAttribute('aria-label', t(node.dataset.ariaLabel));
    });

    document.querySelectorAll('[data-placeholder]').forEach(function (node) {
        const value = t(node.dataset.placeholder);
        node.setAttribute('placeholder', value);
        if ('placeholder' in node) node.placeholder = value;
    });
}

function setLanguage(next) {
    language = YUKARI_LANGUAGES.includes(next) ? next : 'en';

    try {
        localStorage.setItem(YUKARI_LANGUAGE_KEY, language);
    } catch (_) {
        // Storage can be unavailable in restricted WebViews.
    }

    translatePage();
    return language;
}

function toggleLanguage() {
    return setLanguage(language === 'en' ? 'zh' : 'en');
}




