#!/usr/bin/env python3
"""tools/ag2/gen-light.py — derive the light appearance from the dark rules.

Most colours in apple-glass-2.css come from the §0 tokens, which the light block
redefines. The remaining literal colours (hairlines, wells, dark chips, scrims …) get
a light twin: right after each rule that holds one, a rule with the SAME selectors
plus `:where([data-ag2-scheme="light"])` after `body.ag2`. Same specificity, next in
the source, so the twin wins exactly where the dark rule won and loses wherever a
later rule already overrode it. Dark rules are never edited.

Twins are marked `/*ag2-light*/` and regenerated on every run:
    python3 tools/ag2/gen-light.py            # rewrite apple-glass-2.css in place
    python3 tools/ag2/gen-light.py --report   # print dark → light per declaration
"""
import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parents[2] / 'apple-glass-2.css'
MARK = '/*ag2-light*/'
WHERE = ':where([data-ag2-scheme="light"])'
COLOR = re.compile(r'rgba?\([^()]*\)|#[0-9a-fA-F]{3,8}\b|\b(?:white|black)\b')
SKIP_PROPS = ('mask', '-webkit-mask', 'mask-image', '-webkit-mask-image', 'text-shadow')

# (selector substring, property) → light value for the whole declaration (without
# !important). Checked before the generic mapping. None = leave the declaration dark.
EXCEPT = [
    # wallpaper: a light haze instead of the dark scrim (prose sits on it)
    ('#bg1::after', 'background', 'linear-gradient(180deg, rgba(246, 246, 248, 0.64), rgba(246, 246, 248, 0.78) 55%, rgba(246, 246, 248, 0.88))'),
    # phone home / lists: iOS grouped background instead of the near-black gradient
    ('', '--ag2-ph-bg', 'linear-gradient(180deg, rgb(250, 250, 252), rgb(242, 242, 247) 70%)'),
    ('#ag2-welcome', 'background', 'radial-gradient(ellipse 70% 60% at 50% 50%, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.2) 70%, transparent 100%)'),
    # over the character image: stays dark
    ('.ag2-insp-hero-fade', 'background', None),
    ('.ag2-insp-name', 'color', None),
    ('#tagList .tag', 'background', None),
    ('#tagList .tag', 'color', None),
    ('.ag2-insp-addtag:hover', 'color', None),
    ('.ag2-insp-addtag', 'background', None),
    ('.ag2-insp-addtag', 'color', None),
    # message text
    ('#chat .mes .mes_text', 'color', 'rgba(0, 0, 0, 0.86)'),
    ('.smallSysMes .mes_text', 'color', 'rgba(0, 0, 0, 0.82)'),
    # segmented controls: iOS light = white thumb on a grey track
    ('.ag2-seg > button.ag2-on', 'background', '#fff'),
    ('.ag2-insp-seg > button.ag2-on', 'background', '#fff'),
    ('.ag2-seg > button.ag2-on', 'box-shadow', '0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.04)'),
    ('.ag2-insp-seg > button.ag2-on', 'box-shadow', '0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.04)'),
    ('#ag2-tabbar > button.ag2-on', 'background', 'rgba(0, 0, 0, 0.06)'),
    # the stop key is an l1 disc: dark on light, so its glyph turns white
    ('#mes_stop', 'color', '#fff'),
    # palette: the selected row is accent-filled
    ('.ag2-pal-enter', 'box-shadow', None),
    ('.ag2-pal-row.ag2-sel kbd', 'background', None),
    # chips over a thumbnail / the character image
    ('.mobile-only-menu-toggle', 'background', None),
    # chosen accent swatch: the ring takes the swatch's own colour (a white ring vanishes)
    ('.ag2-sw[aria-checked="true"]::after', 'box-shadow', '0 0 0 2px var(--sw)'),
    # avatar stack ring = the surface colour behind it
    ('.ag2-av-stack > img', 'box-shadow', '0 0 0 1.5px rgba(250, 250, 252, 0.95)'),
    # notices
    ('#advanced-formatting-cc-notice', 'color', '#b25d00'),
    ('#tagInput', 'background', None),
    ('#tagInput', 'color', None),
    # native <option> list painted by the select itself
    ('::picker(select)', 'scrollbar-color', 'rgba(60, 60, 67, 0.3) var(--ag2-solid-menu)'),
]

# rules that paint a fixed scheme on purpose (外观 previews)
SKIP_SEL = ('.ag2-sch-', 'data-ag2-scheme')

# selector words of dimming layers (black fill → lighter scrim, not a well)
SCRIM = ('backdrop', '#ag2-set-dim', '#shadow_popup', '#shadow_select_chat_popup', 'mobile-only-menu-toggle')


def parse_color(c):
    c = c.strip().lower()
    if c in ('white', '#fff', '#ffffff'):
        return (255, 255, 255, 1.0)
    if c in ('black', '#000', '#000000'):
        return (0, 0, 0, 1.0)
    m = re.match(r'rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)', c)
    if m:
        return (float(m[1]), float(m[2]), float(m[3]), float(m[4]) if m[4] is not None else 1.0)
    return None


def fmt(r, g, b, a):
    a = round(a, 3)
    return f'rgba({int(r)}, {int(g)}, {int(b)}, {a:g})' if a < 1 else (f'#fff' if (r, g, b) == (255, 255, 255) else f'rgb({int(r)}, {int(g)}, {int(b)})')


def is_white(c):
    return c and c[0] >= 230 and c[1] >= 230 and c[2] >= 230


def is_black(c):
    return c and max(c[:3]) <= 12


def is_dark_surface(c):
    return c and not is_black(c) and max(c[:3]) < 90 and abs(c[0] - c[2]) < 40


def map_fill(c, sel, prop):
    """A colour painted as a surface (background)."""
    if c is None:
        return None
    if is_white(c):
        if c[3] >= 0.99:
            return '#fff'                        # knobs, thumbs, ticks
        return fmt(0, 0, 0, min(0.1, c[3] * 0.5))  # white veil on dark → grey veil on light
    if is_black(c):
        if any(s in sel for s in SCRIM):
            return fmt(0, 0, 0, c[3] * 0.5)
        return fmt(118, 118, 128, 0.1)           # recessed well (inputs, code, previews)
    if is_dark_surface(c):
        return fmt(250, 250, 252, max(c[3], 0.72))
    if c[:3] == (10, 132, 255):
        return fmt(0, 122, 255, c[3] * 0.6)
    return None


def map_text(c):
    if c is None:
        return None
    if is_white(c):
        return None                              # text on accent / colour: keep
    if c[:3] == (235, 235, 245):
        return fmt(60, 60, 67, c[3])
    return None


def map_shadow(value):
    out = []
    changed = False
    for part in split_top(value, ','):
        p = part.strip()
        m = COLOR.search(p)
        c = parse_color(m.group(0)) if m else None
        if c is None:
            out.append(p)
            continue
        inset = p.startswith('inset')
        nums = re.findall(r'-?[\d.]+(?:px|em)?', p[:m.start()].replace('inset', ''))
        vals = [float(re.sub(r'[a-z]+', '', n)) for n in nums]
        new = None
        if inset and is_white(c):
            if len(vals) >= 4 and vals[0] == 0 and vals[1] == 0 and vals[3] > 0:
                new = fmt(0, 0, 0, min(0.12, c[3] * 0.9))          # hairline outline
            elif len(vals) >= 2 and vals[0] == 0 and vals[1] > 0 and c[3] < 0.99:
                new = None                                          # top light edge: keep
        elif inset and is_black(c):
            new = fmt(0, 0, 0, c[3] * 0.3)
        elif not inset and is_black(c):
            new = fmt(0, 0, 0, c[3] * 0.45)
        elif not inset and is_white(c) and c[3] < 0.99 and len(vals) >= 4 and vals[0] == 0 and vals[1] == 0 and vals[2] == 0:
            new = None                                              # ring on a coloured swatch
        elif is_dark_surface(c):
            new = fmt(250, 250, 252, c[3])
        if new:
            p = p[:m.start()] + new + p[m.end():]
            changed = True
        out.append(p)
    return ', '.join(out) if changed else None


def split_top(s, sep):
    parts, depth, cur = [], 0, ''
    for ch in s:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == sep and depth == 0:
            parts.append(cur)
            cur = ''
        else:
            cur += ch
    parts.append(cur)
    return parts


def map_decl(sel, prop, value):
    if any(x in sel for x in SKIP_SEL):
        return None
    for s, p, v in EXCEPT:
        if s in sel and p == prop:
            return v
    if prop == 'color-scheme':
        return 'light' if value.strip() == 'dark' else None
    if prop.startswith('--') or prop in SKIP_PROPS or prop.endswith('mask-image'):
        return None
    if 'var(--ag2-' in value and not COLOR.search(re.sub(r'var\([^()]*(\([^()]*\))?[^()]*\)', '', value)):
        return None
    if prop == 'box-shadow':
        return map_shadow(value)
    if prop in ('color', 'fill', 'stroke', 'caret-color', 'border-color', 'outline-color'):
        return map_text(parse_color(COLOR.search(value).group(0)))
    if prop in ('scrollbar-color',):
        return re.sub(r'rgba\(235,\s*235,\s*245,\s*(\.?[\d.]+)\)', lambda m: 'rgba(60, 60, 67, ' + m[1] + ')', value) if '235' in value else None
    if prop in ('background', 'background-color', 'background-image'):
        if 'url(' in value and 'svg' in value:
            new = value.replace('rgba(235,235,245,0.6)', 'rgba(60,60,67,0.6)')
            return new if new != value else None
        changed = False

        def sub(m):
            nonlocal changed
            c = parse_color(m.group(0))
            r = map_fill(c, sel, prop)
            if r is None:
                return m.group(0)
            changed = True
            return r
        new = COLOR.sub(sub, value)
        return new if changed else None
    if prop == 'border' and 'white' in value:
        return None
    return None


# ------------------------------------------------------------------ tiny CSS walker
def strip_twins(css):
    out, i = [], 0
    while True:
        j = css.find(MARK, i)
        if j < 0:
            out.append(css[i:])
            return ''.join(out)
        k = css.index('}', j)
        # drop the marker line including its indentation and newline
        start = css.rfind('\n', 0, j) + 1
        out.append(css[i:start])
        i = k + 1
        if css[i:i + 1] == '\n':
            i += 1


def mask_comments(css):
    return re.sub(r'/\*.*?\*/', lambda m: ' ' * len(m.group(0)), css, flags=re.S)


def walk(css, masked, start, end, out, in_keyframes=False):
    i = start
    while i < end:
        j = masked.find('{', i, end)
        if j < 0:
            return
        head = masked[i:j].strip()
        # find matching brace
        depth, k = 1, j + 1
        while depth:
            ch = masked[k]
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
            k += 1
        semi = head.rfind(';')
        if semi >= 0:
            head = head[semi + 1:].strip()
        if head.startswith('@'):
            kf = head.startswith('@keyframes') or head.startswith('@-webkit-keyframes')
            if not (head.startswith('@property') or head.startswith('@font-face') or kf):
                walk(css, masked, j + 1, k - 1, out)
        elif not in_keyframes:
            out.append((head, j + 1, k - 1, k))
        i = k


def twin_selector(sel):
    parts = []
    for s in split_top(sel, ','):
        s = ' '.join(s.split())
        if 'body.ag2' not in s:
            return None
        parts.append(s.replace('body.ag2', 'body.ag2' + WHERE, 1))
    return ',\n'.join(parts)


def main():
    report = '--report' in sys.argv
    css = strip_twins(CSS.read_text())
    masked = mask_comments(css)
    rules = []
    walk(css, masked, 0, len(css), rules)
    inserts = []
    rows = []
    kept = []
    for sel, b0, b1, after in rules:
        body = masked[b0:b1]
        decls = []
        for d in split_top(body, ';'):
            if ':' not in d:
                continue
            prop, val = d.split(':', 1)
            prop = prop.strip().lower()
            val = val.strip()
            if not val or not (COLOR.search(val) or prop == 'color-scheme'):
                continue
            imp = '!important' in val
            core = val.replace('!important', '').strip()
            light = map_decl(sel, prop, core)
            if light and light != core:
                decls.append((prop, light, imp))
                rows.append((css.count('\n', 0, b0) + 1, ' '.join(sel.split())[:90], prop, core, light))
            elif prop not in SKIP_PROPS and not prop.endswith('mask-image') and not prop.startswith('--'):
                kept.append((css.count('\n', 0, b0) + 1, ' '.join(sel.split())[:110], prop, core))
        if not decls:
            continue
        tsel = twin_selector(sel)
        if not tsel:
            continue
        line_start = css.rfind('\n', 0, after - 1) + 1
        indent = re.match(r'[ \t]*', css[line_start:])[0] if css[line_start:after].strip() == '}' else ''
        text = (f'\n{indent}{MARK} ' + tsel.replace('\n', '\n' + indent) + ' { '
                + ' '.join(f'{p}: {v}{" !important" if imp else ""};' for p, v, imp in decls) + ' }')
        inserts.append((after, text))
    for pos, text in sorted(inserts, reverse=True):
        css = css[:pos] + text + css[pos:]
    if report:
        for r in rows:
            print(f'{r[0]}\t{r[1]}\n\t{r[2]}: {r[3]}\n\t  → {r[4]}')
        print('\n==== kept dark (no twin) ====')
        for r in kept:
            print(f'{r[0]}\t{r[1]}\n\t{r[2]}: {r[3][:160]}')
        print(len(rows), 'declarations in', len(inserts), 'twins', file=sys.stderr)
    else:
        CSS.write_text(css)
        print(len(rows), 'declarations in', len(inserts), 'twins')


if __name__ == '__main__':
    main()
