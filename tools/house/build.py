"""Builds one room, previews it or bakes its light. Usage: python build.py <work folder> <room> look|check|bake|pano ... (see README, "The house")"""
import json, math, os, re, sys, time
W, ROOM, STAGE = os.path.abspath(sys.argv[1]), sys.argv[2], sys.argv[3]
OUT = f'{W}/rooms/{ROOM}'; os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, W + '/v/site')
import bpy, bmesh, numpy as np
from mathutils import Matrix, Vector
import art, parts, rooms

for o in list(bpy.data.objects): bpy.data.objects.remove(o)
scene = bpy.context.scene
if not os.path.exists(W + '/art.png'): art.make(W)
if not os.path.exists(W + '/arcade.png'): art.arcade(W)

def image(path, data=False):
    i = bpy.data.images.load(path, check_existing=True)
    if data: i.colorspace_settings.name = 'Non-Color'
    return i

def material(name, tex, size, tint, rough, metal):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n['Principled BSDF']
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if name == 'glass':
        for x in list(n): n.remove(x)
        t = n.new('ShaderNodeBsdfTransparent'); o = n.new('ShaderNodeOutputMaterial'); l.new(t.outputs[0], o.inputs[0])
        return
    if tex is None:
        b.inputs['Base Color'].default_value = (*tint, 1)
    else:
        uv = n.new('ShaderNodeUVMap'); uv.uv_map = 'UVMap'
        own = tex.startswith('_')
        c = n.new('ShaderNodeTexImage'); c.image = image(f'{W}/{tex[1:]}.png' if own else f'{W}/x/{tex}/Diffuse.jpg'); l.new(uv.outputs[0], c.inputs[0])
        grey = tint is None
        mix = n.new('ShaderNodeVectorMath'); mix.operation = 'MULTIPLY'; mix.inputs[1].default_value = (.86, .83, .78) if grey else tint
        if grey:
            bw = n.new('ShaderNodeRGBToBW'); l.new(c.outputs[0], bw.inputs[0]); up = n.new('ShaderNodeMath'); up.operation = 'MULTIPLY'; up.inputs[1].default_value = 1.9; up.use_clamp = True
            l.new(bw.outputs[0], up.inputs[0]); l.new(up.outputs[0], mix.inputs[0])
        else: l.new(c.outputs[0], mix.inputs[0])
        l.new(mix.outputs[0], b.inputs['Base Color'])
        if not own:
            r = n.new('ShaderNodeTexImage'); r.image = image(f'{W}/x/{tex}/Rough.jpg', True); l.new(uv.outputs[0], r.inputs[0])
            k = n.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = rough; l.new(r.outputs[0], k.inputs[0]); l.new(k.outputs[0], b.inputs['Roughness'])
            g = n.new('ShaderNodeTexImage'); g.image = image(f'{W}/x/{tex}/nor_gl.jpg', True); l.new(uv.outputs[0], g.inputs[0])
            q = n.new('ShaderNodeNormalMap'); q.uv_map = 'UVMap'; q.inputs['Strength'].default_value = .8; l.new(g.outputs[0], q.inputs['Color']); l.new(q.outputs[0], b.inputs['Normal'])
    if name == 'lamp':
        b.inputs['Emission Color'].default_value = (1, .78, .52, 1); b.inputs['Emission Strength'].default_value = 9; m.cycles.emission_sampling = 'NONE'
    if name.startswith('neon') or name == 'arcade':
        # Shines by itself; the points of light next to it light the room.
        b.inputs['Emission Color'].default_value = (*tint, 1); m.cycles.emission_sampling = 'NONE'
        if tex: l.new(mix.outputs[0], b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = 1; b.inputs['Base Color'].default_value = (.02, .02, .02, 1)
        for q in list(b.inputs['Base Color'].links): l.remove(q)
    if name == 'linen':
        # Sun glows through the curtains.
        t = n.new('ShaderNodeBsdfTranslucent'); t.inputs[0].default_value = (.85, .8, .72, 1)
        s = n.new('ShaderNodeMixShader'); s.inputs[0].default_value = .45; o = n['Material Output']
        l.new(b.outputs[0], s.inputs[1]); l.new(t.outputs[0], s.inputs[2]); l.new(s.outputs[0], o.inputs[0])

for k, v in parts.MATS.items(): material(k, *v)
rooms.ROOMS[ROOM]()
HALL = ROOM.startswith('hall')
LX, LY = (rooms.LONG, rooms.WIDE) if HALL else (rooms.W, rooms.D)

def unwrap_own():
  # ---------- Texture coordinates in metres for everything built here
  GRAIN = {'oak', 'top', 'walnut'}
  for o in scene.collection.objects:
      if o.type != 'MESH' or not o.get('own') or o.get('uv'): continue
      me = o.data; name = me.materials[0].name; size = parts.MATS[name][1]
      uv = me.uv_layers.new(name='UVMap').data
      d = o.dimensions; long = max(range(3), key=lambda i: d[i])
      off = (hash(o.name) % 97) / 97 if name in GRAIN else 0
      for p in me.polygons:
          a = max(range(3), key=lambda i: abs(p.normal[i]))
          u, v = [(1, 2), (0, 2), (0, 1)][a]
          # Wood grain runs along the longest side.
          if name in GRAIN and u == long: u, v = v, u
          if name in ('floor', 'parquet'): u, v = (0, 1) if a == 2 else (u, v)
          for li in p.loop_indices:
              c = me.vertices[me.loops[li].vertex_index].co
              uv[li].uv = (c[u] / size + off, c[v] / size + off)

# ---------- Scanned furniture
SCAN = {}
for name, x, y, z, turn, scale, tris, block, xf in parts.ITEMS:
    before = set(bpy.data.objects); name, _, only = name.partition('#')
    bpy.ops.import_scene.gltf(filepath=f'{W}/a/{name}/{name}.gltf')
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    m = xf @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, 'Z') @ Matrix.Scale(scale, 4)
    meshes = [o for o in new if o.type == 'MESH' and re.search(only, re.sub(r'\.\d+$', '', o.name))]
    if only:
        c = [o.matrix_world @ Vector(b) for o in meshes for b in o.bound_box]; lo, hi = ([f(v[i] for v in c) for i in range(3)] for f in (min, max))
        m = m @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))
    total = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
    for o in meshes:
        w = m @ o.matrix_world
        o.parent = None; o.matrix_world = w; o['scan'] = name
        if total > tris * 1.1:
            d = o.modifiers.new('d', 'DECIMATE'); d.ratio = tris / total
        for s in o.material_slots:
            SCAN[s.material.name] = [name, s.material.name.split('.')[0]]
    for o in new:
        if o not in meshes: bpy.data.objects.remove(o)
    bpy.context.view_layer.update()
    if block:
        c = [o.matrix_world @ Vector(b) for o in meshes for b in o.bound_box]
        parts.BLOCKS.append([min(v.x for v in c), max(v.x for v in c), min(v.y for v in c), max(v.y for v in c), max(v.z for v in c)])
# Books and vases on every shelf, at the heights the scan really has.
if parts.SHELF:
    dg = bpy.context.evaluated_depsgraph_get(); *cols, mid = parts.SHELF
    def tops(x, y):
        zs = []; z = 2.6
        for _ in range(40):
            ok, at, normal, _, o, _ = scene.ray_cast(dg, (x, y, z), (0, 0, -1), distance=z)
            if not ok: break
            if normal.z > .9 and o.get('scan'): zs.append(at.z)
            z = at.z - .002
        return zs
    for side, (a, b) in enumerate(cols):
        for i, z in enumerate(sorted(set(round(q, 3) for q in tops((a + b) / 2, mid)))):
            if z < .5 or z > 1.95: continue
            k = (i + side) % 3
            if k != 2: parts.books(a + (0 if k else .3), b - (.35 if k else .05), mid, z + .001, seed=i * 7 + side)
bpy.context.view_layer.update()
unwrap_own()
# ---------- Light: sky, sun and lamps are kept apart, so the game can mix the hours of the day.
def slab(mat, *c):
    o = parts.box(mat, *c, 0); del o['own']; o['slab'] = 1
be = bpy.data.materials.new('beyond'); be.use_nodes = True; BEYOND = be.node_tree.nodes['Principled BSDF']  # What shines in from the next room.
BEYOND.inputs['Base Color'].default_value = (.5, .45, .38, 1); BEYOND.inputs['Emission Color'].default_value = (1, .85, .68, 1); be.cycles.emission_sampling = 'NONE'
h = rooms.HALF + .012
for c in ((-.4, LX + .4, LY + h, LY + .4), (LX + h, LX + .4, -.4, LY + .4)): slab('beyond', *c, -.2, 2.95)
if HALL: slab('beyond', -.4, LX + .4, -.4, -h, -.2, 2.95)
else: slab('beyond', -.4, -h, -.02, LY + .4, -.2, 2.95)
slab('black', -.4, LX + .4, -.02, LY + .4, -.4, -.06); slab('black', -.4, LX + .4, -.3, LY + .4, 2.72, 2.95)
w = bpy.data.worlds.new('sky'); scene.world = w; w.use_nodes = True
n, l = w.node_tree.nodes, w.node_tree.links
e = n.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(W + '/sky.hdr'); t = n.new('ShaderNodeTexCoord'); mp = n.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value[2] = math.radians(60)
tint = n.new('ShaderNodeVectorMath'); tint.operation = 'MULTIPLY'
l.new(t.outputs['Generated'], mp.inputs[0]); l.new(mp.outputs[0], e.inputs[0]); 
cap = n.new('ShaderNodeVectorMath'); cap.operation = 'MINIMUM'; cap.inputs[1].default_value = (9, 9, 9)  # The sun in the picture; the house has its own.
l.new(e.outputs[0], cap.inputs[0]); l.new(cap.outputs[0], tint.inputs[0]); l.new(tint.outputs[0], n['Background'].inputs[0])
sun = bpy.data.lights.new('sun', 'SUN'); sun.angle = math.radians(1.1)
so = bpy.data.objects.new('sun', sun); so.rotation_euler = Vector((.42, 1, -.78)).to_track_quat('-Z', 'Y').to_euler(); scene.collection.objects.link(so)
lamps = []
for x, y, z, power, size, color in parts.LAMPS:
    q = bpy.data.lights.new('p', 'POINT'); q.color = (1, .78, .52); q.shadow_soft_size = size; o = bpy.data.objects.new('p', q); o.location = (x, y, z); o.visible_camera = o.visible_glossy = False; scene.collection.objects.link(o); lamps.append((q, power, color))
for a0, a1, z0, z1 in parts.WINDOWS:
    a = bpy.data.lights.new('portal', 'AREA'); a.shape = 'RECTANGLE'; a.size, a.size_y = a1 - a0, z1 - z0; a.cycles.is_portal = True
    o = bpy.data.objects.new('portal', a); m = (a0 + a1) / 2, (z0 + z1) / 2
    o.location, o.rotation_euler = ((-.3, m[0], m[1]), (math.pi / 2, 0, -math.pi / 2)) if HALL else ((m[0], -.3, m[1]), (math.pi / 2, 0, 0)); scene.collection.objects.link(o)
def lights(sky=(0, 0, 0), sun_=(0, 0, 0), lamp=(0, 0, 0)):
    n['Background'].inputs[1].default_value = 5.5 if any(sky) else 0; tint.inputs[1].default_value = sky
    k = max(sun_); sun.energy = 13 * k; sun.color = [c * v / (k or 1) for c, v in zip((1, .86, .68), sun_)]
    k = max(lamp)
    for q, power, color in lamps: q.energy = power * k; q.color = [c * v / (k or 1) for c, v in zip(color, lamp)]
    for m in bpy.data.materials:
        if m.name.startswith('neon') or m.name == 'arcade': m.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = float(k > 0)
    bpy.data.materials['lamp'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 9 * k
    BEYOND.inputs['Emission Strength'].default_value = .10 * max(sky) + .06 * max(sun_) + .14 * k
LAYERS = {'sky': dict(sky=(1, 1, 1)), 'sun': dict(sun_=(1, 1, 1)), 'lamps': dict(lamp=(1, 1, 1))}
def hour(name): t = rooms.TIMES[name]; lights(t['sky'], t['sun'], t['lamps']); scene.view_settings.exposure = math.log2(t['exposure'])
scene.render.engine = 'CYCLES'; scene.cycles.use_denoising = True; scene.cycles.sample_clamp_indirect = 6; scene.cycles.max_bounces = 8; scene.cycles.diffuse_bounces = 6; scene.cycles.caustics_reflective = scene.cycles.caustics_refractive = False
scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'

def camera(kind='PERSP'):
    c = bpy.data.cameras.new('c'); c.type = kind; c.clip_start = .02; o = bpy.data.objects.new('c', c); scene.collection.objects.link(o); scene.camera = o; return c, o
def look(time_, samples):
    '''A plan from above and two views from the doors.'''
    hour(time_); scene.cycles.samples = samples
    c, o = camera('ORTHO'); c.ortho_scale = max(LX, LY) + .1; c.clip_start = 2.45; o.location = (LX / 2, LY / 2, 5); scene.render.resolution_x, scene.render.resolution_y = (800, 800) if not HALL else (1200, 220); scene.render.filepath = f'{OUT}/top.png'; bpy.ops.render.render(write_still=True)
    c, o = camera(); c.lens_unit = 'FOV'; c.angle = math.radians(88); scene.render.resolution_x, scene.render.resolution_y = 576, 352
    for i, (a, b) in enumerate((((.3, .9, 1.6), (9, .8, 1.2)), ((9.8, .4, 1.6), (4, 1.3, 1.2))) if HALL else (((1.05, 4.6, 1.6), (3.1, 1.2, .95)), ((4.8, 2.3, 1.6), (1.0, 2.2, 1.0)), ((.5, .5, 1.6), (4, 4, 1.0)))):
        o.location = a; o.rotation_euler = (Vector(b) - Vector(a)).to_track_quat('-Z', 'Y').to_euler(); scene.render.filepath = f'{OUT}/v{i}.png'; bpy.ops.render.render(write_still=True)
def compare(time_, views):
    '''The same views as the game's test pictures: x, z, yaw, pitch inside the room.'''
    hour(time_); c, o = camera(); c.lens_unit = 'FOV'; c.sensor_fit = 'VERTICAL'; c.angle_y = math.radians(62)
    scene.cycles.samples = 40; scene.render.resolution_x, scene.render.resolution_y = 844, 390
    for i, (x, z, yaw, pitch) in enumerate(views): o.location = (x, -z, 1.62); o.rotation_euler = (math.pi / 2 + pitch, 0, yaw); scene.render.filepath = f'{OUT}/r{i}.png'; bpy.ops.render.render(write_still=True)

def check():
    '''Can players walk between all doors, and is there room to move?'''
    r, s = .27, .05; a, b, _ = rooms.WAY; c, d, _ = rooms.SIDE
    free = lambda x, y: r < x < LX - r and r < y < LY - r and not any(q[0] - r < x < q[1] + r and q[2] - r < y < q[3] + r for q in parts.BLOCKS)
    ends = [((a + b) / 2, LY - r - s), (LX - r - s, (c + d) / 2)] if not HALL else [(u, v) for u in ((a + b) / 2, LX - (a + b) / 2) for v in (r + s, LY - r - s)]
    start = round(ends[0][0] / s), round(ends[0][1] / s); seen, todo = set(), [start]
    while todo:
        i, j = todo.pop()
        if (i, j) in seen or not free(i * s, j * s): continue
        seen.add((i, j)); todo += [(i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)]
    ok = all((round(x / s), round(y / s)) in seen for x, y in ends)
    dg = bpy.context.evaluated_depsgraph_get(); tris = sum(sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).data.polygons) for o in scene.objects if o.type == 'MESH')
    print('CHECK', ROOM, 'ok' if ok else 'BLOCKED', 'free', round(len(seen) * s * s, 1), 'm2 of', round(LX * LY, 1), 'triangles', tris, 'scans', len(parts.ITEMS))

def pixels(img):
    a = np.empty(len(img.pixels), 'f4'); img.pixels.foreach_get(a); return a.reshape(img.size[1], img.size[0], 4)
def denoise(img, out):
    '''Runs the picture through Blender's own denoiser and saves it as EXR.'''
    s2 = bpy.data.scenes.new('dn'); tree = bpy.data.node_groups.new('dn', 'CompositorNodeTree'); s2.compositing_node_group = tree
    tree.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    a = tree.nodes.new('CompositorNodeImage'); a.image = img; d = tree.nodes.new('CompositorNodeDenoise'); o = tree.nodes.new('NodeGroupOutput')
    tree.links.new(a.outputs['Image'], d.inputs['Image']); tree.links.new(d.outputs[0], o.inputs[0])
    s2.camera = bpy.data.objects.new('x', bpy.data.cameras.new('x')); s2.collection.objects.link(s2.camera)
    s2.render.compositor_device = 'CPU'; s2.render.engine = 'CYCLES'; s2.cycles.samples = 1
    s2.render.resolution_x, s2.render.resolution_y = img.size; s2.render.resolution_percentage = 100
    s2.render.image_settings.file_format = 'OPEN_EXR'; s2.render.image_settings.color_depth = '32'; s2.render.filepath = out
    bpy.ops.render.render(write_still=True, scene=s2.name); bpy.data.scenes.remove(s2)
def refine(o, longest):
    '''Adds points along long edges, so light stored per point has enough of them.'''
    bm = bmesh.new(); bm.from_mesh(o.data); size = o.matrix_world.to_3x3()
    for _ in range(7):
        e = [e for e in bm.edges if (size @ (e.verts[0].co - e.verts[1].co)).length > longest]
        if not e: break
        bmesh.ops.subdivide_edges(bm, edges=e, cuts=1, use_grid_fill=True)
    bm.to_mesh(o.data); bm.free()
def broad(me):
    '''Large flat things keep their light in a picture; narrow and curved things keep it per point.'''
    p = max(me.polygons, key=lambda p: p.area); v = [me.vertices[i].co for i in p.vertices]
    return p.area / max((v[i] - v[i - 1]).length for i in range(len(v))) > .16

def bake(size, k):
    '''k scales the number of samples.'''
    vl = bpy.context.view_layer; t0 = time.time()
    for m in bpy.data.materials:
        if m.node_tree and (b := m.node_tree.nodes.get('Principled BSDF')):
            for name in ('Metallic', 'Normal'):
                for q in list(b.inputs[name].links): m.node_tree.links.remove(q)
            b.inputs['Metallic'].default_value = 0
    own = [o for o in scene.objects if o.get('own') and o.data.materials[0].name != 'glass']
    scan = [o for o in scene.objects if o.get('scan')]
    dg = bpy.context.evaluated_depsgraph_get()
    for o in scan:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me
        refine(o, .36)
        for u in list(o.data.uv_layers)[1:]: o.data.uv_layers.remove(u)
        if o.data.uv_layers: o.data.uv_layers[0].name = 'UVMap'
    fine = [o for o in own if not broad(o.data)]; own = [o for o in own if broad(o.data)]
    for o in fine: refine(o, .3)
    def join(group, name):
        bpy.ops.object.select_all(action='DESELECT')
        for o in group: o.select_set(True)
        vl.objects.active = group[0]; bpy.ops.object.join(); vl.objects.active.name = name; return vl.objects.active
    # Scans carry their own surface directions; mixing them with parts that do not spoils the light of both.
    shell = join(own, 'shell'); things = join(scan, 'things'); bits = join(fine, 'bits')
    print(ROOM, 'OWN', len(shell.data.polygons), 'THINGS', len(things.data.polygons), 'BITS', len(bits.data.polygons), flush=True)
    scene.render.bake.use_pass_direct = scene.render.bake.use_pass_indirect = True; scene.render.bake.use_pass_color = False; scene.cycles.use_adaptive_sampling = False; scene.render.bake.margin = 5
    bpy.ops.object.select_all(action='DESELECT'); shell.select_set(True); vl.objects.active = shell
    lm = shell.data.uv_layers.new(name='LM'); shell.data.uv_layers.active = lm
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.004, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    nodes = []
    for m in shell.data.materials: q = m.node_tree.nodes.new('ShaderNodeTexImage'); nodes.append((m, q))
    for layer, (map_, points) in {'sky': (72, 340), 'sun': (40, 160), 'lamps': (56, 220)}.items():
        lights(**LAYERS[layer]); t = time.time()
        scene.cycles.samples = max(4, round(points * k))
        for o in (things, bits):
            o.data.color_attributes.active_color = o.data.color_attributes.new(layer, 'FLOAT_COLOR', 'CORNER')
            bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); vl.objects.active = o
            bpy.ops.object.bake(type='DIFFUSE', target='VERTEX_COLORS')
        t1 = time.time(); bpy.ops.object.select_all(action='DESELECT'); shell.select_set(True); vl.objects.active = shell
        img = bpy.data.images.new(layer, size, size, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'
        for m, q in nodes: q.image = img; m.node_tree.nodes.active = q
        scene.cycles.samples = max(4, round(map_ * k)); bpy.ops.object.bake(type='DIFFUSE')
        img.filepath_raw = f'{OUT}/{layer}_raw.exr'; img.file_format = 'OPEN_EXR'; img.save(); denoise(img, f'{OUT}/{layer}.exr')
        print(' ', layer, 'points', round(t1 - t), 'map', round(time.time() - t1), flush=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT + '/baked.blend')
    json.dump({'blocks': parts.BLOCKS, 'scan': SCAN, 'windows': parts.WINDOWS, 'size': [LX, LY], 'eye': EYE}, open(OUT + '/baked.json', 'w'))
    print(ROOM, 'BAKED', round(time.time() - t0), flush=True)
EYE = (5.04, .9, 1.35) if HALL else (2.5, 2.35, 1.4)
def panoramas(samples):
    '''What shiny things reflect, one picture for each kind of light.'''
    c, o = camera('PANO'); c.panorama_type = 'EQUIRECTANGULAR'; o.rotation_euler = (math.pi / 2, 0, 0)
    scene.render.image_settings.file_format = 'OPEN_EXR'; scene.cycles.samples = samples
    def shot(path, at, w): o.location = at; scene.render.resolution_x, scene.render.resolution_y = w, w // 2; scene.render.filepath = path; bpy.ops.render.render(write_still=True)
    for layer, a in LAYERS.items(): lights(**a); shot(f'{OUT}/env_{layer}.exr', EYE, 512)
    if not os.path.exists(W + '/sky.exr'):
        for q in scene.objects:
            if q.type != 'CAMERA': q.hide_render = True
        lights(**LAYERS['sky']); scene.cycles.samples = 4; shot(W + '/sky.exr', (0, 0, 0), 4096)

A = sys.argv[4:]
if STAGE == 'check': check()
if STAGE == 'look': check(); look(A[0], int(A[1]))
if STAGE == 'compare': compare(A[0], json.loads(A[1]))
if STAGE == 'pano': panoramas(int(A[0]))
if STAGE == 'bake': bake(int(A[0]), float(A[1]))
