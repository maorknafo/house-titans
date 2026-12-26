"""The sample house: rooms, openings and furniture. Metres, z up, y north. Used by build.py inside Blender."""
import math, random
import bpy, bmesh
from mathutils import Matrix, Vector

H = 2.7
ROOMS = {'living': (0, 6.2, 0, 4.8), 'kitchen': (6.32, 10.2, 0, 4.8), 'hall': (0, 10.2, 4.92, 6.5)}
# Openings players walk through: x0, x1, y0, y1.
DOORS = [(.45, 1.65, 4.8, 4.92), (6.2, 6.32, 1.3, 2.9), (8.75, 9.65, 4.8, 4.92)]
# Openings to the garden: side, from, to, bottom, top.
WINDOWS = [('south', 1.1, 4.7, 0, 2.3), ('south', 7.35, 9.15, 1.08, 2.2), ('west', 5.25, 6.15, .95, 2.2)]
# Texture, metres per repeat, tint, roughness scale, metalness.
MATS = {
    'floor': ('laminate_floor_02', 2.4, (1.05, .96, .86), .72, 0), 'tiles': ('floor_tiles_06', 2.4, (1.75, 1.7, 1.6), .7, 0),
    'wall': ('white_stucco', 2.0, (1.12, 1.12, 1.1), 1, 0), 'accent': ('white_stucco', 2.0, (.24, .38, .39), .95, 0),
    'ceiling': ('white_stucco', 2.0, (1.05, 1.05, 1.03), 1, 0), 'trim': (None, 1, (.86, .85, .82), .45, 0),
    'splash': ('long_white_tiles', 1.3, (1, 1, 1), .6, 0), 'oak': ('oak_veneer_01', 1.2, (1.05, 1.08, 1.12), .8, 0),
    'front': (None, 1, (.12, .215, .215), .42, 0), 'top': ('oak_veneer_01', 1.4, (1.05, 1.08, 1.12), .62, 0),
    'sofa': ('poly_wool_herringbone', .55, (1.75, 1.7, 1.6), 1, 0), 'rug': ('curly_teddy_natural', .9, (.86, .84, .80), 1, 0),
    'runner': ('poly_wool_herringbone', .5, (1.25, .85, .62), 1, 0), 'linen': ('rough_linen', .5, None, 1, 0),
    'rust': ('caban', .4, (.62, .55, .6), 1, 0), 'black': (None, 1, (.02, .021, .022), .38, 0), 'screen': (None, 1, (.006, .007, .008), .07, 0),
    'steel': (None, 1, (.62, .63, .64), .27, 1), 'brass': (None, 1, (.72, .52, .27), .3, 1), 'mirror': (None, 1, (.93, .94, .94), .02, 1),
    'fridge': (None, 1, (.45, .46, .47), .33, .8), 'white': (None, 1, (.88, .87, .85), .35, 0), 'books': ('_books', 1, (1, 1, 1), .8, 0),
    'art': ('_art', 1, (1, 1, 1), .7, 0), 'lamp': (None, 1, (1, .9, .76), 1, 0), 'glass': (None, 1, (.8, .9, .9), .03, 0),
}
BLOCKS = []  # Footprints players walk around: x0, x1, y0, y1, height.
room = 'living'

def finish(bm, mat, smooth=False, block=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(mat)
    bm.to_mesh(me)
    bm.free()
    return add(me, mat, smooth, block)

def add(me, mat, smooth=False, block=False):
    me.materials.clear()
    me.materials.append(bpy.data.materials[mat])
    if smooth:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(40))
    o = bpy.data.objects.new(mat, me)
    o['room'] = room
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

def cushion(mat, x0, x1, y0, y1, z0, z1, puff=.03, tilt=0, soft=.045, turn=0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)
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
    n, rows = 90, 20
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
def item(name, x, y, z=0, turn=0, scale=1, tris=6000, block=False):
    ITEMS.append((name, x, y, z, turn, scale, tris, block, room))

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

def books(x0, x1, y, z, axis='x', seed=1, depth=.17):
    """A row of books on a shelf; colours come from a small palette picture."""
    rnd = random.Random(seed)
    x = x0
    while x < x1 - .05:
        w, h, d = rnd.uniform(.018, .045), rnd.uniform(.17, .25), rnd.uniform(.12, depth)
        if rnd.random() < .07:
            x += rnd.uniform(.05, .16)
            continue
        o = box('books', x, x + w - .001, y - d / 2, y + d / 2, z, z + h, .002)
        uv = o.data.uv_layers.new(name='UVMap')
        c = (rnd.randrange(8) + .5) / 8
        for l in uv.data:
            l.uv = (c, .5)
        o['uv'] = 1
        x += w

def build():
    global room
    # ---------- Living room
    room = 'living'
    x0, x1, y0, y1 = ROOMS['living']
    win, way, arch = (1.1, 4.7, 0, 2.3), (.45, 1.65, 0, 2.15), (1.3, 2.9, 0, 2.25)
    sheet('wall', 'x', y0, x0, x1, 0, H, [win], (0, 1, 0))
    sheet('wall', 'x', y1, x0, x1, 0, H, [way], (0, -1, 0))
    sheet('accent', 'y', x0, y0, y1, 0, H, [], (1, 0, 0))
    sheet('wall', 'y', x1, y0, y1, 0, H, [arch], (-1, 0, 0))
    skirting('x', y0, .014, x0, x1, [(1.1, 4.7)]); skirting('x', y1, -.014, x0, x1, [(.375, 1.725)])
    skirting('y', x0, .014, y0, y1, []); skirting('y', x1, -.014, y0, y1, [(1.225, 2.975)])
    reveal('x', *win, -.25, 0); window('x', -.14, 1.1, 4.7, .0, 2.3, 3)
    reveal('x', *way, 4.8, 4.92); casing('x', 4.8, -.016, .45, 1.65, 2.15)
    reveal('y', *arch, 6.2, 6.32); casing('y', 6.2, -.016, 1.3, 2.9, 2.25)
    tube('black', (.62, .13, 2.48), (5.18, .13, 2.48), .012); curtain(.68, 1.3, .13, .015, 2.47, 1); curtain(4.5, 5.12, .13, .015, 2.47, 2)
    box('rug', .95, 3.25, 1.15, 4.0, .001, .022, .008, seg=2)
    # Sofa with its back to the kitchen: the main cover of the house.
    a, b, c, d = 3.05, 4.0, 1.42, 3.72
    box('sofa', a + .04, b, c, d, .12, .32, .03, seg=3)
    for y in (c + .1, d - .1):
        for x in (a + .14, b - .1):
            box('oak', x - .022, x + .022, y - .022, y + .022, 0, .13, .003)
    cushion('sofa', a + .02, b - .12, c, c + .2, .14, .62, .012); cushion('sofa', a + .02, b - .12, d - .2, d, .14, .62, .012)
    cushion('sofa', b - .2, b, c, d, .14, .78, .012)
    m = (c + d) / 2
    for y in (c + .2, m):
        w = m - c - .2
        cushion('sofa', a, b - .18, y + .003, y + w - .003, .31, .47, .022)
        cushion('sofa', b - .37, b - .17, y + .01, y + w - .01, .45, .87, .035, .16)
    cushion('rust', 3.42, 3.56, 1.72, 2.12, .47, .87, .045, .32, .03, .25); cushion('linen', 3.46, 3.60, 3.02, 3.42, .47, .85, .045, .3, .03, -.2)
    BLOCKS.append([a, b, c, d, .87])
    item('coffee_table_round_01', 2.05, 2.55, .02, 20, .78, 4000, True)
    item('modern_wooden_cabinet', .3, 2.55, 0, 90, .92, 12000, True)
    # Television
    box('black', .055, .09, 1.86, 3.24, .78, 1.57, .004); box('screen', .0895, .0915, 1.87, 3.23, .795, 1.56, 0); box('black', .02, .06, 2.3, 2.8, 1.0, 1.35, .002)
    item('ceramic_vase_01', .3, 1.62, .625, 0, .95, 1800); item('potted_plant_04', .3, 3.45, .625, 40, 1, 4000)
    item('modern_arm_chair_01', 1.2, .92, 0, 152, .95, 8900, True)
    item('potted_plant_01', .5, .62, 0, 0, 1.12, 9000, True); item('potted_plant_02', 5.72, .55, 0, 80, 1.15, 9000, True)
    item('steel_frame_shelves_03', 4.0, 4.42, 0, 180, .95, 8396, True)
    item('side_table_01', 3.52, .98, 0, 0, .85, 2756, True)
    item('ceramic_vase_04', 3.45, .98, .468, 0, .9, 1700)
    item('jug_01', 2.13, 2.62, .405, 30, .9, 2500); item('wooden_bowl_02', 1.9, 2.35, .405, 0, 1.5, 2500)
    picture('y', 6.2, -1, 3.55, 1.55, .5, .7, 0); picture('y', 6.2, -1, 4.2, 1.55, .5, .7, 1)
    picture('y', 6.2, -1, .72, 1.5, .62, .86, 2)
    item('modern_ceiling_lamp_01', 2.1, 2.55, 1.53, 0, 1, 5600)
    # ---------- Kitchen
    room = 'kitchen'
    x0, x1, y0, y1 = ROOMS['kitchen']
    win, exit_ = (7.35, 9.15, 1.08, 2.2), (8.75, 9.65, 0, 2.05)
    sheet('wall', 'x', y0, x0, x1, 0, H, [win], (0, 1, 0)); sheet('wall', 'x', y1, x0, x1, 0, H, [exit_], (0, -1, 0))
    sheet('wall', 'y', x0, y0, y1, 0, H, [arch], (1, 0, 0)); sheet('wall', 'y', x1, y0, y1, 0, H, [], (-1, 0, 0))
    skirting('x', y0, .014, x0, 6.9, []); skirting('x', y1, -.014, x0, x1, [(8.675, 9.725)]); skirting('y', x0, .014, y0, y1, [(1.225, 2.975)]); skirting('y', x1, -.014, 3.75, y1, [])
    casing('y', 6.32, .016, 1.3, 2.9, 2.25); reveal('x', *exit_, 4.8, 4.92); casing('x', 4.8, -.016, 8.75, 9.65, 2.05)
    reveal('x', *win, -.25, 0, True); window('x', -.14, 7.35, 9.15, 1.08, 2.2, 2)
    # Counters: under the window and along the outer wall.
    def fronts(axis, at, out, u0, widths, z0=.12, z1=.86, drawer=()):
        u = u0
        for i, w in enumerate(widths):
            zs = [(z0, z1)] if i not in drawer else [(z0, .4), (.4, .64), (.64, z1)]
            for w0, w1 in zs:
                lo, hi = sorted((at, at + out * .02))
                box('front', *((u + .002, u + w - .002, lo, hi) if axis == 'x' else (lo, hi, u + .002, u + w - .002)), w0 + .002, w1 - .002, .002)
                hz = w1 - .045
                lo, hi = sorted((at + out * .02, at + out * .045))
                g0, g1 = u + w / 2 - .07, u + w / 2 + .07
                box('brass', *((g0, g1, lo, hi) if axis == 'x' else (lo, hi, g0, g1)), hz - .005, hz + .005, .002)
            u += w
    box('front', 6.92, 9.62, .0, .56, .1, .86, 0); box('black', 6.95, 9.6, .0, .5, 0, .1, 0); fronts('x', .56, 1, 6.92, [.6, .8, .6, .7], drawer=(0,))
    box('front', 9.64, 10.2, .0, 3.0, .1, .86, 0); box('black', 9.7, 10.2, .0, 3.0, 0, .1, 0); fronts('y', 9.64, -1, .6, [.65], drawer=(0,)); fronts('y', 9.64, -1, 1.87, [.55, .58], drawer=(1,))
    box('top', 6.9, 10.2, 0, .62, .86, .9, .004); box('top', 9.58, 10.2, .62, 3.02, .86, .9, .004)
    sheet('splash', 'x', .004, 6.9, 10.2, .9, 1.45, [(7.3, 9.2, 1.05, 1.45)], (0, 1, 0)); sheet('splash', 'y', 10.196, 0, 3.02, .9, 1.45, [], (-1, 0, 0))
    # Oven, hob and hood
    box('black', 9.615, 9.645, 1.262, 1.858, .13, .85, .003); box('screen', 9.612, 9.616, 1.32, 1.8, .28, .66, 0); box('steel', 9.57, 9.585, 1.32, 1.8, .72, .735, .004)
    for y in (1.36, 1.76): box('steel', 9.57, 9.617, y - .006, y + .006, .722, .733, .002)
    box('screen', 9.68, 10.1, 1.28, 1.84, .9, .906, .002); box('steel', 9.75, 10.2, 1.27, 1.85, 1.62, 1.68, .004); box('steel', 9.95, 10.2, 1.42, 1.7, 1.68, H, .003)
    # Sink and tap
    box('steel', 7.95, 8.55, .1, .5, .899, .904, .002); box('black', 7.98, 8.52, .13, .47, .9035, .905, 0)
    tube('steel', (8.25, .075, .9), (8.25, .075, 1.2), .012); tube('steel', (8.25, .069, 1.195), (8.25, .27, 1.195), .011); tube('steel', (8.25, .262, 1.2), (8.25, .262, 1.13), .011)
    # Upper cupboards
    for u0, ws in ((0.02, [.6, .6]), (1.88, [.55, .56])):
        w = sum(ws)
        box('front', 9.87, 10.2, u0, u0 + w, 1.45, 2.25, 0); fronts('y', 9.87, -1, u0, ws, 1.45, 2.25); box('lamp', 9.95, 9.98, u0 + .1, u0 + w - .1, 1.444, 1.45, 0)
    box('fridge', 9.55, 10.2, 3.06, 3.74, .03, 1.2, .012, seg=2); box('fridge', 9.55, 10.2, 3.06, 3.74, 1.206, 1.95, .012, seg=2)
    for z0, z1 in ((.75, 1.14), (1.26, 1.6)): box('steel', 9.505, 9.525, 3.12, 3.14, z0, z1, .004); box('steel', 9.52, 9.552, 3.122, 3.138, z0 + .03, z0 + .05, 0); box('steel', 9.52, 9.552, 3.122, 3.138, z1 - .05, z1 - .03, 0)
    BLOCKS.extend([[6.9, 10.2, 0, .62, .9], [9.58, 10.2, 0, 3.03, .9], [9.5, 10.2, 3.03, 3.76, 1.95]])
    # Table for four
    box('oak', 6.72, 8.12, 3.55, 4.35, .715, .75, .006, seg=2)
    for x in (6.82, 8.02):
        for y in (3.64, 4.26): box('oak', x - .03, x + .03, y - .03, y + .03, 0, .715, .004)
    box('oak', 6.84, 8.0, 3.63, 3.65, .64, .715, .002); box('oak', 6.84, 8.0, 4.25, 4.27, .64, .715, .002)
    BLOCKS.append([6.72, 8.12, 3.55, 4.35, .75])
    for x, y, t in ((7.08, 3.42, 180), (7.76, 3.36, 172), (7.08, 4.42, 0), (7.76, 4.42, 0)): item('dining_chair_02', x, y, 0, t, .95, 5500, True)
    item('wooden_bowl_01', 7.35, 3.95, .75, 0, 1.1, 5000)
    for x, y, t in ((7.31, 3.93, 0), (7.4, 3.99, 60), (7.37, 3.88, 130)): item('lemon', x, y, .825, t, .95, 700)
    item('ceramic_vase_02', 7.8, 4.05, .75, 0, .8, 1600)
    item('modern_ceiling_lamp_01', 7.42, 3.95, 1.53, 0, 1, 5600)
    item('vintage_electric_kettle', 9.9, .95, .9, 60, .8, 6000); item('wooden_cutting_board', 9.95, 2.2, .9, 80, .95, 2000); item('croissant', 9.93, 2.2, .935, 30, 1, 1900)
    item('potted_plant_04', 7.12, .3, .9, 0, 1, 4000); item('ceramic_vase_04', 9.9, 2.72, .9, 0, .8, 1500); item('jug_01', 8.85, .28, .9, 200, 1, 2500)
    item('wall_clock', 6.34, .62, 1.75, 90, 1, 3600)
    picture('x', 4.8, -1, 7.42, 1.6, .5, .7, 1)
    # ---------- Hall
    room = 'hall'
    x0, x1, y0, y1 = ROOMS['hall']
    win, d1, d2, front = (5.25, 6.15, .95, 2.2), (2.3, 3.15, 0, 2.05), (6.55, 7.4, 0, 2.05), (5.25, 6.2, 0, 2.1)
    sheet('wall', 'x', y0, x0, x1, 0, H, [way, exit_], (0, 1, 0)); sheet('wall', 'x', y1, x0, x1, 0, H, [d1, d2], (0, -1, 0))
    sheet('wall', 'y', x0, y0, y1, 0, H, [win], (1, 0, 0)); sheet('accent', 'y', x1, y0, y1, 0, H, [front], (-1, 0, 0))
    skirting('x', y0, .014, x0, x1, [(.375, 1.725), (8.675, 9.725)]); skirting('x', y1, -.014, x0, x1, [(2.225, 3.225), (6.475, 7.475)]); skirting('y', x0, .014, y0, y1, []); skirting('y', x1, -.014, y0, y1, [(5.175, 6.275)])
    casing('x', 4.92, .016, .45, 1.65, 2.15); casing('x', 4.92, .016, 8.75, 9.65, 2.05)
    casing('x', 6.5, -.016, 2.3, 3.15, 2.05); door('x', 6.5, -1, 2.3, 3.15); casing('x', 6.5, -.016, 6.55, 7.4, 2.05); door('x', 6.5, -1, 6.55, 7.4, side=-1)
    casing('y', 10.2, -.016, 5.25, 6.2, 2.1); door('y', 10.2, -1, 5.25, 6.2, 2.1, 'oak')
    reveal('y', *win, -.25, 0, True); window('y', -.14, 5.25, 6.15, .95, 2.2, 1)
    box('runner', 3.0, 8.0, 5.25, 6.0, .001, .012, .004)
    box('oak', 4.2, 5.5, 6.2, 6.5, .76, .8, .004); box('oak', 4.2, 5.5, 6.22, 6.5, .62, .76, .003)
    for x in (4.23, 5.47): box('black', x - .012, x + .012, 6.23, 6.254, 0, .62, .002); box('black', x - .012, x + .012, 6.46, 6.484, 0, .62, .002)
    BLOCKS.append([4.2, 5.5, 6.2, 6.5, .8])
    tube('brass', (4.85, 6.5, 1.55), (4.85, 6.472, 1.55), .39, n=48); tube('mirror', (4.85, 6.48, 1.55), (4.85, 6.468, 1.55), .372, n=48)
    item('ceramic_vase_03', 4.42, 6.35, .8, 0, 1, 1500); item('wooden_bowl_02', 5.2, 6.35, .8, 0, 1.3, 2500)
    box('oak', 8.25, 9.45, 6.14, 6.48, .4, .44, .005, seg=2)
    for x in (8.33, 9.37): box('oak', x - .02, x + .02, 6.16, 6.46, 0, .4, .003)
    BLOCKS.append([8.25, 9.45, 6.14, 6.5, .44])
    item('rubber_boots', 8.86, 6.31, 0, 0, .8, 9000); item('wicker_basket_01', 9.1, 6.31, .44, 0, .9, 6000)
    box('oak', 8.3, 9.4, 6.478, 6.5, 1.62, 1.74, .003)
    for i in range(5): tube('black', (8.45 + i * .2, 6.48, 1.66), (8.45 + i * .2, 6.41, 1.69), .008, .011)
    for i, u in enumerate((3.4, 4.05, 4.7)): picture('x', 4.92, 1, u, 1.55, .5, .7, (i + 2) % 3)
    for x in (2.6, 6.9): tube('white', (x, 5.71, H), (x, 5.71, H - .07), .16, n=32); tube('lamp', (x, 5.71, H - .069), (x, 5.71, H - .08), .145, n=32)
    # ---------- Floors and ceilings, running under the doorways
    for r, m in (('living', 'floor'), ('hall', 'floor'), ('kitchen', 'tiles')):
        room = r
        x0, x1, y0, y1 = ROOMS[r]
        for z, mat in ((0, m), (H, 'ceiling')):
            out = .3 if z == 0 and r == 'living' else 0  # Under the balcony door.
            bm = bmesh.new()
            bm.faces.new([bm.verts.new(c) for c in ((x0, y0 - out, z), (x1, y0 - out, z), (x1, y1, z), (x0, y1, z))][::1 if z == 0 else -1])
            me = bpy.data.meshes.new(mat); bm.to_mesh(me); bm.free(); add(me, mat)
    room = 'hall'
    box('oak', .45, 1.65, 4.79, 4.93, -.02, .004, .002); box('oak', 8.75, 9.65, 4.79, 4.93, -.02, .004, .002)
    room = 'kitchen'
    box('oak', 6.19, 6.33, 1.3, 2.9, -.02, .004, .002)
