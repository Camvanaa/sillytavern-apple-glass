// Sample the real opacity exit in the pointer-up task. A short timer on a busy
// host can run after cleanup and misreport that state as a gesture jump.
// Only the animation clock is sampled; application geometry/state is untouched.
export async function sampleReducedDrag(page, { rootId, grabSelector, dimId, pointerId, inspector = false }) {
    return page.evaluate(async ({ rootId, grabSelector, dimId, pointerId, inspector }) => {
        const root = document.getElementById(rootId), grab = root.querySelector(grabSelector);
        const r = grab.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const state = () => ({
            hidden: root.hidden,
            open: inspector ? document.body.hasAttribute('data-ag2-insp-open') : !root.hidden,
            ty: Math.round(parseFloat(getComputedStyle(root).translate.split(' ')[1]) || 0),
            op: +parseFloat(getComputedStyle(root).opacity).toFixed(3),
            inlineTr: root.style.translate,
        });
        const ev = (type, yy) => new PointerEvent(type, { pointerId, isPrimary: true, pointerType: 'touch', clientX: x, clientY: yy, bubbles: true, button: 0 });
        const before = state();
        grab.dispatchEvent(ev('pointerdown', y)); window.dispatchEvent(ev('pointermove', y + 200));
        const afterMove = state(); window.dispatchEvent(ev('pointerup', y + 200)); const afterUp = state();
        const exits = root.getAnimations().filter(a => Number(a.effect?.getKeyframes().at(-1)?.opacity) === 0);
        if (exits.length !== 1) throw new Error(`expected one real opacity exit on ${rootId}, got ${exits.length}`);
        const dimExits = (document.getElementById(dimId)?.getAnimations() || []).filter(a => Number(a.effect?.getKeyframes().at(-1)?.opacity) === 0);
        const animations = [...exits, ...dimExits];
        for (const animation of animations) {
            const timing = animation.effect.getComputedTiming();
            animation.pause(); animation.currentTime = timing.delay + timing.activeDuration / 2;
        }
        const mid = { ...state(), clock: exits[0].currentTime, duration: exits[0].effect.getComputedTiming().duration };
        for (const animation of animations) animation.play();
        await new Promise(resolve => setTimeout(resolve, 450));
        return { before, afterMove, afterUp, mid, end: state() };
    }, { rootId, grabSelector, dimId, pointerId, inspector });
}
