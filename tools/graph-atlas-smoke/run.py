"""Chromium smoke for both unmodified Graph Atlas artifacts; no real host/API."""

import argparse
import hashlib
from importlib.metadata import version
from itertools import combinations
from math import hypot
from pathlib import Path
import re
from statistics import median, quantiles
import sys
import tempfile
import traceback
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
ORIGIN = 'http://graph-atlas-smoke.invalid'
DEFAULT_MODULES = REPO / 'tools/dsh-console-smoke/node_modules'
ARTIFACTS = {
    'dsh': REPO / 'adapters/dsh/client.js',
    'hermes': REPO / 'adapters/hermes/desktop-plugins/eventmem-graph/plugin.js',
}


def paint(page):
    return page.evaluate('window.smoke.paint')


def quiet(page):
    # The longest camera flight is ~520 ms. After it settles, assert both paints
    # and upstream rAF calls stay put (zero redraws in a 350 ms idle window).
    page.wait_for_timeout(650)
    before = paint(page)
    page.wait_for_timeout(350)
    after = paint(page)
    assert (before['draws'], before['requested']) == (after['draws'], after['requested']), (before, after)
    return after['draws']


CORE = {'light': '#475569', 'dark': '#f4f4f5'}


def wait_for_frame(page, darkness):
    """Wait for the chart to hold this theme's core ink.

    The canvas is transparent and the space surface is CSS behind it, so palette
    application is proven on the painted star cores rather than a background fill.
    """
    page.wait_for_function('''color => {
        return window.smoke.paint.last?.dots.some(dot => dot.color === color);
    }''', arg=CORE[darkness])


def core_dots(scene, darkness='light'):
    return [dot for dot in scene['dots'] if dot['color'] == CORE[darkness] and abs(dot['halfWidth'] - dot['halfHeight']) < .05]


def curves(scene):
    return [op for stroke in scene['strokes'] for op, _ in stroke['path'] if op in ('quadraticCurveTo', 'bezierCurveTo')]


DIAL_TICKS = ('00', '90', '180', '270')


def scene_coordinates(scene):
    """Painted coordinates that must not depend on where the pointer rests.

    Hover is allowed to repaint colour, alpha and radius; the projection of every
    star and of the four compass ticks is not. Coordinates are compared on their
    own, so a hover-grown core or a gem-coloured neighbour still matches.
    """
    stars = sorted((round(dot['x'], 3), round(dot['y'], 3)) for dot in core_dots(scene))
    dial = {text['text']: (round(text['x'], 3), round(text['y'], 3))
            for text in scene['texts'] if text['text'] in DIAL_TICKS}
    return stars, dial


def rgba(style):
    if isinstance(style, str) and style.startswith('#') and len(style) == 7:
        return (*[int(style[i:i + 2], 16) for i in [1, 3, 5]], 1)
    if isinstance(style, str) and re.fullmatch(r'rgba?\([\d. ,/]+\)', style):
        parts = [float(value) for value in re.findall(r'[\d.]+', style)]
        return tuple(parts if len(parts) == 4 else [*parts, 1])
    return (None, None, None, 0)


def strokes_of(scene, rgb, opacity, eps=.004):
    return [stroke for stroke in scene['strokes'] if (color := rgba(stroke['color']))[:3] == rgb and
            abs(color[3] * stroke['alpha'] - opacity) <= eps]


def joined_corners(scene, *, right_angle):
    """Two short, painted line legs; discriminate open brackets from arrows."""
    corners = []
    for stroke in scene['strokes']:
        if not .8 <= stroke['width'] <= 1.5:
            continue
        path = stroke['path']
        for start, pivot, end in zip(path, path[1:], path[2:]):
            if [start[0], pivot[0], end[0]] != ['moveTo', 'lineTo', 'lineTo']:
                continue
            a, b, c = start[1], pivot[1], end[1]
            u, v = [a[i] - b[i] for i in (0, 1)], [c[i] - b[i] for i in (0, 1)]
            size = hypot(*u), hypot(*v)
            if min(size) < 2 or max(size) > (24 if right_angle else 11):
                continue
            dot = (u[0] * v[0] + u[1] * v[1]) / (size[0] * size[1])
            if (abs(dot) < .05 if right_angle else .07 < dot < .98):
                corners.append((a, b, c, stroke['color']))
    return corners


def halo_contract(scene, cores):
    by_center = {(round(d['x'], 4), round(d['y'], 4)): d for d in cores}
    assert scene['halos'], 'Missing micro-halo paint'
    for halo in scene['halos']:
        center = tuple(round(halo[k] + halo[size] / 2, 4) for k, size in [('x', 'width'), ('y', 'height')])
        core = by_center.get(center)
        assert core is not None, f'Unanchored halo or raster haze at {center}: {halo}'
        assert halo['composite'] == 'source-over' and 0 < halo['alpha'] <= .18, halo
        assert all(core['radius'] * 2 < halo[size] <= core['radius'] * 4.4 + .06 for size in ('width', 'height')), (halo, core)


def verify(page, host, screenshot_dir):
    nav = page.get_by_role
    button = lambda name: nav('button', name=name, exact=True)
    title = lambda name: page.get_by_title(name, exact=True)
    atlas = page.locator('.em-atlas')
    canvas = atlas.locator('canvas')
    menu = atlas.locator('.em-atlas-menu')
    stats = atlas.locator('.em-atlas-stats')
    calls = lambda: page.evaluate('window.smoke.calls')

    def section(name):
        print(f'  {host}: {name}', flush=True)

    def theme(mode, values):
        expect(atlas).to_have_attribute('data-em-mode', mode)
        darkness, background, accent = values
        expect(atlas).to_have_attribute('data-em-theme', darkness)
        expect(atlas).to_have_css('--em-canvas-bg', background)
        expect(atlas).to_have_css('--em-accent', accent)
        if atlas.get_attribute('data-view') == 'chart':
            wait_for_frame(page, darkness)

    def move_off_canvas():
        p = title('切换日期或项目').bounding_box()
        page.mouse.move(p['x'] + p['width'] / 2, p['y'] + p['height'] / 2)

    host_light = paper = ('light', '#f5f4f0', '#52525b')
    host_dark = obsidian = ('dark', '#0e0e10', '#d4d4d8')

    section('boot shipped artifact; entry cards and date')
    page.goto(f'{ORIGIN}/?host={host}')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    assert not page.evaluate('window.smoke.bootError'), page.evaluate('window.smoke.bootError')
    if host == 'dsh':
        # The console opens on 档案; its three-space Segments group navigates to 星图.
        page.locator('.ems-identity').hover()
        page.locator('[data-segment=graph]').click()
    expect(atlas).to_have_attribute('data-view', 'entry')
    expect(atlas).to_have_attribute('data-em-host', host)
    expect(atlas.locator('.em-atlas-card')).to_have_count(2)
    dates = nav('button', name=re.compile('按日期探索'))
    projects = nav('button', name=re.compile('按项目探索'))
    expect(dates).to_have_attribute('aria-pressed', 'true')
    expect(projects).to_have_attribute('aria-pressed', 'false')
    inactive_is_inert = atlas.locator('.em-atlas-card[data-active="false"] .em-atlas-card-body').evaluate('(el) => el.inert')
    expect(canvas).to_have_count(1)
    canvas.evaluate('(el) => { window.smoke.originalCanvas = el }')
    expect(atlas.locator('.em-atlas-stage')).to_have_attribute('inert', '')
    expect(atlas.locator('.em-atlas-calendar button')).to_have_count(42)
    button('上个月').click()
    expect(atlas.locator('.em-atlas-month')).to_contain_text('2025 / 07')
    button('下个月').click()
    date = button('2025-08-22 · 4 原子')
    expect(date).to_have_attribute('data-level', '3')
    expect(button('2025-08-23 · 0 原子')).to_be_disabled()
    date.click()
    expect(atlas).to_have_attribute('data-view', 'chart')
    expect(canvas).to_have_count(1)
    expect(button('返回入口')).to_be_focused()
    expect(stats).to_have_text('4 原子 · 2 边')
    page.wait_for_function('window.smoke.paint.draws > 0')
    move_off_canvas()
    idle_date = quiet(page)

    section('project card, actual displayed metadata and chart remount')
    button('返回入口').click()
    expect(dates).to_be_focused()
    expect(canvas).to_have_count(1)
    projects.click()
    expect(dates).to_have_attribute('aria-pressed', 'false')
    expect(projects).to_have_attribute('aria-pressed', 'true')
    expect(canvas).to_have_count(1)
    orchard = button('Atlas Orchard · 4 原子')
    expect(orchard).to_contain_text('An orchard fixture')
    expect(orchard).to_contain_text('Long-form orchard metadata')
    expect(orchard.locator('time')).to_have_attribute('datetime', '2025-07-12')
    expect(button('Atlas Harbor · 2 原子')).to_be_visible()
    # Entry popovers must stay clickable above the stacked project card.
    atlas.locator('.em-atlas-session-choice > button').click()
    # Session options are labelled with the session's title (here its first event
    # text) and show the atom count in a separate span, not "<id> · <n>".
    option = menu.get_by_role('button', name=re.compile(r'^Fixture pear decision\s+2$'))
    expect(option).to_be_visible()
    expect(option.locator('.em-atlas-session-count')).to_have_text('2')
    assert option.evaluate('''el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }'''), 'Session menu is occluded by the entry card'
    page.keyboard.press('Escape')
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-project-entry.png')
    orchard.click()
    expect(canvas).to_have_count(1)
    expect(stats).to_have_text('4 原子 · 2 边')

    section('clean canvas, visible peripheral group, fly back; HUD geometry')
    page.wait_for_function("window.smoke.paint.last?.texts.some(({ text }) => text === 'Atlas Harbor · 2')")
    # Let the previous filter's ghost stars finish dissolving before sampling.
    quiet(page)
    scene = paint(page)['last']
    # The canvas also paints numeric compass bearings; peripheral group labels are
    # the only non-numeric text in this scene.
    labels = [t['text'] for t in scene['texts'] if not re.fullmatch(r'\d+', t['text'])]
    assert sorted(labels) == ['Atlas Harbor · 2', 'Atlas Orchard'], scene['texts']
    # Star halos are 1.6px rings around the small cores; the larger astrolabe /
    # orbit arcs stay hairline-thin.
    halos = [ring for ring in scene['rings'] if ring['radius'] <= 9]
    assert halos and all(abs(ring['width'] - 1.6) < 1e-6 and ring['alpha'] <= .55 for ring in halos), scene['rings']
    assert all(ring['width'] <= .71 for ring in scene['rings'] if ring['radius'] > 9), scene['rings']
    assert curves(scene) == ['bezierCurveTo'] * 2, curves(scene)
    box = canvas.bounding_box()
    back = button('返回入口').bounding_box()
    assert back['width'] == back['height'] == 48 and abs(back['y'] + 24 - (box['y'] + box['height'] / 2)) < 2, back
    sizes = atlas.locator('.em-atlas-actions button').evaluate_all('''els => els.map(el => {
      const b = el.getBoundingClientRect(), svg = el.querySelector('svg'), s = svg.getBoundingClientRect();
      return [b.width, b.height, s.width, s.height, svg.getAttribute('stroke-width'), s.x - b.x, s.y - b.y];
    })''')
    # DSH keeps the theme switch in the console and passes only themeMode, so the
    # chart exposes reset/restore/refresh; Hermes lets the chart cycle the theme.
    expected_actions = 4 if host == 'hermes' else 3
    assert len(sizes) == expected_actions and all(x == [28, 28, 16, 16, '1.75', 6, 6] for x in sizes), sizes
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-light-chart.png')
    remote = next(t for t in scene['texts'] if t['text'] == 'Atlas Harbor · 2')
    b = remote['bounds']
    page.mouse.click(box['x'] + (b['left'] + b['right']) / 2, box['y'] + (b['top'] + b['bottom']) / 2)
    expect(title('切换日期或项目')).to_contain_text('Atlas Harbor')
    expect(stats).to_have_text('2 原子 · 0 边')
    title('切换日期或项目').click()
    button('Atlas Orchard').click()
    expect(stats).to_have_text('4 原子 · 2 边')

    section('live host attributes and both manual themes, including actual Canvas paint')
    theme('host', host_light)
    page.evaluate('window.smoke.dark(true)')
    theme('host', host_dark)
    button('跟随宿主').click()
    theme('paper', paper)
    page.evaluate('window.smoke.dark(false)')
    theme('paper', paper)
    page.evaluate('window.smoke.dark(true)')
    theme('paper', paper)
    button('浅色').click()
    theme('obsidian', obsidian)
    page.evaluate('window.smoke.dark(false)')
    theme('obsidian', obsidian)
    button('暗黑').click()
    theme('host', host_light)

    section('multiple kinds and relationships')
    for label in ('结果', '尝试'):
        button(label).click()
        expect(button(label)).to_have_attribute('aria-pressed', 'false')
    expect(stats).to_have_text('2 原子 · 0 边')
    for label in ('结果', '尝试'):
        button(label).click()
        expect(button(label)).to_have_attribute('aria-pressed', 'true')
    expect(stats).to_have_text('4 原子 · 2 边')
    rels = nav('button', name=re.compile(r'^关系(?: · \d+)?\s*⌄$'))
    rels.click()
    menu.get_by_role('button', name='改变', exact=True).click()
    expect(stats).to_have_text('2 原子 · 1 边')
    menu.get_by_role('button', name='因为', exact=True).click()
    expect(stats).to_have_text('3 原子 · 2 边')
    for label in ('改变', '因为'):
        expect(menu.get_by_role('button', name=label, exact=True)).to_have_attribute('aria-pressed', 'true')
    button('清空关系筛选').click()
    expect(stats).to_have_text('4 原子 · 2 边')
    page.keyboard.press('Escape')
    expect(menu).to_have_count(0)
    expect(rels).to_be_focused()

    section('session, nested range popovers and keyboard dismissal')
    session_button = atlas.locator('.em-atlas-context').get_by_role('button', name='会话', exact=True)
    expect(session_button).to_have_text('会话⌄')
    session_button.click()
    session = nav('textbox', name='会话', exact=True)
    expect(session).to_be_focused()
    session.fill('orchard-alpha')
    expect(menu.get_by_role('button')).to_have_count(1)
    menu.get_by_role('button', name=re.compile(r'^Fixture pear decision\s+2$')).click()
    expect(stats).to_have_text('2 原子 · 1 边')
    expect(session_button).to_be_focused()
    session_button.click()
    button('全部会话').click()
    expect(stats).to_have_text('4 原子 · 2 边')

    breadcrumb = title('切换日期或项目')
    breadcrumb.click()
    scope = title('项目与日期筛选')
    scope.click()
    menu.get_by_title('日期', exact=True).click()
    date_input = nav('textbox', name='日期', exact=True)
    expect(date_input).to_be_focused()
    date_input.fill('2025-08-21')
    menu.get_by_role('button', name='2025-08-21 · 2', exact=True).click()
    expect(stats).to_have_text('1 原子 · 0 边')
    expect(menu).to_have_count(2)
    scope_active = scope.get_attribute('data-active')
    menu.get_by_title('项目', exact=True).click()
    nav('textbox', name='项目', exact=True).fill('harbor')
    menu.get_by_role('button', name='Atlas Harbor · 1', exact=True).click()
    expect(stats).to_have_text('0 原子 · 0 边')
    expect(atlas.get_by_text('这个星系没有符合当前筛选的原子。')).to_be_visible()
    button('清空筛选').click()
    expect(menu).to_have_count(0)
    expect(stats).to_have_text('4 原子 · 2 边')

    section('numeric/semantic search, highlight paint and matches-only')
    search = nav('textbox', name='语义检索或序号直达', exact=True)
    non_reads_before = [r for r in calls() if r['method'] != 'GET']
    search.fill('#101-102, #999')
    search.press('Enter')
    hits = title('查看检索结果')
    expect(hits).to_contain_text('2 命中')
    hits.click()
    expect(menu.get_by_text('1 个编号不在库里', exact=True)).to_be_visible()
    assert [r for r in calls() if r['method'] != 'GET'] == non_reads_before, calls()
    page.keyboard.press('Escape')
    expect(hits).to_be_focused()
    button('清除检索').click()
    search.fill('fixture pears')
    nav('spinbutton', name='语义命中条数').fill('7')
    search.press('Enter')
    expect(hits).to_contain_text('2 命中')
    expect(atlas.locator('.em-atlas-row')).to_have_count(2)
    expect(atlas.locator('.em-atlas-row').first).to_contain_text('Which pear?')
    atlas.locator('.em-atlas-switch button').last.click()
    expect(atlas).to_have_attribute('data-list', 'false')
    move_off_canvas()
    page.wait_for_function('''color => {
      const frame = window.smoke.paint.last;
      return frame?.rings.filter(ring => Math.abs(ring.width - 1.6) < .01 &&
          frame.dots.some(dot => dot.color === color && dot.x === ring.x && dot.y === ring.y)).length >= 2;
    }''', arg=CORE['light'])
    # The search ring grows for one 620ms breath, then holds still; sample early
    # enough to catch the expansion (the camera can still be easing).
    page.wait_for_timeout(120)
    prior = paint(page)
    page.wait_for_function('''before => {
      const { draws, last } = window.smoke.paint;
      return draws > before.draws + 3 && before.last.rings.filter(r => r.width > 1.4).some(r =>
          last.rings.some(now => now.width > 1.4 && Math.hypot(now.x - r.x, now.y - r.y) < 2 &&
              Math.abs(now.radius - r.radius) > .02));
    }''', arg=prior)
    hits.click()
    expect(menu.get_by_text('扫描 6 · 跳过 0')).to_be_visible()
    expect(button('#101 · 0.940')).to_be_visible()
    button('仅显示命中').click()
    expect(button('仅显示命中')).to_have_attribute('aria-pressed', 'true')
    expect(stats).to_have_text('2 原子 · 1 边')
    page.wait_for_function('''color => {
      const d = window.smoke.paint.last?.dots.filter(dot => dot.color === color);
      return d?.length === 2 && new Set(d.map(dot => `${dot.x}:${dot.y}`)).size === 2;
    }''', arg=CORE['light'])
    page.keyboard.press('Escape')
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-semantic-only.png')
    button('清除检索').click()
    expect(stats).to_have_text('4 原子 · 2 边')
    button('重置视角').click()
    move_off_canvas()
    quiet(page)

    section('wheel, pan, inspect and fixture-only batch route')
    box = canvas.bounding_box()
    center = (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    before = paint(page)
    page.mouse.move(*center)
    page.mouse.wheel(0, -140)
    # The camera eases toward the wheel target, so wait for the painted stars to
    # actually move instead of sampling the first frame after the event.
    page.wait_for_function('''before => JSON.stringify(window.smoke.paint.last?.dots) !== JSON.stringify(before)''',
                           arg=before['last']['dots'])
    after_zoom = paint(page)
    page.mouse.move(*center)
    page.mouse.down(button='middle')
    page.mouse.move(center[0] + 80, center[1] + 45, steps=4)
    page.mouse.up(button='middle')
    page.wait_for_function('''before => JSON.stringify(window.smoke.paint.last?.dots) !== JSON.stringify(before)''',
                           arg=after_zoom['last']['dots'])
    assert paint(page)['last']['dots'] != after_zoom['last']['dots'], 'Pan did not change the current scene'
    button('重置视角').click()
    move_off_canvas()
    quiet(page)

    section('idle pointer movement keeps painted stars and dial ticks fixed')
    scene = paint(page)['last']
    assert scene, 'the chart has not painted'
    reference = scene_coordinates(scene)
    assert len(reference[0]) == 4, reference[0]
    assert set(reference[1]) == set(DIAL_TICKS), reference[1]
    box = canvas.bounding_box()
    # Blank means the canvas is what the pointer actually lands on: the HUD floats
    # above it and a hovered point must stay clear of every painted star.
    def on_canvas(point):
        return page.evaluate('''([x, y]) => document.elementFromPoint(x, y) ===
          document.querySelector('.em-atlas canvas')''', [point[0], point[1]])

    stars = [(box['x'] + x, box['y'] + y) for x, y in reference[0]]
    blank = next((point for point in (
        (box['x'] + box['width'] * .5, box['y'] + box['height'] * .84),
        (box['x'] + box['width'] * .22, box['y'] + box['height'] * .76),
        (box['x'] + box['width'] * .78, box['y'] + box['height'] * .76),
        (box['x'] + box['width'] * .5, box['y'] + box['height'] * .7),
    ) if on_canvas(point) and min(hypot(point[0] - x, point[1] - y) for x, y in stars) > 32), None)
    assert blank, 'no blank canvas point away from the HUD and every star'

    def holds(label, point, repaint=True):
        """Move the pointer there; no frame, moving or settled, may move the chart."""
        draws = paint(page)['draws']
        page.mouse.move(*point)
        if repaint:
            page.wait_for_function('draws => window.smoke.paint.draws > draws', arg=draws)
        else:
            page.wait_for_timeout(120)
        # The first frame after the move can still be mid hover animation; the
        # settled frame is taken after the hover flow has run out.
        for moment, wait in (('moving', 0), ('settled', 520)):
            if wait:
                page.wait_for_timeout(wait)
            current, dial = scene_coordinates(paint(page)['last'])
            stray = [point for point in reference[0] if point not in current]
            assert not stray, f'{label}: the {moment} frame moved painted stars to {stray}'
            assert dial == reference[1], f'{label}: the {moment} frame moved the dial ticks'

    holds('blank canvas', blank)
    holds('focus star', stars[0])
    expect(atlas.locator('.em-atlas-preview')).to_have_class(re.compile(r'\bis-visible\b'))
    hud = button('返回入口').bounding_box()
    # The HUD sits above the stage: hovering it is what a pointer leaving the
    # canvas looks like, so the hover ink must be dropped without any shift.
    holds('HUD above the canvas', (hud['x'] + hud['width'] / 2, hud['y'] + hud['height'] / 2))
    away = title('切换日期或项目').bounding_box()
    # The pointer already left the canvas above, so no repaint is owed here.
    holds('off the canvas', (away['x'] + away['width'] / 2, away['y'] + away['height'] / 2), repaint=False)
    holds('blank canvas again', blank)
    move_off_canvas()
    quiet(page)

    # The cores are monochrome and the camera geometry can change: hit actual
    # painted centers and read the normal preview to associate points with IDs.
    dots = core_dots(paint(page)['last'])
    assert len(dots) == 4, dots
    box = canvas.bounding_box()
    xy = lambda dot: (box['x'] + dot['x'], box['y'] + dot['y'])
    preview = atlas.locator('.em-atlas-preview')
    by_id = {}
    for dot in dots:
        move_off_canvas()
        if preview.count():
            expect(preview).not_to_have_class(re.compile(r'\bis-visible\b'))
        page.mouse.move(*xy(dot))
        expect(preview).to_contain_text(re.compile(r'#\d+'))
        ident = int(re.search(r'#(\d+)', preview.inner_text())[1])
        by_id[ident] = dot
    assert set(by_id) == {101, 102, 103, 104}, by_id
    first, second = by_id[101], by_id[102]
    page.mouse.move(*xy(first))
    expect(preview).to_contain_text('#101')
    expect(preview).to_contain_text('Fixture pear decision')
    expect(preview).to_contain_text('2 条显式关联')
    p = preview.bounding_box()
    # The card is 280 wide unless the current stage is narrower, then it clamps.
    assert 200 <= p['width'] <= 280 and box['x'] <= p['x'] <= box['x'] + box['width'] - p['width'], (p, box)
    page.wait_for_function("window.smoke.paint.last?.texts.some(({ text }) => text === '改变')")
    # Hovering 101 dims unrelated 104. The camera keeps easing, so match the
    # nearest core within a couple of pixels rather than an exact stale position.
    page.wait_for_function('''({ x, y, color }) => window.smoke.paint.last?.dots.some(d =>
        d.color === color && Math.hypot(d.x - x, d.y - y) < 1.5 && d.alpha <= .40)''',
                           arg={**by_id[104], 'color': CORE['light']})
    hover = paint(page)['last']
    assert len(joined_corners(hover, right_angle=False)) >= 2, hover['strokes']
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-hover.png')
    page.mouse.click(*xy(first))
    inspector = atlas.locator('.em-atlas-inspector')
    expect(inspector.locator('.em-ins-prose')).to_have_text('Fixture pear decision')
    drawer = inspector.bounding_box()
    candidates = [(ident, dot) for ident, dot in by_id.items() if ident != 101 and xy(dot)[0] < drawer['x'] - 16]
    assert candidates, 'Fixture has no visible star left of the inspector'
    ident, candidate = candidates[0]
    page.mouse.move(*xy(candidate))
    expect(preview).to_contain_text(f'#{ident}')
    expect(preview).to_have_class(re.compile(r'\bis-visible\b'))
    preview_box = preview.bounding_box()
    assert preview_box['x'] + preview_box['width'] <= drawer['x'] - 15, (preview_box, drawer)
    page.mouse.move(drawer['x'] + drawer['width'] / 2, drawer['y'] + 20)
    expect(preview).not_to_have_class(re.compile(r'\bis-visible\b'))
    expect(inspector.get_by_text('上游关联')).to_be_visible()
    expect(inspector.locator('textarea')).to_have_count(0)
    inspector.get_by_role('button', name='编辑记忆').click()
    expect(inspector.locator('textarea')).to_have_value('Fixture pear decision')
    inspector.get_by_role('button', name='收起编辑').click()
    click_blank = (box['x'] + box['width'] / 2, box['y'] + box['height'] - 90)
    page.mouse.click(*click_blank)
    expect(inspector).to_have_count(0)
    page.mouse.click(*xy(first))
    expect(inspector.locator('.em-ins-prose')).to_have_text('Fixture pear decision')
    page.keyboard.down('Control')
    try:
        page.mouse.click(*xy(second))
    finally:
        page.keyboard.up('Control')
    expect(inspector).to_contain_text('批量编辑')
    expect(inspector).to_contain_text('编号：101、102')
    expect(inspector.get_by_role('button', name='应用', exact=True)).to_be_disabled()
    inspector.get_by_title('类型', exact=True).click()
    inspector.get_by_role('button', name='教训', exact=True).click()
    inspector.get_by_role('button', name='应用', exact=True).click()
    expect(inspector).to_contain_text('已改 2 条')
    expected_writes = [
        {'method': 'POST', 'route': 'mem/graph/semantic' if host == 'dsh' else '/semantic', 'body': {'q': 'fixture pears', 'top': 7, 'mode': 'recall'}},
        {'method': 'POST', 'route': 'mem/graph/events' if host == 'dsh' else '/events/batch', 'body': {'ids': [101, 102], 'kind': '教训'}},
    ]
    assert [r for r in calls() if r['method'] != 'GET'] == expected_writes, calls()
    assert calls()[-1] == {'method': 'GET', 'route': 'mem/graph' if host == 'dsh' else '/graph', 'body': None}, calls()

    section('return to entry, dispose host and prove no lingering Canvas work')
    button('返回入口').click()
    expect(atlas).to_have_attribute('data-view', 'entry')
    expect(projects).to_be_focused()
    expect(canvas).to_have_count(1)
    expect(atlas.locator('.em-atlas-stage')).to_have_attribute('inert', '')
    assert canvas.evaluate('(el) => el === window.smoke.originalCanvas'), 'Canvas was recreated across scene transitions'
    final_draws = quiet(page)
    page.evaluate('window.smoke.dispose()')
    expect(atlas).to_have_count(0)
    if host == 'hermes':
        assert page.evaluate('globalThis.__eventmemGraph === undefined'), 'Hermes graph export not disposed'
    assert not page.evaluate('window.smoke.unexpected'), page.evaluate('window.smoke.unexpected')
    # Defer these contract assertions so a presentational regression doesn't
    # hide whether later semantic/Canvas/batch workflows still function.
    assert (inactive_is_inert, scope_active) == (True, 'true'), (
        f'native inactive-card inert={inactive_is_inert!r}; active range marker={scope_active!r}'
    )
    print(f'  {host}: pass, real paint idle windows held at {idle_date} and {final_draws} draws; exact fixture routes matched', flush=True)


def verify_catalog(page, host, screenshot_dir):
    print(f'  {host}: neutral star catalog, magnitude ranks and peripheral safe area', flush=True)
    page.goto(f'{ORIGIN}/?host={host}&visual=1')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    assert not page.evaluate('window.smoke.bootError'), page.evaluate('window.smoke.bootError')
    if host == 'dsh':
        page.get_by_role('button', name='星图', exact=True).click()
    page.get_by_role('button', name='2025-08-22 · 54 原子', exact=True).click()
    quiet(page)
    atlas = page.locator('.em-atlas')
    canvas = atlas.locator('canvas')
    box = canvas.bounding_box()
    assert box and box['width'] > 140 and box['height'] > 192, box
    command = atlas.locator(':scope > .em-atlas-command').bounding_box()
    context = atlas.locator(':scope > .em-atlas-context').bounding_box()
    back = atlas.locator(':scope > .em-atlas-back').bounding_box()
    dock = atlas.locator(':scope > .em-atlas-dock').bounding_box()
    assert command and context and back and dock, 'fixed HUD elements are missing'
    safe = (max(92, back['x'] + back['width'] - box['x'] + 4),
            max(100, max(command['y'] + command['height'], context['y'] + context['height']) - box['y'] + 4),
            box['width'] - 48,
            min(box['height'] - 92, dock['y'] - box['y'] - 4))
    if box['width'] <= 980:
        assert safe[1] > 100, 'narrow fixture should exercise measured, not fixed, top clearance'

    def contained(bounds):
        left, top, right, bottom = bounds
        return left >= safe[0] - .5 and top >= safe[1] - .5 and right <= safe[2] + .5 and bottom <= safe[3] + .5

    section = {}
    for dark in (False, True):
        darkness = 'dark' if dark else 'light'
        page.evaluate('on => window.smoke.dark(on)', dark)
        expect(atlas).to_have_attribute('data-em-theme', darkness)
        wait_for_frame(page, darkness)
        scene = paint(page)['last']
        cores = core_dots(scene, darkness)
        assert len(cores) == 54, f'{darkness} focus must draw 54 circular cores, got {len(cores)}'
        assert all(d['alpha'] >= .65 for d in cores), f'{darkness} opaque star cores are missing'
        focus_centers = {(d['x'], d['y']) for d in cores}
        assert len(focus_centers) == len(cores), f'{darkness} duplicate star-core centers'
        assert not [d for d in scene['dots'] if isinstance(d['color'], str) and d['color'] != CORE[darkness] and
                    (d['x'], d['y']) in focus_centers], f'{darkness} colored solid disk obscures a monochrome core'
        magnitudes = sorted({round(2 * d['radius'], 2) for d in cores})
        assert len(magnitudes) >= 3, f'{darkness} magnitude tiers: {magnitudes}'
        if box['width'] >= 1000 and box['height'] >= 550:
            # Three neutral magnitude tiers for the 54-atom fixture (diameters).
            assert all(any(abs(size - expected) < .12 for size in magnitudes) for expected in [6.44, 7.81, 11.49]), magnitudes
            diameter = max(hypot(a['x'] - b['x'], a['y'] - b['y']) + a['radius'] + b['radius']
                           for a, b in combinations(cores, 2))
            ratio = diameter / box['height']
            assert .50 <= ratio <= .58, f'{darkness} real focus diameter {diameter:.1f}px / {box["height"]:.1f}px = {ratio:.2%}'
            section['ratio'] = f'{ratio:.1%}'
        rings = scene['rings']
        core_rings = [r for r in rings if (r['x'], r['y']) in focus_centers and r['radius'] <= 9]
        assert {(r['x'], r['y']) for r in core_rings} == focus_centers and len(core_rings) == len(cores), rings
        assert all(abs(r['width'] - 1.6) < 1e-6 and r['color'] != CORE[darkness] for r in core_rings), rings
        assert all(r['width'] <= .71 for r in rings if r not in core_rings), rings
        halo_contract(scene, cores)
        guide_color, guide_alpha = ((255, 255, 255), .045) if dark else ((15, 23, 42), .055)
        assert any(s['dash'] and 0 < s['width'] <= 1 for s in strokes_of(scene, guide_color, guide_alpha)), (
            f'{darkness} missing fine, dashed Canvas guide at specified RGBA')
        edge_color, edge_alpha = ((228, 228, 231), .34) if dark else ((51, 65, 85), .24)
        link_strokes = strokes_of(scene, edge_color, edge_alpha)
        assert sum(op == 'bezierCurveTo' for stroke in link_strokes for op, _ in stroke['path']) == 25, link_strokes
        assert 'quadraticCurveTo' not in curves(scene), 'Legacy edge path persisted'

        dots = [d for d in scene['dots'] if d['op'] == 'ellipse' and abs(d['alpha'] - .44) < .015 and d['halfWidth'] > d['halfHeight']]
        labels = [label for label in scene['texts'] if re.fullmatch(r'\d{2}\.\d{2} · \d+', label['text'])]
        assert dots and labels, f'{darkness} no real satellite ellipses or labels: {scene["texts"]}'
        assert {label['text'] for label in labels} <= {'08.21 · 7', '08.20 · 6', '08.19 · 5'}, labels
        assert len({label['text'] for label in labels}) == len(labels), labels
        assert not [label['text'] for label in scene['texts'] if label not in labels and label['text'] != '2025-08-22'
                    and not re.fullmatch(r'\d{2,3}', label['text'])], scene['texts']
        for dot in dots:
            bounds = (dot['x'] - dot['halfWidth'], dot['y'] - dot['halfHeight'],
                      dot['x'] + dot['halfWidth'], dot['y'] + dot['halfHeight'])
            assert contained(bounds), f'{darkness} peripheral dot crosses safe area {safe}: {bounds}'
        for label in labels:
            b = label['bounds']
            assert contained([b[key] for key in ('left', 'top', 'right', 'bottom')]), (safe, label)
        section.update(magnitudes=magnitudes, labels=[l['text'] for l in labels], satellite_dots=len(dots))
        if screenshot_dir:
            page.screenshot(path=screenshot_dir / f'{host}-catalog-{darkness}.png')

    # Hover a real peripheral label, then inspect the actual open corner paths.
    b = labels[0]['bounds']
    old_draws = paint(page)['draws']
    page.mouse.move(box['x'] + (b['left'] + b['right']) / 2, box['y'] + (b['top'] + b['bottom']) / 2)
    page.wait_for_function('before => window.smoke.paint.draws > before', arg=old_draws)
    brackets = joined_corners(paint(page)['last'], right_angle=True)
    assert len(brackets) == 4, brackets
    all_tips = [p for corner in brackets for p in corner[:3]]
    assert contained([min(p[0] for p in all_tips), min(p[1] for p in all_tips),
                      max(p[0] for p in all_tips), max(p[1] for p in all_tips)]), brackets
    page.evaluate('window.smoke.dispose()')
    assert not page.evaluate('window.smoke.unexpected'), page.evaluate('window.smoke.unexpected')
    print(f'  {host}: catalog geometry {section}', flush=True)


def verify_console(page, host, screenshot_dir):
    page.goto(f'{ORIGIN}/?host={host}&console=1')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    assert not page.evaluate('window.smoke.bootError'), page.evaluate('window.smoke.bootError')
    console = page.locator('.em-console')
    expect(console.locator('.ems-workspace')).to_be_visible()
    expect(console.locator('.ems-brand')).to_have_text('EVENTMEM')
    status = console.locator('.ems-identity button[aria-expanded]')
    expect(status).to_have_attribute('aria-label', re.compile(r'服务状态 · ok · schema 12'))
    status.click()
    expect(console.get_by_role('button', name='重启服务', exact=True)).to_be_enabled()
    page.keyboard.press('Escape')
    segments = console.locator('.ems-command .ems-segments')
    expect(segments).to_have_attribute('role', 'group')
    expect(segments.get_by_role('button', name='档案', exact=True)).to_have_attribute('aria-pressed', 'true')
    kinds = console.locator('.ems-kind-grid .ems-kind')
    expect(kinds).to_have_count(5)
    expect(console.get_by_text('常驻用户偏好与画像', exact=True)).to_be_visible()
    expect(console.get_by_text('项目档案', exact=True)).to_be_visible()
    expect(console.get_by_text('记忆脉搏', exact=True)).to_be_visible()
    expect(console.get_by_text('Atlas Orchard', exact=True)).to_be_visible()
    theme_button = console.locator('.ems-command-actions button[title]')
    expect(theme_button).to_have_attribute('aria-label', '跟随宿主')

    def check(darkness):
        light = darkness == 'light'
        canvas, action = ('#f5f4f0', '#18181b') if light else ('#0e0e10', '#f4f4f5')
        expect(console).to_have_attribute('data-em-theme', darkness)
        expect(console).to_have_css('color-scheme', darkness)
        expect(console).to_have_css('--em-canvas-bg', canvas)
        expect(console).to_have_css('--em-primary-bg', action)
        expected = console.evaluate('''el => {
          const style = getComputedStyle(el), probe = document.createElement('span');
          el.append(probe);
          const colors = ['decision','attempt','result','change','lesson'].map(kind => {
            probe.style.color = style.getPropertyValue(`--em-kind-${kind}`).trim();
            return getComputedStyle(probe).color;
          });
          probe.remove();
          return colors;
        }''')
        dots = kinds.evaluate_all('''els => els.map(el =>
            getComputedStyle(el.querySelector('.ems-kind-name i')).backgroundColor)''')
        assert dots == expected, (dots, expected)
        bars = console.locator('.ems-spectrum span')
        expect(bars).to_have_count(5)
        actual = bars.evaluate_all('''els => els.map(el => [getComputedStyle(el).backgroundColor,
            Math.round(el.getBoundingClientRect().height)])''')
        assert [color for color, _ in actual] == expected and all(height == 11 for _, height in actual), actual

    check('light')
    page.evaluate('window.smoke.brand()')
    check('light')
    page.evaluate('window.smoke.dark(true)')
    check('dark')
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-overview-dark.png')
    theme_button.click()  # follow -> pinned paper
    expect(theme_button).to_have_attribute('aria-label', '浅色')
    check('light')
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-overview-light.png')
    console.get_by_role('button', name='星图', exact=True).click()
    atlas = console.locator('.em-atlas')
    expect(atlas).to_have_attribute('data-em-mode', 'paper')
    expect(atlas).to_have_attribute('data-em-theme', 'light')
    theme_button.click()  # paper -> obsidian, both surfaces share the preference
    expect(atlas).to_have_attribute('data-em-theme', 'dark')
    expect(console).to_have_attribute('data-em-theme', 'dark')
    console.get_by_role('button', name='档案', exact=True).click()
    check('dark')
    page.evaluate('window.smoke.dark(false)')
    check('dark')
    theme_button.click()  # obsidian -> follow
    check('light')
    page.evaluate('window.smoke.dispose()')
    assert not page.evaluate('window.smoke.unexpected'), page.evaluate('window.smoke.unexpected')
    print(f'  {host}: console shell, overview mineral bars, neutral typography/surfaces, shared graph theme switch', flush=True)


def benchmark(page, host):
    page.goto(f'{ORIGIN}/?host={host}&perf=1')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    assert not page.evaluate('window.smoke.bootError'), page.evaluate('window.smoke.bootError')
    if host == 'dsh':
        page.get_by_role('button', name='星图', exact=True).click()
    atlas = page.locator('.em-atlas')
    page.get_by_role('button', name='2025-08-19 · 100 原子', exact=True).click()
    summary = atlas.locator('.em-atlas-stats').get_attribute('title')
    assert summary == '1000 原子 · 333 显式边 · 4000 灰边', summary
    page.get_by_title('显示灰边', exact=True).click()
    canvas = atlas.locator('canvas')
    width, height = canvas.evaluate('(c) => [c.width, c.height]')
    assert width and height, (width, height)
    quiet(page)
    # Drive the real wheel listener without automation IPC in the sample;
    # alternating direction keeps one representative camera/LOD range.
    samples = canvas.evaluate('''async (canvas, steps) => {
      const rect = canvas.getBoundingClientRect(), { paint } = window.smoke
      const x = rect.left + rect.width * .5, y = rect.top + rect.height * .5
      paint.frameScriptMs.length = 0
      const latencies = []
      for (let i = 0; i < steps; i++) {
        const start = performance.now()
        canvas.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true, cancelable: true, clientX: x, clientY: y,
          deltaY: i % 2 ? 135 : -135,
        }))
        await new Promise(resolve => requestAnimationFrame(() => resolve()))
        latencies.push(performance.now() - start)
      }
      return { script: paint.frameScriptMs, latency: latencies }
    }''', 90)
    assert len(samples['script']) == len(samples['latency']) == 90, samples
    idle = quiet(page)
    # Inclusive quantiles interpolate for the fixed sample count.
    script, latency = (samples[key][10:] for key in ('script', 'latency'))
    metrics = lambda seq: f'p50={median(seq):.2f} ms p95={quantiles(seq, n=100, method="inclusive")[94]:.2f} ms'
    print(f'  {host}: {summary}; {width}x{height} backing pixels; 80 warm wheel samples; idle held at {idle} draws', flush=True)
    print(f'    Canvas callback script + Canvas2D submit: {metrics(script)}', flush=True)
    print(f'    Wheel dispatch to sampled rAF callback: {metrics(latency)}', flush=True)
    page.evaluate('window.smoke.dispose()')
    assert not page.evaluate('window.smoke.unexpected'), page.evaluate('window.smoke.unexpected')


def verify_console_edit(page, host, screenshot_dir):
    """Add, select/delete, delete from details, and save a budget through the real UI."""
    page.goto(f'{ORIGIN}/?host={host}&console=1')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    assert not page.evaluate('window.smoke.bootError'), page.evaluate('window.smoke.bootError')
    console = page.locator('.em-console')
    console.locator('.ems-command').get_by_role('button', name='档案', exact=True).click()
    page.evaluate('window.smoke.dark(true)')
    tools = console.locator('.ems-pref-tools')
    expect(tools.get_by_role('button', name='新增', exact=True)).to_be_visible()
    expect(console.locator('.ems-pref')).to_have_count(1)
    remove = tools.get_by_role('button', name='删除', exact=True)
    expect(remove).to_be_visible()
    expect(console.locator('.ems-note-stack input[type="checkbox"]')).to_have_count(0)
    assert '字符' in tools.inner_text(), tools.inner_text()
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-archive-toolbar.png')

    tools.get_by_role('button', name='新增', exact=True).click()
    dialog = console.locator('[role="dialog"]')
    expect(dialog).to_be_visible()
    dialog.locator('textarea').fill('第二条偏好')
    dialog.get_by_role('button', name='保存', exact=True).click()
    expect(console.locator('[role="dialog"]')).to_have_count(0)
    expect(console.locator('.ems-pref')).to_have_count(2)
    expect(console.locator('.ems-pref').nth(1)).to_contain_text('第二条偏好')
    posts = page.evaluate("window.smoke.calls.filter(c => c.method === 'POST' && /mem\\/front\\/preferences$/.test(c.route))")
    assert posts[-1]['body']['expected'] == '# 用户\r\n- 一条常驻偏好\r\n', posts[-1]
    assert posts[-1]['body']['text'] == '# 用户\r\n- 一条常驻偏好\r\n\r\n- 第二条偏好\r\n', posts[-1]

    row = console.locator('.ems-pref').first
    full = row.bounding_box()
    remove.click()
    checks = console.locator('.ems-note-stack').get_by_role('checkbox')
    expect(checks).to_have_count(2)
    checks.first.check()
    page.wait_for_function('''full => {
      const card = document.querySelector('.ems-pref').getBoundingClientRect()
      const check = document.querySelector('.ems-pref-check').getBoundingClientRect()
      return Math.abs(card.left - full.x) < 1 && full.width - card.width >= 24 && check.left > card.right
    }''', arg=full)
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-archive-select.png')
    tools.get_by_role('button', name='确认删除', exact=True).click()
    confirm = console.locator('[role="dialog"]')
    expect(confirm).to_contain_text('删除这条常驻偏好？')
    confirm.get_by_role('button', name='删除', exact=True).click()
    expect(console.locator('.ems-pref')).to_have_count(1)
    expect(console.locator('.ems-pref')).to_contain_text('第二条偏好')
    posts = page.evaluate("window.smoke.calls.filter(c => c.method === 'POST' && /mem\\/front\\/preferences$/.test(c.route))")
    assert posts[-1]['body']['text'] == '# 用户\r\n\r\n- 第二条偏好\r\n', posts[-1]
    if screenshot_dir:
        page.screenshot(path=screenshot_dir / f'{host}-archive-edit.png')
    console.locator('.ems-pref').click()
    dialog.get_by_role('button', name='删除', exact=True).click()
    expect(confirm).to_contain_text('第二条偏好')
    confirm.get_by_role('button', name='删除', exact=True).click()
    expect(console.locator('.ems-pref')).to_have_count(0)

    console.locator('.ems-command').get_by_role('button', name='引擎', exact=True).click()
    budget = console.locator('.ems-budget')
    expect(budget).to_be_visible()
    field = budget.locator('input[data-budget="budget_tokens"]')
    expect(field).to_have_value('600')
    field.fill('900')
    budget.get_by_role('button', name='保存预算', exact=True).click()
    expect(field).to_have_value('900')
    configs = page.evaluate("window.smoke.calls.filter(c => c.method === 'POST' && /config$/.test(c.route))")
    assert configs[-1]['body'] == {'recall': {'budget_tokens': 900}}, configs[-1]
    if screenshot_dir:
        budget.evaluate("el => el.scrollIntoView({ block: 'center' })")
        page.wait_for_timeout(150)
        page.screenshot(path=screenshot_dir / f'{host}-budget.png')
    page.evaluate('window.smoke.dispose()')
    assert not page.evaluate('window.smoke.unexpected'), page.evaluate('window.smoke.unexpected')
    print(f'  {host}: archive add/delete rows keep raw CRLF snapshots; budget card saves one recall field', flush=True)


def verify_search(page, host):
    """Follow the user-facing search, inspect, compare and return path."""
    page.goto(f'{ORIGIN}/?host={host}&console=1')
    page.wait_for_function('window.smoke?.ready || window.smoke?.bootError')
    page.locator('.ems-identity').hover()
    page.locator('[data-segment=graph]').click()
    atlas = page.locator('.em-atlas')
    query = atlas.locator('.em-atlas-query')
    query.fill('fixture pears')
    atlas.locator('.em-atlas-limit input').fill('7')
    query.press('Enter')
    rows = atlas.locator('.em-atlas-row')
    expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text('Which pear?')
    expect(rows.last).to_contain_text('Fixture pear outcome')
    rows.first.click()
    expect(atlas.locator('.em-ins-prose strong')).to_have_text('Which pear?')
    atlas.get_by_role('button', name='编辑记忆').click()
    expect(atlas.get_by_label('用户诉求')).to_have_value('Which pear?')
    atlas.get_by_role('button', name='收起编辑').click()
    atlas.locator('.em-atlas-switch button').last.click()
    expect(atlas).to_have_attribute('data-list', 'false')
    expect(atlas.locator('.em-atlas-inspector')).to_be_visible()
    canvas = atlas.locator('canvas')
    bounds = canvas.bounding_box()
    page.wait_for_timeout(850)
    dots = core_dots(paint(page)['last'])
    right = atlas.locator('.em-atlas-inspector').bounding_box()['x']
    for dot in dots:
        x, y = bounds['x'] + dot['x'], bounds['y'] + dot['y']
        if x >= right or x < 100 or y < 210 or y > bounds['height'] - 20:
            continue
        page.mouse.move(x, y)
        page.wait_for_timeout(90)
        if atlas.locator('.em-atlas-compare[data-open=true]').count():
            page.mouse.click(x, y)
            break
    page.mouse.move(10, 10)
    compare = atlas.locator('.em-atlas-compare[data-transient=false]')
    expect(compare).to_be_visible()
    page.wait_for_timeout(700)
    left = compare.bounding_box()['x']
    # This fixture's four stars keep their draw order. The previous primary
    # and the newly pinned point must both be clear of the comparison panel.
    final = core_dots(paint(page)['last'])
    assert final and len(final) == len(dots)
    for i, point in enumerate(dots):
        if point == dot or point['x'] == min(dots, key=lambda d: abs(d['x'] - (right - bounds['x']) / 2))['x']:
            assert 0 < final[i]['x'] + bounds['x'] < left - 8
    atlas.locator('.em-atlas-switch button').first.click()
    expect(rows.first).to_be_visible()
    atlas.get_by_title('清除检索').click()
    expect(atlas).to_have_attribute('data-view', 'entry')
    writes = [r for r in page.evaluate('window.smoke.calls') if r['method'] != 'GET']
    assert len(writes) == 1 and writes[0]['body'] == {'q': 'fixture pears', 'mode': 'recall', 'top': 7}, writes
    print(f'  {host}: recall list, cue editing, chart comparison and restore passed', flush=True)


def run(args):
    # Fully virtual origin: only these response bodies exist, any other URL is
    # canceled and fails the test. No fixture server, daemon, external CDN or IPC.
    files = {
        '/': (HERE / 'host.html', 'text/html'),
        '/host.mjs': (HERE / 'host.mjs', 'text/javascript'),
        '/react-host.mjs': (HERE / 'react-host.mjs', 'text/javascript'),
        '/jsx-host.mjs': (HERE / 'jsx-host.mjs', 'text/javascript'),
        '/hermes-sdk.mjs': (HERE / 'hermes-sdk.mjs', 'text/javascript'),
        '/react.js': (args.modules / 'react/umd/react.development.js', 'text/javascript'),
        '/react-dom.js': (args.modules / 'react-dom/umd/react-dom.development.js', 'text/javascript'),
    }
    hosts = tuple(ARTIFACTS) if args.host == 'both' else (args.host,)
    for host in hosts:
        response_path = '/dsh-client.js' if host == 'dsh' else '/hermes-plugin.mjs'
        files[response_path] = (ARTIFACTS[host], 'text/javascript')
    try:
        served = {key: (path.read_bytes(), mime) for key, (path, mime) in files.items()}
    except FileNotFoundError as error:
        raise SystemExit(f'{error}; see README for local UMD dependencies') from error
    if 'hermes' in hosts and not args.bench:
        key = '/hermes-gui.mjs'
        path = REPO / 'adapters/hermes/desktop-plugins/eventmem-gui/plugin.js'
        files[key] = (path, 'text/javascript')
        served[key] = (path.read_bytes(), 'text/javascript')
    for key in ('/dsh-client.js', '/hermes-plugin.mjs', '/hermes-gui.mjs'):
        if key in served:
            print(f'{files[key][0].relative_to(REPO)} SHA-256 {hashlib.sha256(served[key][0]).hexdigest()}', flush=True)
    screenshot_dir = Path(tempfile.mkdtemp(prefix='graph-atlas-smoke-')) if args.screenshots else None
    if screenshot_dir:
        print(f'Screenshots: {screenshot_dir}', flush=True)
    expect.set_options(timeout=args.timeout)
    failures = []
    with sync_playwright() as p:
        launch = ({'executable_path': str(args.chromium)} if args.chromium else
                  {'channel': args.channel} if args.channel else {})
        browser = p.chromium.launch(**launch, timeout=args.timeout)
        print(f'Playwright {version("playwright")}; Chromium {browser.version}; UMD {args.modules}', flush=True)
        try:
            for host in hosts:
                errors = []
                context = browser.new_context(viewport={'width': args.width, 'height': args.height}, timezone_id='UTC',
                                              locale='zh-CN', color_scheme='light', service_workers='block')
                context.set_default_timeout(args.timeout)

                def fake_route(route):
                    url = urlsplit(route.request.url)
                    if url.scheme == 'http' and url.netloc == 'graph-atlas-smoke.invalid' and route.request.method == 'GET':
                        if url.path in served:
                            body, mime = served[url.path]
                            return route.fulfill(body=body, content_type=mime + '; charset=utf-8')
                        if url.path == '/favicon.ico':
                            return route.fulfill(status=204)
                    errors.append(f'Unexpected network request: {route.request.method} {route.request.url}')
                    return route.abort()

                context.route('**/*', fake_route)
                context.add_init_script("localStorage.setItem('eventmem.onboarding.v1','done')")
                page = context.new_page()
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
                try:
                    if args.search:
                        verify_search(page, host)
                    elif args.bench:
                        benchmark(page, host)
                    elif args.feature:
                        verify_console_edit(page, host, screenshot_dir)
                    else:
                        verify(page, host, screenshot_dir)
                        verify_catalog(page, host, screenshot_dir)
                        verify_console(page, host, screenshot_dir)
                        verify_console_edit(page, host, screenshot_dir)
                    assert not errors, errors
                    print(f'  {host}: React {page.evaluate("window.smoke.react")}; no script/console errors or unmocked requests', flush=True)
                except Exception:
                    failures.append(host)
                    print(f'{host} FAIL\n{traceback.format_exc()}\nConsole/network: {errors}', file=sys.stderr, flush=True)
                    if screenshot_dir:
                        page.screenshot(path=screenshot_dir / f'{host}-failure.png', timeout=args.timeout)
                finally:
                    context.close()
        finally:
            browser.close()
    return bool(failures)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--host', choices=['both', 'dsh', 'hermes'], default='both')
    cli.add_argument('--modules', type=Path, default=DEFAULT_MODULES, help='local node_modules with React/ReactDOM 18 UMD builds')
    browser_args = cli.add_mutually_exclusive_group()
    browser_args.add_argument('--channel', choices=['chrome', 'msedge'], help='use a system Chromium channel rather than the Playwright download')
    browser_args.add_argument('--chromium', type=Path, help='path to a system Chromium executable')
    cli.add_argument('--timeout', type=int, default=7000, help='per-operation timeout, in milliseconds')
    cli.add_argument('--width', type=int, default=1280)
    cli.add_argument('--height', type=int, default=900)
    cli.add_argument('--screenshots', action='store_true', help='save only selected states (and failures) in a new system temp directory')
    cli.add_argument('--bench', action='store_true', help='run a large fixture wheel probe instead of the functional assertions')
    cli.add_argument('--search', action='store_true', help='only exercise ranked results, cue editing and comparison')
    cli.add_argument('--feature', action='store_true', help='only run the archive add/delete and budget console checks')
    sys.exit(run(cli.parse_args()))
