// node tools/ag2/run.mjs tools/ag2/feedback.mjs [--phone | --w 1050]
// Uses the real ST and Tavern Helper (4.12) UI with a disabled, in-memory script.
import assert from 'node:assert/strict';

const cards = [
    { name: 'AG2 QA A-old', date_added: Date.parse('2026-01-01'), create_date: '2020-01-01T00:00:00Z', fav: true },
    { name: 'AG2 QA B-new', create_date: '2025-01-01T00:00:00Z' },
    { name: 'AG2 QA C-missing', create_date: 'invalid' },
    { name: 'AG2 QA D-tied', date_added: Date.parse('2025-01-01') },
];

export default async function (T) {
    const page = await T.newPage();
    const origin = new URL(T.cfg.base).origin;
    await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, r => r.abort());
    await page.route('**/api/horde/**', r => r.fulfill({ json: [] }));
    await T.prepare(page, { theme: 'ag2', powerUser: { mesIDDisplay_enabled: true },
        extSettings: { tavern_helper: { script: { scripts: [{ type: 'script', id: 'ag2-feedback-test', enabled: false,
            name: 'AG2 QA script', content: '// Initial content' }] } } } });
    await page.route('**/api/characters/all', async r => {
        const res = await r.fetch();
        const original = await res.json();
        for (const c of original) if (page.__cardChat[c.avatar]) c.chat = page.__cardChat[c.avatar];
        const extras = cards.map((c, i) => ({ ...original[0], avatar: `ag2-feedback-${i}.png`, fav: false, data: {}, date_added: 0, create_date: '', ...c }));
        await r.fulfill({ response: res, json: [...original, ...extras] });
    });

    const body = page.locator('body');
    const side = page.locator('#ag2-sidebar');
    const collapse = side.getByRole('button', { name: '收起侧栏' });
    const expand = page.getByRole('button', { name: '展开侧栏' });
    const inspector = page.getByRole('button', { name: '检视器', exact: true });
    const ready = () => page.locator('body.ag2[data-ag2-ready][data-ag2-welcome]').waitFor({ timeout: 90000 });
    const phone = T.cfg.phone || T.cfg.w <= 1000;
    await page.goto(T.cfg.base, { waitUntil: 'commit' });
    await ready();
    if (!phone) {
        await collapse.click();
        assert.equal(await body.getAttribute('data-ag2-side-collapsed'), '');
        await page.reload({ waitUntil: 'commit' });
        await ready();
        assert.equal(await body.getAttribute('data-ag2-side-collapsed'), '');
        assert.equal(await page.locator('#ag2-title .ag2-title-btn').isVisible(), false);
        assert.equal(await page.locator('#ag2-tools [data-act="wi"]').isVisible(), false);
        assert.equal(await page.locator('#ag2-tools [data-act="an"]').isVisible(), false);
        await inspector.click();
        await page.locator('body[data-ag2-insp-open]').waitFor();
        await page.getByRole('button', { name: '关闭检视器' }).click();
        await page.locator('body:not([data-ag2-insp-open])').waitFor();
        await expand.click();
        await collapse.waitFor();
    } else {
        await side.waitFor();
        assert.equal(await inspector.isVisible(), false);
    }

    const sort = side.getByRole('button', { name: '角色排序' });
    const sortMenu = page.getByRole('menu');
    const list = side.locator('.ag2-side-list');
    const order = () => list.locator('.ag2-ent-row[title^="AG2 QA "]').evaluateAll(es => es.map(e => e.title));
    const expected = ids => ids.map(i => cards[i].name);
    assert.equal(await sort.isVisible(), false);
    await side.getByRole('tab', { name: '角色' }).click();
    assert.deepEqual(await order(), expected([0, 1, 2, 3]));
    await sort.click();
    assert.equal(await sortMenu.getByRole('menuitemradio', { checked: true }).getAttribute('data-item'), 'name');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await sortMenu.waitFor({ state: 'hidden' });
    assert.deepEqual(await order(), expected([1, 3, 0, 2]));
    await sort.click();
    await sortMenu.getByRole('menuitemradio', { name: '导入时间（最早在前）' }).click();
    assert.deepEqual(await order(), expected([0, 1, 3, 2]));
    await page.reload({ waitUntil: 'commit' });
    await ready();
    assert.deepEqual(await order(), expected([0, 1, 3, 2]));

    await T.openChat(page, await T.longChat(page));
    for (const selector of ['#chat .mes[is_user="false"]:not(.smallSysMes)', '#chat .mes[is_user="true"]']) {
        const message = page.locator(selector).last();
        const id = await message.getAttribute('mesid');
        const floor = message.locator('.mesIDDisplay');
        assert.equal(await floor.textContent(), `#${id}`);
        assert.ok(await floor.isVisible());
        const layout = await floor.evaluate(e => {
            const r = e.getBoundingClientRect(), m = e.closest('.mes').getBoundingClientRect();
            const a = e.closest('.mes').querySelector('.mes_buttons').getBoundingClientRect();
            const fits = r.left >= m.left - 1 && r.right <= m.right + 1;
            const overlaps = a.width > 0 && a.height > 0 && r.left < a.right - 1 && r.right > a.left + 1 && r.top < a.bottom - 1 && r.bottom > a.top + 1;
            return { fits, overlaps, floor: r.toJSON(), message: m.toJSON(), actions: a.toJSON() };
        });
        assert.ok(layout.fits && !layout.overlaps, `floor stays within ${selector} and does not cover actions: ${JSON.stringify(layout)}`);
        await page.locator('#mesIDDisplayEnabled').evaluate(el => el.click());
        assert.equal(await floor.isVisible(), false);
        await page.locator('#mesIDDisplayEnabled').evaluate(el => el.click());
        assert.ok(await floor.isVisible());
    }

    if (phone) await page.locator('#ag2-ph-back').click();
    await page.locator(phone ? '#ag2-tabbar [data-tab="settings"]' : '#ag2-sidebar [data-act="settings"]').click();
    const settings = page.locator('#ag2-settings');
    await settings.locator('.ag2-set-item[data-page="ext"]').click();
    const helper = page.locator('#tavern_helper');
    await helper.locator('.inline-drawer-header').click();
    await helper.getByText('脚本', { exact: true }).filter({ visible: true }).click();
    await helper.getByTitle('编辑脚本', { exact: true }).click();
    const editor = page.locator('.TH-popup:visible').filter({ hasText: '编辑脚本' });
    const name = editor.locator('input[type="text"]').first();
    const code = editor.locator('textarea').first();
    await name.click();
    assert.ok(await name.evaluate(el => el === document.activeElement), 'the extension keeps focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    assert.equal(await name.inputValue(), 'AG2 QA script edited');
    await code.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    assert.equal(await code.inputValue(), '// Initial content edited');
    await page.keyboard.press('Tab');
    assert.ok(await editor.evaluate(el => el.contains(document.activeElement)), 'Tab stays in the popup');
    await page.keyboard.press('Escape');
    await editor.waitFor({ state: 'hidden' });
    assert.ok(await settings.isVisible(), 'Escape must not close underlying AG2 settings');
    await page.locator('#rm_extensions_block.openDrawer').waitFor();
    await helper.getByTitle('编辑脚本', { exact: true }).click();
    assert.equal(await name.inputValue(), 'AG2 QA script', 'Escape did not save the draft');
    await name.fill('AG2 QA script edited');
    await editor.getByText('确认', { exact: true }).click();
    await helper.getByText('AG2 QA script edited', { exact: true }).waitFor();
    return { ok: true, phone, checked: ['welcome panels', 'character sort and persistence', 'floor numbers and native switch', 'Tavern Helper editor'] };
}
