'use strict';

const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');

const root = resolve(__dirname, '../..');
const entry = join(root, 'module/webroot/index.html');
const { chromium } = createRequire(join(root, 'tools/webui/package.json'))('playwright');

function launchBrowser() {
    const executablePath = process.env.CHROME_PATH;
    if (executablePath) {
        return chromium.launch({ executablePath, headless: true });
    }
    // Both channels use the full browser in headless mode.
    const channel = existsSync(chromium.executablePath()) ? 'chromium' : 'chrome';
    return chromium.launch({ channel, headless: true });
}

function managerInit() {
    const state = {
        calls: [],
        saves: [],
        packageRequests: [],
        targetReads: 0,
        failNext: Object.create(null),
        holdLoad: Boolean(window.__holdManagerLoad),
        pending: [],
    };
    window.__managerState = state;
    window.__releaseManagerLoad = () => {
        state.holdLoad = false;
        const pending = state.pending.splice(0);
        pending.forEach((respond) => queueMicrotask(respond));
    };

    const outputs = {
        info: [
            'config=ready',
            'module=installed',
            'enabled=true',
            'hide_features=true',
            'hide_resources=false',
            'targets=2',
            'user=0',
            'version=2.0.0',
            'code=200',
            'author=AkiHaza',
            'path=/data/adb/modules/Yukari/config.json',
        ].join('\n'),
        targets: 'com.example.alpha\ncom.removed.app:worker\n',
        forceStopTargets: 'com.example.alpha\ncom.removed.app:worker\n',

        apps: [
            'com.example.alpha',
            'com.example.beta',
            'com.example.longpackage.with.a.very.long.identifier',
        ].join('\n'),
        logs: 'I/Yukari: started\nE/Yukari: sample error\n',
        'force-stop': 'stopped=2\n',
    };

    const packages = [
        { packageName: 'com.example.alpha', appLabel: 'Alpha', userId: 0 },
        { packageName: 'com.example.beta', appLabel: 'Beta', userId: 0 },
        {
            packageName: 'com.example.longpackage.with.a.very.long.identifier',
            appLabel: 'Long Example Application',
            userId: 0,
        },
    ];

    function kindOf(command) {
        if (/webui\.sh\s+info(?:\s|$)/.test(command)) return 'info';
        if (/webui\.sh\s+targets(?:\s|$)/.test(command)) return 'targets';
        if (/webui\.sh\s+apps(?:\s|$)/.test(command)) return 'apps';
        if (/webui\.sh\s+logs(?:\s|$)/.test(command)) return 'logs';
        if (/webui\.sh\s+force-stop(?:\s|$)/.test(command)) return 'force-stop';
        if (/webui\.sh\s+save(?:\s|$)/.test(command)) return 'save';
        if (/for\s+d\s+in[\s\S]*Yukari/.test(command)) return 'resolve';
        return 'other';
    }

    window.ksu = {
        exec(command, options, callback) {
            state.calls.push({ command, options: JSON.parse(options || '{}') });
            const kind = kindOf(command);
            const failure = state.failNext[kind];

            if (kind === 'save') {
                const match = command.match(/\bwebui\.sh\s+save\s+'([\s\S]*)'\s*$/);
                if (match) {
                    try {
                        state.saves.push(JSON.parse(match[1]));
                    } catch (_) {
                        state.saves.push({ parseError: match[1] });
                    }
                }
            }

            const respond = () => {
                if (failure) {
                    delete state.failNext[kind];
                    window[callback](
                        failure.errno || 1,
                        failure.stdout || '',
                        failure.stderr || 'mock failure',
                    );
                    return;
                }

                const stdout = kind === 'resolve'
                    ? '/data/adb/modules/Yukari\n'
                    : kind === 'save'
                        ? 'saved\n'
                        : kind === 'targets'
                            ? (++state.targetReads === 1 ? outputs.targets : outputs.forceStopTargets)
                            : outputs[kind] || '';
                window[callback](0, stdout, '');
            };

            if (state.holdLoad && kind === 'resolve') {
                state.pending.push(respond);
                return;
            }

            if (failure) {
                delete state.failNext[kind];
                queueMicrotask(() => window[callback](
                    failure.errno || 1,
                    failure.stdout || '',
                    failure.stderr || 'mock failure',
                ));
                return;
            }

            const stdout = kind === 'resolve'
                ? '/data/adb/modules/Yukari\n'
                : kind === 'save'
                    ? 'saved\n'
                    : kind === 'targets'
                        ? (++state.targetReads === 1 ? outputs.targets : outputs.forceStopTargets)
                        : outputs[kind] || '';
            queueMicrotask(() => window[callback](0, stdout, ''));
        },
        pm() {
            return {
                version: () => 4,
                listPackages: () => JSON.stringify(packages.map((entry) => entry.packageName)),
                getPackagesInfo(payload) {
                    const requested = JSON.parse(payload);
                    state.packageRequests.push(requested);
                    return JSON.stringify(packages.filter((entry) =>
                        requested.includes(entry.packageName)));
                },
            };
        },
    };
}

function entryUrl(query = '') {
    const url = pathToFileURL(entry);
    url.search = query;
    return url.href;
}

async function newPage(browser, options = {}) {
    const context = await browser.newContext({
        locale: options.locale || 'zh-CN',
        colorScheme: options.colorScheme || 'light',
        reducedMotion: 'reduce',
    });
    if (options.holdLoad) {
        await context.addInitScript(() => {
            window.__holdManagerLoad = true;
        });
    }
    if (options.manager !== false) await context.addInitScript(managerInit);

    const page = await context.newPage();
    page.setDefaultTimeout(5000);

    const pageErrors = [];
    const consoleErrors = [];
    const remoteRequests = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().includes('ERR_UNKNOWN_URL_SCHEME')) {
            consoleErrors.push(message.text());
        }
    });
    page.on('request', (request) => {
        if (/^https?:/i.test(request.url())) remoteRequests.push(request.url());
    });

    return { context, page, pageErrors, consoleErrors, remoteRequests };
}

async function fillTextField(page, selector, value) {
    await page.locator(selector).evaluate((host, payload) => {
        const input = host.shadowRoot?.querySelector('input, textarea');
        if (!input) throw new Error(payload.selector + ' internal input is missing');
        input.value = payload.value;
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }, { selector, value });
}

async function clickDropdownItem(page, dropdownSelector, itemSelector) {
    const dropdown = page.locator(dropdownSelector);
    await dropdown.locator('[slot="trigger"]').click();
    const item = page.locator(itemSelector);
    await item.waitFor({ state: 'visible' });
    await item.click();
}

async function openView(page, view) {
    await page.locator('#bottom-nav mdui-navigation-bar-item[value="' + view + '"]').click();
    await page.waitForFunction((expected) => {
        const panel = document.querySelector('[data-page-view="' + expected + '"]');
        return panel && !panel.hidden && document.querySelector('#bottom-nav')?.value === expected;
    }, view);
}

async function waitReady(page) {
    await page.waitForFunction(() => {
        const loading = document.querySelector('#loading');
        const error = document.querySelector('#load-error');
        const enabled = document.querySelector('#toggle-enabled');
        return window.YukariRuntime && loading?.hidden && error?.hidden && enabled && !enabled.disabled;
    });
}

async function assertNoHorizontalOverflow(page, width) {
    const result = await page.evaluate(() => ({
        html: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
    }));
    assert.ok(result.html <= width, 'html overflows at ' + width + 'px');
    assert.ok(result.body <= width, 'body overflows at ' + width + 'px');
}

async function assertSvgIcons(page) {
    const failures = await page.evaluate(() => [...document.querySelectorAll('*')]
        .filter((node) => node.localName.startsWith('mdui-icon-'))
        .filter((node) => !node.shadowRoot?.querySelector('svg'))
        .map((node) => node.localName));
    assert.deepEqual(failures, [], 'every icon component should render a shadow SVG');
}

async function assertClickable(page) {
    const failures = await page.evaluate(() => {
        const selector = [
            'button:not([disabled])',
            'a[href]',
            'mdui-button:not([disabled])',
            'mdui-button-icon:not([disabled])',
            'mdui-menu-item:not([disabled])',
            'mdui-switch:not([disabled])',
            'mdui-checkbox:not([disabled])',
            'mdui-text-field:not([disabled])',
        ].join(',');

        return [...document.querySelectorAll(selector)]
            .filter((node) => {
                const style = getComputedStyle(node);
                const rect = node.getBoundingClientRect();
                return style.display !== 'none' && style.visibility !== 'hidden'
                    && rect.width > 0 && rect.height > 0
                    && rect.right > 0 && rect.left < innerWidth
                    && rect.bottom > 0 && rect.top < innerHeight;
            })
            .filter((node) => {
                const rect = node.getBoundingClientRect();
                const x = Math.min(innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
                const y = Math.min(innerHeight - 1,
                    Math.max(0, rect.top + Math.min(rect.height / 2, 24)));
                const hit = document.elementFromPoint(x, y);
                const label = node.closest('label');
                return !hit || !(hit === node
                    || node.contains(hit)
                    || hit.getRootNode()?.host === node
                    || label?.contains(hit));
            })
            .map((node) => node.id || node.localName);
    });
    assert.deepEqual(failures, [], 'visible enabled controls must be hit-testable');
}

test('manager mode calls the official runtime, saves configuration and retries read failures', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());

    const state = await newPage(browser);
    t.after(() => state.context.close());
    await state.page.goto(entryUrl());
    await waitReady(state.page);

    assert.equal(await state.page.evaluate(() => typeof window.YukariRuntime?.load), 'function');
    assert.equal(await state.page.evaluate(() => window.YukariRuntime.preview), false);
    assert.equal(await state.page.getAttribute('html', 'lang'), 'zh-CN');
    assert.match(await state.page.locator('#hero-state').textContent(), /enabled|启用/i);
    assert.match(await state.page.locator('#hero-version').textContent(), /2\.0\.0/);
    assert.match(await state.page.locator('#hero-targets').textContent(), /2/);

    const bridge = await state.page.evaluate(() => ({
        commands: __managerState.calls.map((call) => call.command),
        options: __managerState.calls.map((call) => call.options),
        packageRequests: __managerState.packageRequests,
    }));
    assert.ok(bridge.commands.some((command) => /webui\.sh\s+info/.test(command)));
    assert.ok(bridge.commands.some((command) => /webui\.sh\s+targets/.test(command)));
    assert.ok(bridge.commands.some((command) => /webui\.sh\s+apps/.test(command)));
    assert.ok(bridge.options.every((options) => options && typeof options === 'object'));
    assert.ok(bridge.packageRequests.some((request) => request.includes('com.example.alpha')));

    await state.page.locator('#language-toggle').click();
    assert.equal(await state.page.getAttribute('html', 'lang'), 'en');

    await state.page.locator('#theme-toggle').click();
    assert.equal(await state.page.getAttribute('html', 'data-dark'), 'false');

    await openView(state.page, 'apps');

    const iconMap = await state.page.evaluate(async () => (await window.YukariRuntime.load()).icons);
    assert.equal(iconMap['com.example.alpha'], 'ksu://icon/com.example.alpha');
    await state.page.locator('.app-row').filter({ hasText: 'com.example.alpha' }).locator('.app-icon.is-fallback').waitFor();
    await state.page.locator('.app-row').filter({ hasText: 'com.removed.app:worker' }).locator('.app-icon.is-fallback').waitFor();
    await state.page.locator('.app-check[data-pkg="com.example.beta"]').click();
    await state.page.waitForFunction(() => __managerState.saves.length > 0);
    const save = await state.page.evaluate(() => __managerState.saves.at(-1));
    assert.deepEqual(
        {
            enabled: save.enabled,
            hide_features: save.hide_features,
            hide_resources: save.hide_resources,
        },
        { enabled: true, hide_features: true, hide_resources: false },
    );
    assert.deepEqual(
        [...save.targets].sort(),
        ['com.example.alpha', 'com.example.beta', 'com.removed.app:worker'].sort(),
    );

    await state.page.evaluate(() => {
        __managerState.failNext.info = { errno: 1, stderr: 'read denied' };
    });
    await state.page.locator('#refresh').click();
    await state.page.waitForFunction(() => !document.querySelector('#load-error').hidden);
    assert.match(await state.page.locator('#error-message').textContent(), /read denied/i);

    const failedSaveCount = await state.page.evaluate(() => __managerState.saves.length);
    await openView(state.page, 'module');
    assert.equal(await state.page.locator('#toggle-enabled').evaluate((node) => Boolean(node.disabled)), true);
    assert.equal(await state.page.locator('#add-manual').evaluate((node) => Boolean(node.disabled)), true);
    await state.page.locator('#toggle-enabled').click({ force: true });
    await state.page.waitForTimeout(300);
    assert.equal(await state.page.evaluate(() => __managerState.saves.length), failedSaveCount);

    await state.page.locator('#retry').click();
    await waitReady(state.page);

    assert.deepEqual(state.remoteRequests, []);
    assert.deepEqual(state.pageErrors, []);
    assert.deepEqual(state.consoleErrors, []);
});

test('manager loading exposes a blocked loading state and a left-side row label toggles exactly once', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());

    const state = await newPage(browser, { holdLoad: true });
    t.after(() => state.context.close());
    await state.page.goto(entryUrl(), { waitUntil: 'commit' });
    await state.page.waitForFunction(() => window.YukariRuntime && !document.querySelector('#loading').hidden);
    assert.equal(await state.page.locator('#load-error').isVisible(), false);
    assert.equal(await state.page.locator('#toggle-enabled').evaluate((node) => Boolean(node.disabled)), true);
    assert.equal(await state.page.locator('#add-manual').evaluate((node) => Boolean(node.disabled)), true);

    await state.page.evaluate(() => window.__releaseManagerLoad());
    await waitReady(state.page);

    await openView(state.page, 'settings');
    const before = await state.page.locator('#toggle-features').evaluate((node) => node.checked);
    const text = state.page.locator('label.setting-row[for="toggle-features"] .row-title');
    await text.click();
    await state.page.waitForTimeout(300);
    assert.equal(await state.page.locator('#toggle-features').evaluate((node) => node.checked), !before);
    const saves = await state.page.evaluate(() => __managerState.saves.slice());
    assert.equal(saves.length, 1);
    assert.equal(saves[0].hide_features, !before);
    assert.deepEqual(state.pageErrors, []);
    assert.deepEqual(state.consoleErrors, []);
});

test('search, filters, bulk undo, manual rules, logs and dangerous confirmations work', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());

    const state = await newPage(browser);
    t.after(() => state.context.close());
    await state.page.goto(entryUrl());
    await waitReady(state.page);
    await openView(state.page, 'apps');

    assert.equal(await state.page.locator('#clear-search').isVisible(), false);

    await fillTextField(state.page, '#search', 'beta');
    assert.equal(await state.page.locator('#clear-search').isVisible(), true);
    assert.equal(await state.page.locator('.app-row:visible').count(), 1);
    assert.match(await state.page.locator('.app-row:visible').textContent(), /Beta/);

    await state.page.locator('[data-filter="selected"]').click();
    assert.equal(await state.page.locator('.app-row:visible').count(), 0);
    await state.page.locator('[data-filter="all"]').click();

    await clickDropdownItem(state.page, '#bulk-menu', '#select-all');
    await state.page.waitForFunction(() => !document.querySelector('#snackbar-action').hidden);
    assert.equal(
        await state.page.locator('.app-check[data-pkg="com.example.beta"]')
            .evaluate((node) => node.checked),
        true,
    );
    await state.page.locator('#snackbar-action').click();
    assert.equal(
        await state.page.locator('.app-check[data-pkg="com.example.beta"]')
            .evaluate((node) => node.checked),
        false,
    );
    await state.page.waitForFunction(() =>
        document.querySelector('#save-state')?.dataset.message === 'saved');

    await state.page.locator('#clear-search').click();
    assert.equal(await state.page.locator('#clear-search').isVisible(), false);
    await state.page.locator('#add-manual').click();
    await fillTextField(state.page, '#manual-input', 'invalid target');
    const savesBeforeInvalid = await state.page.evaluate(() => __managerState.saves.length);
    await state.page.locator('#manual-confirm').click();
    assert.equal(await state.page.locator('#manual-error').isVisible(), true);
    assert.equal(await state.page.evaluate(() => __managerState.saves.length), savesBeforeInvalid);

    await fillTextField(state.page, '#manual-input', 'com.manual.example:worker');
    await state.page.locator('#manual-confirm').click();
    await state.page.waitForFunction(() =>
        __managerState.saves.some((save) =>
            save.targets?.includes('com.manual.example:worker')));

    await openView(state.page, 'settings');
    await state.page.locator('#open-logs').click();
    await state.page.waitForFunction(() =>
        document.querySelector('#logs').textContent.includes('Yukari'));
    assert.match(await state.page.locator('#logs').textContent(), /sample error/);

    await state.page.evaluate(() => {
        __managerState.failNext.logs = { errno: 1, stderr: 'log denied' };
    });
    await state.page.locator('#refresh-logs').click();
    await state.page.waitForFunction(() =>
        document.querySelector('#logs').textContent.toLowerCase().includes('denied'));
    assert.match(await state.page.locator('#logs').textContent(), /denied/i);

    await state.page.locator('#logs-dialog [data-close]').click();
    await state.page.locator('#action-force-stop').click();
    assert.equal(await state.page.locator('#confirm-dialog').evaluate((node) => node.open), true);
    await state.page.locator('#confirm-ok').click();
    await state.page.waitForFunction(() =>
        __managerState.calls.some((call) =>
            /webui\.sh\s+force-stop/.test(call.command)));
    const forceStopCalls = await state.page.evaluate(() =>
        __managerState.calls.filter((call) => /webui\.sh\s+force-stop/.test(call.command)));
    assert.deepEqual(forceStopCalls.map((call) => call.command), [
        'sh /data/adb/modules/Yukari/webui.sh force-stop -- com.example.alpha com.removed.app',
    ]);

    await state.page.locator('#action-reset').click();
    assert.equal(await state.page.locator('#confirm-dialog').evaluate((node) => node.open), true);
    await state.page.locator('#confirm-cancel').click();

    assert.deepEqual(state.remoteRequests, []);
    assert.deepEqual(state.pageErrors, []);
    assert.deepEqual(state.consoleErrors, []);
});

test('module content is centered and bulk actions open against their trigger', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const { page, context } = await newPage(browser, { manager: false });
    t.after(() => context.close());
    await page.setViewportSize({ width: 902, height: 909 });
    await page.goto(entryUrl('?preview=1'));
    await waitReady(page);

    for (const width of [902, 360]) {
        await page.setViewportSize({ width, height: 909 });
        await openView(page, 'module');
        const offsets = await page.locator('.module-list mdui-list-item').evaluateAll((rows) => {
            const center = (rect) => rect.top + rect.height / 2;
            return rows.flatMap((row) => {
                const middle = center(row.getBoundingClientRect());
                return ['icon', 'body', 'end-icon'].map((part) =>
                    row.shadowRoot.querySelector('[part="' + part + '"]').getBoundingClientRect()
                ).filter((rect) => rect.height).map((rect) => Math.abs(center(rect) - middle));
            });
        });
        assert.ok(offsets.every((delta) => delta < 1), 'misaligned module row at ' + width + 'px: ' + offsets);

        await openView(page, 'apps');
        const trigger = page.locator('#bulk-menu [slot="trigger"]');
        await trigger.click();
        const menu = page.locator('#bulk-menu mdui-menu');
        await menu.waitFor({ state: 'visible' });
        const button = await trigger.boundingBox();
        const panel = await menu.boundingBox();
        assert.ok(Math.abs(panel.y - button.y - button.height) < 1, 'menu should touch the trigger bottom');
        assert.ok(Math.abs(panel.x + panel.width - button.x - button.width) < 1, 'menu should align right');
        await trigger.click();
        await menu.waitFor({ state: 'hidden' });
    }
});

test('file preview needs ?preview=1 and bridge-less file mode is read-only', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());

    const preview = await newPage(browser, { manager: false });
    t.after(() => preview.context.close());
    await preview.page.goto(entryUrl('?preview=1'));
    await preview.page.waitForFunction(() => window.YukariRuntime?.preview === true);
    await preview.page.waitForFunction(() => document.querySelector('#loading').hidden);

    assert.equal(await preview.page.evaluate(() => document.getElementById('preview-badge')?.hidden === false), true);
    assert.equal(await preview.page.locator('#load-error').isVisible(), false);
    assert.equal(await preview.page.locator('#toggle-enabled').isDisabled(), false);
    await openView(preview.page, 'apps');
    assert.ok(Number(await preview.page.locator('#count-all').textContent()) > 0);
    const chromeIcon = preview.page.locator('.app-row').filter({ hasText: 'com.android.chrome' }).locator('.app-icon img');
    assert.equal(await chromeIcon.getAttribute('src'), 'assets/preview-icons.svg#com.android.chrome');
    await chromeIcon.evaluate((img) => img.decode());
    assert.equal(await preview.page.locator('.app-icon > :not(img)').count(), 0);
    const before = await preview.page.locator('#count-selected').textContent();
    await preview.page.locator('.app-check').first().click();
    await preview.page.waitForTimeout(350);
    assert.notEqual(await preview.page.locator('#count-selected').textContent(), before);
    assert.deepEqual(preview.remoteRequests, []);
    assert.deepEqual(preview.pageErrors, []);

    const blocked = await newPage(browser, { manager: false });
    t.after(() => blocked.context.close());
    await blocked.page.goto(entryUrl());
    await blocked.page.waitForFunction(() => !document.querySelector('#load-error').hidden);

    assert.equal(await blocked.page.evaluate(() => window.YukariRuntime?.preview), false);
    assert.equal(await blocked.page.locator('#toggle-enabled').evaluate((node) => Boolean(node.disabled)), true);
    assert.equal(await blocked.page.locator('#add-manual').evaluate((node) => Boolean(node.disabled)), true);
    assert.equal(await blocked.page.locator('#select-all').evaluate((node) => Boolean(node.disabled)), true);
    assert.equal(await blocked.page.locator('#clear-all').evaluate((node) => Boolean(node.disabled)), true);
    assert.deepEqual(blocked.remoteRequests, []);
    assert.deepEqual(blocked.pageErrors, []);
});

test('dark responsive layouts stay offline, overflow-free, clickable and render SVG icons', async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());

    for (const width of [320, 360, 393, 600, 840, 1200]) {
        await t.test(width + 'px', async () => {
            const state = await newPage(browser, { colorScheme: 'dark' });
            await state.page.setViewportSize({ width, height: width <= 393 ? 780 : 900 });
            await state.page.goto(entryUrl());
            await waitReady(state.page);

            assert.equal(await state.page.getAttribute('html', 'data-dark'), 'true');
            await assertNoHorizontalOverflow(state.page, width);
            await assertSvgIcons(state.page);
            await assertClickable(state.page);
            assert.equal(await state.page.locator('.status-banner').count(), 0);
            assert.equal(await state.page.locator('#bottom-nav').isVisible(), true);
            assert.equal(await state.page.locator('#view-module').isVisible(), true);
            await openView(state.page, 'apps');
            assert.equal(await state.page.locator('#view-apps').isVisible(), true);
            await openView(state.page, 'settings');
            assert.equal(await state.page.locator('#view-settings').isVisible(), true);
            await openView(state.page, 'module');
            assert.equal(await state.page.locator('#view-module').isVisible(), true);

            await state.page.locator('#language-toggle').click();
            await assertNoHorizontalOverflow(state.page, width);
            await state.page.locator('#theme-toggle').click();
            await assertNoHorizontalOverflow(state.page, width);

            assert.deepEqual(state.remoteRequests, []);
            assert.deepEqual(state.pageErrors, []);
            assert.deepEqual(state.consoleErrors, []);
            await state.context.close();
        });
    }
});
