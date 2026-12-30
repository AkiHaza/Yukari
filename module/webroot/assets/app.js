'use strict';

const THEME_KEY = 'yukari.theme';
const THEMES = ['auto', 'light', 'dark'];
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+(?::[A-Za-z0-9._]+)?$/;
const RUNTIME_CHANNELS = [
    'services', 'cache', 'feature_query', 'feature_enum', 'resources',
];

const state = {
    ready: false,
    loading: false,
    dirty: false,
    failed: false,
    error: '',
    filter: 'all',
    view: 'module',
    query: '',
    info: {},
    runtimeStatus: null,
    runtimeStatusLoading: false,
    runtimeStatusRequest: 0,
    disabledFilters: new Set(),
    apps: [],
    labels: {},
    icons: {},
    targets: new Set(),
    flags: { enabled: true, hide_features: true, hide_resources: true },
    seed: '#7250A4',
    theme: readTheme(),
    saveTimer: 0,
    saveVersion: 0,
    saveQueue: Promise.resolve(),
    saveInFlight: null,
    saveStateTimer: 0,
    logsText: '',
    logStateKey: '',
    logStateValue: null,
};

const el = (id) => document.getElementById(id);
const runtime = window.YukariRuntime;
let currentSnack = null;
let snackTimer = 0;
let confirmAction = null;

function readTheme() {
    try {
        const value = localStorage.getItem(THEME_KEY);
        if (THEMES.includes(value)) return value;
    } catch (_) {
        // Theme preferences can be unavailable in restricted WebViews.
    }
    return 'auto';
}

function packageOf(target) {
    return target.split(':', 1)[0];
}

function uniqueValid(values) {
    return [...new Set((Array.isArray(values) ? values : []).filter(
        (value) => typeof value === 'string' && NAME_RE.test(value)
    ))];
}

function configSnapshot() {
    return {
        enabled: Boolean(state.flags.enabled),
        hide_features: Boolean(state.flags.hide_features),
        hide_resources: Boolean(state.flags.hide_resources),
        targets: [...state.targets].sort(),
    };
}

function applyLoaded(data) {
    if (!data || typeof data !== 'object' || !data.info || typeof data.info !== 'object') {
        throw new TypeError(t('invalidConfig'));
    }

    const targets = uniqueValid(data.targets);
    if (targets.length !== (Array.isArray(data.targets) ? new Set(data.targets).size : 0)) {
        throw new TypeError(t('invalidTargets'));
    }

    state.info = data.info;
    state.apps = uniqueValid(data.apps);
    state.targets = new Set(targets);
    state.labels = data.labels && typeof data.labels === 'object' && !Array.isArray(data.labels) ? data.labels : {};
    state.icons = data.icons && typeof data.icons === 'object' && !Array.isArray(data.icons) ? data.icons : {};
    state.seed = typeof data.seed === 'string' && /^#[\da-f]{6}$/i.test(data.seed) ? data.seed : '#7250A4';
    state.flags = {
        enabled: data.info.enabled !== 'false',
        hide_features: data.info.hide_features !== 'false',
        hide_resources: data.info.hide_resources !== 'false',
    };
    for (const setting of state.disabledFilters) {
        if (state.flags[setting]) state.disabledFilters.delete(setting);
    }
    state.dirty = false;
}

function normalizeRuntimeStatus(value) {
    const status = value && typeof value === 'object' ? value : {};
    const recordState = ['record', 'empty', 'unavailable'].includes(status.state)
        ? status.state
        : 'unavailable';
    const channels = {};

    RUNTIME_CHANNELS.forEach(function (channel) {
        channels[channel] = ['off', 'ready', 'partial', 'unavailable'].includes(status[channel])
            ? status[channel]
            : 'unavailable';
    });

    return {
        state: recordState,
        time: typeof status.time === 'string' ? status.time : '',
        process: typeof status.process === 'string' ? status.process : '',
        channels: channels,
    };
}

async function loadRuntimeStatus() {
    const request = ++state.runtimeStatusRequest;
    state.runtimeStatusLoading = true;
    renderRuntimeStatus();

    try {
        const result = await runtime?.status?.();
        if (request !== state.runtimeStatusRequest) return;
        state.runtimeStatus = normalizeRuntimeStatus(result);
    } catch (_) {
        if (request !== state.runtimeStatusRequest) return;
        state.runtimeStatus = null;
    } finally {
        if (request === state.runtimeStatusRequest) {
            state.runtimeStatusLoading = false;
            renderRuntimeStatus();
        }
    }
}

function canReload() {
    return !state.loading && !state.saveInFlight && !state.dirty && !state.saveTimer;
}

async function loadAll() {
    if (!runtime || typeof runtime.load !== 'function' || !canReload()) return false;

    void loadRuntimeStatus();
    state.loading = true;
    state.ready = false;
    state.failed = false;
    renderStatus();
    renderApps();

    try {
        const data = await runtime.load();
        applyLoaded(data);
        applyTheme(state.theme);
        state.ready = true;
        state.failed = false;
        state.error = '';
        renderAll();
        return true;
    } catch (error) {
        state.failed = true;
        state.error = error instanceof Error ? error.message : String(error);
        renderAll();
        return false;
    } finally {
        state.loading = false;
        renderStatus();
    }
}

function scheduleSave() {
    if (!state.ready) return;
    state.dirty = true;
    state.saveVersion += 1;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
        state.saveTimer = 0;
        void flushSave();
    }, 180);
    renderStatus();
}

function flushSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = 0;
    if (!state.ready || typeof (runtime && runtime.save) !== 'function') {
        return Promise.resolve(false);
    }
    if (state.saveInFlight) return state.saveInFlight;
    if (!state.dirty) return Promise.resolve(true);

    const task = async function () {
        let succeeded = true;

        while (state.dirty) {
            clearTimeout(state.saveTimer);
            state.saveTimer = 0;
            const version = state.saveVersion;
            const payload = configSnapshot();
            setSaveState('saving');
            renderStatus();

            try {
                await runtime.save(payload);
                if (version === state.saveVersion) {
                    state.dirty = false;
                    state.error = '';
                    setSaveState('saved');
                }
            } catch (error) {
                // An older failed snapshot must not strand edits already queued behind it.
                if (version !== state.saveVersion) continue;
                succeeded = false;
                state.dirty = true;
                setSaveState('saveFailed');
                snack('saveError', error instanceof Error ? error.message : String(error), {
                    label: 'retrySave',
                    run: function () { void flushSave(); },
                });
                break;
            }
        }

        return succeeded;
    };

    const operation = state.saveQueue.catch(function () {}).then(task);
    const request = operation.finally(function () {
        state.saveInFlight = null;
        renderStatus();
    });
    state.saveInFlight = request;
    state.saveQueue = request;
    renderStatus();
    return request.then(function (succeeded) {
        return succeeded && state.dirty ? flushSave() : succeeded;
    });
}

function flushSaveOnExit() {
    if (state.ready && state.dirty) void flushSave();
}

function setSaveState(key) {
    const host = el('save-state');
    host.hidden = false;
    host.dataset.message = key;
    host.textContent = t(key);

    clearTimeout(state.saveStateTimer);
    if (key === 'saved') {
        state.saveStateTimer = setTimeout(function () {
            if (host.dataset.message === 'saved') host.hidden = true;
        }, 1600);
    }
}

function applyTheme(mode) {
    state.theme = THEMES.includes(mode) ? mode : 'auto';

    if (runtime && typeof runtime.applyTheme === 'function') {
        runtime.applyTheme(state.theme, state.seed);
    }

    const prefersDark = window.matchMedia
        && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = state.theme === 'dark' || (state.theme === 'auto' && prefersDark);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
        themeColor.setAttribute('content', dark ? '#151219' : '#f8f4fb');
    }

    try {
        localStorage.setItem(THEME_KEY, state.theme);
    } catch (_) {
        // Theme preferences can be unavailable in restricted WebViews.
    }

    renderThemeIcon();
    el('theme-toggle').setAttribute('aria-label', t('theme') + ' · ' + t(state.theme));
}

function nextTheme() {
    return THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
}

function renderThemeIcon() {
    const tags = {
        auto: 'mdui-icon-brightness-auto--rounded',
        light: 'mdui-icon-light-mode--rounded',
        dark: 'mdui-icon-dark-mode--rounded',
    };
    el('theme-icon').replaceChildren(document.createElement(tags[state.theme]));
}

function rowModel() {
    const installed = new Set(state.apps);
    const names = new Set([...state.apps, ...state.targets]);
    const rows = [];

    for (const name of names) {
        const packageName = packageOf(name);
        const rawLabel = state.labels[packageName];
        const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : packageName;
        rows.push({
            name: name,
            packageName: packageName,
            label: label,
            installed: installed.has(packageName),
        });
    }

    return rows.sort(function (a, b) {
        return a.label.localeCompare(b.label) || a.name.localeCompare(b.name);
    });
}

function matchesQuery(row) {
    const query = state.query.trim().toLowerCase();
    return !query || row.label.toLowerCase().includes(query) || row.name.toLowerCase().includes(query);
}

function matchesFilter(row) {
    if (state.filter === 'selected') return state.targets.has(row.name);
    if (state.filter === 'stale') return !row.installed;
    return true;
}

function visibleRows() {
    return rowModel().filter(function (row) {
        return matchesQuery(row) && matchesFilter(row);
    });
}

function appIcon(row) {
    const icon = document.createElement('span');
    icon.className = 'app-icon';
    icon.setAttribute('aria-hidden', 'true');

    function showInitial() {
        const label = row.label === row.packageName ? row.packageName.split('.').pop() : row.label;
        icon.replaceChildren(document.createTextNode(Array.from(label)[0]?.toUpperCase() || '?'));
        icon.classList.add('is-fallback');
    }

    const src = state.icons[row.packageName];
    if (row.installed && src) {
        const image = document.createElement('img');
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', showInitial, { once: true });
        image.src = src;
        icon.append(image);
    } else {
        showInitial();
    }
    return icon;
}

function appRow(row) {
    const rowElement = document.createElement('div');
    rowElement.className = 'app-row';
    rowElement.classList.toggle('is-selected', state.targets.has(row.name));

    const meta = document.createElement('span');
    meta.className = 'app-meta';

    const name = document.createElement('span');
    name.className = 'app-name';
    name.textContent = row.label;

    const pkg = document.createElement('span');
    pkg.className = 'app-package';
    pkg.textContent = row.name;

    const check = document.createElement('mdui-checkbox');
    check.className = 'app-check';
    check.dataset.pkg = row.name;
    if (state.targets.has(row.name)) check.setAttribute('checked', '');
    if (!state.ready) check.setAttribute('disabled', '');
    check.setAttribute('aria-label', t('targetLabel', row.label, row.name));

    meta.append(name, pkg);
    rowElement.append(appIcon(row), meta, check);
    return rowElement;
}

function renderApps() {
    const matching = state.ready ? rowModel().filter(matchesQuery) : [];
    const rows = state.ready ? matching.filter(matchesFilter) : [];
    const fragment = document.createDocumentFragment();

    rows.forEach(function (row) {
        fragment.append(appRow(row));
    });
    el('app-list').replaceChildren(fragment);

    el('count-all').textContent = String(matching.length);
    el('count-selected').textContent = String(matching.filter(function (row) {
        return state.targets.has(row.name);
    }).length);
    el('count-stale').textContent = String(matching.filter(function (row) {
        return !row.installed;
    }).length);

    const empty = el('app-empty');
    el('clear-search').hidden = !state.query;
    empty.hidden = rows.length > 0 || (!state.failed && !state.ready);
    if (empty.hidden) return;

    empty.textContent = state.failed
        ? t('loadErrorText')
        : state.query.trim()
            ? t('noMatch')
            : state.filter === 'selected'
                ? t('noSelected')
                : state.filter === 'stale'
                    ? t('noStale')
                    : t('noApps');
}

function statusKey() {
    if (state.loading) return 'loading';
    if (!state.ready) return 'unavailable';
    if (state.info.module === 'pending') return 'restartNeeded';
    if (state.info.module === 'disabled') return 'moduleDisabled';
    return state.flags.enabled ? 'moduleEnabled' : 'filteringOff';
}

function renderStatus() {
    const key = statusKey();
    el('hero-state').dataset.i18n = key;
    el('hero-state').textContent = t(key);
    el('hero-version').textContent = state.ready && state.info.version ? 'v' + state.info.version : '—';
    el('hero-targets').textContent = state.ready ? t('targetCount', state.targets.size) : '—';
    el('backup-notice').hidden = !state.ready || state.info.backup !== 'true';

    el('preview-badge').hidden = !(runtime && runtime.preview);
    el('loading').hidden = !state.loading;
    el('load-error').hidden = !state.failed;
    el('error-message').textContent = state.error ? t('readError', state.error) : t('loadErrorText');

    el('toggle-enabled').checked = state.ready && state.flags.enabled;
    el('toggle-features').checked = state.ready && state.flags.hide_features;
    el('toggle-resources').checked = state.ready && state.flags.hide_resources;

    const blocked = !state.ready || state.loading || state.failed;
    el('toggle-enabled').disabled = blocked;
    el('toggle-features').disabled = blocked || !state.flags.enabled;
    el('toggle-resources').disabled = blocked || !state.flags.enabled;
    el('add-manual').disabled = blocked;
    el('search').disabled = blocked;
    el('clear-search').disabled = blocked;
    el('clear-search').hidden = !state.query;
    document.querySelectorAll('[data-filter]').forEach(function (button) {
        button.disabled = blocked;
    });
    el('bulk-menu').disabled = blocked;
    el('select-all').disabled = blocked;
    el('clear-all').disabled = blocked;
    el('action-reset').disabled = blocked;
    el('action-force-stop').disabled = blocked || !state.targets.size;
    el('open-logs').disabled = blocked;
    el('refresh').disabled = !canReload();
    renderRuntimeStatus();
}

function renderRuntimeStatus() {
    const status = state.runtimeStatus;
    const record = !state.runtimeStatusLoading && status?.state === 'record';
    let summary;

    if (state.runtimeStatusLoading) summary = t('runtimeReading');
    else if (record) summary = t('runtimeRecord');
    else if (status?.state === 'empty') summary = t('runtimeEmpty');
    else summary = t('runtimeUnavailable');

    el('runtime-status-state').textContent = summary;
    el('runtime-meta').hidden = !record;
    el('runtime-time-row').hidden = !record || !status.time;
    el('runtime-process-row').hidden = !record || !status.process;
    el('runtime-channels').hidden = !record;
    el('runtime-time').textContent = record ? status.time : '';
    el('runtime-process').textContent = record ? status.process : '';

    RUNTIME_CHANNELS.forEach(function (channel) {
        const node = el('runtime-' + channel.replace('_', '-'));
        const value = record ? status.channels[channel] : '';
        node.dataset.state = value || 'neutral';
        node.textContent = value ? t('runtimeChannel_' + value) : '—';
    });

    const featureFailure = record && ['feature_query', 'feature_enum'].some(function (channel) {
        return ['partial', 'unavailable'].includes(status.channels[channel]);
    });
    const resourceFailure = record && ['partial', 'unavailable'].includes(status.channels.resources);
    const ready = state.ready && !state.loading;
    const showFeatures = ready && state.flags.hide_features && featureFailure;
    const showResources = ready && state.flags.hide_resources && resourceFailure;
    const showRestore = ready && [...state.disabledFilters].some((setting) => !state.flags[setting]);
    el('disable-features').hidden = !showFeatures;
    el('disable-resources').hidden = !showResources;
    el('restore-filters').hidden = !showRestore;
    el('runtime-actions').hidden = !(showFeatures || showResources || showRestore);
}

function setView(view) {
    if (!['module', 'apps', 'settings'].includes(view)) return;
    state.view = view;
    document.querySelectorAll('[data-page-view]').forEach(function (page) {
        const active = page.dataset.pageView === view;
        page.hidden = !active;
        page.classList.toggle('is-active', active);
    });
    const nav = el('bottom-nav');
    if (nav && nav.value !== view) nav.value = view;
    window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderAbout() {
    el('about-version').textContent = state.ready && state.info.version
        ? t('versionBuild', state.info.version, state.info.code || '')
        : t('noVersion');
    el('about-author').textContent = state.ready && state.info.author
        ? t('authorValue', state.info.author)
        : t('noAuthor');
    el('config-path').textContent = state.ready && state.info.path ? state.info.path : '—';
}

function renderFilters() {
    document.querySelectorAll('[data-filter]').forEach(function (button) {
        const active = button.dataset.filter === state.filter;
        button.variant = active ? 'tonal' : 'text';
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
    });
}

function renderAll() {
    translatePage();
    renderStatus();
    renderFilters();
    renderApps();
    renderAbout();
    renderThemeIcon();
    renderLogState();
    setView(state.view);

    el('language-toggle').setAttribute('aria-label', t('language'));
    el('theme-toggle').setAttribute('aria-label', t('theme') + ' · ' + t(state.theme));

    if (el('save-state').dataset.message) {
        el('save-state').textContent = t(el('save-state').dataset.message);
    }

    if (currentSnack) renderSnack();
    if (confirmAction) {
        el('confirm-title').textContent = t(confirmAction.titleKey);
        el('confirm-message').textContent = t(confirmAction.messageKey);
        el('confirm-ok').textContent = t('confirm');
    }
}

function disableOptionalFilter(kind) {
    const setting = kind === 'features' ? 'hide_features' : 'hide_resources';
    if (!state.ready || !state.flags[setting]) return;

    confirmDanger('confirmDisable_' + kind + 'Title', 'confirmDisable_' + kind + 'Message', function () {
        if (!state.ready || el('disable-' + kind).hidden) return;
        state.disabledFilters.add(setting);
        state.flags[setting] = false;
        scheduleSave();
    });
}

function restoreOptionalFilters() {
    if (!state.ready || el('restore-filters').hidden) return;
    for (const setting of state.disabledFilters) state.flags[setting] = true;
    state.disabledFilters.clear();
    scheduleSave();
}

function renderLogState() {
    if (!state.logStateKey) return;
    el('log-state').textContent = t(state.logStateKey, state.logStateValue);
    if (state.logStateKey === 'noLogs') el('logs').textContent = t('noLogs');
    if (state.logStateKey === 'logFailed') el('logs').textContent = t('logFailed', state.logStateValue);
}

function showSnack() {
    const bar = el('snackbar');
    bar.autoCloseDelay = 0;
    bar.open = true;
    clearTimeout(snackTimer);
    snackTimer = setTimeout(function () {
        bar.open = false;
        currentSnack = null;
    }, currentSnack && currentSnack.action ? 9000 : 3600);
}

function renderSnack() {
    if (!currentSnack) return;
    el('snackbar-text').textContent = t(currentSnack.key, currentSnack.value);

    const action = el('snackbar-action');
    action.hidden = !currentSnack.action;
    if (currentSnack.action) action.textContent = t(currentSnack.action.label);
}

function snack(key, value, action) {
    currentSnack = { key: key, value: value, action: action || null };
    renderSnack();
    showSnack();
}

function showDialog(id) {
    el(id).open = true;
}

function closeDialog(dialog) {
    if (dialog) dialog.open = false;
}

function confirmDanger(titleKey, messageKey, run) {
    confirmAction = { titleKey: titleKey, messageKey: messageKey, run: run };
    el('confirm-title').textContent = t(titleKey);
    el('confirm-message').textContent = t(messageKey);
    el('confirm-ok').textContent = t('confirm');
    showDialog('confirm-dialog');
}

function setFilter(value) {
    state.filter = ['all', 'selected', 'stale'].includes(value) ? value : 'all';
    renderFilters();
    renderApps();
}

function updateTarget(name, checked) {
    if (!state.ready || !NAME_RE.test(name)) return;

    if (checked) state.targets.add(name);
    else state.targets.delete(name);

    let sourceCheck = null;
    el('app-list').querySelectorAll('.app-row').forEach(function (row) {
        const checkbox = row.querySelector('.app-check');
        if (checkbox.dataset.pkg === name) {
            sourceCheck = checkbox;
            row.classList.toggle('is-selected', checked);
        }
    });

    const matching = rowModel().filter(matchesQuery);
    el('count-selected').textContent = String(matching.filter(function (row) {
        return state.targets.has(row.name);
    }).length);

    scheduleSave();
    renderStatus();
    if (state.filter === 'selected') {
        Promise.resolve(sourceCheck && sourceCheck.updateComplete).then(function () {
            setTimeout(renderApps, 0);
        });
    }
}

function selectVisible() {
    const changed = visibleRows().filter(function (row) {
        return !state.targets.has(row.name);
    }).map(function (row) {
        return row.name;
    });

    if (!changed.length) {
        snack('nothingToSelect');
        return;
    }

    changed.forEach(function (name) {
        state.targets.add(name);
    });
    scheduleSave();
    renderAll();

    snack('selectedCount', changed.length, {
        label: 'undo',
        run: function () {
            changed.forEach(function (name) {
                state.targets.delete(name);
            });
            scheduleSave();
            renderAll();
        },
    });
}

function clearTargets() {
    if (!state.targets.size) {
        snack('nothingToClear');
        return;
    }

    confirmDanger('confirmClearTitle', 'confirmClearMessage', function () {
        const snapshot = new Set(state.targets);
        state.targets.clear();
        scheduleSave();
        renderAll();

        snack('clearedCount', snapshot.size, {
            label: 'undo',
            run: function () {
                state.targets = new Set(snapshot);
                scheduleSave();
                renderAll();
            },
        });
    });
}

function openManual() {
    el('manual-input').value = '';
    el('manual-error').hidden = true;
    showDialog('manual-dialog');
    queueMicrotask(function () { el('manual-input').focus(); });
}

function submitManual() {
    const input = el('manual-input');
    const value = String(input.value || '').trim();

    if (!NAME_RE.test(value)) {
        el('manual-error').textContent = t('invalidTarget');
        el('manual-error').hidden = false;
        input.focus();
        return;
    }

    if (state.targets.has(value)) {
        el('manual-error').textContent = t('duplicateTarget');
        el('manual-error').hidden = false;
        input.focus();
        return;
    }

    state.targets.add(value);
    closeDialog(el('manual-dialog'));
    state.filter = 'all';
    state.query = '';
    el('search').value = '';
    scheduleSave();
    renderAll();
    snack('addedTarget', value);
}

let logRequest = 0;
let showingDiagnostics = false;

async function loadLogs(diagnostics = false) {
    if (!state.ready) return;
    showingDiagnostics = diagnostics;
    const toggle = el('diagnostic-toggle');
    toggle.dataset.i18n = diagnostics ? 'showLogs' : 'showDiagnostics';
    toggle.textContent = t(toggle.dataset.i18n);
    el('diagnostic-note').hidden = !diagnostics;
    el('logs').textContent = '';
    state.logsText = '';

    const request = ++logRequest;
    el('refresh-logs').disabled = true;
    el('copy-logs').disabled = true;
    el('log-state').textContent = t('readingLogs');
    state.logStateKey = 'readingLogs';
    state.logStateValue = null;

    try {
        const text = String(await (diagnostics ? runtime.diagnostics() : runtime.logs())).trim();
        if (request !== logRequest) return;
        state.logsText = text;
        state.logStateKey = text ? 'logLines' : 'noLogs';
        state.logStateValue = text ? text.split(/\r?\n/).length : null;
        renderLogState();
        if (text) el('logs').textContent = text;
        el('copy-logs').disabled = !text;
    } catch (error) {
        if (request !== logRequest) return;
        const message = error instanceof Error ? error.message : String(error);
        state.logsText = '';
        state.logStateKey = 'logFailed';
        state.logStateValue = message;
        renderLogState();
    } finally {
        if (request === logRequest) {
            el('refresh-logs').disabled = false;
            el('copy-logs').disabled = !state.logsText;
        }
    }
}

async function copyText(text, successKey) {
    try {
        await navigator.clipboard.writeText(text);
        snack(successKey);
    } catch (_) {
        snack('copyFailed');
    }
}

function resetDefaults() {
    confirmDanger('confirmResetTitle', 'confirmResetMessage', function () {
        const previousFlags = { ...state.flags };
        const previousTargets = new Set(state.targets);
        state.flags = { enabled: true, hide_features: true, hide_resources: true };
        state.targets.clear();
        scheduleSave();
        renderAll();

        snack('resetDone', null, {
            label: 'undo',
            run: function () {
                state.flags = previousFlags;
                state.targets = new Set(previousTargets);
                scheduleSave();
                renderAll();
            },
        });
    });
}

function forceStopTargets() {
    if (!state.targets.size) {
        snack('noTargets');
        return;
    }

    confirmDanger('confirmStopTitle', 'confirmStopMessage', async function () {
        el('action-force-stop').disabled = true;
        try {
            const count = await runtime.forceStop();
            snack('stopped', count);
        } catch (error) {
            snack('stopFailed', error instanceof Error ? error.message : String(error));
        } finally {
            renderStatus();
        }
    });
}

function bindEvents() {
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') flushSaveOnExit();
    });
    window.addEventListener('pagehide', flushSaveOnExit);
    window.addEventListener('beforeunload', flushSaveOnExit);

    el('bottom-nav').addEventListener('change', function (event) {
        setView(String(event.currentTarget.value || 'module'));
    });

    el('refresh').addEventListener('click', async function () {
        if (await loadAll()) snack('refreshed');
    });

    el('retry').addEventListener('click', function () { void loadAll(); });

    el('language-toggle').addEventListener('click', function () {
        toggleLanguage();
        renderAll();
        snack('languageChanged');
    });

    el('theme-toggle').addEventListener('click', function () {
        applyTheme(nextTheme());
        snack('themeChanged', t(state.theme));
    });

    if (window.matchMedia) {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const updateAutoTheme = function () {
            if (state.theme === 'auto') applyTheme('auto');
        };
        if (media.addEventListener) media.addEventListener('change', updateAutoTheme);
        else if (media.addListener) media.addListener(updateAutoTheme);
    }

    el('toggle-enabled').addEventListener('change', function (event) {
        state.flags.enabled = event.currentTarget.checked;
        scheduleSave();
        renderAll();
    });

    el('toggle-features').addEventListener('change', function (event) {
        state.disabledFilters.delete('hide_features');
        state.flags.hide_features = event.currentTarget.checked;
        scheduleSave();
        renderAll();
    });

    el('toggle-resources').addEventListener('change', function (event) {
        state.disabledFilters.delete('hide_resources');
        state.flags.hide_resources = event.currentTarget.checked;
        scheduleSave();
        renderAll();
    });

    el('disable-features').addEventListener('click', function () {
        disableOptionalFilter('features');
    });

    el('disable-resources').addEventListener('click', function () {
        disableOptionalFilter('resources');
    });
    el('restore-filters').addEventListener('click', restoreOptionalFilters);

    document.querySelectorAll('.setting-row').forEach(function (row) {
        row.addEventListener('click', function (event) {
            if (event.target.closest('mdui-switch')) return;
            const toggle = row.querySelector('mdui-switch');
            if (!toggle || toggle.disabled || !state.ready) return;

            event.preventDefault();
            toggle.checked = !toggle.checked;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    el('search').addEventListener('input', function (event) {
        state.query = String(event.currentTarget.value || '');
        renderApps();
    });

    el('clear-search').addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        el('search').value = '';
        state.query = '';
        renderApps();
        el('search').focus();
    });

    document.querySelectorAll('[data-filter]').forEach(function (button) {
        button.addEventListener('click', function () { setFilter(button.dataset.filter); });
    });

    el('app-list').addEventListener('change', function (event) {
        const check = event.target.closest('.app-check');
        if (check) updateTarget(check.dataset.pkg, check.checked);
    });

    el('app-list').addEventListener('click', function (event) {
        if (event.target.closest('mdui-checkbox')) return;

        const row = event.target.closest('.app-row');
        const check = row && row.querySelector('.app-check');
        if (!check) return;

        event.preventDefault();
        check.checked = !check.checked;
        check.dispatchEvent(new Event('change', { bubbles: true }));
    });

    el('select-all').addEventListener('click', selectVisible);
    el('clear-all').addEventListener('click', clearTargets);
    el('add-manual').addEventListener('click', openManual);
    el('manual-confirm').addEventListener('click', submitManual);

    el('manual-input').addEventListener('input', function () {
        el('manual-error').hidden = true;
    });

    el('manual-input').addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            submitManual();
        }
    });

    el('open-logs').addEventListener('click', function () {
        showDialog('logs-dialog');
        void loadLogs();
    });

    el('refresh-logs').addEventListener('click', function () { void loadLogs(showingDiagnostics); });
    el('diagnostic-toggle').addEventListener('click', function () { void loadLogs(!showingDiagnostics); });

    el('copy-logs').addEventListener('click', function () {
        if (state.logsText) void copyText(state.logsText, 'copiedLogs');
    });

    el('open-about').addEventListener('click', function () { showDialog('about-dialog'); });

    el('copy-path').addEventListener('click', function () {
        const path = el('config-path').textContent;
        if (path && path !== '—') void copyText(path, 'copiedPath');
    });

    el('action-reset').addEventListener('click', resetDefaults);
    el('action-force-stop').addEventListener('click', forceStopTargets);

    document.querySelectorAll('[data-close]').forEach(function (button) {
        button.addEventListener('click', function () {
            closeDialog(button.closest('mdui-dialog'));
        });
    });

    el('confirm-cancel').addEventListener('click', function () {
        confirmAction = null;
        closeDialog(el('confirm-dialog'));
    });

    el('confirm-ok').addEventListener('click', async function () {
        const confirmation = confirmAction;
        confirmAction = null;
        closeDialog(el('confirm-dialog'));
        if (confirmation) await confirmation.run();
    });

    el('confirm-dialog').addEventListener('closed', function () {
        confirmAction = null;
    });

    el('snackbar').addEventListener('action-click', function () {
        const action = currentSnack && currentSnack.action;
        if (!action) return;
        clearTimeout(snackTimer);
        el('snackbar').open = false;
        currentSnack = null;
        if (action.run) action.run();
    });
}

function boot() {
    translatePage();
    bindEvents();
    applyTheme(state.theme);
    renderAll();
    void loadAll();
}

boot();
