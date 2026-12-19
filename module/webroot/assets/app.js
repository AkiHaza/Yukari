'use strict';

// Yukari WebUI. Commands use the root manager's native ksu.exec bridge.

const MODULE_ID = 'Yukari';
const MODULE_DIRS = [`/data/adb/modules/${MODULE_ID}`, `/data/adb/modules_update/${MODULE_ID}`];
const KEYWORDS = ['lineage', 'crdroid', 'aospa', 'pixelexperience', 'omnirom', 'protonaosp', 'profile'];
const NAME_RE = /^[A-Za-z0-9._]+(:[A-Za-z0-9._]+)?$/;
const THEME_KEY = 'yukari.theme';
const THEMES = { auto: '跟随系统', light: '浅色', dark: '深色' };

const state = {
    dir: '',
    module: '',
    view: 'apps',
    saving: false,
    version: '',
    author: '',
    code: '',
    flags: { enabled: true, hide_features: true, hide_resources: true },
    targets: new Set(),
    apps: [],
    appInfo: new Map(),
    filter: 'all',
    query: '',
    searching: false,
    searchOrigin: 0,
    ready: false,
    failed: false,
    loading: false,
    theme: readTheme(),
    saveTimer: 0,
    saveStateTimer: 0,
};

const el = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ bridge */

let callbackCounter = 0;

function exec(command) {
    return new Promise((resolve, reject) => {
        const bridge = window.ksu;
        if (!bridge || typeof bridge.exec !== 'function') {
            reject(new Error('未检测到 root 桥接，请在模块 WebUI 中打开'));
            return;
        }
        const callbackName = `yukari_exec_${Date.now()}_${callbackCounter++}`;
        const cleanup = () => {
            clearTimeout(watchdog);
            delete window[callbackName];
        };
        const watchdog = setTimeout(() => {
            cleanup();
            reject(new Error('命令超时，请重试'));
        }, 20000);
        window[callbackName] = (errno, stdout, stderr) => {
            cleanup();
            resolve({ errno: Number(errno), stdout: stdout || '', stderr: stderr || '' });
        };
        try {
            // Android's JavascriptInterface accepts strings, not JS objects/functions.
            bridge.exec(command, '{}', callbackName);
        } catch (error) {
            cleanup();
            reject(error);
        }
    });
}

async function sh(command) {
    const result = await exec(command);
    if (result.errno !== 0) {
        throw new Error(result.stderr.trim() || `命令退出码 ${result.errno}`);
    }
    return result.stdout;
}

/* -------------------------------------------------------------------- data */

function parseKV(text) {
    const out = {};
    for (const line of text.split('\n')) {
        const index = line.indexOf('=');
        if (index <= 0) continue;
        out[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
    return out;
}

function splitLines(text) {
    return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

function packageOf(target) {
    return target.split(':', 1)[0];
}

function loadAppInfo(targets, userId) {
    const packages = new Set(targets.map(packageOf));
    const providers = [];
    try {
        if (typeof window.ksu?.pm === 'function') providers.push(window.ksu.pm());
    } catch (error) {
        console.warn('Package manager bridge unavailable', error);
    }
    providers.push(window.ksu);
    for (const api of providers) {
        if (!api || typeof api.getPackagesInfo !== 'function') continue;
        try {
            const entries = JSON.parse(api.getPackagesInfo(JSON.stringify([...packages])));
            if (!Array.isArray(entries)) continue;
            const apps = new Map();
            for (const entry of entries) {
                if (!entry || entry.error || !packages.has(entry.packageName)) continue;
                const entryUser = Number.isInteger(entry.userId) ? entry.userId
                    : Number.isInteger(entry.uid) ? Math.floor(entry.uid / 100000) : userId;
                if (entryUser !== userId || typeof entry.appLabel !== 'string') continue;
                const label = entry.appLabel.trim();
                if (label) apps.set(entry.packageName, { label });
            }
            return apps;
        } catch (error) {
            console.warn('Unable to read app names', error);
        }
    }
    return new Map();
}

async function resolveDir() {
    const script = `for d in ${MODULE_DIRS.join(' ')}; do if [ -f "$d/webui.sh" ]; then echo "$d"; break; fi; done`;
    const found = (await sh(script)).trim().split('\n').filter(Boolean)[0];
    if (!MODULE_DIRS.includes(found)) throw new Error('未找到 Yukari 模块后端');
    return found;
}

async function loadAll() {
    if (state.loading || state.saving || state.saveTimer) return false;
    state.loading = true;
    logRequest++;
    el('logs').textContent = '';
    el('log-state').textContent = '正在连接…';
    el('copy-logs').disabled = true;
    el('refresh-logs').disabled = true;
    state.ready = false;
    state.failed = false;
    renderAll();
    try {
        const dir = await resolveDir();
        const info = parseKV(await sh(`sh ${dir}/webui.sh info`));
        if (info.config !== 'ready') throw new Error('配置文件不存在或不可读');
        const targets = splitLines(await sh(`sh ${dir}/webui.sh targets`)).filter((name) => NAME_RE.test(name));
        const apps = splitLines(await sh(`sh ${dir}/webui.sh apps`)).filter((name) => NAME_RE.test(name));
        const appInfo = loadAppInfo([...apps, ...targets], Number(info.user || 0));
        state.dir = dir;
        state.module = info.module;
        state.version = info.version || '';
        state.code = info.code || '';
        state.author = info.author || state.author;
        state.flags.enabled = info.enabled !== 'false';
        state.flags.hide_features = info.hide_features !== 'false';
        state.flags.hide_resources = info.hide_resources !== 'false';
        state.targets = new Set(targets);
        state.apps = apps;
        state.appInfo = appInfo;
        state.ready = true;
        el('save-state').classList.remove('is-visible');
        state.failed = false;
        el('config-path').textContent = `${state.dir}/config.json`;
    } catch (error) {
        state.failed = true;
        el('log-state').textContent = '未连接';
        el('logs').textContent = '无法读取模块配置，请刷新重试。';
        snack(`读取配置失败：${error.message}`, null);
    } finally {
        state.loading = false;
        renderAll();
    }
    if (state.ready && state.view === 'settings') loadLogs();
    return state.ready;
}

// Logcat is read on demand, separately from the configuration transaction.
let logRequest = 0;

async function loadLogs() {
    if (!state.ready) return;
    const request = ++logRequest;
    const box = el('logs');
    const status = el('log-state');
    el('refresh-logs').disabled = true;
    el('copy-logs').disabled = true;
    status.textContent = '读取中…';
    try {
        const text = (await sh(`sh ${state.dir}/webui.sh logs`)).trim();
        if (request !== logRequest) return;
        status.textContent = text ? `最近 ${text.split('\n').length} 行` : '暂无日志';
        box.textContent = text || '还没有 Yukari 日志。启动已选应用后，可刷新查看。';
        box.scrollTop = box.scrollHeight;
        el('copy-logs').disabled = !text;
    } catch (error) {
        if (request !== logRequest) return;
        status.textContent = '读取失败';
        box.textContent = `无法读取 Yukari 日志：${error.message}`;
    } finally {
        if (request === logRequest) el('refresh-logs').disabled = false;
    }
}

function buildConfig() {
    return JSON.stringify({ ...state.flags, targets: [...state.targets].sort() }, null, 2);
}

function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(persist, 240);
    updateActions();
}

let saveQueue = Promise.resolve();

async function persist() {
    clearTimeout(state.saveTimer);
    state.saveTimer = 0;
    if (!state.ready) return;
    state.saving = true;
    updateActions();
    const command = `sh ${state.dir}/webui.sh save '${buildConfig()}'`;
    // Each save replaces the same config file; keep writes in UI order.
    const save = saveQueue.catch(() => {}).then(() => sh(command));
    saveQueue = save;
    setSaveState('保存中…');
    try {
        await save;
        if (save === saveQueue && !state.saveTimer) setSaveState('已保存');
    } catch (error) {
        if (save !== saveQueue || state.saveTimer) return;
        setSaveState('保存失败');
        snack(`保存失败：${error.message}`, { label: '重试', run: persist });
    } finally {
        if (save === saveQueue) {
            state.saving = false;
            updateActions();
        }
    }
}

/* ------------------------------------------------------------------- theme */

function readTheme() {
    try {
        const stored = localStorage.getItem(THEME_KEY);
        if (Object.keys(THEMES).includes(stored)) return stored;
    } catch (error) {
        /* storage may be unavailable in restricted WebViews */
    }
    return 'auto';
}

function nextTheme() {
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    if (state.theme === 'auto') return dark ? 'light' : 'dark';
    if (state.theme === (dark ? 'dark' : 'light')) return 'auto';
    return dark ? 'dark' : 'light';
}

function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const button = el('theme-toggle');
    const next = nextTheme();
    button.querySelector('.icon').textContent = { light: 'light_mode', dark: 'dark_mode', auto: 'routine' }[next];
    button.setAttribute('aria-label', '当前主题：' + THEMES[theme] + '，切换到' + THEMES[next]);
    try {
        localStorage.setItem(THEME_KEY, theme);
    } catch (error) {
        /* ignore */
    }
}

/* ------------------------------------------------------------------ render */

function rowModel() {
    const known = new Set(state.apps);
    const names = new Set([...state.apps, ...state.targets]);
    const rows = [];
    for (const name of names) {
        const packageName = packageOf(name);
        const info = state.appInfo.get(packageName);
        rows.push({
            name, packageName,
            label: info?.label || packageName,
            installed: known.has(packageName) || Boolean(info),
        });
    }
    rows.sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
    return rows;
}

function matchesQuery(row, query) {
    return !query || row.label.toLowerCase().includes(query) || row.name.toLowerCase().includes(query);
}

function matchesFilter(row) {
    if (state.filter === 'selected') return state.targets.has(row.name);
    if (state.filter === 'stale') return !row.installed;
    return true;
}

function visibleRows() {
    const query = state.query.trim().toLowerCase();
    return rowModel().filter(row => matchesQuery(row, query) && matchesFilter(row));
}

function rowElement(row) {
    const selected = state.targets.has(row.name);
    const item = document.createElement('li');
    item.className = 'list__item';

    const label = document.createElement('label');
    label.className = `app-row${selected ? ' is-on' : ''}`;

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'app-check';
    check.checked = selected;
    check.disabled = !state.ready;
    check.dataset.pkg = row.name;
    check.setAttribute('aria-label', `屏蔽 ${row.label}（${row.name}）`);

    const icon = document.createElement('img');
    icon.className = 'app-icon';
    icon.alt = '';
    icon.width = 40;
    icon.height = 40;
    icon.loading = 'lazy';
    icon.decoding = 'async';
    icon.addEventListener('load', () => icon.classList.add('loaded'), { once: true });
    icon.addEventListener('error', () => { icon.src = 'assets/app-placeholder.svg'; }, { once: true });
    icon.src = row.installed ? `ksu://icon/${encodeURIComponent(row.packageName)}` : 'assets/app-placeholder.svg';

    const body = document.createElement('span');
    body.className = 'app-body';
    const name = document.createElement('span');
    name.className = 'app-name';
    name.textContent = row.label;
    name.title = row.label;
    const meta = document.createElement('span');
    meta.className = 'app-meta';
    meta.textContent = row.name;
    meta.hidden = row.name === row.label;
    body.append(name, meta);

    label.classList.toggle('one-line', meta.hidden);
    label.append(check, icon, body);

    if (!row.installed) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = '未安装';
        label.append(badge);
    }

    item.append(label);
    return item;
}

// Keep the loaded icons and checkbox nodes when the query or filter changes.
let listEntries = [];

function renderList() {
    const fragment = document.createDocumentFragment();
    listEntries = (state.ready ? rowModel() : []).map(row => {
        const item = rowElement(row);
        fragment.append(item);
        return { row, item };
    });
    el('app-list').replaceChildren(fragment);
    applyFilters();
}

function applyFilters() {
    const query = state.query.trim().toLowerCase();
    let all = 0, selected = 0, stale = 0, visible = 0;
    let last;
    for (const { row, item } of listEntries) {
        const match = matchesQuery(row, query);
        if (match) {
            all++;
            if (state.targets.has(row.name)) selected++;
            if (!row.installed) stale++;
        }
        const hidden = !match || !matchesFilter(row);
        if (item.hidden !== hidden) item.hidden = hidden;
        item.classList.toggle('is-first', !hidden && !visible);
        item.classList.remove('is-last');
        if (!hidden) {
            last = item;
            visible++;
        }
    }
    last?.classList.add('is-last');
    el('count-all').textContent = state.ready ? String(all) : '—';
    el('count-selected').textContent = state.ready ? String(selected) : '—';
    el('count-stale').textContent = state.ready ? String(stale) : '—';
    el('app-heading').textContent = state.searching ? `搜索结果 · ${visible}` : '应用选择';

    const skeleton = el('app-skeleton');
    skeleton.hidden = state.ready || state.failed;

    const empty = el('app-empty');
    const busy = !state.ready && !state.failed;
    empty.hidden = visible > 0 || busy;
    el('retry').hidden = !state.failed;
    if (!empty.hidden) {
        const title = empty.querySelector('.empty__title');
        const body = empty.querySelector('.empty__body');
        if (state.failed) {
            title.textContent = '无法读取模块配置';
            body.textContent = '确认模块已安装，并在 root 管理器内置的 WebUI 中打开此页面。';
        } else {
            if (!query && state.filter !== 'all') {
                title.textContent = state.filter === 'stale' ? '没有失效规则' : '尚未选择应用';
                body.textContent = state.filter === 'stale' ? '所有规则都能匹配到已安装的应用。' : '切换到「全部」选择应用，或手动添加包名。';
                return;
            }
            title.textContent = '没有匹配的应用';
            body.textContent = '换个关键词，或用「手动添加」直接写入包名。';
        }
    }
}

// A refresh or force-stop must not race the debounced config write.
function updateActions() {
    const busy = state.saving || Boolean(state.saveTimer);
    el('refresh').disabled = state.loading || busy;
    el('action-force-stop').disabled = !state.ready || busy || !state.targets.size;
}

function renderSummary() {
    const status = !state.ready ? (state.failed ? 'failed' : 'loading')
        : state.module === 'pending' ? 'pending'
        : state.module === 'disabled' ? 'disabled'
        : state.flags.enabled ? 'enabled' : 'off';
    const channels = status === 'enabled'
        ? 1 + Number(state.flags.hide_features) + Number(state.flags.hide_resources) : 0;
    el('status-panel').dataset.status = status;
    el('hero-state').textContent = {
        failed: '未连接', loading: '读取中', pending: '待重启',
        disabled: '模块已停用', enabled: '已启用', off: '已关闭',
    }[status];
    el('stat-targets').textContent = state.ready ? String(state.targets.size) : '—';
    el('stat-channels').textContent = state.ready ? `${channels}/3` : '—';
    el('stat-apps').textContent = state.ready ? String(state.apps.length) : '—';

    el('toggle-enabled').checked = state.ready && state.flags.enabled;
    el('toggle-features').checked = state.ready && state.flags.hide_features;
    el('toggle-resources').checked = state.ready && state.flags.hide_resources;
    el('toggle-enabled').disabled = !state.ready;
    el('toggle-features').disabled = !state.ready || !state.flags.enabled;
    el('toggle-resources').disabled = !state.ready || !state.flags.enabled;
    for (const id of ['select-all', 'deselect-all', 'clear-all', 'add-manual', 'manual-confirm', 'action-reset', 'search', 'search-open']) {
        el(id).disabled = !state.ready;
    }
    updateActions();
    el('version-badge').hidden = !state.version;

    el('version-badge').textContent = state.version ? `v${state.version}` : '—';
    el('about-author').textContent = `作者 ${state.author || '秋山葉桜'}`;
    el('about-version').textContent = state.version ? `版本 ${state.version} · 构建 ${state.code || '—'}` : '版本信息不可用';
}

function renderAll() {
    renderList();
    renderSummary();
}

function renderKeywords() {
    const host = el('keywords');
    const fragment = document.createDocumentFragment();
    for (const keyword of KEYWORDS) {
        const chip = document.createElement('span');
        chip.className = 'keyword';
        chip.textContent = keyword;
        fragment.append(chip);
    }
    host.replaceChildren(fragment);
}

/* ------------------------------------------------------------------- toast */

let snackTimer = 0;

function snack(message, action) {
    const bar = el('snackbar');
    const button = el('snackbar-action');
    el('snackbar-text').textContent = message;
    if (action) {
        button.hidden = false;
        button.textContent = action.label;
        button.onclick = () => {
            hideSnack();
            action.run();
        };
    } else {
        button.hidden = true;
        button.onclick = null;
    }
    bar.hidden = false;
    requestAnimationFrame(() => bar.classList.add('is-visible'));
    clearTimeout(snackTimer);
    snackTimer = setTimeout(hideSnack, action ? 10000 : 4000);
}

function hideSnack() {
    clearTimeout(snackTimer);
    const bar = el('snackbar');
    bar.classList.remove('is-visible');
    snackTimer = setTimeout(() => { bar.hidden = true; }, 240);
}

function setSaveState(text) {
    const host = el('save-state');
    host.textContent = text;
    host.classList.add('is-visible');
    clearTimeout(state.saveStateTimer);
    if (text === '已保存') {
        state.saveStateTimer = setTimeout(() => host.classList.remove('is-visible'), 1800);
    }
}

/* ------------------------------------------------------------------ events */

function setFilter(value) {
    state.filter = value;
    for (const filter of document.querySelectorAll('.filter')) {
        const selected = filter.dataset.filter === value;
        filter.classList.toggle('is-selected', selected);
        filter.setAttribute('aria-pressed', String(selected));
    }
    applyFilters();
}

function setSearchOpen(open) {
    state.searching = open;
    el('appbar').classList.toggle('searching', open);
    el('app-search').hidden = !open;
    el('search-open').setAttribute('aria-expanded', String(open));
    el('status-panel').hidden = open;
    el('search').value = '';
    updateQuery();
}

function updateQuery() {
    state.query = el('search').value;
    el('search-clear').setAttribute('aria-label', state.query ? '清空搜索' : '关闭搜索');
    applyFilters();
}

function openSearch() {
    if (!state.searching) {
        state.searchOrigin = window.scrollY;
        setSearchOpen(true);
        window.scrollTo({ top: 0 });
    }
    el('search').focus({ preventScroll: true });
}

function clearOrCloseSearch() {
    if (state.query) {
        el('search').value = '';
        updateQuery();
        el('search').focus({ preventScroll: true });
        window.scrollTo({ top: 0 });
    } else {
        setSearchOpen(false);
        el('search-open').focus({ preventScroll: true });
        window.scrollTo({ top: state.searchOrigin });
    }
}

function switchView(view, updateHash = true) {
    if (state.searching) setSearchOpen(false);
    el('search-open').hidden = view !== 'apps';
    state.view = view;
    for (const section of document.querySelectorAll('.view')) {
        section.classList.toggle('is-active', section.id === `view-${view}`);
    }
    for (const item of document.querySelectorAll('.navbar__item')) {
        const selected = item.dataset.view === view;
        item.classList.toggle('is-selected', selected);
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
    }
    if (updateHash) {
        try {
            history.replaceState(null, '', `#${view}`);
        } catch (error) {
            /* file:// or opaque origins may refuse */
        }
    }
    window.scrollTo({ top: 0 });
    if (view === 'settings') loadLogs();
}

function viewFromHash() {
    const view = window.location.hash.replace('#', '');
    return ['apps', 'settings', 'about'].includes(view) ? view : 'apps';
}

function bulkSelect(action) {
    if (!state.ready) return;
    // Only clear ignores the query and filters, including manual process rules.
    const selecting = action === 'select';
    const changed = action === 'clear' ? [...state.targets] : visibleRows()
        .map((row) => row.name).filter((name) => state.targets.has(name) !== selecting);
    if (!changed.length) {
        snack(action === 'clear' ? '规则列表已为空' : '当前列表没有可更改的应用', null);
        return;
    }
    function apply(checked) {
        for (const name of changed) {
            if (checked) state.targets.add(name);
            else state.targets.delete(name);
        }
        renderAll();
        scheduleSave();
    }
    apply(selecting);
    const verb = { select: '已选择', deselect: '已取消选择', clear: '已清空' }[action];
    snack(`${verb} ${changed.length} 条规则`, { label: '撤销', run: () => apply(!selecting) });
}

function openManualSheet() {
    const sheet = el('manual-sheet');
    const input = el('manual-input');
    input.value = '';
    input.classList.remove('is-invalid');
    input.setAttribute('aria-invalid', 'false');
    el('manual-error').hidden = true;
    sheet.showModal();
    setTimeout(() => input.focus(), 40);
}

function closeManualSheet() {
    el('manual-sheet').close();
}

function submitManual() {
    const input = el('manual-input');
    const value = input.value.trim();
    if (!NAME_RE.test(value)) {
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        const error = el('manual-error');
        error.textContent = '只允许字母、数字、点、下划线与单个冒号进程分隔';
        error.hidden = false;
        return;
    }
    if (state.targets.has(value)) {
        closeManualSheet();
        snack('该目标已在列表中', null);
        return;
    }
    state.targets.add(value);
    closeManualSheet();
    if (state.searching) setSearchOpen(false);
    renderList();
    setFilter('all');
    renderSummary();
    scheduleSave();
    snack(`已添加 ${value}`, null);
}

function bindEvents() {
    window.addEventListener('scroll', () => {
        el('appbar').classList.toggle('scrolled', window.scrollY > 0);
    }, { passive: true });
    const bar = el('snackbar');
    // Don't overwrite the pending hide timer when an undo button loses focus on exit.
    bar.addEventListener('focusin', () => {
        if (bar.classList.contains('is-visible')) clearTimeout(snackTimer);
    });
    bar.addEventListener('focusout', () => {
        if (bar.classList.contains('is-visible')) snackTimer = setTimeout(hideSnack, 4000);
    });
    el('theme-toggle').addEventListener('click', () => {
        applyTheme(nextTheme());
        snack('主题：' + THEMES[state.theme], null);
    });

    el('refresh').addEventListener('click', async () => {
        if (await loadAll()) snack('已重新读取模块状态', null);
    });

    const tabs = [...document.querySelectorAll('.navbar__item')];
    const rail = window.matchMedia?.('(min-width: 600px)');
    const syncOrientation = () => el('navbar').setAttribute('aria-orientation', rail?.matches ? 'vertical' : 'horizontal');
    syncOrientation();
    rail?.addEventListener?.('change', syncOrientation);
    for (const [index, item] of tabs.entries()) {
        item.addEventListener('keydown', (event) => {
            const back = rail?.matches ? 'ArrowUp' : 'ArrowLeft';
            const forward = rail?.matches ? 'ArrowDown' : 'ArrowRight';
            const next = { [back]: index - 1, [forward]: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
            if (!Number.isInteger(next)) return;
            event.preventDefault();
            const tab = tabs[(next + tabs.length) % tabs.length];
            tab.focus({ preventScroll: true });
            switchView(tab.dataset.view);
        });
        item.addEventListener('click', () => switchView(item.dataset.view));
    }

    el('search-open').addEventListener('click', openSearch);
    el('search').addEventListener('input', () => {
        updateQuery();
        window.scrollTo({ top: 0 });
    });
    el('search-clear').addEventListener('click', clearOrCloseSearch);
    window.addEventListener('keydown', event => {
        if (state.view !== 'apps' || !state.ready || event.isComposing || el('manual-sheet').open) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            openSearch();
        } else if (state.searching && event.key === 'Escape') {
            event.preventDefault();
            clearOrCloseSearch();
        }
    });

    for (const filter of document.querySelectorAll('.filter')) {
        filter.addEventListener('click', () => setFilter(filter.dataset.filter));
    }

    el('app-list').addEventListener('change', (event) => {
        const check = event.target.closest('.app-check');
        if (!check) return;
        const name = check.dataset.pkg;
        if (check.checked) {
            state.targets.add(name);
        } else {
            state.targets.delete(name);
        }
        const row = check.closest('.app-row');
        if (row) row.classList.toggle('is-on', check.checked);
        renderSummary();
        scheduleSave();
        if (!state.apps.includes(name)) {
            setTimeout(renderList, 260);
        } else if (state.filter === 'selected') {
            setTimeout(applyFilters, 260);
        } else {
            applyFilters();
        }
    });

    el('select-all').addEventListener('click', () => bulkSelect('select'));
    el('deselect-all').addEventListener('click', () => bulkSelect('deselect'));
    el('clear-all').addEventListener('click', () => bulkSelect('clear'));
    el('retry').addEventListener('click', loadAll);
    el('refresh-logs').addEventListener('click', loadLogs);
    el('copy-logs').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(el('logs').textContent);
            snack('日志已复制', null);
        } catch (error) {
            snack('无法访问剪贴板，请长按日志复制', null);
        }
    });

    el('add-manual').addEventListener('click', openManualSheet);
    el('manual-cancel').addEventListener('click', closeManualSheet);
    el('manual-form').addEventListener('submit', (event) => {
        event.preventDefault();
        submitManual();
    });
    el('manual-input').addEventListener('input', () => {
        el('manual-input').classList.remove('is-invalid');
        el('manual-input').setAttribute('aria-invalid', 'false');
        el('manual-error').hidden = true;
    });

    el('toggle-enabled').addEventListener('change', (event) => {
        state.flags.enabled = event.target.checked;
        renderSummary();
        scheduleSave();
        snack(state.flags.enabled ? '屏蔽已启用' : '屏蔽已停用，所有查询放行', null);
    });

    el('toggle-features').addEventListener('change', (event) => {
        state.flags.hide_features = event.target.checked;
        renderSummary();
        scheduleSave();
    });

    el('toggle-resources').addEventListener('change', (event) => {
        state.flags.hide_resources = event.target.checked;
        renderSummary();
        scheduleSave();
    });

    el('action-force-stop').addEventListener('click', async () => {
        if (!state.targets.size) {
            snack('还没有目标应用', null);
            return;
        }
        try {
            const output = await sh(`sh ${state.dir}/webui.sh force-stop`);
            const stopped = parseKV(output).stopped || '0';
            snack(`已停止 ${stopped} 个应用进程`, null);
        } catch (error) {
            snack(`强制停止失败：${error.message}`, null);
        }
    });

    el('action-reset').addEventListener('click', () => {
        const snapshotTargets = new Set(state.targets);
        const snapshotFlags = { ...state.flags };
        state.flags = { enabled: true, hide_features: true, hide_resources: true };
        state.targets.clear();
        renderAll();
        scheduleSave();
        snack('已恢复默认配置', {
            label: '撤销',
            run: () => {
                state.flags = snapshotFlags;
                state.targets = snapshotTargets;
                renderAll();
                scheduleSave();
            },
        });
    });

    el('copy-path').addEventListener('click', async () => {
        const text = el('config-path').textContent;
        try {
            await navigator.clipboard.writeText(text);
            snack('路径已复制', null);
        } catch (error) {
            snack(text, null);
        }
    });

    const handle = el('sheet-handle');
    let startY;
    handle.addEventListener('pointerdown', (event) => {
        handle.setPointerCapture(event.pointerId);
        startY = event.clientY;
    });
    handle.addEventListener('pointercancel', () => { startY = undefined; });
    handle.addEventListener('pointerup', (event) => {
        if (event.clientY - startY >= 48) closeManualSheet();
        startY = undefined;
    });
    el('manual-sheet').addEventListener('click', (event) => {
        if (event.target === el('manual-sheet')) closeManualSheet();
    });
}

/* -------------------------------------------------------------------- boot */

// Sample the unit-mass step response from ExpressiveMotionTokens. CSS linear()
// interpolates the samples off the main thread, including spatial overshoot.
function spring(stiffness, damping) {
    const omega = Math.sqrt(stiffness);
    const duration = Math.ceil(8 / (damping * omega) * 1000);
    const ratio = Math.sqrt(1 - damping * damping);
    const points = [];
    const steps = 64;
    for (let i = 0; i < steps; i++) {
        const t = omega * (duration / 1000) * (i / steps);
        const wave = ratio === 0 ? 1 + t : Math.cos(ratio * t) + damping * Math.sin(ratio * t) / ratio;
        points.push((1 - Math.exp(-damping * t) * wave).toFixed(4));
    }
    return duration + 'ms linear(' + points.join(',') + ',1)';
}

function installMotion() {
    if (!window.CSS?.supports('animation-timing-function', 'linear(0,1)')) return;
    const style = document.documentElement.style;
    style.setProperty('--fast-spatial', spring(800, .6));
    style.setProperty('--default-spatial', spring(380, .8));
    style.setProperty('--fast-effects', spring(3800, 1));
    style.setProperty('--default-effects', spring(1600, 1));
}

function boot() {
    installMotion();
    applyTheme(state.theme);
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(state.theme));
    renderKeywords();
    bindEvents();

    switchView(viewFromHash(), false);
    window.addEventListener('hashchange', () => switchView(viewFromHash(), false));

    loadAll();
}

boot();
