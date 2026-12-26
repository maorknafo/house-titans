"""Writes Blender's own colour look as a small table, so the game shows the same picture. Used by write.py."""
import os
import bpy, numpy as np
from PIL import Image
N, LOW, HIGH = 33, -9.0, 5.0  # Stops around 1.0.

def table(work, look='AgX - Medium High Contrast'):
    s = bpy.context.scene
    s.view_settings.view_transform = 'AgX'; s.view_settings.look = look; s.view_settings.exposure = 0; s.view_settings.gamma = 1
    s.render.image_settings.file_format = 'PNG'; s.render.image_settings.color_depth = '16'; s.render.image_settings.color_mode = 'RGB'
    v = np.exp2(LOW + np.arange(N) / (N - 1) * (HIGH - LOW)); v[0] = 0
    b, g, r = np.meshgrid(v, v, v, indexing='ij')
    px = np.stack([r, g, b, np.ones_like(r)], -1).reshape(N, N * N, 4).astype('f4')
    i = bpy.data.images.new('table', N * N, N, float_buffer=True); i.colorspace_settings.name = 'Linear Rec.709'
    i.pixels.foreach_set(px.ravel()); i.update()
    f = os.path.join(work, 'table.png'); i.save_render(f, scene=s)
    j = bpy.data.images.load(f); j.colorspace_settings.name = 'Non-Color'
    a = np.empty(len(j.pixels), 'f4'); j.pixels.foreach_get(a)
    a = a.reshape(N, N * N, -1)[:, :, :3].reshape(N, N, N, 3)
    out = np.full((N, N, N, 4), 255, 'u1'); out[..., :3] = np.round(np.clip(a, 0, 1) * 255)
    return out.tobytes()
