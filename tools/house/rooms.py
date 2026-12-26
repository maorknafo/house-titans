"""The rooms a house is put together from. Every room is 4.98 by 4.8 metres: windows to the south (y = 0),
a door to the corridor in the north wall and an opening to the next room in the east wall, always in the same place.
The game mirrors rooms to fit all four corners of the house."""
import math, random
from parts import *
import parts as P

W, D = 4.98, 4.8
WAY, SIDE = (.5, 1.6, 2.1), (1.7, 2.9, 2.2)  # Corridor door along x, side opening along y, and their heights.
HALF = .06       # Half the thickness of a wall between rooms.
LONG, WIDE = 10.08, 1.8  # The corridor.

def surface(mat, x0, x1, y0, y1, z, up):
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(c) for c in ((x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z))][::1 if up else -1])
    me = bpy.data.meshes.new(mat); bm.to_mesh(me); bm.free(); add(me, mat)

def shell(floor, wall, windows, west=None, north=None, tiled=None, curtains=True):
    """Walls, floor, ceiling, openings and windows. Windows are (from, to, bottom, top, panes)."""
    a, b, top = WAY; c, d, side = SIDE
    south = [w[:4] for w in windows]
    sheet(wall, 'x', 0, 0, W, 0, H, south, (0, 1, 0)); sheet(north or wall, 'x', D, 0, W, 0, H, [(a, b, 0, top)], (0, -1, 0))
    sheet(west or wall, 'y', 0, 0, D, 0, H, [], (1, 0, 0)); sheet(wall, 'y', W, 0, D, 0, H, [(c, d, 0, side)], (-1, 0, 0))
    if tiled:
        h = 1.3
        low = [(w[0], w[1], w[2], h) for w in windows if w[2] < h]
        sheet(tiled, 'x', .006, 0, W, 0, h, low, (0, 1, 0)); sheet(tiled, 'x', D - .006, 0, W, 0, h, [(a - .075, b + .075, 0, h)], (0, -1, 0))
        sheet(tiled, 'y', .006, 0, D, 0, h, [], (1, 0, 0)); sheet(tiled, 'y', W - .006, 0, D, 0, h, [(c - .075, d + .075, 0, h)], (-1, 0, 0))
    else:
        skirting('x', 0, .014, 0, W, [(w[0], w[1]) for w in windows if w[2] < .1]); skirting('x', D, -.014, 0, W, [(a - .075, b + .075)])
        skirting('y', 0, .014, 0, D, []); skirting('y', W, -.014, 0, D, [(c - .075, d + .075)])
    reveal('x', a, b, 0, top, D, D + HALF); casing('x', D, -.016, a, b, top)
    reveal('y', c, d, 0, side, W, W + HALF); casing('y', W, -.016, c, d, side)
    deep = any(w[2] < .1 for w in windows)
    surface(floor, 0, W, -.3 if deep else 0, D, 0, True); surface('ceiling', 0, W, 0, D, H, False)
    box('oak', a, b, D - .01, D + HALF, -.02, .004, .002); box('oak', W - .01, W + HALF, c, d, -.02, .004, .002)
    for i, (u0, u1, z0, z1, n) in enumerate(windows):
        reveal('x', u0, u1, z0, z1, -.25, 0, z0 > .1); window('x', -.14, u0, u1, z0, z1, n)
        if curtains:
            r0, r1 = max(.05, u0 - .45), min(W - .05, u1 + .45)
            low = .015 if z0 < .7 else z0 - .15
            tube('black', (r0, .12, 2.48), (r1, .12, 2.48), .012); curtain(r0 + .04, u0 + .18, .12, low, 2.47, i * 2 + 1); curtain(u1 - .18, r1 - .04, .12, low, 2.47, i * 2 + 2)
    P.WINDOWS = [w[:4] for w in windows]

def pendant(x, y, z=1.53, power=30):
    item('modern_ceiling_lamp_01', x, y, z, 0, 1, 4200); light(x, y, z - .02, power)
def disc(x, y, r=.17, power=14):
    tube('ceramic', (x, y, H), (x, y, H - .07), r, n=32); tube('lamp', (x, y, H - .069), (x, y, H - .08), r - .015, n=32); light(x, y, H - .22, power, .1)

def sofa(mat, length=2.3, pillows=('rust', 'linen')):
    """Faces north, back at y = 0, centred on x."""
    a, b, d = -length / 2, length / 2, .95
    box(mat, a, b, 0, d - .04, .12, .32, .03, seg=3)
    for x in (a + .1, b - .1):
        for y in (.1, d - .14): box('oak', x - .022, x + .022, y - .022, y + .022, 0, .13, .003)
    cushion(mat, a, a + .2, .12, d - .02, .14, .62, .012); cushion(mat, b - .2, b, .12, d - .02, .14, .62, .012); cushion(mat, a, b, 0, .2, .14, .78, .012)
    for x0, x1 in ((a + .2, 0), (0, b - .2)):
        cushion(mat, x0 + .003, x1 - .003, .18, d, .31, .47, .022)
        with place((x0 + x1) / 2, .27, -90): cushion(mat, -.1, .1, -(x1 - x0) / 2 + .01, (x1 - x0) / 2 - .01, .45, .87, .035, -.16)
    for x, m, t in ((a + .42, pillows[0], .2), (b - .45, pillows[1], -.25)):
        with place(x, .5, -90): cushion(m, -.07, .07, -.2, .2, .47, .86, .045, -.32, .03, t)
    P.BLOCKS.append(outline(a, b, 0, d, .87))

def outline(x0, x1, y0, y1, z):
    c = [P.XF @ Vector((x, y, 0)) for x in (x0, x1) for y in (y0, y1)]
    return [min(v.x for v in c), max(v.x for v in c), min(v.y for v in c), max(v.y for v in c), z]

def television(w=1.38, z=.8):
    """On a wall behind y = 0, facing north."""
    h = w * .57
    box('black', -w / 2, w / 2, .05, .085, z, z + h, .004); box('screen', -w / 2 + .01, w / 2 - .01, .0845, .0865, z + .015, z + h - .01, 0); box('black', -.25, .25, .0, .055, z + .2, z + h - .2, .002)

def shelves(cols, rows, w=.42, h=.36, depth=.3, mat='oak', back=None, fill=.7, seed=1, low=.06, things=()):
    """An open bookcase standing against y = 0, facing north."""
    rnd = random.Random(seed); t = .022; full, tall = cols * w + t, rows * h + t + low
    box(mat, 0, full, 0, depth - .03, 0, low, .002)
    for i in range(cols + 1): box(mat, i * w, i * w + t, 0, depth, low, tall, .002)
    for j in range(rows + 1): box(mat, 0, full, 0, depth, low + j * h, low + j * h + t, .002)
    box(back or mat, .005, full - .005, 0, .008, low, tall, 0)
    k = 0
    for j in range(rows):
        for i in range(cols):
            x, z = i * w + t, low + j * h + t
            if rnd.random() < fill:
                a = rnd.choice((0, 0, .12)); books(x + .004 + a, x + w - t - rnd.choice((.0, .06, .14)), depth * .52, z + .0005, seed=seed * 50 + k, depth=min(.2, depth - .06), tallest=h - t - .02)
            elif things:
                n, s = things[k % len(things)]; item(n, x + (w - t) / 2, depth * .5, z, rnd.uniform(150, 210), s, 2600)
            k += 1
    P.BLOCKS.append(outline(0, full, 0, depth, tall))

def bed(cover, width=1.6, frame='oak', length=2.05, pillow='sheet'):
    """Head at x = 0, centred on y."""
    a, b = -width / 2, width / 2
    box(frame, 0, .05, a - .05, b + .05, 0, 1.05, .01, seg=2); box(frame, .05, length + .02, a - .03, b + .03, .16, .3, .01, seg=2)
    for x in (.2, length - .1):
        for y in (a + .08, b - .08): box(frame, x - .03, x + .03, y - .03, y + .03, 0, .16, .003)
    cushion('sheet', .05, length, a, b, .29, .5, .01, soft=.05)
    cushion(cover, .62, length + .035, a - .045, b + .045, .27, .555, .02, soft=.05)
    cushion('sheet', .55, .86, a - .04, b + .04, .44, .575, .012, soft=.04)
    n = 2 if width > 1.2 else 1
    for i in range(n):
        y0 = a + (b - a) * i / n
        cushion(pillow, .1, .52, y0 + .06, y0 + (b - a) / n - .06, .5, .66, .035, -.12, .06)
    P.BLOCKS.append(outline(0, length + .04, a - .05, b + .05, .6))

def wardrobe(w, mat, doors=3, h=2.25, depth=.6):
    box(mat, 0, w, 0, depth - .02, .06, h, .003); box('black', .02, w - .02, 0, depth - .06, 0, .06, 0)
    for i in range(doors):
        u0, u1 = w * i / doors, w * (i + 1) / doors
        box(mat, u0 + .002, u1 - .002, depth - .02, depth, .064, h - .002, .003); u = u1 - .05 if i % 2 == 0 else u0 + .05
        box('brass', u - .006, u + .006, depth, depth + .028, .95, 1.25, .003)
    P.BLOCKS.append(outline(0, w, 0, depth, h))

def counter(widths, mat, top, drawers=(), oven=None, sink=None, handles='brass', back=True, blind=0):
    """A kitchen run along x with its back at y = 0. blind: length at the end hidden behind another run."""
    full = sum(widths) + blind
    box(mat, 0, full, 0, .56, .1, .86, 0); box('black', 0, full, 0, .5, 0, .1, 0); box(top, 0, full, 0, .62, .86, .9, .004)
    u = 0
    for i, w in enumerate(widths):
        if i == oven:
            box('black', u + .003, u + w - .003, .56, .585, .13, .85, .003); box('screen', u + .06, u + w - .06, .584, .588, .28, .66, 0); box('steel', u + .06, u + w - .06, .61, .625, .72, .735, .004)
            for x in (u + .09, u + w - .09): box('steel', x - .006, x + .006, .583, .613, .722, .733, .002)
            box('screen', u + .02, u + w - .02, .08, .54, .9, .906, .002)
        else:
            for z0, z1 in ([(.12, .4), (.4, .64), (.64, .86)] if i in drawers else [(.12, .86)]):
                box(mat, u + .002, u + w - .002, .56, .58, z0 + .002, z1 - .002, .002); box(handles, u + w / 2 - .07, u + w / 2 + .07, .58, .605, z1 - .05, z1 - .04, .002)
        u += w
    if sink is not None:
        s = sink
        box('steel', s - .3, s + .3, .1, .5, .899, .904, .002); box('black', s - .27, s + .27, .13, .47, .9035, .905, 0)
        tube('steel', (s, .06, .9), (s, .06, 1.2), .012); tube('steel', (s, .054, 1.195), (s, .27, 1.195), .011); tube('steel', (s, .262, 1.2), (s, .262, 1.13), .011)
    P.BLOCKS.append(outline(0, full, 0, .62, .9))

def cupboards(x, widths, mat, z0=1.45, z1=2.25, handles='brass'):
    full = sum(widths); box(mat, x, x + full, 0, .33, z0, z1, 0); u = x
    for w in widths:
        box(mat, u + .002, u + w - .002, .33, .35, z0 + .002, z1 - .002, .002); box(handles, u + w / 2 - .07, u + w / 2 + .07, .35, .372, z0 + .04, z0 + .05, .002); u += w
    box('lamp', x + .1, x + full - .1, .2, .23, z0 - .006, z0, 0); light(x + full / 2, .24, z0 - .05, 3, .05)

def fridge(x):
    box('fridge', x, x + .68, 0, .65, .03, 1.2, .012, seg=2); box('fridge', x, x + .68, 0, .65, 1.206, 1.95, .012, seg=2)
    for z0, z1 in ((.75, 1.14), (1.26, 1.6)):
        box('steel', x + .06, x + .08, .675, .695, z0, z1, .004)
        for z in (z0 + .03, z1 - .05): box('steel', x + .062, x + .078, .648, .68, z, z + .02, 0)
    P.BLOCKS.append(outline(x, x + .68, 0, .7, 1.95))

def table(w, d, h=.75, mat='oak', leg=.03):
    """Centred."""
    box(mat, -w / 2, w / 2, -d / 2, d / 2, h - .035, h, .006, seg=2)
    for x in (-w / 2 + .09, w / 2 - .09):
        for y in (-d / 2 + .09, d / 2 - .09): box(mat, x - leg, x + leg, y - leg, y + leg, 0, h - .035, .004)
    for y in (-d / 2 + .09, d / 2 - .09): box(mat, -w / 2 + .12, w / 2 - .12, y - .01, y + .01, h - .11, h - .035, .002)
    P.BLOCKS.append(outline(-w / 2, w / 2, -d / 2, d / 2, h))

def rug(mat, x0, x1, y0, y1, thick=.02): box(mat, x0, x1, y0, y1, .001, thick, .007, seg=2)
def round_rug(mat, x, y, r): tube(mat, (x, y, .001), (x, y, .02), r, n=56)

# ---------------------------------------------------------------- Rooms

def living_a():
    shell('floor', 'wall', [(.95, 4.0, 0, 2.3, 3)], west='accent')
    rug('rug', .85, 2.75, 1.0, 3.35)
    with place(3.45, 2.15, 90): sofa('sofa', 2.25)
    item('coffee_table_round_01', 1.72, 2.15, .02, 20, .72, 3200, True); item('jug_01', 1.8, 2.2, .372, 30, .85, 1800); item('wooden_bowl_02', 1.6, 2.0, .372, 0, 1.5, 1500)
    item('modern_wooden_cabinet', .28, 2.15, 0, 90, .88, 5000, True)
    with place(0, 2.15, -90): television()
    item('ceramic_vase_01', .28, 1.25, .6, 0, .95, 1500); item('potted_plant_04', .28, 3.02, .6, 40, 1, 3000)
    item('modern_arm_chair_01', 1.0, .72, 0, 150, .92, 6500, True); item('potted_plant_02', 4.55, .5, 0, 80, 1.1, 5000, True)
    item('steel_frame_shelves_03', 3.35, 4.43, 0, 180, .95, 4500, True)
    P.SHELF = ((2.35, 3.3), (3.43, 4.3), 4.43)
    picture('y', W, -1, 3.75, 1.55, .5, .7, 0); picture('y', W, -1, .85, 1.5, .5, .7, 2)
    pendant(1.72, 2.15)

def living_b():
    shell('parquet', 'sand', [(1.3, 4.3, .45, 2.3, 3)], north='navy')
    rug('rug_blue', 1.0, 3.2, .75, 3.15)
    with place(.02, 1.95, -90): sofa('sofa_rust', 2.35, ('linen', 'cover_blue'))
    with place(1.95, 1.95): table(.62, 1.15, .4, 'walnut', .025)
    item('chess_set', 1.95, 2.1, .4, 15, .7, 6000); item('ceramic_vase_04', 1.95, 1.55, .4, 0, .8, 1300)
    with place(3.35, D, 180):
        box('walnut', -.95, .95, 0, .42, .12, .5, .005, seg=2, block=True)
        for i in range(3): box('walnut', -.94 + i * .63, -.32 + i * .63, .42, .437, .13, .49, .003)
        for x in (-.85, .85): box('black', x - .02, x + .02, .05, .37, 0, .12, .002)
        television(1.5, .72)
    item('boombox', 4.05, 4.56, .5, 180, .62, 3000); item('cassette_player', 2.62, 4.6, .61, 180, 1, 2000)
    item('mid_century_lounge_chair', 3.55, 1.0, 0, 205, .92, 4500, True); item('potted_plant_02', .45, .45, 0, 0, 1.1, 5000, True)
    item('side_table_tall_01', .32, 3.4, 0, 0, .8, 3000, True); item('horse_statue_01', .32, 3.4, .605, 90, 1.2, 4000)
    picture('y', 0, 1, 1.5, 1.6, .6, .84, 2); picture('y', 0, 1, 2.35, 1.6, .6, .84, 1); picture('y', W, -1, 3.75, 1.55, .5, .7, 0)
    item('ceiling_fan', 2.4, 2.0, H, 20, .85, 3500); disc(2.4, 3.6); disc(3.6, 1.0)

def kitchen_a():
    shell('tiles', 'wall', [(1.35, 3.15, 1.08, 2.2, 2)], curtains=False)
    with place(0, 0): counter([.62, .75, .6, .75, .7], 'front', 'top', drawers=(2,), sink=2.2)
    with place(0, 3.6, -90): fridge(0)
    with place(0, 2.92, -90): counter([.55, .6, .6, .55], 'front', 'top', drawers=(2,), oven=1, blind=.62); cupboards(0, [.55], 'front'); cupboards(1.15, [.6, .6], 'front'); box('steel', .56, 1.14, 0, .45, 1.62, 1.68, .004); box('steel', .71, .99, 0, .25, 1.68, H, .003)
    sheet('splash', 'x', .004, 0, 3.42, .9, 1.45, [(1.3, 3.2, 1.05, 1.45)], (0, 1, 0)); sheet('splash', 'y', .004, 0, 2.92, .9, 1.45, [], (1, 0, 0))
    item('vintage_electric_kettle', .32, 1.35, .9, 60, .8, 4500); item('wooden_cutting_board', .3, 2.62, .9, 80, .95, 1500); item('croissant', .31, 2.62, .935, 30, 1, 1200); item('jug_01', 1.2, .28, .9, 200, 1, 2000); item('potted_plant_04', 3.22, .3, .9, 0, 1, 3000)
    with place(3.25, 3.75): table(1.4, .8)
    for x, y, t in ((2.9, 3.2, 180), (3.6, 3.15, 172), (2.9, 4.22, 0), (3.6, 4.22, 0)): item('dining_chair_02', x, y, 0, t, .95, 4200, True)
    item('wooden_bowl_01', 3.2, 3.75, .75, 0, 1.1, 3500)
    for x, y, t in ((3.16, 3.73, 0), (3.25, 3.79, 60), (3.22, 3.68, 130)): item('lemon', x, y, .825, t, .95, 500)
    pendant(3.25, 3.75); picture('x', D, -1, 3.25, 1.6, .5, .7, 1)

def kitchen_b():
    shell('floor', 'sand', [(.9, 2.9, 1.08, 2.2, 2)], curtains=False)
    with place(0, 0): counter([.62, .7, .8, .7, .65], 'front_white', 'stone', drawers=(1, 3), sink=1.9, handles='black')
    with place(0, 3.6, -90): fridge(0)
    with place(0, 2.92, -90): counter([.55, .6, .55, .6], 'front_white', 'stone', drawers=(0,), oven=1, handles='black', blind=.62)
    with place(0, 2.92, -90):
        for z in (1.5, 1.9): box('oak', .02, .53, 0, .24, z, z + .03, .003); box('oak', 1.17, 2.7, 0, .24, z, z + .03, .003)
        box('steel', .56, 1.14, 0, .45, 1.62, 1.68, .004); box('steel', .71, .99, 0, .25, 1.68, H, .003); box('lamp', 1.3, 2.5, .1, .13, 1.494, 1.5, 0); light(1.9, .16, 1.42, 4, .05)
    sheet('splash_green', 'x', .004, 0, 3.5, .9, 1.45, [(.85, 2.95, 1.05, 1.45)], (0, 1, 0)); sheet('splash_green', 'y', .004, 0, 2.92, .9, 1.5, [], (1, 0, 0))
    for n, y, z, s in (('ceramic_vase_02', 2.68, 1.53, .8), ('jug_01', 1.55, 1.53, .95), ('ceramic_vase_04', 1.2, 1.53, .8), ('potted_plant_04', .85, 1.53, 1), ('wooden_bowl_02', 1.5, 1.93, 1.5), ('ceramic_vase_01', 1.05, 1.93, .7), ('brass_pot_01', .62, 1.93, 1)): item(n, .12, y, z, 0, s, 2200)
    item('vintage_microwave', .32, 1.05, .9, 90, .5, 2500); item('wine_bottles_01', 2.75, .16, .9, 0, .9, 4000)
    with place(2.55, 2.45):
        box('front_white', -.8, .8, -.32, .2, .0, .86, .004); box('stone', -.85, .85, -.36, .42, .86, .9, .005, seg=2, block=True)
        for i in range(4): box('front_white', -.79 + i * .395, -.402 + i * .395, -.342, -.32, .1, .85, .003)
    for x in (2.15, 2.85): item('bar_chair_round_01', x, 3.12, 0, 0, .92, 3000, True)
    item('wooden_cutting_board', 2.2, 2.4, .9, 10, 1, 1500); item('croissant', 2.2, 2.4, .935, 40, 1, 1200); item('wooden_bowl_01', 2.95, 2.4, .9, 0, 1, 3500); item('lemon', 2.93, 2.38, .97, 40, .95, 500); item('lemon', 3.0, 2.44, .97, 0, .95, 500)
    for x in (2.1, 3.0): pendant(x, 2.45, 1.6, 20)
    item('potted_plant_02', 4.45, .5, 0, 20, 1.15, 5000, True); item('painted_wooden_cabinet', 3.7, 4.47, 0, 180, .95, 2227, True); item('tea_set_01', 3.72, 4.46, 1.12, 180, .8, 4000); picture('x', D, -1, 2.5, 1.6, .5, .7, 0)
    disc(3.6, 4.0)

def bedroom_a():
    shell('floor', 'wall', [(1.5, 3.7, .45, 2.25, 2)], west='clay')
    rug('rug', .8, 3.3, .75, 3.35)
    with place(.02, 2.05): bed('cover_clay')
    for y in (.95, 3.15): item('ClassicNightstand_01', .25, y, 0, 90, .72, 1800, True)
    item('alarm_clock_01', .27, 1.0, .505, 90, 1, 1500); item('ceramic_vase_03', .22, 3.1, .505, 0, .8, 1000)
    with place(4.45, D, 180): wardrobe(2.2, 'front_white')
    with place(4.4, .3): table(.95, .48, .74, 'oak', .02)
    item('ornate_mirror_01', 4.4, .03, 1.42, 180, 1.1, 2200); item('wicker_basket_02', 4.2, .28, .74, 30, .6, 2500); item('wooden_stool_01', 4.35, .85, 0, 0, 1, 3500)
    item('potted_plant_02', .45, .42, 0, 0, 1.1, 5000, True)
    picture('y', 0, 1, 1.62, 1.65, .62, .86, 0); picture('y', 0, 1, 2.48, 1.65, .62, .86, 2); picture('y', W, -1, 3.75, 1.55, .5, .7, 1)
    pendant(2.2, 2.05)

def bedroom_b():
    shell('parquet', 'mist', [(.8, 2.6, .85, 2.25, 2), (3.2, 4.4, .85, 2.25, 1)], north='navy')
    rug('rug', 1.9, 4.1, 1.5, 3.9)
    with place(3.1, D - .02, -90): bed('cover_blue', frame='walnut')
    for x in (2.03, 4.17): item('painted_wooden_nightstand', x, 4.5, 0, 180, .85, 470, True)
    item('alarm_clock_01', 2.03, 4.48, .53, 190, 1, 1500); item('mantel_clock_01', 4.17, 4.55, .53, 180, .8, 2200)
    item('vintage_wooden_drawer_01', .42, 2.15, 0, 90, .8, 3500, True); item('marble_bust_01', .3, 1.75, .87, 90, .8, 3200); item('ceramic_vase_01', .3, 2.55, .87, 0, .9, 1500)
    item('ornate_mirror_01', .02, 2.2, 1.65, 90, 1.25, 2200)
    item('ArmChair_01', .75, .7, 0, 140, .9, 4500, True); item('vintage_suitcase', 3.9, .35, 0, 180, .8, 3500); P.BLOCKS.append([3.25, 4.55, .2, .5, .5])
    picture('x', D, -1, 3.1, 1.75, .9, 1.0, 1); disc(1.4, 2.2); pendant(3.1, 2.2, 1.75, 24)

def cubes(cols, rows, mat, things, seed=3): shelves(cols, rows, .38, .38, .34, mat, fill=.35, seed=seed, low=.03, things=things)
def tent(x, y, size, h, mat):
    """A play tent: four poles and cloth."""
    tip = (x, y, h * .88); c = [(x - size, y - size), (x + size, y - size), (x + size, y + size), (x - size, y + size)]
    for a in c:
        d = [a[0] - x, a[1] - y]; tube('oak', (*a, 0), (x - d[0] * .16, y - d[1] * .16, h), .014)
    for i in range(4):
        if i == 2: continue
        a, b = c[i], c[(i + 1) % 4]; bm = bmesh.new(); n = 8; rows = []
        for j in range(n + 1):
            k = j / n; l = [Vector((*a, .01)).lerp(Vector(tip), k), Vector((*b, .01)).lerp(Vector(tip), k)]
            out = Vector(((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y, 0)).normalized()
            rows.append([bm.verts.new(l[0].lerp(l[1], m / n) - out * .05 * math.sin(math.pi * m / n) * (1 - k)) for m in range(n + 1)])
        for j in range(n):
            for m in range(n): bm.faces.new((rows[j][m], rows[j][m + 1], rows[j + 1][m + 1], rows[j + 1][m]))
        me = bpy.data.meshes.new(mat); bm.to_mesh(me); bm.free(); add(me, mat, True)
    P.BLOCKS.append([x - size, x + size, y - size, y + size, h])
def blocks(x, y, seed):
    rnd = random.Random(seed)
    for i in range(9):
        s = rnd.uniform(.05, .08); a, b = x + rnd.uniform(-.3, .3), y + rnd.uniform(-.3, .3); box(('red', 'yellow', 'blue', 'green')[i % 4], a, a + s, b, b + s, .021, .021 + s, .005, turn=rnd.random() * 1.5)
TOYS = (('rubber_duck_toy', .8), ('carved_wooden_elephant', 1.9), ('horse_statue_01', 1.1), ('Camera_01', .9), ('concrete_cat_statue', .9), ('potted_plant_04', .9))

def kids_a():
    shell('floor', 'wall', [(1.4, 3.4, .85, 2.25, 2)], west='sun')
    round_rug('rug_blue', 2.35, 2.2, 1.05); blocks(2.5, 2.4, 2)
    with place(.52, .85, 90): bed('cover_blue', .95, 'front_white', 1.95)
    with place(4.35, D, 180): cubes(6, 3, 'front_white', TOYS)
    tent(4.25, .75, .55, 1.75, 'cover_sun')
    item('SchoolDesk_01', 2.4, .5, 0, 180, .85, 3000, True); item('SchoolChair_01', 2.4, 1.1, 0, 0, .8, 3500, True)
    item('gaming_console', 3.9, 4.6, 1.195, 180, .8, 3500); item('rubber_duck_toy', 1.7, 2.7, .02, 220, 1.1, 2500); item('american_football', 3.2, 1.6, .15, 40, .85, 2000)
    item('Ukulele_01', .35, 3.35, 0, 60, 1.35, 3500)
    picture('y', 0, 1, 1.4, 1.5, .5, .7, 1); picture('y', 0, 1, 2.1, 1.5, .5, .7, 0); picture('y', W, -1, 3.75, 1.5, .5, .7, 2)
    pendant(2.35, 2.2)

def kids_b():
    shell('parquet', 'mint', [(.7, 2.2, .85, 2.25, 1), (2.9, 4.4, .85, 2.25, 1)])
    rug('rug_sun', 1.35, 3.5, 1.1, 3.1); blocks(3.0, 1.5, 5)
    # Bunk bed
    with place(.5, .62, 90):
        for z, c in ((0, 'cover_green'), (1.15, 'cover_sun')):
            with place(0, 0, 0, z):
                box('oak', .0, 2.0, -.45, .45, .2, .3, .006); cushion('sheet', .03, 1.97, -.42, .42, .29, .46, .01); cushion(c, .55, 1.985, -.44, .44, .28, .5, .02); cushion('sheet', .1, .48, -.32, .32, .46, .6, .03, -.1, .06)
        for x in (0, 1.96):
            for y in (-.47, .41): box('oak', x, x + .06, y, y + .06, 0, 1.85, .005)
        box('oak', .5, 1.98, -.47, -.445, 1.6, 1.72, .004); box('oak', .5, 1.98, -.47, -.445, 1.42, 1.5, .004)
        for i in range(5): box('oak', .06, .46, -.49, -.45, .3 + i * .28, .34 + i * .28, .004)
        P.BLOCKS.append(outline(0, 2.02, -.5, .47, 1.85))
    with place(4.0, D, 180): cubes(5, 2, 'oak', TOYS[2:] + TOYS[:2], 8)
    item('Television_01', 3.4, 4.57, .81, 180, .85, 1900); item('gamepad', 2.9, 4.5, .815, 160, .8, 3000)
    item('painted_wooden_chair_01', 2.55, .55, 0, 150, .85, 724, True); item('football', 3.6, 2.4, .02, 30, .95, 3000); item('baseball_bat', 4.86, 3.4, .24, 0, .95, 1000)
    item('vintage_wooden_drawer_01', 4.0, .38, 0, 0, .62, 3500, True); item('rubber_duck_toy', 3.75, .3, .675, 170, .9, 2500)
    picture('x', D, -1, 2.35, 1.6, .5, .7, 0); picture('x', D, -1, 3.05, 1.6, .5, .7, 1); picture('y', 0, 1, 3.4, 1.55, .5, .7, 2)
    disc(2.4, 2.1, .2, 26); disc(3.9, 3.9)

def study_a():
    shell('parquet', 'wall', [(1.3, 3.6, .85, 2.3, 2)], west='forest')
    with place(0, 3.55, -90): shelves(7, 6, .44, .37, .32, 'oak', 'forest', .82, 4, things=(('marble_bust_01', .5), ('ceramic_vase_02', .8), ('horse_statue_01', 1.1), ('brass_vase_02', .8), ('carved_wooden_elephant', 1.8)))
    rug('rug_rust', 1.0, 3.6, 1.0, 3.2)
    item('metal_office_desk', 2.4, 1.85, 0, 180, .85, 4000, True); item('mid_century_lounge_chair', 2.35, .85, 0, 180, .85, 4500, True)
    item('classic_laptop', 2.45, 1.8, .672, 0, .62, 3500); item('Camera_01', 1.85, 1.95, .672, 30, .8, 4000); item('book_encyclopedia_set_01', 2.85, 2.02, .672, 0, .7, 2500)
    item('GreenChair_01', 2.9, 3.25, 0, 195, .95, 3800, True); item('potted_plant_02', 4.5, .5, 0, 60, 1.15, 5000, True); item('vintage_suitcase', 4.0, 4.6, 0, 180, .85, 3500)
    item('drawer_cabinet', 2.6, 4.52, 0, 180, .95, 4500, True); item('mantel_clock_01', 2.55, 4.5, 1.13, 180, 1, 2200)
    picture('x', D, -1, 3.75, 1.6, .5, .7, 1); picture('y', W, -1, 3.85, 1.55, .5, .7, 2); item('fancy_picture_frame_01', 4.96, .85, 1.6, -90, 1, 938)
    pendant(2.4, 1.9)

def study_b():
    shell('floor', 'olive', [(1.6, 3.4, .45, 2.3, 2)], west='sand')
    rug('rug', .9, 3.4, 1.1, 3.2)
    item('sofa_02', .45, 2.0, 0, 90, 1.05, 2728, True); item('round_wooden_table_02', 2.05, 2.1, 0, 0, .85, 3500, True); item('chess_set', 2.05, 2.1, .636, 20, .9, 6000)
    item('ArmChair_01', 3.05, 2.55, 0, -65, .9, 4500, True); item('ArmChair_01', 2.55, 1.0, 0, 205, .9, 4500, True)
    with place(4.5, D, 180): shelves(6, 6, .4, .36, .3, 'walnut', fill=.85, seed=9, things=(('brass_vase_03', .9), ('ceramic_vase_01', .7), ('concrete_cat_statue', .9), ('cassette_player', .9)))
    item('boombox', 4.3, .3, .55, 0, .75, 3000)
    with place(4.35, .3): box('walnut', -.5, .5, -.25, .2, .05, .55, .005, block=True)
    item('Ukulele_01', .3, .6, 0, 70, 1.3, 3500); item('Television_01', .45, .5, .0, 60, .9, 1900, True); item('potted_plant_02', 3.75, .5, 0, 0, .9, 5000)
    item('fancy_picture_frame_01', .02, 1.6, 1.65, 90, 1.2, 938); item('hanging_picture_frame_03', .02, 2.4, 1.65, 90, 1.1, 5000); picture('y', W, -1, 3.8, 1.55, .5, .7, 0)
    item('hanging_industrial_lamp', 2.05, 2.1, H + .05, 0, .7, 6000); light(2.05, 2.1, 1.62, 30); disc(3.5, 3.8)

def bath(floor, tile, wall, body, clay, v):
    shell(floor, wall, [(1.55, 3.05, 1.05, 2.15, 2) if v == 0 else (2.2, 4.2, 1.2, 2.2, 2)], tiled=tile, curtains=False)
    # Tub
    x = 1.35 if v == 0 else 2.35
    with place(x, .06):
        L, w = 1.8, .82
        for a in ((0, L, 0, .09), (0, L, w - .09, w), (0, .1, .09, w - .09), (L - .1, L, .09, w - .09)): box('ceramic', *a, 0, .58, .02, seg=3)
        box('water', .1, L - .1, .09, w - .09, .38, .44, 0); tube('steel', (.22, .05, .58), (.22, .05, .78), .014); tube('steel', (.22, .045, .77), (.22, .22, .77), .012)
        P.BLOCKS.append(outline(0, L, 0, w, .58))
    item('rubber_duck_toy', x + .8, .42, .42, 200, .75, 3000)
    # Basin unit
    with place(0, 3.35, -90):
        box(body, 0, 1.3, 0, .48, .28, .82, .004, block=True); box(clay, -.01, 1.31, 0, .5, .82, .86, .005, seg=2)
        for i in range(2): box(body, .003 + i * .65, .647 + i * .65, .48, .498, .285, .815, .003); box('brass', .25 + i * .65, .4 + i * .65, .498, .52, .74, .75, .002)
        tube('ceramic', (.65, .25, .86), (.65, .25, .98), .17, .21, 40); tube('water', (.65, .25, .972), (.65, .25, .9805), .185, n=40); tube('brass', (.65, .05, .86), (.65, .05, 1.14), .012); tube('brass', (.65, .045, 1.13), (.65, .2, 1.13), .011)
        tube('brass' if v == 0 else 'black', (.65, 0, 1.65), (.65, .03, 1.65), .41, n=48); tube('mirror', (.65, .02, 1.65), (.65, .034, 1.65), .392, n=48)
        for q in (.05, 1.25): box('brass', q - .03, q + .03, 0, .06, 1.6, 1.78, .004); box('lamp', q - .045, q + .045, .06, .13, 1.55, 1.83, .01); light(q, .2, 1.69, 5, .05)
    item('ceramic_vase_02', .3, 3.2, .86, 0, .6, 1500); item('potted_plant_04', .28, 2.18, .86, 0, .9, 3000)
    # Toilet
    with place(3.3 if v == 0 else .02, D if v == 0 else 1.25, 180 if v == 0 else -90):
        box('ceramic', -.19, .19, 0, .17, .4, .82, .02, seg=3); cushion('ceramic', -.18, .18, .12, .66, 0, .4, .02, soft=.12); cushion('ceramic', -.19, .19, .15, .68, .4, .445, .006, soft=.02); tube('steel', (0, .085, .82), (0, .085, .83), .03)
        P.BLOCKS.append(outline(-.2, .2, 0, .68, .82))
    # Washing machine and shelf
    with place(4.4 if v == 0 else 4.6, D, 180):
        box('ceramic', 0, .6, .02, .6, .01, .85, .012, seg=2, block=True); tube('steel', (.3, .59, .42), (.3, .615, .42), .19, n=40); tube('screen', (.3, .6, .42), (.3, .622, .42), .15, n=40); box('black', .33, .54, .598, .603, .74, .8, 0)
        box('oak', -.05, 1.6, 0, .22, 1.45, 1.48, .003)
    item('wicker_basket_01', 4.1 if v == 0 else 4.3, 4.48, .85, 0, 1, 3000); item('bleach_bottle', 3.9 if v == 0 else 4.05, 4.69, 1.48, 180, .9, 1500); item('potted_plant_04', 3.4, 4.69, 1.48, 0, .8, 3000); item('all_purpose_cleaner', 3.7, 4.69, 1.48, 170, .9, 1800)
    rug('rug' if v == 0 else 'rug_rust', 1.5 + v, 2.9 + v, 1.05, 1.75)
    with place(W, 3.12, 90): shelves(2, 5, .42, .36, .3, 'front_white' if v == 0 else 'walnut', fill=0, seed=3 + v, things=(('potted_plant_04', 1), ('ceramic_vase_02', .8), ('all_purpose_cleaner', .9), ('ceramic_vase_04', .8), ('jug_01', .9), ('bleach_bottle', .9), ('wooden_bowl_02', 1.3)))
    # Towels
    box('brass', W - .06, W - .04, .55, 1.25, 1.5, 1.52, .003); cushion('cover_clay' if v == 0 else 'cover_sun', W - .085, W - .025, .62, 1.12, .95, 1.53, .004, soft=.02)
    item('wicker_basket_02', 4.5, .5, 0, 20, 1.5, 2800); P.BLOCKS.append([4.2, 4.98, .2, .8, .4])
    for a, b in ((1.4, 2.4), (3.5, 1.5), (3.5, 3.6)): disc(a, b, .13, 13)
def bath_a(): bath('square', 'splash_blue', 'wall', 'oak', 'stone', 0)
def bath_b(): bath('terrazzo', 'splash_green', 'blush', 'walnut', 'ceramic', 1)

def corridor(wall, end, floor, carpet, v):
    a, b, top = WAY; gaps = [(a, b), (LONG - b, LONG - a)]; holes = [(p, q, 0, top) for p, q in gaps]; cut = [(p - .075, q + .075) for p, q in gaps]
    win, front = (.45, 1.35, .95, 2.2), (.4, 1.4, 0, 2.1)
    for y, n in ((0, 1), (WIDE, -1)):
        sheet(wall, 'x', y, 0, LONG, 0, H, holes, (0, n, 0)); skirting('x', y, .014 * n, 0, LONG, cut)
        for p, q in gaps: casing('x', y, .016 * n, p, q, top); reveal('x', p, q, 0, top, min(y, y - HALF * n), max(y, y - HALF * n)); box('oak', p, q, min(y, y - HALF * n), max(y, y - HALF * n), -.02, .004, .002)
    sheet(wall, 'y', 0, 0, WIDE, 0, H, [win], (1, 0, 0)); sheet(end, 'y', LONG, 0, WIDE, 0, H, [front], (-1, 0, 0))
    skirting('y', 0, .014, 0, WIDE, []); skirting('y', LONG, -.014, 0, WIDE, [(.325, 1.475)])
    reveal('y', *win, -.25, 0, True); window('y', -.14, *win, 1); casing('y', LONG, -.016, .4, 1.4, 2.1); door('y', LONG, -1, .4, 1.4, 2.1, 'oak' if v == 0 else 'red')
    surface(floor, 0, LONG, 0, WIDE, 0, True); surface('ceiling', 0, LONG, 0, WIDE, H, False)
    box(carpet, 2.1, 8.0, .5, 1.3, .001, .012, .004)
    P.WINDOWS = [win]
    for x in (1.5, 5.04, 8.6): disc(x, .9, .17, 20)

def hall_a():
    corridor('wall', 'accent', 'floor', 'runner', 0)
    with place(5.04, WIDE - .16): table(1.3, .3, .8)
    tube('brass', (5.04, WIDE, 1.55), (5.04, WIDE - .028, 1.55), .39, n=48); tube('mirror', (5.04, WIDE - .02, 1.55), (5.04, WIDE - .032, 1.55), .372, n=48)
    item('ceramic_vase_03', 4.6, WIDE - .15, .8, 0, 1, 1000); item('wooden_bowl_02', 5.4, WIDE - .15, .8, 0, 1.3, 1800)
    box('oak', 6.5, 7.7, WIDE - .36, WIDE - .02, .4, .44, .005, seg=2, block=True)
    for x in (6.58, 7.62): box('oak', x - .02, x + .02, WIDE - .34, WIDE - .04, 0, .4, .003)
    item('rubber_boots', 7.1, WIDE - .19, 0, 0, .8, 3000); box('oak', 6.55, 7.65, WIDE - .022, WIDE, 1.62, 1.74, .003)
    for i in range(5): tube('black', (6.7 + i * .2, WIDE - .02, 1.66), (6.7 + i * .2, WIDE - .09, 1.69), .008, .011)
    for i, u in enumerate((2.7, 3.35, 4.0)): picture('x', 0, 1, u, 1.55, .5, .7, (i + 2) % 3)
    item('potted_plant_02', 2.35, WIDE - .3, 0, 0, .85, 5000, True); item('vintage_telephone_wall_clock', 6.0, .0, 1.5, 180, 1, 2500)

def hall_b():
    corridor('sand', 'forest', 'parquet', 'runner_blue', 1)
    item('chinese_console_table', 4.6, .2, 0, 0, .95, 3500, True); item('marble_bust_01', 4.1, .2, .627, 180, .8, 3200); item('ceramic_vase_01', 5.1, .2, .627, 0, 1, 1500)
    item('ornate_mirror_01', 4.6, .02, 1.55, 180, 1.2, 2200)
    with place(7.9, WIDE, 180): shelves(3, 4, .42, .34, .26, 'walnut', fill=.7, seed=12, things=(('concrete_cat_statue', .8), ('brass_vase_03', .9), ('ceramic_vase_04', .7)))
    item('garden_gnome', 2.3, WIDE - .2, 0, 0, .95, 3000); item('potted_plant_02', 8.05, .3, 0, 0, 1, 5000, True)
    picture('x', WIDE, -1, 3.2, 1.55, .5, .7, 0); picture('x', WIDE, -1, 3.95, 1.55, .5, .7, 1); picture('x', WIDE, -1, 4.7, 1.55, .5, .7, 2); item('fancy_picture_frame_01', 6.6, .02, 1.6, 180, 1.2, 938)

ROOMS = {f.__name__: f for f in (living_a, living_b, kitchen_a, kitchen_b, bedroom_a, bedroom_b, kids_a, kids_b, study_a, study_b, bath_a, bath_b, hall_a, hall_b)}

# Light of the day: how strong the sky, the sun and the lamps are (red, green, blue), how bright the garden looks, and how open the eye is.
TIMES = {
    'noon': {'sky': (2.7, 2.22, 2.5), 'sun': (1, 1, 1), 'lamps': (.9, .9, .9), 'view': (1.05, 1, 1), 'exposure': 1.1},
    'golden': {'sky': (1.5, 1.2, 1.35), 'sun': (1.35, .76, .38), 'lamps': (1.1, 1.1, 1.1), 'view': (.86, .66, .56), 'exposure': 1.15},
    'cloudy': {'sky': (2.05, 1.85, 2.2), 'sun': (0, 0, 0), 'lamps': (1.25, 1.25, 1.25), 'view': (.66, .70, .78), 'exposure': 1.15},
    'evening': {'sky': (.03, .042, .09), 'sun': (.010, .014, .028), 'lamps': (1.6, 1.5, 1.36), 'view': (.022, .034, .075), 'exposure': 1.35},
}
