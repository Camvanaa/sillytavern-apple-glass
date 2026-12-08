// Pre-release feedback: long text / embedded cards, composer occlusion and rename.
// Run serially: node tools/ag2/run.mjs tools/ag2/feedback-1208.mjs --part desk|phone|rename|motion
// For real scrollbar pixels: xvfb-run -a node ... --headed --classic-scrollbars
// Only neutral, in-memory messages and mocked rename responses; never writes data.
import assert from 'node:assert/strict';
import { sampleReducedDrag } from './drag-clock.mjs';

async function check(out, name, fn) {
    try { out[name] = { ok: true, ...(await fn()) }; }
    catch (error) { out[name] = { ok: false, error: String(error.stack || error) }; }
}

async function open(T, p, phone) {
    const spec = await T.longChat(p);
    if (phone) {
        await p.tap(`#ag2-sidebar .ag2-chat-row[title*="${spec.file}"]`);
        await p.waitForFunction(() => document.body.dataset.ag2Ph === 'chat' && document.querySelectorAll('#chat .mes').length > 2);
        await T.sleep(700);
    } else await T.openChat(p, spec);
}

async function add(p, { user = false, compact = false, text = '中性嵌入卡片测试' } = {}) {
    return p.evaluate(({ user, compact, text }) => {
        const c = SillyTavern.getContext();
        const message = { name: user ? c.name1 : '中性测试角色', is_user: user, is_system: false, send_date: '', mes: text, extra: compact ? { isSmallSys: true } : {} };
        c.chat.push(message); c.addOneMessage(message, { scroll: true });
        return c.chat.length - 1;
    }, { user, compact, text });
}

async function card(p, id, frameId, height) {
    await p.evaluate(({ id, frameId, height }) => {
        const wrapper = document.createElement('div'); wrapper.className = 'TH-render';
        const frame = document.createElement('iframe'); frame.id = frameId;
        frame.style.cssText = `display:block;width:100%;height:${height}px;border:0;background:transparent`;
        frame.srcdoc = '<style>html,body{height:100%;margin:0;background:#223344;color:#fff;font:16px/1.5 sans-serif}body{box-sizing:border-box;padding:16px;display:flex;flex-direction:column}button{display:block;height:44px;flex-shrink:0}.last{margin-top:auto}</style><button class="first">查看清单</button><p>中性行程选项卡</p><button class="last">完成准备</button>';
        wrapper.append(frame);
        document.querySelector(`#chat .mes[mesid="${id}"] .mes_text`).append(wrapper);
    }, { id, frameId, height });
    await p.waitForFunction(frameId => document.getElementById(frameId)?.contentDocument?.querySelector('button.last'), frameId);
    // Register after load; do not rely on an inline handler allowed by the host's CSP.
    await p.frameLocator(`#${frameId}`).locator('button').evaluateAll(buttons => {
        for (const button of buttons) button.addEventListener('click', () => button.dataset.picked = '1');
    });
    await TICK(p);
}

const TICK = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

function geometry(p, id) {
    return p.evaluate(id => {
        const mes = document.querySelector(`#chat .mes[mesid="${id}"]`), text = mes.querySelector('.mes_text');
        const r = text.getBoundingClientRect(), css = getComputedStyle(text);
        return { height: r.height, contentHeight: text.scrollHeight, width: text.clientWidth, contentWidth: text.scrollWidth, overflow: css.overflow, open: mes.classList.contains('ag2-ssb-open'), role: text.getAttribute('role'), aria: text.getAttribute('aria-expanded'), clamp: text.dataset.ag2Clamp, storedText: SillyTavern.getContext().chat[id].mes };
    }, id);
}

async function clickCard(p, frameId, which = 'last') {
    const button = p.frameLocator(`#${frameId}`).locator(`button.${which}`);
    await button.evaluate(button => button.removeAttribute('data-picked'));
    await button.click({ timeout: 6000 });
    const point = await p.evaluate(({ frameId, which }) => {
        const frame = document.getElementById(frameId), fr = frame.getBoundingClientRect();
        const br = frame.contentDocument.querySelector(`button.${which}`).getBoundingClientRect();
        const x = fr.x + br.x + br.width / 2, y = fr.y + br.y + br.height / 2;
        const chat = document.getElementById('chat'), cr = chat.getBoundingClientRect();
        const css = getComputedStyle(chat), hit = document.elementFromPoint(x, y);
        return { picked: frame.contentDocument.querySelector(`button.${which}`).dataset.picked || null, top: fr.top + br.top, bottom: fr.top + br.bottom, dockTop: document.getElementById('form_sheld').getBoundingClientRect().top, visibleTop: cr.top + parseFloat(css.scrollPaddingTop || 0), hit: hit?.id || hit?.tagName, scrollPadding: css.scrollPaddingBottom };
    }, { frameId, which });
    assert.equal(point.picked, '1', JSON.stringify(point));
    assert.equal(point.hit, frameId, JSON.stringify(point));
    assert.ok(point.bottom <= point.dockTop - 8, JSON.stringify(point));
    assert.ok(point.top >= point.visibleTop - 1, JSON.stringify(point));
    return point;
}

async function messages(T, phone, out) {
    const p = await T.newPage({ phone }); await T.prepare(p, { theme: 'ag2' }); await T.boot(p, { ag2: true }); await open(T, p, phone);
    const text = Array.from({ length: 32 }, (_, i) => `第 ${i + 1} 段：记录天气、行程和准备事项，确认长消息内容能够完整显示。`).join('\n\n');
    const user = await add(p, { user: true, text }), assistant = await add(p, { text });
    const tall = await add(p); await card(p, tall, 'feedback-tall-card', 920);
    const receiptText = '中性路线选择，确认本条纯文字回执仍可折叠和展开。'.repeat(10);
    const receipt = await add(p, { compact: true, text: receiptText });
    await T.sleep(250); // Let decorate finish before the extension inserts its card.
    await card(p, receipt, 'feedback-compact-card', 240);

    for (let style = 0; style < 7; style++) {
        await p.evaluate(i => $('#chat_display').val(String(i)).trigger('change'), style); await T.sleep(180);
        await check(out, `style-${style}-long-text`, async () => {
            const metrics = await Promise.all([geometry(p, user), geometry(p, assistant)]);
            for (const m of metrics) {
                assert.ok(m.contentHeight <= m.height + 1 && m.contentWidth <= m.width + 1, JSON.stringify(m));
                assert.equal(m.storedText, text);
            }
            return { metrics };
        });
        await check(out, `style-${style}-compact-card`, async () => {
            const m = await geometry(p, receipt);
            assert.ok(m.height >= 240 && m.contentHeight <= m.height + 1, JSON.stringify(m));
            assert.notEqual(m.role, 'button', 'an interactive card must not sit inside a receipt toggle');
            assert.equal(m.storedText, receiptText);
            const click = await clickCard(p, 'feedback-compact-card');
            if (style === 0) await T.shot(p, `${phone ? 'phone' : 'desk'}-compact-card`);
            return { metrics: m, click };
        });
        await check(out, `style-${style}-tall-card`, async () => {
            await p.evaluate(() => document.getElementById('feedback-tall-card').scrollIntoView({ block: 'end' }));
            const click = await clickCard(p, 'feedback-tall-card');
            if (style === 0) await T.shot(p, `${phone ? 'phone' : 'desk'}-tall-card-bottom`);
            return { click };
        });
    }
    await p.evaluate(() => $('#chat_display').val('0').trigger('change')); await T.sleep(180);
    await check(out, 'tall-card-header', async () => ({ click: await clickCard(p, 'feedback-tall-card', 'first') }));
    await check(out, 'growing-composer', async () => {
        await p.fill('#send_textarea', '中性多行输入测试\n'.repeat(6)); await T.sleep(300);
        const click = await clickCard(p, 'feedback-tall-card'); await p.fill('#send_textarea', ''); return { click };
    });
    await p.fill('#send_textarea', ''); await T.sleep(200);
    await check(out, 'inspector-open-card', async () => {
        if (phone) await p.tap('#ag2-title .ag2-title-btn'); else await p.click('#ag2-tools [data-act="insp"]');
        await T.sleep(500);
        // The phone inspector covers the chat intentionally; close its sheet before reading.
        if (phone) { await p.click('#ag2-insp-head [data-ag2-act="close"]'); await T.sleep(450); }
        const click = await clickCard(p, 'feedback-tall-card');
        if (!phone) { await p.click('#ag2-tools [data-act="insp"]'); await T.sleep(350); }
        return { click };
    });
    await check(out, 'late-card-removal-and-text-toggle', async () => {
        await p.evaluate(id => document.querySelector(`#chat .mes[mesid="${id}"] .TH-render`).remove(), receipt); await T.sleep(180);
        const collapsed = await geometry(p, receipt);
        assert.ok(collapsed.height < 30 && collapsed.role === 'button' && collapsed.clamp === '1', JSON.stringify(collapsed));
        const selector = `#chat .mes[mesid="${receipt}"] .mes_text`;
        await p.locator(selector).focus(); await p.keyboard.press('Enter'); await T.sleep(180);
        const expanded = await geometry(p, receipt); assert.ok(expanded.open && expanded.height > 30 && expanded.aria === 'true', JSON.stringify(expanded));
        await p.keyboard.press('Space'); await T.sleep(180);
        assert.equal((await geometry(p, receipt)).open, false);
        return { collapsed, expanded };
    });
    await check(out, 'receipt-editing-survives-decoration', async () => {
        const selector = `#chat .mes[mesid="${receipt}"]`;
        await p.locator(selector + ' .mes_text').focus(); await p.keyboard.press('Enter'); await T.sleep(150);
        await p.locator(selector + ' .mes_edit').click(); await p.waitForSelector(selector + ' .edit_textarea');
        const editing = await p.evaluate(async id => {
            const build = document.getElementById('ag2-shell').dataset.build;
            const reading = await import(`/scripts/extensions/third-party/SillyTavern-AppleGlassStyles/shell/reading.js?v=${build}`);
            reading.decorate();
            const mes = document.querySelector(`#chat .mes[mesid="${id}"]`);
            return { flag: mes.hasAttribute('data-ag2-editing'), text: mes.querySelector('.edit_textarea').value, role: mes.querySelector('.mes_text').getAttribute('role') };
        }, receipt);
        assert.ok(editing.flag, JSON.stringify(editing)); assert.equal(editing.text, receiptText); assert.notEqual(editing.role, 'button');
        await p.locator(selector + ' .mes_edit_cancel').click(); await T.sleep(180);
        const after = await geometry(p, receipt); assert.ok(after.open && after.storedText === receiptText, JSON.stringify(after));
        return { editing, after };
    });
    await check(out, 'rich-receipt-controls', async () => {
        const id = await add(p, { compact: true }); await T.sleep(150);
        await p.evaluate(id => {
            const text = document.querySelector(`#chat .mes[mesid="${id}"] .mes_text`);
            const details = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = '查看中性清单';
            const pre = document.createElement('pre'); pre.textContent = '天气：晴\n目的地：图书馆\n准备：地图和笔记';
            const button = document.createElement('button'); button.id = 'feedback-rich-button'; button.textContent = '确认清单';
            button.addEventListener('click', () => button.dataset.picked = '1');
            details.append(summary, pre); text.append(details, button);
        }, id);
        await T.sleep(180);
        const before = await geometry(p, id); assert.notEqual(before.role, 'button'); assert.ok(before.height > 30, JSON.stringify(before));
        await p.click(`#chat .mes[mesid="${id}"] .mes_text details > summary`); await T.sleep(180);
        const expanded = await geometry(p, id); assert.ok(expanded.height > before.height && expanded.contentHeight <= expanded.height + 1 && !expanded.open, JSON.stringify(expanded));
        await p.locator('#feedback-rich-button').focus(); await p.keyboard.press('Space');
        assert.equal(await p.locator('#feedback-rich-button').getAttribute('data-picked'), '1');
        return { before, expanded };
    });
    await check(out, 'scrollbar-lane', async () => {
        const metrics = await p.evaluate(() => {
            const chat = document.getElementById('chat'), r = chat.getBoundingClientRect(), width = chat.offsetWidth - chat.clientWidth;
            const x = r.right - Math.max(1, width / 2), hit = document.elementFromPoint(x, r.top + 24);
            return { nativeWidth: width, hit: hit?.id || hit?.tagName, scrollWidth: chat.scrollWidth, clientWidth: chat.clientWidth, rightmostMessage: Math.max(...[...chat.querySelectorAll('.mes')].map(m => m.getBoundingClientRect().right)), contentRight: r.right - width };
        });
        assert.ok(metrics.scrollWidth <= metrics.clientWidth && metrics.rightmostMessage <= metrics.contentRight - 4, JSON.stringify(metrics));
        if (metrics.nativeWidth && !phone) assert.equal(metrics.hit, 'chat', JSON.stringify(metrics));
        return { metrics };
    });
    await T.shot(p, `${phone ? 'phone' : 'desk'}-feedback-cards`);
    await check(out, 'theme-teardown', async () => {
        await p.evaluate(() => $('#themes').val('Apple Glass Dark').trigger('change')); await T.sleep(1200);
        const residue = await p.evaluate(() => ({ ag2: document.body.classList.contains('ag2'), flags: document.querySelectorAll('#chat [data-ag2-rich], #chat [data-ag2-clamp], #chat [data-ag2-editing], #chat .ag2-ssb-open').length }));
        assert.equal(residue.ag2, false); assert.equal(residue.flags, 0); return { residue };
    });
    await check(out, 'theme-remount-late-card', async () => {
        await p.evaluate(() => $('#themes').val('Apple Glass 2').trigger('change'));
        await p.waitForFunction(() => document.body.classList.contains('ag2') && !!document.getElementById('ag2-shell'));
        await T.sleep(800);
        const id = await add(p, { compact: true }); await T.sleep(150);
        await card(p, id, 'feedback-remounted-card', 240);
        const metrics = await geometry(p, id); assert.ok(metrics.height >= 240 && metrics.role !== 'button', JSON.stringify(metrics));
        return { metrics, click: await clickCard(p, 'feedback-remounted-card') };
    });
    await p.goto('about:blank'); await p.context().close();
}

async function rename(T, phone, out) {
    const p = await T.newPage({ phone }); await T.prepare(p, { theme: 'ag2' });
    const old = 'ag2_Aldric.png', fresh = 'ag2_ZZZ-feedback.png', name = '中性角色（重命名测试）';
    let changed = false;
    const map = card => {
        if (p.__cardChat[card.avatar]) card.chat = p.__cardChat[card.avatar];
        if (changed && card.avatar === old) { card.avatar = fresh; card.name = name; if (card.data) card.data.name = name; }
        return card;
    };
    await p.route('**/api/characters/all', async route => {
        const response = await route.fetch(), cards = (await response.json()).map(map);
        if (changed) { await T.sleep(700); cards.sort((a, b) => a.avatar.localeCompare(b.avatar)); }
        await route.fulfill({ response, json: cards });
    });
    for (const path of ['characters/get', 'chats/get']) await p.route(`**/api/${path}`, async route => {
        const data = route.request().postDataJSON(); if (data.avatar_url !== fresh) return route.fallback();
        await T.sleep(500); const response = await route.fetch({ postData: { ...data, avatar_url: old } });
        if (path === 'characters/get') return route.fulfill({ response, json: map(await response.json()) });
        await route.fulfill({ response });
    });
    await p.route('**/api/chats/recent', async route => {
        const response = await route.fetch(), chats = await response.json();
        if (changed) for (const chat of chats) if (chat.avatar === old) chat.avatar = fresh;
        await route.fulfill({ response, json: chats });
    });
    await p.route('**/api/characters/rename', async route => {
        const data = route.request().postDataJSON(); assert.equal(data.avatar_url, old); assert.equal(data.new_name, name);
        changed = true; await route.fulfill({ json: { avatar: fresh } });
    });
    await p.route(url => url.pathname === '/thumbnail' && url.searchParams.get('file') === fresh, async route => {
        const url = new URL(route.request().url()); url.searchParams.set('file', old);
        await route.fulfill({ response: await route.fetch({ url: url.href }) });
    });
    await p.route(`**/characters/${fresh}`, async route => {
        const url = new URL(route.request().url()); url.pathname = `/characters/${old}`;
        await route.fulfill({ response: await route.fetch({ url: url.href }) });
    });
    await T.boot(p, { ag2: true }); await open(T, p, phone);
    if (phone) await p.tap('#ag2-title .ag2-title-btn'); else await p.click('#ag2-tools [data-act="insp"]'); await T.sleep(600);
    const state = () => p.evaluate(() => {
        const c = SillyTavern.getContext(); return { avatar: c.characters[c.characterId]?.avatar, chat: c.getCurrentChatId(), count: c.chat.length, phonePage: document.body.dataset.ag2Ph, inspector: document.body.hasAttribute('data-ag2-insp-open') };
    });
    const before = await state(); let reloads = 0;
    p.on('framenavigated', frame => { if (frame === p.mainFrame() && frame.url() !== 'about:blank') reloads++; });
    await check(out, phone ? 'phone-ui-rename' : 'desk-ui-rename', async () => {
        await p.click('#ag2-insp-actions [data-ag2-act="more"]'); await p.click('#ag2-insp-more button:nth-of-type(4)');
        await p.fill('dialog[open] .popup-input', name); await p.click('dialog[open] .popup-button-ok');
        await p.waitForFunction(fresh => {
            const c = SillyTavern.getContext(); return c.characters[c.characterId]?.avatar === fresh && [...document.querySelectorAll('dialog[open] .popup-button-cancel')].some(button => getComputedStyle(button).display !== 'none');
        }, fresh, { timeout: 20000 });
        await p.click('dialog[open] .popup-button-cancel'); await T.sleep(700);
        const after = await state();
        assert.ok(changed); assert.equal(reloads, 0); assert.equal(after.avatar, fresh);
        assert.equal(after.chat, before.chat); assert.equal(after.count, before.count); assert.equal(after.inspector, true);
        if (phone) assert.equal(after.phonePage, 'chat');
        assert.deepEqual(p.__errors.filter(error => /pageerror|shell failed/.test(error)), []);
        return { before, after, reloads };
    });
    await T.shot(p, `${phone ? 'phone' : 'desk'}-rename`);
    await p.goto('about:blank'); await p.context().close();
}

async function motion(T, out) {
    const p = await T.newPage({ phone: true, reduced: true }); await T.prepare(p, { theme: 'ag2' }); await T.boot(p, { ag2: true });
    await p.tap('#ag2-tabbar [data-tab="settings"]'); await T.sleep(550);
    const verify = sample => {
        assert.ok(sample.before.open && sample.afterMove.ty >= 180 && sample.afterUp.ty >= 180, JSON.stringify(sample));
        assert.ok(sample.mid.open && sample.mid.ty >= 180 && sample.mid.op > 0 && sample.mid.op < 1, JSON.stringify(sample));
        assert.equal(sample.end.open, false); assert.equal(sample.end.inlineTr, '');
    };
    await check(out, 'settings-in-place-opacity-exit', async () => {
        const sample = await sampleReducedDrag(p, { rootId: 'ag2-settings', grabSelector: '.ag2-set-grab', dimId: 'ag2-set-dim', pointerId: 51 });
        verify(sample); return { sample };
    });
    await open(T, p, true); await p.tap('#ag2-title .ag2-title-btn'); await T.sleep(600);
    await check(out, 'inspector-in-place-opacity-exit', async () => {
        const sample = await sampleReducedDrag(p, { rootId: 'right-nav-panel', grabSelector: '.ag2-insp-grab', dimId: 'ag2-insp-dim', pointerId: 52, inspector: true });
        verify(sample); return { sample };
    });
    await p.goto('about:blank'); await p.context().close();
}

export default async function(T) {
    const out = {}, part = T.cfg.part || 'all';
    assert.ok(['all', 'desk', 'phone', 'rename', 'motion'].includes(part), `unknown feedback part: ${part}`);
    for (const phone of [false, true]) {
        const tag = phone ? 'phone' : 'desk';
        if (part === 'all' || part === tag) { out[tag] = {}; await messages(T, phone, out[tag]); }
        if (part === 'all' || part === 'rename') { out.rename ||= {}; await rename(T, phone, out.rename); }
    }
    if (part === 'all' || part === 'motion') { out.motion = {}; await motion(T, out.motion); }
    out.ok = Object.values(out).every(bucket => Object.values(bucket).every(test => test.ok !== false));
    return out;
}
