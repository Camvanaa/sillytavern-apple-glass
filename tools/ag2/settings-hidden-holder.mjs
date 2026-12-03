// node tools/ag2/run.mjs tools/ag2/settings-hidden-holder.mjs --mem [--phone | --w 820]
import assert from 'node:assert/strict';

const nativePages = {
    api: 'rm_api_block', ai: 'left-nav-panel', fmt: 'AdvancedFormatting', wi: 'WorldInfo',
    persona: 'PersonaManagement', bg: 'Backgrounds', user: 'user-settings-block', ext: 'rm_extensions_block',
};

export default async function (T) {
    const page = await T.newPage({ reduced: true });
    const origin = new URL(T.cfg.base).origin;
    await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort());
    await T.prepare(page, { mock: false, ...(process.argv.includes('--mem') ? { theme: 'ag2' } : {}) });
    await page.route('**/api/horde/**', route => route.fulfill({ json: [] }));
    await page.goto(T.cfg.base, { waitUntil: 'commit' });
    await page.locator('body.ag2[data-ag2-ready]').waitFor({ state: 'attached', timeout: 120000 });
    const phone = await page.evaluate(() => matchMedia('(max-width: 1000px)').matches);
    const holder = page.locator('#top-settings-holder');
    const display = () => holder.evaluate(el => ({ inline: el.style.display, rendered: getComputedStyle(el).display }));

    // Exercise ST's real handler. Preview extensions can produce the same state via .hide().
    await page.locator('#option_settings').evaluate(el => el.click());
    const hidden = { inline: 'none', rendered: 'none' };
    assert.deepEqual(await display(), hidden);

    const frame = page.locator('#ag2-settings');
    const back = frame.locator('.ag2-set-back');
    const openPage = async key => {
        if (phone && await back.isVisible()) await back.click();
        await frame.locator(`.ag2-set-item[data-page="${key}"]`).click();
        await page.locator(`body[data-ag2-set="${key}"]`).waitFor({ state: 'attached' });
    };
    await page.locator(phone ? '#ag2-tabbar [data-tab="settings"]' : '#ag2-sidebar [data-act="settings"]').click();
    await openPage('look');
    await frame.locator('.ag2-styles').waitFor({ state: 'visible', timeout: 5000 });
    for (const [key, id] of Object.entries(nativePages)) {
        await openPage(key);
        const drawer = page.locator(`#${id}.openDrawer`);
        await drawer.waitFor({ state: 'visible', timeout: 5000 });
        assert.deepEqual(await display(), { inline: 'none', rendered: 'flex' }, key);
        assert.ok(await drawer.evaluate(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(40, r.height / 2));
            return el.contains(hit);
        }), `${key} is covered by the settings frame`);
        assert.equal(await holder.locator(':scope > .drawer > .drawer-toggle').first().isVisible(), false);
    }
    await openPage('about');
    await frame.locator('.ag2-update-panel').waitFor({ state: 'visible', timeout: 5000 });
    if (phone) {
        await back.click();
        await frame.locator('.ag2-set-done').click();
    } else await frame.locator('.ag2-set-close').click();
    await frame.waitFor({ state: 'hidden' });
    assert.deepEqual(await display(), hidden, 'closing restores the host toolbar state');
    return { ok: true, nativePages: Object.keys(nativePages), shellPages: ['look', 'about'] };
}
