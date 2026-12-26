"""Turns the baked Blender file into the small files the game loads: house.json, house.bin and WebP pictures.
Usage: python write.py <work folder> <output folder>"""
import json, os, re, shutil, sys
W, OUT = map(os.path.abspath, sys.argv[1:3])
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy, numpy as np
from PIL import Image
import colors, plan

UNIT = 2500      # Positions are whole numbers of 0.4 mm.
LIGHT = 1.6      # Everyday light, kept finely.
SUN = 18.0       # Direct sun, kept in a second picture that is almost all black.
GLOW = 12.0      # Brightest reflection and sky that is kept.
BIG = {'modern_arm_chair_01', 'modern_wooden_cabinet', 'dining_chair_02', 'potted_plant_02', 'steel_frame_shelves_03', 'potted_plant_01'}
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
bpy.ops.wm.open_mainfile(filepath=W + '/baked.blend')
info = json.load(open(W + '/baked.json'))

def exr(path):
    i = bpy.data.images.load(path); i.colorspace_settings.name = 'Non-Color'
    a = np.empty(len(i.pixels), 'f4'); i.pixels.foreach_get(a)
    return a.reshape(i.size[1], i.size[0], 4)[::-1, :, :3]
srgb = lambda a: np.where(a <= .0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 1e-9), 1 / 2.4) - .055)
def save(a, name, q, size=None):
    im = Image.fromarray((np.clip(srgb(np.clip(a, 0, 1)), 0, 1) * 255 + .5).astype('u1'))
    if size: im = im.resize(size, Image.LANCZOS)
    im.save(f'{OUT}/{name}.webp', quality=q, method=6)
def picture(src, name, size, q=80, grey=False, gain=1):
    if os.path.exists(f'{OUT}/{name}.webp'): return name
    im = Image.open(src).convert('RGB')
    if grey: im = im.convert('L').point(lambda v: min(255, int(v * gain))).convert('RGB')
    im.resize((size, size) if im.width == im.height else (size, size * im.height // im.width), Image.LANCZOS).save(f'{OUT}/{name}.webp', quality=q, method=6)
    return name

lamp = exr(W + '/light.exr')
save(lamp / LIGHT, 'light', 96); save((lamp - LIGHT) / SUN, 'sun', 90)
for n in ('living', 'kitchen', 'hall'): save(exr(f'{W}/env_{n}.exr') / GLOW, 'env_' + n, 86)
save(exr(W + '/sky.exr') / GLOW, 'sky', 80)

mats, bins, parts = {}, [], []
def own(name):
    tex, _, tint, rough, metal = plan.MATS[name]
    m = {'color': tint or (.86, .83, .78), 'rough': rough, 'metal': metal}
    if tex and tex[0] == '_': m['map'] = picture(f'{W}/{tex[1:]}.png', tex[1:], 1024 if tex == '_art' else 64, 88)
    elif tex:
        size = 1024 if name in ('floor', 'tiles', 'oak', 'splash') else 512
        s = f'{W}/x/{tex}/'
        m['map'] = picture(s + 'Diffuse.jpg', tex, size, 84, grey=tint is None, gain=1.7)
        m['nor'] = picture(s + 'nor_gl.jpg', tex + '_n', size, 86); m['orm'] = picture(s + 'Rough.jpg', tex + '_r', 512, 78)
        m['plain'] = 1  # The roughness picture holds nothing else.
    if name == 'lamp': m['glow'] = 1
    if name == 'glass': m['glass'] = 1
    if name == 'linen': m['double'] = 1
    return m
def scan(name):
    model, mat = info['scan'][name]
    g = json.load(open(f'{W}/a/{model}/{model}.gltf')); k = next(m for m in g['materials'] if m['name'] == mat)
    p = k.get('pbrMetallicRoughness', {}); size = 1024 if model in BIG else 512
    src = lambda t: f"{W}/a/{model}/{g['images'][g['textures'][t['index']]['source']]['uri']}"
    short = re.sub(r'[^a-z0-9_]', '', mat.lower())
    m = {'color': p.get('baseColorFactor', [1, 1, 1])[:3], 'rough': p.get('roughnessFactor', 1), 'metal': p.get('metallicFactor', 1)}
    if 'baseColorTexture' in p:
        f = src(p['baseColorTexture'])
        if k.get('alphaMode', 'OPAQUE') != 'OPAQUE':
            im = Image.open(f)
            print('ALPHA', model, mat, k['alphaMode'], im.mode)
            if 'A' in im.mode:
                im.resize((size, size), Image.LANCZOS).save(f'{OUT}/{short}.webp', quality=84, method=6); m['map'] = short; m['cut'] = 1
        if 'map' not in m: m['map'] = picture(f, short, size, 82)
    if 'metallicRoughnessTexture' in p: m['orm'] = picture(src(p['metallicRoughnessTexture']), short + '_r', 512, 78)
    if 'normalTexture' in k: m['nor'] = picture(src(k['normalTexture']), short + '_n', 512, 84)
    if k.get('doubleSided'): m['double'] = 1
    if k.get('alphaMode') == 'BLEND': m['glass'] = 1
    if max(k.get('emissiveFactor', [0])) > .1: m['glow'] = 1
    return m

def calm(c, same, pos, nor, mat):
    '''Evens out the grain of light kept per point: neighbours of one material that face the same way agree with each other.'''
    from scipy.spatial import cKDTree
    _, first, back = np.unique(same, return_index=True, return_inverse=True)
    p, m, v = pos[first], nor[first], c[first]
    at = np.concatenate([p, mat[first][:, None] * 50.0, m * .12], 1)
    # Points buried inside another part are pitch black; they take the light of the nearest open ones.
    lit = v.mean(1) > .004
    d, k = cKDTree(at[lit]).query(at[~lit], k=8, distance_upper_bound=.35, workers=-1)
    ok = np.isfinite(d); w = np.where(ok, np.exp(-(d / .1) ** 2) + 1e-9, 0); near = v[lit][np.where(ok, k, 0)]; got = ok.any(1)
    v[np.flatnonzero(~lit)[got]] = (np.einsum('ik,ikj->ij', w, near) / np.maximum(w.sum(1, keepdims=True), 1e-12))[got] * .8
    tree = cKDTree(at)
    d, k = tree.query(tree.data, k=20, distance_upper_bound=.16, workers=-1)
    ok = np.isfinite(d); k = np.where(ok, k, 0); w = np.where(ok, np.exp(-(d / .075) ** 2), 0)
    w *= np.maximum(np.einsum('ij,ikj->ik', m, m[k]), 0) ** 4; w[:, 0] = np.maximum(w[:, 0], 1e-3)
    for _ in range(2):
        # Compare logarithms, so real shadow edges stay and stray bright points go.
        lum = np.log(v.mean(1) + .02); mid = np.nanmedian(np.where(w > w.max(1, keepdims=True) * 1e-3, lum[k], np.nan), axis=1)
        e = w * np.exp(-((lum[k] - mid[:, None]) / .7) ** 2) + 1e-9 * (d == 0)
        v = np.einsum('ik,ikj->ij', e, v[k]) / e.sum(1, keepdims=True)
    return v[back.ravel()]

def pack(o, lit):
    me = o.data; me.calc_loop_triangles(); n = len(me.loops); t = len(me.loop_triangles)
    get = lambda c, k, w, d='f4': (lambda a: (c.foreach_get(k, a), a.reshape(-1, w))[1])(np.empty(len(c) * w, d))
    M = np.array(o.matrix_world)
    co = get(me.vertices, 'co', 3) @ M[:3, :3].T + M[:3, 3]; vi = get(me.loops, 'vertex_index', 1, 'i4')[:, 0]
    nor = get(me.corner_normals, 'vector', 3) @ np.linalg.inv(M[:3, :3]); nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    uv = get(me.uv_layers['UVMap'].uv, 'vector', 2) if 'UVMap' in me.uv_layers else np.zeros((n, 2), 'f4')
    pos = co[vi]; pos = np.stack([pos[:, 0], pos[:, 2], -pos[:, 1]], 1); nor = np.stack([nor[:, 0], nor[:, 2], -nor[:, 1]], 1)
    P = np.zeros((n, 4), 'i2'); P[:, :3] = np.round(pos * UNIT); N = np.zeros((n, 4), 'i1'); N[:, :3] = np.round(nor * 127)
    if lit == 'map': L = np.round(np.clip(get(me.uv_layers['LM'].uv, 'vector', 2), 0, 1) * 65535).astype('u2')
    elif lit == 'point':
        c = get(me.color_attributes['irr'].data, 'color', 4)[:, :3]
        # Corners that share a point and a direction share their light, which also evens out noise.
        k = np.concatenate([vi[:, None], np.round(nor * 6).astype('i4')], 1); _, q = np.unique(k, axis=0, return_inverse=True); q = q.ravel()
        w = np.bincount(q); c = np.stack([np.bincount(q, c[:, i])[q] / w[q] for i in range(3)], 1)
        c = calm(c, q, pos, nor, np.repeat(get(me.polygons, 'material_index', 1, 'i4')[:, 0], get(me.polygons, 'loop_total', 1, 'i4')[:, 0]))
        L = np.zeros((n, 4), 'u2'); L[:, :3] = np.round(np.sqrt(np.clip(c / SUN, 0, 1)) * 65535)
    else: L = np.zeros((n, 4), 'u2')
    U = uv.astype('f4')
    row = np.concatenate([a.view('u1').reshape(n, -1) for a in (P, N, U, L)], 1); row = np.ascontiguousarray(row)
    tri = get(me.loop_triangles, 'loops', 3, 'i4'); pi = get(me.loop_triangles, 'polygon_index', 1, 'i4')[:, 0]
    room = np.array([0] * len(me.polygons)) if 'room' not in me.attributes else get(me.attributes['room'].data, 'value', 1, 'i4')[:, 0]
    mi = get(me.polygons, 'material_index', 1, 'i4')[:, 0]
    for r in np.unique(room):
        for m in np.unique(mi):
            sel = tri[(room[pi] == r) & (mi[pi] == m)].reshape(-1)
            if not len(sel): continue
            name = me.materials[m].name
            old = name in info['scan']
            key = '~' + info['scan'][name][1] if old else name
            if key not in mats: mats[key] = scan(name) if old else own(name)
            v = row[sel].view(np.dtype((np.void, row.shape[1])))[:, 0]
            u, inv = np.unique(v, return_inverse=True)
            # Keep points in drawing order, which also packs better.
            first = np.full(len(u), len(inv)); np.minimum.at(first, inv, np.arange(len(inv))); order = np.argsort(first); rank = np.empty(len(u), 'i8'); rank[order] = np.arange(len(u))
            d = u[order].view('u1').reshape(len(u), -1); idx = rank[inv].astype('u4' if len(u) > 65535 else 'u2')
            part = {'room': int(r), 'mat': key, 'lit': lit, 'n': len(u), 'i': len(idx), 'wide': int(len(u) > 65535), 'at': sum(map(len, bins))}
            for a in (d[:, :8], d[:, 8:12], d[:, 12:20], d[:, 20:], idx.view('u1')):
                b = np.ascontiguousarray(a).tobytes(); bins.append(b + b'\0' * (-len(b) % 4))
            parts.append(part)
pack(bpy.data.objects['shell'], 'map'); pack(bpy.data.objects['things'], 'point'); pack(bpy.data.objects['bits'], 'point')
for o in bpy.data.objects:
    if o.type == 'MESH' and len(o.data.materials) and o.data.materials[0] and o.data.materials[0].name == 'glass': pack(o, 'none')
open(OUT + '/colors.bin', 'wb').write(colors.table(W))
open(OUT + '/house.bin', 'wb').write(b''.join(bins))
# In the game x is east, y is up and z is south.
flat = lambda b: [round(b[0], 3), round(b[1], 3), round(-b[3], 3), round(-b[2], 3)]
json.dump({'unit': UNIT, 'light': LIGHT, 'sun': SUN, 'glow': GLOW, 'rooms': [flat(r) for r in plan.ROOMS.values()], 'names': list(plan.ROOMS), 'doors': [flat(d) for d in plan.DOORS], 'windows': plan.WINDOWS,
           'blocks': [flat(b) + [round(b[4], 2)] for b in info['blocks']], 'mats': mats, 'parts': parts}, open(OUT + '/house.json', 'w'), separators=(',', ':'), default=float)
print('PARTS', len(parts), 'POINTS', sum(p['n'] for p in parts), 'TRIANGLES', sum(p['i'] for p in parts) // 3, 'MB', round(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) / 1e6, 1), 'FILES', len(os.listdir(OUT)))
