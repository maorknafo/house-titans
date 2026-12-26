"""Downloads the CC0 furniture, materials and sky that rooms.py uses. Usage: python fetch.py <work folder>"""
import json, os, re, sys, urllib.request as u
from concurrent.futures import ThreadPoolExecutor
W = os.path.abspath(sys.argv[1])
plan = ''.join(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), f)).read() for f in ('rooms.py', 'parts.py'))
AGENT = {'User-Agent': 'house-game'}
def get(url, path):
    path = os.path.join(W, path)
    if os.path.exists(path) and os.path.getsize(path): return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = u.urlopen(u.Request(url, headers=AGENT), timeout=90).read()
    with open(path, 'wb') as f: f.write(data)
files = lambda n: json.load(u.urlopen(u.Request('https://api.polyhaven.com/files/' + n, headers=AGENT), timeout=30))
def model(n):
    g = files(n)['gltf']['1k']['gltf']; get(g['url'], f'a/{n}/{n}.gltf')
    for k, v in g['include'].items(): get(v['url'], f'a/{n}/{k}')
def material(n):
    f = files(n)
    for k in ('Diffuse', 'nor_gl', 'Rough'): get(f[k]['1k']['jpg']['url'], f'x/{n}/{k}.jpg')
known = json.load(u.urlopen(u.Request('https://api.polyhaven.com/assets?type=models', headers=AGENT), timeout=30))
models = sorted(set(re.findall(r"'(\w+)['#]", plan)) & set(known))
materials = sorted(set(re.findall(r"'\w+': \('([a-z]\w+)', [\d.]+, ", plan)))
with ThreadPoolExecutor(8) as p: list(p.map(model, models)); list(p.map(material, materials))
get(files('suburban_garden')['hdri']['4k']['hdr']['url'], 'sky.hdr')
print(len(models), 'models,', len(materials), 'materials')
