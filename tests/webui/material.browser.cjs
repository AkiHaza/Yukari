// Optional browser contract tests. Run with Playwright on the Node resolution path.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = pathToFileURL(resolve(__dirname, '../../module/webroot/index.html')).href;

function mockManager() {
    const longName = 'com.example.' + 'long'.repeat(15);
    window.ksu = {
        getPackagesInfo: () => JSON.stringify([
            { packageName: 'com.example.a', appLabel: '示例 A' },
            { packageName: 'com.example.b', appLabel: '示例 B' },
            { packageName: longName, appLabel: '示例 C 长应用名用来检查列表换行' },
        ]),
        exec(cmd, opts, callback) {
            const replies = {
                info: 'config=ready\nversion=2.0.0\nauthor=AkiHaza\nenabled=true\nhide_resources=false',
                apps: 'com.example.a\ncom.example.b\n' + longName, targets: 'com.example.a', logs: 'I/Yukari: test',
            };
            const result = cmd.startsWith('for d in') ? '/data/adb/modules/Yukari' : replies[cmd.split(' ').at(-1)];
            queueMicrotask(() => window[callback](0, result || '', ''));
        },
    };
}

// Compare rendered boxes (not just declared CSS) to the component tokens in docs/webui.md.
test('Material 3 Expressive WebView contracts', async (t) => {
    const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
    t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: 'reduce', locale: 'zh-CN' });
    page.setDefaultTimeout(4000);
    await page.addInitScript(mockManager);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const css = (selector, prop, pseudo) => page.locator(selector).first().evaluate(
        (node, [prop, pseudo]) => getComputedStyle(node, pseudo)[prop], [prop, pseudo]);
    const size = async (selector, width, height, pseudo) => {
        for (const [key, value] of Object.entries({ width, height })) {
            if (value !== null) assert.equal(await css(selector, key, pseudo), `${value}px`, `${selector} ${pseudo || ''} ${key}`);
        }
    };
    const targets = async () => {
        const failures = await page.evaluate(() => {
            const nodes = document.querySelectorAll('button, a, summary, .switch-row, .app-row, input[type=search], #manual-input');
            return [...nodes].filter(node => {
                const { width, height } = node.getBoundingClientRect();
                return width && height && (width < 48 || height < 48);
            }).map(node => node.id || node.className);
        });
        assert.deepEqual(failures, [], 'interactive targets below 48dp');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    };
    await page.goto(url);
    await page.waitForSelector('.app-row');
    assert.equal(await page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].some(font => font.family.includes('Material Symbols') && font.status === 'loaded');
    }), true, 'local icon font');
    for (const width of [320, 360, 393, 599, 600, 840, 1200]) {
        await page.setViewportSize({ width, height: 852 });
        await page.click('#tab-apps');
        await targets();
        await size('#appbar', null, 64);
        await size('#navbar', width < 600 ? width : 96, width < 600 ? 64 : 852);
        await size('.navbar__indicator', 56, 32);
        await size('.navbar__indicator .icon', 24, 24);
        assert.equal(await css('#status-panel', 'borderRadius'), '28px');
        assert.equal(await css('.hero__stats', 'columnGap'), '2px');
        assert.equal(await css('#hero-state', 'lineHeight'), '40px');
        const card = await page.locator('#status-panel').boundingBox();
        const stats = await page.locator('.hero__stats').boundingBox();
        const title = await page.locator('#hero-state').boundingBox();
        assert.ok(stats.x + stats.width <= card.x + card.width && stats.y + stats.height <= card.y + card.height);
        assert.ok(width < 840 ? title.y + title.height <= stats.y : title.x + title.width <= stats.x);
        await size('#status-panel .sakura', 72, 72);
        await size('#search-open', 40, 40, '::before');
        assert.equal(await page.isVisible('#app-search'), false);
        await page.click('#search-open');
        await targets();
        await size('#appbar', null, 64);
        await size('.searchfield', null, 56);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
        assert.equal(await page.isVisible('#status-panel'), false);
        await page.click('#search-clear');
        assert.equal(await page.isVisible('#status-panel'), true);
        if (width === 320) {
            const long = page.locator('.app-row').filter({ hasText: 'longlong' });
            for (const part of ['.app-name', '.app-meta']) {
                assert.equal(await long.locator(part).evaluate(node =>
                    node.scrollWidth <= node.clientWidth && node.clientHeight > parseFloat(getComputedStyle(node).lineHeight)), true);
            }
        }
        await size('#add-manual', null, 40, '::before');
        await size('#refresh', 40, 40, '::before');
        await size('.filter', null, 40, '::before');
        await size('.app-check', 18, 18);
        assert.equal(await css('#add-manual', 'paddingLeft'), '16px');
        assert.equal(await css('#add-manual', 'fontSize'), '14px');
        assert.equal(await css('#add-manual', 'columnGap'), '8px');
        await size('.app-row', null, 72);
        await size('.app-icon', 40, 40);
        assert.equal(await css('.connected', 'columnGap'), '2px');
        assert.equal(await css('#app-list', 'rowGap'), '2px');
        assert.equal(await css('.app-row.is-on', 'borderRadius'), '16px');
        assert.equal(await css('.app-name', 'fontSize'), '16px');
        assert.equal(await css('.app-meta', 'lineHeight'), '20px');
        await page.click('#tab-settings');
        await targets();
        await size('.switch', 52, 32);
        await size('#toggle-enabled', 24, 24, '::before');
        await size('#toggle-resources', 16, 16, '::before');
        await page.click('#tab-about');
        await targets();
        await size('#view-about .sakura', 96, 96);
        assert.equal(await page.textContent('#about-author'), '作者 秋山薰');
        assert.equal(await page.locator('#view-about .sakura use').getAttribute('href'),
            await page.locator('#status-panel .sakura use').getAttribute('href'));
    }
    await page.setViewportSize({ width: 393, height: 852 });
    await page.click('#tab-apps');
    // Reuse list nodes while narrowing the search, including failed icon loads.
    await page.waitForSelector('.app-icon.loaded');
    const icon = await page.locator('.app-icon').first().elementHandle();
    assert.match(await icon.getAttribute('src'), /app-placeholder\.svg$/);
    await page.keyboard.press('Control+f');
    await page.fill('#search', 'EXAMPLE.B');
    const rows = page.locator('.app-row:visible');
    assert.equal(await rows.count(), 1);
    assert.equal(await page.textContent('#count-selected'), '0');
    assert.equal(await page.textContent('#app-heading'), '搜索结果 · 1');
    assert.equal(await css('.app-row:visible', 'borderRadius'), '16px');
    await page.click('#search-clear');
    assert.equal(await rows.count(), 3);
    assert.equal(await page.evaluate(node => node === document.querySelector('.app-icon'), icon), true);
    await page.fill('#search', '示例 B');
    await page.click('#select-all');
    assert.equal(await page.textContent('#stat-targets'), '2');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#search'), '');
    assert.equal(await page.isVisible('#app-search'), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'search-open');
    assert.equal(await page.locator('.app-check:checked').count(), 2);
    await page.click('#snackbar-action');
    await page.click('#search-open');
    await page.fill('#search', 'unmatched');
    assert.equal(await page.isVisible('#app-empty'), true);
    await page.click('#tab-about');
    assert.equal(await page.isVisible('#search-open'), false);
    assert.equal(await page.isVisible('#app-search'), false);
    await page.click('#tab-apps');
    assert.equal(await rows.count(), 3);
    await page.click('[data-filter=selected]');
    assert.equal(await page.locator('.filter[aria-pressed=true]').getAttribute('data-filter'), 'selected');
    assert.equal(await rows.count(), 1);
    await page.click('#deselect-all');
    assert.equal(await page.locator('#stat-targets').textContent(), '0');
    await page.click('#snackbar-action');
    assert.equal(await page.locator('#stat-targets').textContent(), '1');
    await page.click('#add-manual');
    await targets();
    await size('#sheet-handle', 32, 4);
    await size('#manual-input', null, 56);
    await page.keyboard.press('Escape');
    await page.focus('#tab-apps');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('[role=tab][aria-selected=true]').getAttribute('id'), 'tab-settings');
    await page.locator('#toggle-enabled').hover();
    await page.mouse.down();
    await size('#toggle-enabled', 28, 28, '::before');
    await page.mouse.up();
    assert.equal(await page.locator('#toggle-features').isDisabled(), true);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    assert.equal(await css('html', 'colorScheme'), 'dark');
    assert.equal(await css('.switch', 'transitionDuration'), '0s');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.match(await css('.switch', 'transitionTimingFunction', '::before'), /linear\(/);
    assert.deepEqual(errors, []);
});
