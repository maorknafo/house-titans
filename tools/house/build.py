"""Builds the house, previews it, bakes its light and writes the files the game loads.
Usage: python build.py <work folder> look|bake|write   (see README, "The house")"""
import json, math, os, sys, time
W, STAGE = os.path.abspath(sys.argv[1]), sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, W + '/v/site')
import bpy, bmesh, numpy as np
from mathutils import Matrix, Vector
import art, plan

for o in list(bpy.data.objects): bpy.data.objects.remove(o)
scene = bpy.context.scene
art.make(W)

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
        b.inputs['Emission Color'].default_value = (1, .78, .52, 1); b.inputs['Emission Strength'].default_value = 34
    if name == 'linen':
        # Sun glows through the curtains.
        t = n.new('ShaderNodeBsdfTranslucent'); t.inputs[0].default_value = (.85, .8, .72, 1)
        s = n.new('ShaderNodeMixShader'); s.inputs[0].default_value = .45; o = n['Material Output']
        l.new(b.outputs[0], s.inputs[1]); l.new(t.outputs[0], s.inputs[2]); l.new(s.outputs[0], o.inputs[0])

for k, v in plan.MATS.items(): material(k, *v)
plan.build()

def unwrap_own():
  # ---------- Texture coordinates in metres for everything built here
  GRAIN = {'oak', 'top'}
  for o in scene.collection.objects:
      if o.type != 'MESH' or not o.get('own') or o.get('uv'): continue
      me = o.data; name = me.materials[0].name; size = plan.MATS[name][1]
      uv = me.uv_layers.new(name='UVMap').data
      d = o.dimensions; long = max(range(3), key=lambda i: d[i])
      off = (hash(o.name) % 97) / 97 if name in GRAIN else 0
      for p in me.polygons:
          a = max(range(3), key=lambda i: abs(p.normal[i]))
          u, v = [(1, 2), (0, 2), (0, 1)][a]
          # Wood grain runs along the longest side.
          if name in GRAIN and u == long: u, v = v, u
          if name == 'floor': u, v = (0, 1) if a == 2 else (u, v)
          for li in p.loop_indices:
              c = me.vertices[me.loops[li].vertex_index].co
              uv[li].uv = (c[u] / size + off, c[v] / size + off)

# ---------- Scanned furniture
SCAN = {}
for name, x, y, z, turn, scale, tris, block, room in plan.ITEMS:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f'{W}/a/{name}/{name}.gltf')
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, 'Z') @ Matrix.Scale(scale, 4)
    meshes = [o for o in new if o.type == 'MESH']
    total = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
    for o in meshes:
        w = m @ o.matrix_world
        o.parent = None; o.matrix_world = w; o['room'] = room; o['scan'] = name
        if total > tris * 1.1:
            d = o.modifiers.new('d', 'DECIMATE'); d.ratio = tris / total
        for s in o.material_slots:
            SCAN[s.material.name] = [name, s.material.name.split('.')[0]]
    for o in new:
        if o.type != 'MESH': bpy.data.objects.remove(o)
    bpy.context.view_layer.update()
    if block:
        c = [o.matrix_world @ Vector(b) for o in meshes for b in o.bound_box]
        plan.BLOCKS.append([min(v.x for v in c), max(v.x for v in c), min(v.y for v in c), max(v.y for v in c), max(v.z for v in c)])
# Books and vases on every shelf, at the heights the scan really has.
shelf = [o for o in scene.objects if o.get('scan') == 'steel_frame_shelves_03']
plan.room = 'living'
dg = bpy.context.evaluated_depsgraph_get()
def tops(x, y):
    zs = []; z = 3
    for _ in range(40):
        ok, at, normal, _, o, _ = scene.ray_cast(dg, (x, y, z), (0, 0, -1), distance=z)
        if not ok: break
        if normal.z > .9 and o.get('scan'): zs.append(at.z)
        z = at.z - .002
    return zs
for side, (a, b) in enumerate(((3.0, 3.95), (4.08, 4.95))):
    for i, z in enumerate(sorted(set(round(q, 3) for q in tops((a + b) / 2, 4.42)))):
        if z < .6 or z > 2.0: continue
        k = (i + side) % 3
        if k != 2: plan.books(a + (0 if k else .3), b - (.35 if k else .05), 4.42, z + .001, seed=i * 7 + side)
        print('SHELF', side, z)
bpy.context.view_layer.update()
# The lamp shades glow a little.
for o in scene.objects:
    if o.get('scan') == 'modern_ceiling_lamp_01':
        c = [o.matrix_world @ Vector(b) for b in o.bound_box]; z = min(v.z for v in c) + .2
        l = bpy.data.lights.new('p', 'POINT'); l.energy = 22; l.color = (1, .78, .52); l.shadow_soft_size = .12
        p = bpy.data.objects.new('p', l); p.location = (sum(v.x for v in c) / 8, sum(v.y for v in c) / 8, z - .32); scene.collection.objects.link(p)

unwrap_own()
# ---------- Daylight
# Slabs outside the walls: light may only come in through the windows. Never exported.
for c in ((-.4, 10.6, 6.56, 6.7, -.2, 2.95), (10.26, 10.4, -.4, 6.7, -.2, 2.95), (-.4, 10.6, -.02, 6.7, -.4, -.06), (-.4, 10.6, -.3, 6.7, 2.72, 2.95)):
    o = plan.box('black', *c, 0); del o['own']; o['slab'] = 1
w = bpy.data.worlds.new('sky'); scene.world = w; w.use_nodes = True
n, l = w.node_tree.nodes, w.node_tree.links
e = n.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(W + '/sky.hdr'); t = n.new('ShaderNodeTexCoord'); mp = n.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value[2] = math.radians(SKY := 60)
l.new(t.outputs['Generated'], mp.inputs[0]); l.new(mp.outputs[0], e.inputs[0]); l.new(e.outputs[0], n['Background'].inputs[0]); n['Background'].inputs[1].default_value = 5.5
sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = 13; sun.color = (1, .86, .68); sun.angle = math.radians(1.1)
so = bpy.data.objects.new('sun', sun); so.rotation_euler = Vector((.42, 1, -.78)).to_track_quat('-Z', 'Y').to_euler(); scene.collection.objects.link(so)
for x, y, z, sx, sy, rot in ((2.9, -.3, 1.15, 3.6, 2.3, (math.pi / 2, 0, 0)), (8.25, -.3, 1.64, 1.8, 1.12, (math.pi / 2, 0, 0)), (-.3, 5.7, 1.57, .9, 1.25, (math.pi / 2, 0, -math.pi / 2))):
    a = bpy.data.lights.new('portal', 'AREA'); a.shape = 'RECTANGLE'; a.size, a.size_y = sx, sy; a.cycles.is_portal = True
    o = bpy.data.objects.new('portal', a); o.location = (x, y, z); o.rotation_euler = rot; scene.collection.objects.link(o)
scene.render.engine = 'CYCLES'; scene.cycles.use_denoising = True; scene.cycles.sample_clamp_indirect = 6; scene.cycles.max_bounces = 8; scene.cycles.diffuse_bounces = 6; scene.cycles.caustics_reflective = scene.cycles.caustics_refractive = False
scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
print('TRIS', sum(len(o.data.polygons) for o in scene.objects if o.type == 'MESH'), 'BLOCKS', len(plan.BLOCKS))

VIEWS = {'v1': ((5.7, 4.3, 1.6), (1.0, 1.4, 1.05)), 'v2': ((.55, 4.3, 1.6), (4.6, 1.2, .9)), 'v3': ((6.7, 1.9, 1.6), (9.6, 1.6, 1.05)), 'v4': ((9.3, 4.4, 1.6), (7.2, 1.6, .95)), 'v5': ((.5, 5.7, 1.6), (9, 5.75, 1.15)), 'v6': ((2.6, 1.1, 1.6), (4.6, 4.6, 1.0))}
def look(names, w=640, h=400, samples=24):
    c = bpy.data.cameras.new('c'); c.lens_unit = 'FOV'; c.angle = math.radians(84); c.clip_start = .02; co = bpy.data.objects.new('c', c); scene.collection.objects.link(co); scene.camera = co
    scene.cycles.samples = samples; scene.render.resolution_x, scene.render.resolution_y = w, h; scene.view_settings.exposure = float(os.environ.get('EXP', .6))
    for n in names:
        a, b = VIEWS[n]; co.location = a; co.rotation_euler = (Vector(b) - Vector(a)).to_track_quat('-Z', 'Y').to_euler(); scene.render.filepath = f'{W}/{n}.png'; t = time.time(); bpy.ops.render.render(write_still=True); print(n, round(time.time() - t, 1))
def compare():
    '''The same views as the game's own test pictures, for a side-by-side check.'''
    c = bpy.data.cameras.new('c'); c.lens_unit = 'FOV'; c.sensor_fit = 'VERTICAL'; c.angle_y = math.radians(62); c.clip_start = .02; o = bpy.data.objects.new('c', c); scene.collection.objects.link(o); scene.camera = o
    scene.cycles.samples = 40; scene.render.resolution_x, scene.render.resolution_y = 844, 390; scene.view_settings.exposure = .1; o.rotation_mode = 'XYZ'
    for i, (x, z, yaw, pitch) in enumerate(json.loads(os.environ['V'])):
        o.location = (x, -z, 1.62); o.rotation_euler = (math.pi / 2 + pitch, 0, yaw); scene.render.filepath = f'{W}/r{i}.png'; bpy.ops.render.render(write_still=True)
if STAGE == 'compare': compare()
if STAGE == 'look': look(sys.argv[3:] or VIEWS)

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
    bpy.ops.render.render(write_still=True, scene='dn')

def refine(o, longest):
    '''Adds points along long edges, so light stored per point has enough of them.'''
    bm = bmesh.new(); bm.from_mesh(o.data)
    for _ in range(7):
        e = [e for e in bm.edges if (o.matrix_world.to_3x3() @ (e.verts[0].co - e.verts[1].co)).length > longest]
        if not e: break
        bmesh.ops.subdivide_edges(bm, edges=e, cuts=1, use_grid_fill=True)
    bm.to_mesh(o.data); bm.free()

def broad(me):
    '''Large flat things keep their light in a picture; narrow and curved things keep it per point.'''
    p = max(me.polygons, key=lambda p: p.area); v = [me.vertices[i].co for i in p.vertices]
    return p.area / max((v[i] - v[i - 1]).length for i in range(len(v))) > .16

def bake(size, light, points):
    vl = bpy.context.view_layer
    for m in bpy.data.materials:
        if m.node_tree and (b := m.node_tree.nodes.get('Principled BSDF')):
            for name in ('Metallic', 'Normal'):
                for k in list(b.inputs[name].links): m.node_tree.links.remove(k)
            b.inputs['Metallic'].default_value = 0
    own = [o for o in scene.objects if o.get('own') and o.data.materials[0].name != 'glass']
    scan = [o for o in scene.objects if o.get('scan')]
    rooms = list(plan.ROOMS)
    dg = bpy.context.evaluated_depsgraph_get()
    for o in scan:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me
    for o in scan:
        if o['scan'] in ('modern_wooden_cabinet', 'steel_frame_shelves_03', 'side_table_01', 'coffee_table_round_01'): refine(o, .15)
    fine = [o for o in own if not broad(o.data)]
    own = [o for o in own if broad(o.data)]
    for o in fine: refine(o, .2)
    for o in own + fine + scan:
        a = o.data.attributes.new('room', 'INT', 'FACE'); a.data.foreach_set('value', [rooms.index(o['room'])] * len(o.data.polygons))
    def join(group, name):
        bpy.ops.object.select_all(action='DESELECT')
        for o in group: o.select_set(True)
        vl.objects.active = group[0]; bpy.ops.object.join(); vl.objects.active.name = name; return vl.objects.active
    for o in scan:
        for u in list(o.data.uv_layers)[1:]: o.data.uv_layers.remove(u)
        if o.data.uv_layers: o.data.uv_layers[0].name = 'UVMap'
    shell = join(own, 'shell'); things = join(scan, 'things'); bits = join(fine, 'bits')
    print('OWN', len(shell.data.polygons), 'THINGS', len(things.data.polygons), 'BITS', len(bits.data.polygons), flush=True)
    scene.render.bake.use_pass_direct = scene.render.bake.use_pass_indirect = True; scene.render.bake.use_pass_color = False
    # Light on furniture is kept per corner point, light on the house in one picture.
    scene.cycles.samples = points; scene.cycles.use_adaptive_sampling = False; t = time.time()
    # Scans carry their own surface directions; mixing them with parts that do not spoils the light of both.
    for o in (things, bits):
        o.data.color_attributes.active_color = o.data.color_attributes.new('irr', 'FLOAT_COLOR', 'CORNER')
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); vl.objects.active = o
        bpy.ops.object.bake(type='DIFFUSE', target='VERTEX_COLORS')
    print('points', round(time.time() - t), flush=True)
    bpy.ops.object.select_all(action='DESELECT'); shell.select_set(True); vl.objects.active = shell
    lm = shell.data.uv_layers.new(name='LM'); shell.data.uv_layers.active = lm
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); t = time.time()
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.004, area_weight=0, correct_aspect=False, scale_to_bounds=False); print('unwrap', round(time.time() - t), flush=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new('light', size, size, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'
    for m in shell.data.materials:
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; m.node_tree.nodes.active = n
    scene.cycles.samples = light; scene.render.bake.margin = 5; t = time.time()
    bpy.ops.object.bake(type='DIFFUSE'); print('light', round(time.time() - t), flush=True)
    np.save(W + '/light_raw.npy', pixels(img)); img.filepath_raw = W + '/light_raw.exr'; img.file_format = 'OPEN_EXR'; img.save()
    denoise(img, W + '/light.exr')
    bpy.ops.wm.save_as_mainfile(filepath=W + '/baked.blend')
    json.dump({'blocks': plan.BLOCKS, 'scan': SCAN}, open(W + '/baked.json', 'w'))

def panoramas(samples):
    c = bpy.data.cameras.new('pano'); c.type = 'PANO'; c.panorama_type = 'EQUIRECTANGULAR'; c.clip_start = .02; o = bpy.data.objects.new('pano', c); scene.collection.objects.link(o); scene.camera = o; o.rotation_euler = (math.pi / 2, 0, 0)
    scene.render.image_settings.file_format = 'OPEN_EXR'; scene.cycles.samples = samples
    def shot(name, at, w): o.location = at; scene.render.resolution_x, scene.render.resolution_y = w, w // 2; scene.render.filepath = f'{W}/{name}.exr'; bpy.ops.render.render(write_still=True)
    for name, at in (('env_living', (2.2, 2.2, 1.35)), ('env_kitchen', (8.3, 2.3, 1.35)), ('env_hall', (5.9, 5.55, 1.35))): shot(name, at, 1024)
    for q in scene.objects:
        if q.type != 'CAMERA': q.hide_render = True
    scene.cycles.samples = 4; shot('sky', (0, 0, 0), 4096)

if STAGE == 'bake': bake(int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]))
if STAGE == 'pano': panoramas(int(sys.argv[3]))
