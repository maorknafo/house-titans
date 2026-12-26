"""Building blocks for the rooms: walls, openings, furniture made here, and scanned furniture. Metres, z up."""
import math, random
from contextlib import contextmanager
import bpy, bmesh
from mathutils import Matrix, Vector

H = 2.7
WHITE = 'white_stucco'
def paint(c, rough=1): return (WHITE, 2.0, c, rough, 0)
def flat(c, rough=.45, metal=0): return (None, 1, c, rough, metal)
def cloth(c, tex='poly_wool_herringbone', size=.55): return (tex, size, c, 1, 0)
# Texture, metres per repeat, tint, roughness scale, metalness.
MATS = {
    'floor': ('laminate_floor_02', 2.4, (1.05, .96, .86), .72, 0), 'parquet': ('herringbone_parquet', 1.7, (1.15, 1.1, 1.05), .7, 0),
    'tiles': ('floor_tiles_06', 2.4, (1.75, 1.7, 1.6), .7, 0), 'terrazzo': ('terrazzo_tiles', 2.0, (2.1, 2.0, 1.9), .7, 0), 'square': ('square_tiles_02', 1.6, (2.3, 2.2, 2.1), .7, 0),
    'wall': paint((1.12, 1.12, 1.1)), 'sand': paint((1.0, .88, .72)), 'accent': paint((.24, .38, .39), .95), 'navy': paint((.13, .20, .32), .95), 'olive': paint((.36, .38, .24), .95),
    'clay': paint((.72, .36, .24), .95), 'blush': paint((1.0, .70, .60)), 'mist': paint((.62, .78, .86)), 'mint': paint((.62, .82, .70)), 'sun': paint((1.05, .78, .34)), 'forest': paint((.10, .19, .155), .9),
    'ceiling': paint((1.05, 1.05, 1.03)), 'trim': flat((.86, .85, .82)),
    'splash': ('long_white_tiles', 1.3, (1, 1, 1), .6, 0), 'splash_green': ('long_white_tiles', 1.3, (.30, .50, .44), .5, 0), 'splash_blue': ('long_white_tiles', 1.3, (.28, .42, .58), .5, 0),
    'oak': ('oak_veneer_01', 1.2, (1.05, 1.08, 1.12), .8, 0), 'top': ('oak_veneer_01', 1.4, (1.05, 1.08, 1.12), .62, 0), 'walnut': ('oak_veneer_01', 1.2, (.42, .32, .26), .75, 0),
    'front': flat((.12, .215, .215), .42), 'front_white': flat((.80, .79, .75), .4), 'stone': flat((.70, .69, .66), .3), 'front_blue': flat((.12, .20, .34), .4),
    'sofa': cloth((1.75, 1.7, 1.6)), 'sofa_rust': cloth((1.35, .55, .28)), 'sofa_navy': cloth((.38, .52, .80)), 'sofa_olive': cloth((.72, .76, .46)),
    'rug': ('curly_teddy_natural', .9, (.86, .84, .80), 1, 0), 'rug_rust': ('curly_teddy_natural', .9, (.62, .28, .16), 1, 0), 'rug_blue': ('curly_teddy_natural', .9, (.25, .38, .52), 1, 0), 'rug_sun': ('curly_teddy_natural', .9, (.88, .58, .20), 1, 0),
    'runner': cloth((1.25, .85, .62), size=.5), 'runner_blue': cloth((.55, .75, 1.0), size=.5), 'linen': ('rough_linen', .5, None, 1, 0),
    'sheet': ('rough_linen', .5, None, 1, 0), 'cover_blue': cloth((.55, .78, 1.05)), 'cover_clay': cloth((1.5, .72, .50)), 'cover_sun': cloth((1.75, 1.15, .36)), 'cover_green': cloth((.62, .95, .72)),
    'rust': ('caban', .4, (.62, .55, .6), 1, 0), 'black': flat((.02, .021, .022), .38), 'screen': flat((.006, .007, .008), .07),
    'steel': flat((.62, .63, .64), .27, 1), 'brass': flat((.72, .52, .27), .3, 1), 'mirror': flat((.93, .94, .94), .02, 1), 'fridge': flat((.45, .46, .47), .33, .8),
    'ceramic': flat((.90, .90, .88), .12), 'water': flat((.42, .60, .62), .05), 'red': flat((.62, .09, .05), .4), 'yellow': flat((.85, .52, .06), .4), 'blue': flat((.07, .22, .48), .4), 'green': flat((.10, .36, .20), .4),
    'books': ('_books', 1, (1, 1, 1), .8, 0), 'art': ('_art', 1, (1, 1, 1), .7, 0), 
    'plum': paint((.34, .15, .20), .95), 'sage': paint((.50, .60, .50), .95), 'rosy': paint((.86, .52, .42), .95), 'ink': paint((.085, .10, .15), .9),
    'concrete': ('concrete_floor_worn_001', 2.6, (1.9, 1.86, 1.8), .8, 0), 'slab': ('garage_floor', 2.6, (1.15, 1.2, 1.3), .8, 0), 'terracotta': ('terracotta_floor_tiles', 2.2, (2.3, 2.5, 2.4), .8, 0),
    'planks': ('dark_wooden_planks', 2.2, (2.0, 1.75, 1.5), .8, 0), 'checker': ('checkered_pavement_tiles', 3.2, (1.7, 1.75, 1.8), .55, 0),
    'brick': ('brick_wall_006', 2.6, (.62, .74, .86), 1, 0), 'whitebrick': ('painted_brick', 1.8, None, 1, 0), 'osb': ('oriented_strand_board', 1.2, (1, .97, .92), .9, 0),
    'felt': cloth((.12, .62, .42)), 'leather': ('brown_leather', .8, (2.0, 1.7, 1.5), .8, 0), 'soil': ('brown_leather', .3, (.45, .5, .6), 1.4, 0),
    'machine': flat((.10, .20, .15), .4, .2), 'white': flat((.86, .86, .84), .35), 'orange': flat((.80, .20, .04), .4), 'cyan': flat((.03, .42, .55), .35),
    'neon_orange': flat((9, 2.2, .35), 1), 'neon_cyan': flat((.5, 5.5, 8), 1), 'arcade': ('_arcade', 1, (2.2, 2.2, 2.2), 1, 0),
    'lamp': flat((1, .9, .76), 1), 'glass': flat((.8, .9, .9), .03),
}
XF = Matrix()
@contextmanager
def place(x, y, turn=0, z=0):
    """Everything made inside is turned and moved as one piece."""
    global XF
    old = XF; XF = old @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, 'Z')
    try: yield
    finally: XF = old
LAMPS = []  # Points of light, warm unless told otherwise: x, y, z, strength, size, colour.
WARM = (1, .78, .52)
def light(x, y, z, power=22, size=.12, color=WARM):
    LAMPS.append((*(XF @ Vector((x, y, z))), power, size, color))
BLOCKS = []  # Footprints players walk around: x0, x1, y0, y1, height.

def finish(bm, mat, smooth=False, block=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(mat)
    bm.to_mesh(me)
    bm.free()
    return add(me, mat, smooth, block)

def add(me, mat, smooth=False, block=False):
    if XF != Matrix(): me.transform(XF)
    me.materials.clear()
    me.materials.append(bpy.data.materials[mat])
    if smooth:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(40))
    o = bpy.data.objects.new(mat, me)
    o['own'] = 1
    bpy.context.scene.collection.objects.link(o)
    if block:
        c = [v.co for v in me.vertices]
        BLOCKS.append([min(v.x for v in c), max(v.x for v in c), min(v.y for v in c), max(v.y for v in c), max(v.z for v in c)])
    return o

def box(mat, x0, x1, y0, y1, z0, z1, bevel=.004, block=False, turn=0, seg=1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Rotation(turn, 4, 'Z') @ Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1)))
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=seg, affect='EDGES', profile=.5)
    return finish(bm, mat, seg > 1, block)

def tube(mat, a, b, r, r2=None, n=16):
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    m = Matrix.Translation((a + b) / 2) @ (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r if r2 is None else r2, depth=(b - a).length, matrix=m)
    return finish(bm, mat, True)

def ball(mat, x, y, z, r, detail=2):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=r, matrix=Matrix.Translation((x, y, z)))
    return finish(bm, mat, True)

def prism(mat, outline_, x0, x1):
    """A side view (y, z points) drawn out along x."""
    bm = bmesh.new()
    a, b = ([bm.verts.new((x, y, z)) for y, z in outline_] for x in (x0, x1))
    bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(len(a)): bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    return finish(bm, mat)

def plate(mat, corners, cell):
    """Four corners, from bottom left, that show one part (u0, u1, v0, v1) of a picture."""
    bm = bmesh.new(); f = bm.faces.new([bm.verts.new(c) for c in corners]); uv = bm.loops.layers.uv.new('UVMap'); u0, u1, v0, v1 = cell
    for l, c in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))): l[uv].uv = c
    me = bpy.data.meshes.new(mat); bm.to_mesh(me); bm.free(); o = add(me, mat); o['uv'] = 1
    return o

def cushion(mat, x0, x1, y0, y1, z0, z1, puff=.03, tilt=0, soft=.045, turn=0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
    s = [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2]
    for v in bm.verts:
        p = v.co.copy()
        out = Vector(((1 - p.y ** 2) * (1 - p.z ** 2) * p.x, (1 - p.x ** 2) * (1 - p.z ** 2) * p.y, (1 - p.x ** 2) * (1 - p.y ** 2) * p.z)) * puff
        q = Vector((p.x * s[0], p.y * s[1], p.z * s[2]))
        # Round the edges by pulling the surface onto a softened box.
        core = Vector([max(-(e - soft), min(e - soft, c)) for c, e in zip(q, s)])
        d = q - core
        if d.length > 1e-6:
            q = core + d.normalized() * soft
        v.co = q + out
    m = Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Rotation(turn, 4, 'Z') @ Matrix.Rotation(tilt, 4, 'Y')
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return finish(bm, mat, True)

def sheet(mat, axis, at, a0, a1, z0, z1, holes, face):
    """A wall seen from inside a room, with openings. axis 'x': runs along x at y=at."""
    us = sorted({a0, a1, *[h[0] for h in holes], *[h[1] for h in holes]})
    zs = sorted({z0, z1, *[h[2] for h in holes], *[h[3] for h in holes]})
    bm = bmesh.new()
    for u0, u1 in zip(us, us[1:]):
        for w0, w1 in zip(zs, zs[1:]):
            if any(h[0] <= (u0 + u1) / 2 <= h[1] and h[2] <= (w0 + w1) / 2 <= h[3] for h in holes):
                continue
            p = [(u0, w0), (u1, w0), (u1, w1), (u0, w1)]
            q = [(u, at, w) if axis == 'x' else (at, u, w) for u, w in p]
            f = bm.faces.new([bm.verts.new(c) for c in q])
            f.normal_update()
            if f.normal.dot(Vector(face)) < 0:
                f.normal_flip()
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    me = bpy.data.meshes.new(mat)
    bm.to_mesh(me)
    bm.free()
    return add(me, mat)

def reveal(axis, a0, a1, z0, z1, d0, d1, sill=False):
    """The inside faces of an opening through a wall from depth d0 to d1."""
    t = .02
    def b(u0, u1, w0, w1, e=0):
        c = (u0, u1, d0 - e, d1 + e) if axis == 'x' else (d0 - e, d1 + e, u0, u1)
        box('trim', *c, w0, w1, .002)
    b(a0 - .001, a0 + t, z0, z1)
    b(a1 - t, a1 + .001, z0, z1)
    b(a0, a1, z1 - t, z1 + .001)
    if sill:
        b(a0 - .05, a1 + .05, z0 - .03, z0, .035)

def casing(axis, at, out, a0, a1, z1, w=.075, z0=0):
    """Frame around a door, standing out from the wall by `out`."""
    lo, hi = sorted((at, at + out))
    for u0, u1, w0, w1 in ((a0 - w, a0 + .004, z0, z1 + w), (a1 - .004, a1 + w, z0, z1 + w), (a0, a1, z1 - .004, z1 + w)):
        box('trim', *((u0, u1, lo, hi) if axis == 'x' else (lo, hi, u0, u1)), w0, w1, .004)

def skirting(axis, at, out, a0, a1, gaps):
    lo, hi = sorted((at, at + out))
    edge = a0
    for g0, g1 in sorted(gaps) + [(a1, a1)]:
        if g0 - edge > .02:
            box('trim', *((edge, g0, lo, hi) if axis == 'x' else (lo, hi, edge, g0)), 0, .085, .004)
        edge = max(edge, g1)

def window(axis, d, a0, a1, z0, z1, parts):
    f = .055
    def b(u0, u1, w0, w1, mat='trim', t=.028):
        box(mat, *((u0, u1, d - t, d + t) if axis == 'x' else (d - t, d + t, u0, u1)), w0, w1, .004 if mat == 'trim' else 0)
    b(a0, a1, z0, z0 + f); b(a0, a1, z1 - f, z1); b(a0, a0 + f, z0, z1); b(a1 - f, a1, z0, z1)
    for i in range(1, parts):
        u = a0 + (a1 - a0) * i / parts
        b(u - f / 2, u + f / 2, z0 + f, z1 - f)
    sheet('glass', axis, d, a0 + f, a1 - f, z0 + f, z1 - f, [], (0, 1, 0) if axis == 'x' else (1, 0, 0))

def door(axis, at, out, a0, a1, z1=2.05, mat='trim', side=1):
    """A closed door with two sunk panels and a lever."""
    s = 1 if out > 0 else -1
    def b(u0, u1, w0, w1, d0, d1, m=mat, bv=.004):
        lo, hi = sorted((at + s * d0, at + s * d1))
        box(m, *((u0, u1, lo, hi) if axis == 'x' else (lo, hi, u0, u1)), w0, w1, bv)
    b(a0, a1, .008, z1, -.05, -.018)
    b(a0 - .1, a1 + .1, -.02, z1 + .1, -.09, -.052, 'black', 0)  # No daylight around the leaf.
    r = .11
    for u0, u1, w0, w1 in ((a0, a0 + r, .008, z1), (a1 - r, a1, .008, z1), (a0 + r, a1 - r, .008, .22), (a0 + r, a1 - r, z1 - r, z1), (a0 + r, a1 - r, .92, 1.06)):
        b(u0, u1, w0, w1, -.02, 0)
    u = a1 - .06 if side > 0 else a0 + .06
    b(u - .02, u + .02, .93, 1.12, 0, .008, 'steel', .003)
    b(u - (.12 if side > 0 else -.0), u + (0 if side > 0 else .12), 1.02, 1.04, .035, .05, 'steel', .004)
    b(u - .008, u + .008, 1.022, 1.038, .005, .045, 'steel', .002)

def curtain(x0, x1, y, z0, z1, seed):
    rnd = random.Random(seed)
    bm = bmesh.new()
    n, rows = 72, 9
    ph = [rnd.random() * 6 for _ in range(3)]
    grid = []
    for j in range(rows):
        k = j / (rows - 1)
        row = []
        for i in range(n):
            u = i / (n - 1)
            amp = .032 + .018 * (1 - k)
            d = amp * math.sin(u * 44 + ph[0] + .5 * math.sin(k * 3 + ph[1])) + .012 * math.sin(u * 17 + ph[2] + k * 2)
            row.append(bm.verts.new((x0 + (x1 - x0) * (u + .015 * (1 - k) * math.sin(u * 9 + ph[1])), y + d, z0 + (z1 - z0) * k)))
        grid.append(row)
    for j in range(rows - 1):
        for i in range(n - 1):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    me = bpy.data.meshes.new('linen')
    bm.to_mesh(me)
    bm.free()
    o = add(me, 'linen', True)
    return o

ITEMS = []  # Scanned furniture: name, x, y, z, turn in degrees, scale, triangles, blocks walking.
# 'name#part' takes only the objects of a set whose name fits, and stands them on the given point.
def item(name, x, y, z=0, turn=0, scale=1, tris=6000, block=False):
    ITEMS.append((name, x, y, z, turn, scale, tris, block, XF.copy()))

def picture(axis, at, out, u, z, w, h, cell):
    """Poster in a thin black frame. The poster is one cell of a 3 by 1 picture."""
    lo, hi = sorted((at, at + out * .022))
    f = .018
    for u0, u1, w0, w1 in ((u - w / 2, u + w / 2, z - h / 2, z - h / 2 + f), (u - w / 2, u + w / 2, z + h / 2 - f, z + h / 2), (u - w / 2, u - w / 2 + f, z - h / 2, z + h / 2), (u + w / 2 - f, u + w / 2, z - h / 2, z + h / 2)):
        box('black', *((u0, u1, lo, hi) if axis == 'x' else (lo, hi, u0, u1)), w0, w1, .002)
    n = (0, out, 0) if axis == 'x' else (out, 0, 0)
    o = sheet('art', axis, at + out * .008, u - w / 2 + f, u + w / 2 - f, z - h / 2 + f, z + h / 2 - f, [], n)
    me = o.data
    uv = me.uv_layers.new(name='UVMap')
    mirrored = (axis == 'x' and out > 0) or (axis == 'y' and out < 0)
    for l in me.loops:
        c = me.vertices[l.vertex_index].co
        a = ((c.x if axis == 'x' else c.y) - (u - w / 2 + f)) / (w - 2 * f)
        b = (c.z - (z - h / 2 + f)) / (h - 2 * f)
        uv.data[l.index].uv = ((cell + (1 - a if mirrored else a)) / 3, b)
    o['uv'] = 1

def books(x0, x1, y, z, axis='x', seed=1, depth=.17, tallest=.26):
    """A row of books on a shelf; colours come from a small palette picture."""
    rnd = random.Random(seed)
    x = x0
    while x < x1 - .05:
        w, h, d = rnd.uniform(.018, .045), rnd.uniform(min(.17, tallest * .7), min(.25, tallest)), rnd.uniform(.12, depth)
        if rnd.random() < .07:
            x += rnd.uniform(.05, .16)
            continue
        o = box('books', x, x + w - .001, y - d / 2, y + d / 2, z, z + h, 0)
        uv = o.data.uv_layers.new(name='UVMap')
        c = (rnd.randrange(8) + .5) / 8
        for l in uv.data:
            l.uv = (c, .5)
        o['uv'] = 1
        x += w

WINDOWS = []   # Openings to the garden of the room that was built last.
SHELF = None   # Where the scanned shelf stands: two columns and its middle.
