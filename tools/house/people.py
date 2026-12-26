"""Turns Rocketbox people (MIT licence) into files for the game.

people.py <checkout of microsoft/microsoft-rocketbox> <out>
Writes <name>.glb (mesh and skeleton), <name>_<part>_{color,normal}.webp and moves.bin/moves.json.
"""
import bpy, glob, json, os, sys
import mathutils
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1] + '/Assets/', sys.argv[2]
# Clothes that are easy to tell apart from the other end of a corridor. The order is the seat in the room.
PEOPLE = {'red': 'Male_Adult_06', 'green': 'Female_Adult_17', 'blue': 'Male_Adult_17', 'purple': 'Female_Adult_03', 'vest': 'Male_Adult_05', 'stripes': 'Male_Adult_13'}
MOVES = {'idle': 'm_idle_breathe_01', 'walk': 'm_walk_neutral_01', 'run': 'm_run_slow_01', 'crouch': 'm_crouch_idle'}
STEP = {'idle': 4, 'walk': 1, 'run': 1, 'crouch': 200}
os.makedirs(OUT, exist_ok=True)


def load(pattern):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=glob.glob(SRC + pattern)[0])
    return next(o for o in bpy.data.objects if o.type == 'ARMATURE')


def kept(name):
    """Bones that move in the game. The face keeps still."""
    return any(k in name for k in ('Pelvis', 'Spine', 'Neck', 'Clavicle', 'Arm', 'arm', 'Hand', 'Finger', 'Thigh', 'Calf', 'Foot', 'Toe')) or name.endswith('Head')


bones = None
for name, who in PEOPLE.items():
    rig = load(f'Avatars/*/{who}/Export/{who}.fbx')
    mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
    head = mesh.vertex_groups['Bip01 Head']
    drop = [g for g in mesh.vertex_groups if not kept(g.name)]
    lost = {g.index for g in drop}
    for v in mesh.data.vertices:
        w = sum(g.weight for g in v.groups if g.group in lost)
        if w: head.add([v.index], w, 'ADD')
    for g in drop: mesh.vertex_groups.remove(g)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for b in list(rig.data.edit_bones):
        if not kept(b.name): rig.data.edit_bones.remove(b)
    bpy.ops.object.mode_set(mode='OBJECT')
    rig.animation_data_clear()
    for b in rig.pose.bones: b.matrix_basis.identity()
    bones = [b.name for b in rig.data.bones]
    for m in mesh.data.materials:
        part = m.name.split('_', 1)[1]
        for kind in ('color', 'normal'):
            f = glob.glob(SRC + f'Avatars/*/{who}/Textures/{m.name}_{kind}.tga')
            if not f: continue
            im = Image.open(f[0])
            alpha = part == 'opacity' and kind == 'color'
            size = 1024 if kind == 'color' and part != 'opacity' else 512
            im.convert('RGBA' if alpha else 'RGB').resize((size, size), Image.LANCZOS).save(f'{OUT}/{name}_{part}_{kind}.webp', quality=86 if kind == 'color' else 80, method=6)
        m.name = part
        m.use_nodes = False
    while mesh.data.color_attributes: mesh.data.color_attributes.remove(mesh.data.color_attributes[0])
    for o in list(bpy.data.objects):
        if o not in (rig, mesh): bpy.data.objects.remove(o)
    bpy.ops.export_scene.gltf(filepath=f'{OUT}/{name}.glb', export_format='GLB', export_animations=False, export_materials='EXPORT', export_image_format='NONE',
                              export_skins=True, export_all_influences=False, export_def_bones=False, export_tangents=False)
    print(name, len(mesh.data.polygons), len(bones), os.path.getsize(f'{OUT}/{name}.glb') // 1024, 'KB', 'height of the hips', round(rig.location.z, 3))

# Movements, frame by frame: the turn of the body, the turn of every bone against its parent, and the place of the body.
data, info = b'', {'bones': [b.replace(' ', '_') for b in bones], 'moves': {}}
for name, f in MOVES.items():
    rig = load(f'Animations/*/{f}.max.fbx')
    scene = bpy.context.scene
    act = rig.animation_data.action
    a, b = (int(v) for v in act.frame_range)
    frames = [a] if name == 'crouch' else list(range(a, b, STEP[name]))
    q, root, at = [], [], []
    for fr in frames + [b]:
        scene.frame_set(fr)
        # The body as a whole is moved by the rig itself.
        place, turn, _ = rig.matrix_world.decompose()
        at.append(np.array(place))
        root.append(turn)
        pose = rig.pose.bones
        for n in bones:
            pb = pose[n]
            m = pb.parent.matrix.inverted() @ pb.matrix if pb.parent else pb.matrix
            r = m.to_quaternion().normalized()
            # The mesh files turn only the first bone to y up; the others are the same against their parents.
            if not pb.parent: r = mathutils.Quaternion((1, 0, 0), -np.pi / 2) @ r
            q.append((r.x, r.y, r.z, r.w))
    n = len(frames)
    at = np.array(at)
    way = at[-1] - at[0]
    dist = np.hypot(*way[:2]) if name in ('walk', 'run') else 0
    # Heading: along the walk, or the average of the poses. Everyone ends up facing south, as the people do.
    if dist: face = np.arctan2(way[1], way[0])
    else: face = np.angle(np.mean([np.exp(1j * r.to_euler().z) for r in root[:n]])) 
    fix = mathutils.Quaternion((0, 0, 1), -np.pi / 2 - face)
    turns, p = [], []
    for i in range(n):
        r = (fix @ root[i]).normalized()
        turns.append((r.x, r.z, -r.y, r.w))
        off = at[i] - (at[0] + way * i / n if dist else np.mean(at[:n], 0))
        v = fix @ mathutils.Vector((off[0], off[1], 0))
        p.append((v.x, at[i][2], -v.y))
    p = np.array(p, 'f4')
    p[:, 0] -= p[:, 0].mean()
    p[:, 2] -= p[:, 2].mean()
    q = np.concatenate([np.array(turns, 'f4')[:, None], np.array(q[:n * len(bones)], 'f4').reshape(n, len(bones), 4)], 1)
    print(name, n, 'frames', 'goes', round(dist, 3), 'm heading', round(np.degrees(face)), 'heights', p[:, 1].min().round(3), p[:, 1].max().round(3), 'sway', np.ptp(p[:, 0]).round(3), 'turn', turns[0])
    info['moves'][name] = {'at': len(data), 'frames': len(frames), 'step': STEP[name] / 30, 'length': round(float(dist), 3)}
    data += np.round(q * 32767).astype('<i2').tobytes() + p.astype('<f4').tobytes()
open(f'{OUT}/moves.bin', 'wb').write(data)
json.dump(info, open(f'{OUT}/moves.json', 'w'), separators=(',', ':'))
print('MB', round(sum(os.path.getsize(f) for f in glob.glob(OUT + '/*')) / 1e6, 2))
