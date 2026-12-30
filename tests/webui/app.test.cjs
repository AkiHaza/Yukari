'use strict';

const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const root = resolve(__dirname, '../..');
const webroot = join(root, 'module/webroot');
const assets = join(webroot, 'assets');
const toolsWebui = join(root, 'tools/webui');
const runtimeEntryPath = join(toolsWebui, 'entry.js');
const read = (path) => readFileSync(path, 'utf8');
const asset = (name) => join(assets, name);
const sdkSourcePath = join(toolsWebui, 'node_modules/kernelsu/index.js');

function i18nContext(storedLanguage = null, browserLanguage = 'en-US') {
    const writes = [];
    const rootElement = { lang: '' };
    const context = vm.createContext({
        navigator: { language: browserLanguage, languages: [browserLanguage] },
        document: {
            documentElement: rootElement,
            querySelectorAll() { return []; },
        },
        localStorage: {
            getItem(key) {
                assert.equal(key, 'yukari.language');
                return storedLanguage;
            },
            setItem(key, value) {
                writes.push([key, value]);
            },
        },
    });
    vm.runInContext(read(asset('i18n.js')), context);
    return {
        rootElement,
        writes,
        run(code) { return vm.runInContext(code, context); },
    };
}

function loadOfficialKernelSuSdk(manager) {
    const source = read(join(toolsWebui, 'node_modules/kernelsu/index.js'))
        .replace(/\bexport\s+(?=(?:async\s+)?function|const|let|var|class)/g, '')
        .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, '');

    const window = {};
    const context = vm.createContext({
        window,
        ksu: manager,
        Date,
        JSON,
        Promise,
        console,
        setTimeout,
        clearTimeout,
    });
    vm.runInContext(source + '\nthis.__sdk = { exec, pm };', context);
    return { sdk: context.__sdk, window };
}

function loadRuntimeApi({ preview = false, command, packages } = {}) {
    const source = read(runtimeEntryPath)
        .replace(/^import\s+\{\s*exec,\s*getPackagesInfo,\s*pm\s*\}\s+from\s+["']kernelsu["'];\s*$/m, '')
        .replace(/^import\s+\{\s*setColorScheme\s*\}\s+from\s+["']mdui\/functions\/setColorScheme\.js["'];\s*$/m, '')
        .replace(/^import\s+\{\s*setTheme\s*\}\s+from\s+["']mdui\/functions\/setTheme\.js["'];\s*$/m, '')
        .replace(/^export\s+function\s+createYukariRuntime\b/m, 'function createYukariRuntime');

    const document = { documentElement: { dataset: {} } };
    const bridge = {
        support: true,
        getPackagesInfo(requested) {
            return packages ? packages(requested) : [];
        },
    };
    const context = vm.createContext({
        location: preview
            ? { protocol: 'file:', hostname: '', search: '?preview=1' }
            : { protocol: 'file:', hostname: '', search: '' },
        document,
        URLSearchParams,
        Promise,
        structuredClone,
        setTimeout,
        clearTimeout,
        console,
        matchMedia() { return { matches: false }; },
        exec: command,
        getPackagesInfo: bridge.getPackagesInfo,
        pm: bridge,
        setColorScheme() {},
        setTheme() {},
    });
    if (!preview) context.ksu = { exec() {} };

    vm.runInContext(source, context);
    return {
        api: context.YukariRuntime,
        document,
        context,
    };
}

test('entry is a local-only MDUI single page with the required controls', () => {
    const html = read(join(webroot, 'index.html'));

    for (const ref of [
        'assets/runtime.css',
        'assets/style.css',
        'assets/runtime.js',
        'assets/i18n.js',
        'assets/app.js',
    ]) {
        assert.ok(html.includes(ref), 'missing ' + ref);
    }

    const resourceUrls = [...html.matchAll(/<(?:script[^>]+src|link[^>]+href|img[^>]+src)=["']([^"']+)["']/gi)]
        .map((match) => match[1]);
    assert.deepEqual(
        resourceUrls.filter((url) => /^(?:https?:)?\/\//i.test(url)),
        [],
        'runtime resources must be local',
    );

    for (const id of [
        'preview-badge', 'refresh', 'language-toggle', 'theme-toggle', 'save-state',
        'hero-state', 'hero-version', 'hero-targets', 'toggle-enabled', 'loading',
        'load-error', 'error-message', 'retry', 'toggle-features', 'toggle-resources',
        'open-logs', 'action-force-stop', 'action-reset', 'open-about', 'add-manual',
        'search', 'clear-search', 'count-all', 'count-selected', 'count-stale',
        'bulk-menu', 'select-all', 'clear-all', 'app-list', 'app-empty',
        'manual-dialog', 'manual-input', 'manual-error', 'manual-cancel',
        'manual-confirm', 'logs-dialog', 'log-state', 'refresh-logs', 'copy-logs',
        'logs', 'about-dialog', 'about-version', 'about-author', 'config-path',
        'copy-path', 'confirm-dialog', 'confirm-title', 'confirm-message',
        'confirm-cancel', 'confirm-ok', 'snackbar', 'snackbar-text', 'snackbar-action',
    ]) {
        assert.match(html, new RegExp('id=["\\\']' + id + '["\\\']'), 'missing #' + id);
    }

    assert.match(html, /<mdui-top-app-bar\b/);
    assert.match(html, /<mdui-navigation-bar\b[^>]*id=["']bottom-nav["']/);
    for (const value of ['module', 'apps', 'settings']) {
        assert.match(html, new RegExp(`<mdui-navigation-bar-item\\b[^>]*value=["']${value}["']`));
    }
    assert.doesNotMatch(html, /status-banner|landscape\.svg/);

    for (const filter of ['all', 'selected', 'stale']) {
        assert.match(html, new RegExp('data-filter=["\\\']' + filter + '["\\\']'));
    }
});

test('all entry assets exist locally and retired hero artwork is not referenced', () => {
    const html = read(join(webroot, 'index.html'));
    const refs = [...html.matchAll(/\b(?:src|href)=["']([^"'#]+)["']/g)]
        .map((match) => match[1])
        .filter((value) => !/^[a-z][a-z0-9+.-]*:/i.test(value));
    const missing = refs.filter((value) => !existsSync(join(webroot, value)));

    assert.deepEqual(missing, [], 'missing local assets: ' + missing.join(', '));
    assert.equal(existsSync(asset('landscape.svg')), false, 'retired landscape artwork should be removed');
    assert.doesNotMatch(read(asset('style.css')), /landscape\.svg|status-banner/);
});

test('target app logos come from KernelSU or the local preview sprite, never MDUI glyphs', () => {
    const appSource = read(asset('app.js'));
    const runtimeSource = read(runtimeEntryPath);
    const sprite = read(asset('preview-icons.svg'));

    const appIconSource = appSource.match(/function appIcon\(row\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(appIconSource);
    assert.match(appIconSource, /image\.src = src/);
    assert.doesNotMatch(appIconSource, /mdui-icon-[a-z]/i);
    assert.match(runtimeSource, /ksu:\/\/icon\//);
    assert.match(runtimeSource, /preview-icons\.svg#/);
    for (const packageName of ['com.android.chrome', 'com.discord', 'com.spotify.music']) {
        assert.ok(sprite.includes(`id="${packageName}"`));
    }
});

test('icons use bundled SVG web components without icon-font ligatures', () => {
    const html = read(join(webroot, 'index.html'));

    assert.match(html, /<mdui-icon-[a-z0-9-]+/i);
    assert.doesNotMatch(html, /<mdui-icon\b[^>]*\bname=/i);
    assert.doesNotMatch(html, /\bicon=["'][a-z0-9_-]+["']/i);
    assert.doesNotMatch(html, /Material Icons|Material Symbols|fonts\.googleapis/i);
});

test('first language follows navigator.language and explicit selection persists', () => {
    const app = i18nContext(null, 'zh-CN');
    assert.equal(app.run('language'), 'zh');
    assert.equal(app.run('t("apps")'), '目标应用');

    assert.equal(app.run('toggleLanguage()'), 'en');
    assert.equal(app.run('t("apps")'), 'Target apps');
    assert.equal(app.rootElement.lang, 'en');
    assert.deepEqual(app.writes, [['yukari.language', 'en']]);

    const stored = i18nContext('zh', 'en-US');
    assert.equal(stored.run('language'), 'zh');
    assert.equal(stored.run('setLanguage("unexpected")'), 'en');
    assert.equal(stored.rootElement.lang, 'en');
});

test('runtime exposes the documented API and encodes bridge and preview safety paths', () => {
    assert.ok(existsSync(asset('runtime.js')), 'assets/runtime.js has not been built yet');
    const source = read(asset('runtime.js'));

    assert.match(source, /YukariRuntime/);
    for (const member of ['preview', 'load', 'save', 'logs', 'forceStop', 'applyTheme']) {
        assert.match(source, new RegExp('\\b' + member + '\\b'), 'runtime missing ' + member);
    }

    assert.match(source, /webui\.sh/);
    assert.match(source, /(?:localhost|127\.0\.0\.1)/);
    assert.match(source, /file:/);
    assert.match(source, /preview/);
    assert.match(source, /getPackagesInfo|\.pm\(/);
});

test('runtime VM API reads manager data, preserves package labels, normalizes saves and retries reads', async () => {
    const calls = [];
    let failInfo = true;
    const runtime = loadRuntimeApi({
        command: async (command) => {
            calls.push(command);
            if (/for d in/.test(command)) {
                assert.doesNotMatch(command, /\bexit\b/, 'module lookup must not exit the manager shell');
                return { errno: 0, stdout: '/data/adb/modules/Yukari\n', stderr: '' };
            }
            if (/webui\.sh info/.test(command) && failInfo) {
                failInfo = false;
                return { errno: 1, stdout: 'partial', stderr: 'read denied' };
            }
            if (/webui\.sh info/.test(command)) {
                return { errno: 0, stdout: 'config=ready\nuser=0\nversion=2.0.0\n', stderr: '' };
            }
            if (/webui\.sh targets/.test(command)) {
                return { errno: 0, stdout: 'com.example.b:worker\ncom.example.a\n', stderr: '' };
            }
            if (/webui\.sh apps/.test(command)) {
                return { errno: 0, stdout: 'com.example.a\ncom.example.b\n', stderr: '' };
            }
            if (/accent1_600/.test(command)) {
                return { errno: 0, stdout: '#ff123456\n', stderr: '' };
            }
            if (/webui\.sh save/.test(command)) {
                return { errno: 0, stdout: 'saved\n', stderr: '' };
            }
            throw new Error('unexpected command ' + command);
        },
        packages(requested) {
            assert.deepEqual(Array.from(requested), ['com.example.a', 'com.example.b']);
            return [{ packageName: 'com.example.a', appLabel: 'Alpha', userId: 0 }];
        },
    });

    await assert.rejects(runtime.api.load(), /read denied/);
    const loaded = await runtime.api.load();
    assert.deepEqual(Array.from(loaded.targets), ['com.example.b:worker', 'com.example.a']);
    assert.deepEqual(Array.from(loaded.apps), ['com.example.a', 'com.example.b']);
    assert.equal(loaded.labels['com.example.a'], 'Alpha');
    assert.equal(loaded.labels['com.example.b'], 'com.example.b');
    assert.deepEqual({ ...loaded.icons }, {
        'com.example.a': 'ksu://icon/com.example.a',
        'com.example.b': 'ksu://icon/com.example.b',
    });
    assert.equal(loaded.seed, '#123456');

    await runtime.api.save({
        enabled: true,
        hide_features: false,
        hide_resources: true,
        targets: ['com.example.b:worker', 'com.example.a', 'com.example.a'],
    });
    const saveCommand = calls.find((command) => /webui\.sh save/.test(command));
    assert.ok(saveCommand);
    assert.deepEqual(JSON.parse(saveCommand.match(/save '([\s\S]*)'$/)[1]), {
        enabled: true,
        hide_features: false,
        hide_resources: true,
        targets: ['com.example.a', 'com.example.b:worker'],
    });
    assert.ok(calls.filter((command) => /webui\.sh info/.test(command)).length >= 2);
});

test('runtime preview API is memory-only and file mode without preview cannot read or write', async () => {
    const preview = loadRuntimeApi({
        preview: true,
        command: async () => {
            throw new Error('preview must not call the bridge');
        },
    });

    assert.equal(preview.api.preview, true);
    const loaded = await preview.api.load();
    assert.equal(loaded.info.config, 'ready');
    assert.ok(loaded.targets.length > 0);
    await preview.api.save({
        enabled: false,
        hide_features: true,
        hide_resources: true,
        targets: ['com.example.preview'],
    });
    assert.equal((await preview.api.load()).targets[0], 'com.example.preview');
    assert.equal(await preview.api.forceStop(), 1);
    assert.match(await preview.api.logs(), /Yukari/);
    preview.api.applyTheme('dark', '#123456');
    assert.equal(preview.document.documentElement.dataset.dark, 'true');

    const blocked = loadRuntimeApi({ command: async () => ({ errno: 0, stdout: '', stderr: '' }) });
    assert.equal(blocked.api.preview, false);
    await assert.rejects(blocked.api.load(), /bridge|backend/i);
    await assert.rejects(blocked.api.save({
        enabled: true,
        hide_features: true,
        hide_resources: true,
        targets: [],
    }), /bridge|backend/i);
});

test('app uses YukariRuntime and does not own a private root bridge', () => {
    const source = read(asset('app.js'));

    for (const member of ['load', 'save', 'logs', 'forceStop', 'applyTheme']) {
        assert.match(
            source,
            new RegExp('(?:YukariRuntime|runtime)\\.' + member + '\\b'),
            'app.js must use runtime.' + member + '()',
        );
    }

    assert.doesNotMatch(source, /\bwindow\.ksu\b|\bksu\.exec\s*\(/);
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/);
});

test('official kernelsu SDK forwards exec through the native string callback bridge', {
    skip: existsSync(sdkSourcePath) ? false : 'kernelsu SDK source is unavailable',
}, async () => {
    const calls = [];
    let sdkWindow;
    const manager = {
        exec(command, options, callback) {
            calls.push({ command, options, callback });
            queueMicrotask(() => sdkWindow[callback](0, 'ok\n', ''));
        },
        pm() {
            return {
                version: () => 2,
                getPackagesInfo: () => '[]',
                listPackages: () => '[]',
            };
        },
    };

    const loaded = loadOfficialKernelSuSdk(manager);
    sdkWindow = loaded.window;
    const result = await loaded.sdk.exec('sh /data/adb/modules/Yukari/webui.sh info');

    assert.equal(result.errno, 0);
    assert.equal(result.stdout, 'ok\n');
    assert.equal(typeof calls[0].options, 'string');
    assert.deepEqual(JSON.parse(calls[0].options), {});
    assert.equal(typeof calls[0].callback, 'string');
    assert.match(calls[0].callback, /^exec_callback_/);
    assert.equal(Object.hasOwn(sdkWindow, calls[0].callback), false);
});

test('official kernelsu pm facade forwards package arrays and preserves per-user records', {
    skip: existsSync(sdkSourcePath) ? false : 'kernelsu SDK source is unavailable',
}, () => {
    const requests = [];
    const manager = {
        exec() {},
        pm() {
            return {
                version: () => 4,
                listPackages: () => '[]',
                getPackagesInfo(packages) {
                    requests.push(JSON.parse(packages));
                    return JSON.stringify([
                        { packageName: 'com.example.a', appLabel: 'Example A', userId: 0 },
                        { packageName: 'com.example.a', appLabel: 'Work A', userId: 10 },
                    ]);
                },
            };
        },
    };

    const { sdk } = loadOfficialKernelSuSdk(manager);
    assert.equal(sdk.pm.support, true);
    assert.equal(sdk.pm.version, 4);
    const entries = sdk.pm.getPackagesInfo(['com.example.a']);

    assert.deepEqual(requests, [['com.example.a']]);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].userId, 0);
    assert.equal(entries[1].userId, 10);
});

test('backend preserves read, save, log and force-stop error surfaces', () => {
    const source = read(join(root, 'module/webui.sh'));

    for (const command of ['info)', 'targets)', 'apps)', 'logs)', 'status)', 'save)', 'force-stop)']) {
        assert.ok(source.includes(command), 'backend missing ' + command);
    }

    assert.match(source, /yukari_parse_config save/);
    assert.match(source, /yukari_read_config "\$CONFIG"/);
    assert.match(source, /payload does not match the config schema/);
    assert.match(source, /tmp="\$MODDIR\/\.config\.json\.\$\$"/);
    assert.doesNotMatch(source, /CONFIG\.tmp/);
    assert.match(source, /mv -f "\$tmp" "\$CONFIG"/);
    assert.match(source, /current_user\(\)/);
    assert.match(source, /user=\$\(am get-current-user/);
    assert.match(source, /pm list packages -3 --user "\$\(current_user\)"/);
    assert.match(source, /package=\$\{target%%:\*\}/);
    assert.match(source, /am force-stop --user "\$user" "\$package"/);
    assert.match(source, /pipefail/);
});

test('Node contract test has no third-party require dependency', () => {
    const source = read(__filename);
    assert.doesNotMatch(source, /require\(["'](?:playwright|mdui|kernelsu|esbuild)["']\)/);
});


test('new backends supply one validated config snapshot and preserve upgrade notices', async () => {
    let info = 'config=ready\nenabled=false\nhide_features=true\nhide_resources=false\nbackup=true\ntargets=1\ntarget_list=com.example.app:remote\n';
    const runtime = loadRuntimeApi({ command: async command => {
        if (/for d in/.test(command)) return { errno: 0, stdout: '/data/adb/modules/Yukari\n' };
        if (/webui\.sh info/.test(command)) return { errno: 0, stdout: info };
        if (/webui\.sh apps|accent1_600/.test(command)) return { errno: 0, stdout: '' };
        throw new Error(`unexpected second read: ${command}`);
    }});
    const loaded = await runtime.api.load();
    assert.equal(loaded.info.enabled, 'false');
    assert.equal(loaded.info.backup, 'true');
    assert.deepEqual(Array.from(loaded.targets), ['com.example.app:remote']);
    info = info.replace('targets=1', 'targets=2');
    await assert.rejects(runtime.api.load(), /incomplete/);
    info = info.replace('targets=2', 'targets=0').replace('com.example.app:remote', '');
    assert.equal((await runtime.api.load()).targets.length, 0);
});

test('loading record distinguishes absent, malformed and inaccessible reports', async () => {
    const line = '12-29 19:41:22.310 I/Yukari  ( 8427): active process=com.example.app:worker services=ready cache=unavailable feature_query=ready feature_enum=off resources=partial';
    let result = { errno: 0, stdout: line + '\n' };
    const runtime = loadRuntimeApi({ command: async command => {
        if (/for d in/.test(command)) return { errno: 0, stdout: '/data/adb/modules/Yukari\n' };
        assert.match(command, /webui\.sh status$/);
        return result;
    }});
    assert.deepEqual({ ...await runtime.api.status() }, {
        state: 'record', time: '12-29 19:41:22.310', process: 'com.example.app:worker',
        services: 'ready', cache: 'unavailable', feature_query: 'ready', feature_enum: 'off', resources: 'partial',
    });
    for (const stdout of [line.replace('services=ready', 'services=partial'), line.replace('com.example.app', '<html>'), line + '\nbad', 'garbage']) {
        result = { errno: 0, stdout };
        assert.equal((await runtime.api.status()).state, 'unavailable');
    }
    result = { errno: 0, stdout: '' };
    assert.equal((await runtime.api.status()).state, 'empty');
    result = { errno: 1, stdout: line };
    assert.equal((await runtime.api.status()).state, 'unavailable');
    assert.equal((await loadRuntimeApi({preview: true}).api.status()).state, 'empty');
});
