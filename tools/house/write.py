"""Turns the baked rooms into the small files the game loads: house.json, and for each room its shape and light.
Usage: python write.py <work folder> <output folder> [room ...]"""
import json, os, re, shutil, sys
W, OUT = map(os.path.abspath, sys.argv[1:3])
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy, numpy as np
from PIL import Image
import colors, parts as plan, rooms

UNIT = 2500      # Positions are whole numbers of 0.4 mm.
GLOW = 12.0      # Brightest sky that is kept.
LAYERS = ('sky', 'sun', 'lamps')
BIG = {'modern_arm_chair_01', 'modern_wooden_cabinet', 'dining_chair_02', 'potted_plant_02', 'steel_frame_shelves_03', 'potted_plant_01'}
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)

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

def glowing(path, name, top, q):
    '''Light as a grey picture: brightness above, and below it at half size how red and how blue it is.
    Photo compression spoils faint colours, so they are stretched and kept as brightness too.'''
    a = np.clip(exr(path), 0, top); h, w = a.shape[:2]; most = float(max(np.percentile(a.max(2), 99.9), .3)); a = np.minimum(a, most)
    c = a.reshape(h // 2, 2, w // 2, 2, 3).sum((1, 3)); full = c.sum(2); ok = full > 1e-3; share = c / np.maximum(full, 1e-6)[..., None]; low = [[most]]; tiles = []
    for k in (0, 2):
        v = share[..., k]; mid = float(np.median(v[ok])) if ok.any() else .33; v = np.where(ok, v, mid)
        lo, hi = (float(x) for x in np.percentile(v, (.2, 99.8))) ; hi = max(hi, lo + .02); tiles.append(np.clip((v - lo) / (hi - lo), 0, 1)); low.append([lo, hi - lo])
    y = np.cbrt(a.sum(2) / (3 * most)); im = np.concatenate([y, np.concatenate(tiles, 1)], 0)
    Image.fromarray((im * 255 + .5).astype('u1')).convert('RGB').save(f'{OUT}/{name}.webp', quality=q, method=6)
    return [round(x, 4) for l in low for x in l]
save(exr(W + '/sky.exr') / GLOW, 'sky', 80)

mats, bins, parts, owner = {}, [], [], {}
def own(name):
    tex, _, tint, rough, metal = plan.MATS[name]
    m = {'color': tint or (.86, .83, .78), 'rough': rough, 'metal': metal}
    if tex and tex[0] == '_': m['map'] = picture(f'{W}/{tex[1:]}.png', tex[1:], 64 if tex == '_books' else 1024, 88)
    elif tex:
        size = 1024 if name in ('floor', 'parquet', 'tiles', 'terrazzo', 'square', 'oak', 'walnut', 'splash', 'splash_green', 'splash_blue') else 512
        s = f'{W}/x/{tex}/'
        m['map'] = picture(s + 'Diffuse.jpg', tex, size, 84, grey=tint is None, gain=1.34 if name == 'whitebrick' else 1.7)
        m['nor'] = picture(s + 'nor_gl.jpg', tex + '_n', size // 2, 88); m['orm'] = picture(s + 'Rough.jpg', tex + '_r', 256, 88)
        m['plain'] = 1  # The roughness picture holds nothing else.
    if name == 'lamp': m['glow'] = 1
    if name.startswith('neon') or name == 'arcade': m['glow'] = 1; m['neon'] = 1
    if name == 'glass': m['glass'] = 1
    if name == 'linen': m['double'] = 1
    return m
def scan(name):
    model, mat = info['scan'][name]
    g = json.load(open(f'{W}/a/{model}/{model}.gltf')); k = next(m for m in g['materials'] if m['name'] == mat)
    p = k.get('pbrMetallicRoughness', {}); size = 1024 if model in BIG else 512
    src = lambda t: f"{W}/a/{model}/{g['images'][g['textures'][t['index']]['source']]['uri']}"
    short = re.sub(r'[^a-z0-9_]', '', mat.lower())
    if owner.setdefault(short, model) != model: short = model.lower() + '_' + short
    m = {'color': p.get('baseColorFactor', [1, 1, 1])[:3], 'rough': p.get('roughnessFactor', 1), 'metal': p.get('metallicFactor', 1)}
    if 'baseColorTexture' in p:
        f = src(p['baseColorTexture'])
        if k.get('alphaMode', 'OPAQUE') != 'OPAQUE':
            im = Image.open(f)
            if 'A' in im.mode:
                im.resize((size, size), Image.LANCZOS).save(f'{OUT}/{short}.webp', quality=84, method=6); m['map'] = short; m['cut'] = 1
        if 'map' not in m: m['map'] = picture(f, short, size, 82)
    if 'metallicRoughnessTexture' in p: m['orm'] = picture(src(p['metallicRoughnessTexture']), short + '_r', 256, 88)
    if 'normalTexture' in k: m['nor'] = picture(src(k['normalTexture']), short + '_n', 256, 88)
    if k.get('doubleSided'): m['double'] = 1
    if k.get('alphaMode') == 'BLEND' or 'KHR_materials_transmission' in k.get('extensions', {}): m['glass'] = 1
    if 'emissiveTexture' in k: m['shine'] = picture(src(k['emissiveTexture']), short + '_e', 512, 80)
    elif max(k.get('emissiveFactor', [0])) > .1: m['glow'] = 1
    return m

def calm(c, same, pos, nor, mat, trim=-1):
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
    # A picture behind glass gets no light at all in the calculation; it takes the light in front of it.
    dark = v.mean(1) <= .004
    if dark.any() and not dark.all():
        d, k = cKDTree(p[~dark]).query(p[dark], k=24, workers=-1); v[dark] = np.median(v[~dark][k], axis=1) * .8
    tree = cKDTree(at)
    d, k = tree.query(tree.data, k=20, distance_upper_bound=.16, workers=-1)
    ok = np.isfinite(d); k = np.where(ok, k, 0); w = np.where(ok, np.exp(-(d / .075) ** 2), 0)
    w *= np.maximum(np.einsum('ij,ikj->ik', m, m[k]), 0) ** 4; w[:, 0] = np.maximum(w[:, 0], 1e-3)
    # Frames meet walls and each other: points hidden in a joint take the light of the frame around it.
    near = np.nanmedian(np.where(w > .05, v.mean(1)[k], np.nan), axis=1); low = (mat[first] == trim) & (v.mean(1) < near * .6)
    v[low] *= (near[low] * .85 / np.maximum(v[low].mean(1), 1e-5))[:, None]; v[low] = np.where(v[low].max(1, keepdims=True) > near[low, None] * 3, near[low, None], v[low])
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
        # Corners that share a point and a direction share their light, which also evens out noise.
        k = np.concatenate([vi[:, None], np.round(nor * 6).astype('i4')], 1); _, q = np.unique(k, axis=0, return_inverse=True); q = q.ravel(); w = np.bincount(q); L = []
        faces = np.repeat(get(me.polygons, 'material_index', 1, 'i4')[:, 0], get(me.polygons, 'loop_total', 1, 'i4')[:, 0])
        for layer in LAYERS:
            c = get(me.color_attributes[layer].data, 'color', 4)[:, :3]
            c = calm(np.stack([np.bincount(q, c[:, i])[q] / w[q] for i in range(3)], 1), q, pos, nor, faces, next((i for i, m in enumerate(me.materials) if m.name == 'trim'), -1))
            # Three colours that share one exponent.
            e = np.clip(np.ceil(np.log2(np.maximum(c.max(1), 1e-6))), -10, 6); L.append(np.concatenate([np.clip(np.round(c / np.exp2(e)[:, None] * 255), 0, 255), e[:, None] + 128], 1).astype('u1'))
        L = np.concatenate(L, 1)
    else: L = np.zeros((n, 0), 'u1')
    U = np.zeros((n, 2), 'f4') + uv
    row = np.concatenate([a.view('u1').reshape(n, -1) for a in (P, N, U, L)], 1); row = np.ascontiguousarray(row)
    tri = get(me.loop_triangles, 'loops', 3, 'i4'); pi = get(me.loop_triangles, 'polygon_index', 1, 'i4')[:, 0]
    mi = get(me.polygons, 'material_index', 1, 'i4')[:, 0]
    for m in np.unique(mi):
        sel = tri[mi[pi] == m].reshape(-1)
        if not len(sel): continue
        name = me.materials[m].name
        old = name in info['scan']
        key = '~'.join(info['scan'][name]) if old else name
        if key not in mats: mats[key] = scan(name) if old else own(name)
        v = row[sel].view(np.dtype((np.void, row.shape[1])))[:, 0]
        u, inv = np.unique(v, return_inverse=True)
        # Keep points in drawing order, which also packs better.
        first = np.full(len(u), len(inv)); np.minimum.at(first, inv, np.arange(len(inv))); order = np.argsort(first); rank = np.empty(len(u), 'i8'); rank[order] = np.arange(len(u))
        d = u[order].view('u1').reshape(len(u), -1); idx = rank[inv].astype('u4' if len(u) > 65535 else 'u2')
        t2 = d[:, 12:20].copy().view('f4'); lo = np.floor(t2.min(0)); size = max(float((t2 - lo).max()), 1e-6)
        part = {'mat': key, 'lit': lit, 'n': len(u), 'i': len(idx), 'wide': int(len(u) > 65535), 'uv': [float(lo[0]), float(lo[1]), size], 'at': sum(map(len, bins))}
        for a in (d[:, :6], d[:, 8:11], np.round((t2 - lo) / size * 65535).astype('<u2').view('u1'), *([d[:, 20:]] if lit == 'map' else [d[:, 20 + i * 4:24 + i * 4] for i in range(3)] if lit == 'point' else []), idx.view('u1')):
            b = np.ascontiguousarray(a).tobytes(); bins.append(b + b'\0' * (-len(b) % 4))
        parts.append(part)

# In the game x is east, y is up and z is south.
flat = lambda b: [round(b[0], 3), round(b[1], 3), round(-b[3], 3), round(-b[2], 3)]
out = {}
for r in sys.argv[3:] or rooms.ROOMS:
    D = f'{W}/rooms/{r}'; bpy.ops.wm.open_mainfile(filepath=D + '/baked.blend'); info = json.load(open(D + '/baked.json')); bins, parts = [], []
    pack(bpy.data.objects['shell'], 'map'); pack(bpy.data.objects['things'], 'point'); pack(bpy.data.objects['bits'], 'point')
    for o in bpy.data.objects:
        if o.type == 'MESH' and len(o.data.materials) and o.data.materials[0] and o.data.materials[0].name == 'glass': pack(o, 'none')
    open(f'{OUT}/{r}.bin', 'wb').write(b''.join(bins)); e = info['eye']
    out[r] = {'size': info['size'], 'eye': [e[0], e[2], -e[1]], 'windows': info['windows'], 'light': [glowing(f'{D}/{l}.exr', f'{r}_{l}', 24, 95) for l in LAYERS], 'env': [glowing(f'{D}/env_{l}.exr', f'{r}_env_{l}', 12, 84) for l in LAYERS],
              'blocks': [flat(b) + [round(b[4], 2)] for b in info['blocks']], 'parts': parts}
    print(r, 'PARTS', len(parts), 'POINTS', sum(p['n'] for p in parts), 'TRIANGLES', sum(p['i'] for p in parts) // 3, 'MB', round(sum(map(len, bins)) / 1e6, 1), flush=True)
open(OUT + '/colors.bin', 'wb').write(colors.table(W))
json.dump({'unit': UNIT, 'glow': GLOW, 'times': rooms.TIMES, 'way': rooms.WAY, 'side': rooms.SIDE, 'wall': rooms.HALF * 2, 'mats': mats, 'rooms': out}, open(OUT + '/house.json', 'w'), separators=(',', ':'), default=float)
print('MB', round(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) / 1e6, 1), 'FILES', len(os.listdir(OUT)))
