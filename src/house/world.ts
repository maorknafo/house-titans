import * as THREE from 'three';
import { design, type Layout, type Light, type Placed, type RoomShape, type Rules } from './layout';

/** Address of the prepared rooms. The number changes with the files, so phones may keep them for good. */
const BASE = './house/4/';

interface Mat { color: Light; rough: number; metal: number; map?: string; nor?: string; orm?: string; plain?: 1; cut?: 1; double?: 1; glow?: 1; neon?: 1; shine?: string; glass?: 1 }
interface Part { mat: string; lit: 'map' | 'point' | 'none'; n: number; i: number; wide: 0 | 1; uv: [number, number, number]; at: number }
/** Brightest value of a light picture, then the lowest share and the range of red and of blue. */
type Range = [most: number, r: number, dr: number, b: number, db: number];
interface Room extends RoomShape { eye: Light; light: Range[]; env: Range[]; parts: Part[] }
interface Files extends Rules { unit: number; glow: number; mats: Record<string, Mat>; rooms: Record<string, Room> }

const HEIGHT = 2.7;
/** Light is kept apart by where it comes from, and mixed for the hour of the day when a house is built. */
const LAYERS = ['sky', 'sun', 'lamps'] as const;
/** Brightest light per point. */
const TOP = 24;

const VERTEX_HEAD = `
varying vec3 vPlace;
#ifdef LIT_MAP
attribute vec2 lit;
varying vec2 vLit;
#else
attribute vec4 lit;
varying vec3 vLit;
#endif
`;
const FRAGMENT_HEAD = `
varying vec3 vPlace;
uniform vec3 roomSize, roomEye, flip;
#ifdef LIT_MAP
varying vec2 vLit;
uniform sampler2D lit;
#else
varying vec3 vLit;
#endif
// The pictures were taken facing north, in a room that was not mirrored.
vec3 toPicture(vec3 d) { return vec3(-d.z, d.y, d.x); }
`;
/** Light comes from the prepared bake; reflections come from the room's own picture, corrected for where you stand. */
const LIGHTS = `
#ifdef LIT_MAP
vec3 baked = texture2D(lit, vLit).rgb;
#else
vec3 baked = vLit * vLit * ${TOP}.;
#endif
#ifdef USE_ENVMAP
vec3 bumped = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
#if defined(USE_NORMALMAP_TANGENTSPACE) && !defined(LITE)
vec3 flatN = transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
vec3 a = textureLod(envMap, envMapRotation * toPicture(bumped * flip), ENVMAP_MAX_LOD).rgb;
vec3 b = textureLod(envMap, envMapRotation * toPicture(flatN * flip), ENVMAP_MAX_LOD).rgb;
baked *= clamp((a + .004) / (b + .004), .6, 1.6);
#endif
vec3 ray = reflect(-geometryViewDir, geometryNormal);
ray = normalize(mix(ray, geometryNormal, pow4(material.roughness)));
ray = transformDirectionByInverseViewMatrix(ray, viewMatrix) * flip;
// The room reaches from its corner to the east, up, and to the north.
vec3 low = vec3(0., 0., -roomSize.z), high = vec3(roomSize.xy, 0.);
vec3 from = clamp(vPlace, low + .01, high - .01);
vec3 far = max((high - from) / ray, (low - from) / ray);
ray = from + ray * min(min(far.x, far.y), far.z) - roomEye;
// Dark corners must not shine.
float open = clamp(dot(baked, vec3(.3, .55, .15)) * 2.2, .06, 1.);
radiance += textureLod(envMap, envMapRotation * toPicture(ray), roughnessToMip(material.roughness)).rgb * envMapIntensity * open;
#endif
irradiance += baked * PI;
`;

const MOVING_HEAD = `
varying float vHigh;
varying vec3 vAt;
uniform vec3 flashAt;
uniform float flash;
uniform samplerCube envB;
uniform float mixB, glow;
uniform vec3 tint;
uniform vec3 flipA, flipB;
#ifdef USE_ENVMAP
vec3 toPicture(vec3 d) { return vec3(-d.z, d.y, d.x); }
vec3 around(vec3 d, float lod) {
  vec3 c = textureLod(envMap, envMapRotation * toPicture(d * flipA), lod).rgb;
  return mixB > 0. ? mix(c, textureLod(envB, envMapRotation * toPicture(d * flipB), lod).rgb, mixB) : c;
}
#endif
`;
/** People take their light from the picture of the room, a little darker towards the floor. */
const MOVING = `
vec3 out3 = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
float shade = mix(.62, 1., smoothstep(0., .9, vHigh));
irradiance += around(out3, ENVMAP_MAX_LOD) * PI * shade * 1.15;
vec3 ray = reflect(-geometryViewDir, geometryNormal);
ray = transformDirectionByInverseViewMatrix(normalize(mix(ray, geometryNormal, pow4(material.roughness))), viewMatrix);
radiance += around(ray, roughnessToMip(material.roughness)) * shade;
`;

const TABLE = 33;
const TONE_HEAD = `
uniform highp sampler3D tone;
uniform float exposure;
// The colour table comes from Blender, so the game shows the picture the house was designed with.
vec3 develop(vec3 c) {
  vec3 at = clamp((log2(max(c * exposure, 1e-6)) + 9.) / 14., 0., 1.);
  // Half a step of noise hides the steps between dark shades.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  return texture(tone, (at * ${TABLE - 1}. + .5) / ${TABLE}.).rgb + grain / 255.;
}
`;

/** Adds up the three kinds of light. Also smooths away the small steps that a stored picture has. */
const MIX = `
varying vec2 at;
uniform sampler2D pic[3];
uniform vec3 k[3];
uniform vec4 hue[3];
uniform vec2 dot1;
float even(sampler2D t, vec2 p, vec2 low, vec2 high) {
  float m = texture2D(t, clamp(p, low, high)).r, sum = m, n = 1.;
  for (int i = 0; i < 28; i++) {
    float r = float(i) * 2.399963;
    float q = texture2D(t, clamp(p + vec2(cos(r), sin(r)) * dot1 * sqrt(float(i) + .5) * 1.7, low, high)).r;
    float near = step(abs(q - m), .0135);
    sum += q * near;
    n += near;
  }
  return sum / n;
}
// Brightness fills the upper two thirds of the picture; below it are the shares of red and blue.
vec3 one(sampler2D t, vec4 h) {
  vec2 e = dot1 * .5;
  float y = even(t, vec2(at.x, (at.y * 2. + 1.) / 3.), vec2(0., 1. / 3.) + e, vec2(1.) - e);
  float r = h.x + h.y * even(t, vec2(at.x * .5, at.y / 3.), e, vec2(.5, 1. / 3.) - e);
  float b = h.z + h.w * even(t, vec2(at.x * .5 + .5, at.y / 3.), vec2(.5, 0.) + e, vec2(1., 1. / 3.) - e);
  return y * y * y * 3. * vec3(r, max(1. - r - b, 0.), b);
}
void main() { gl_FragColor = vec4(one(pic[0], hue[0]) * k[0] + one(pic[1], hue[1]) * k[1] + one(pic[2], hue[2]) * k[2], 1.); }`;

interface Shown { group: THREE.Group; room: Room; placed: Placed; env: THREE.Texture; light: THREE.Texture; weights: Light[] }

/** A house: prepared rooms put in their places, their light mixed for the hour, and the view outside. */
/** Once a picture is on the graphics chip, the phone need not keep a second copy of it. */
export const freed = (t: THREE.Texture) => {
  t.source.data = null;
  t.onUpdate = null;
};

export class World {
  readonly scene = new THREE.Scene();
  readonly envs: THREE.Texture[] = [];
  layout!: Layout;
  /** How many of the rooms are being drawn. */
  seen = 0;
  readonly exposure = { value: 1 };
  private bright = 1;
  /** 1: as usual. Less during a power cut. */
  dim = 1;
  private files!: Files;
  private readonly shown: Shown[] = [];
  private readonly tone = { value: null as THREE.Data3DTexture | null };
  private readonly garbage: { dispose(): void }[] = [];

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  async load(no: number, onPart: (part: number) => void, lite: boolean, signal: AbortSignal) {
    const get = async (f: string) => {
      const r = await fetch(BASE + f, { signal });
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r;
    };
    const files: Files = (this.files = await (await get('house.json')).json());
    const layout = (this.layout = design(no, files));
    const hour = files.times[layout.time];
    this.exposure.value = this.bright = hour.exposure;
    const names = layout.rooms.map((r) => r.name);
    const mats = new Set(names.flatMap((n) => files.rooms[n].parts.map((p) => p.mat)));
    const color = new Set([...mats].flatMap((m) => [files.mats[m].map, files.mats[m].shine]));
    const wanted = new Set(['sky']);
    for (const m of mats) for (const f of [files.mats[m].map, files.mats[m].orm, lite ? undefined : files.mats[m].nor, files.mats[m].shine]) if (f) wanted.add(f);
    for (const n of names) for (const l of LAYERS) wanted.add(`${n}_${l}`).add(`${n}_env_${l}`);
    let done = 0;
    const step = () => onPart(++done / (wanted.size + names.length + 1));
    const tex = new Map<string, THREE.Texture>();
    const bins = new Map<string, ArrayBuffer>();
    const picture = async (name: string) => {
      const img = new Image();
      img.src = `${BASE}${name}.webp`;
      await img.decode();
      const t = new THREE.Texture(img);
      if (name === 'sky' || color.has(name)) t.colorSpace = THREE.SRGBColorSpace;
      if (name === 'sky' || names.some((n) => name.startsWith(n + '_'))) {
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
      } else {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = lite ? 2 : 8;
      }
      t.needsUpdate = true;
      t.onUpdate = freed;
      tex.set(name, t);
      this.garbage.push(t);
    };
    // A few at a time: a phone that decodes everything at once can run out of memory.
    const queue: (() => Promise<unknown>)[] = [
      async () => {
        const table = (this.tone.value = new THREE.Data3DTexture(new Uint8Array(await (await get('colors.bin')).arrayBuffer()), TABLE, TABLE, TABLE));
        table.minFilter = table.magFilter = THREE.LinearFilter;
        table.unpackAlignment = 1;
        table.needsUpdate = true;
        this.garbage.push(table);
      },
      ...names.map((n) => async () => bins.set(n, await (await get(n + '.bin')).arrayBuffer())),
      ...[...wanted].map((f) => () => picture(f)),
    ];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let job = queue.shift(); job && !signal.aborted; job = queue.shift()) {
        await job();
        step();
      }
    }));
    signal.throwIfAborted();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    for (const placed of layout.rooms) {
      const room = files.rooms[placed.name];
      // The sun only reaches windows on its own side of the house.
      const weights = [hour.sky, placed.south ? hour.sun : ([0, 0, 0] as Light), hour.lamps];
      const mix = (kind: string, range: Range[]) => {
        const from = LAYERS.map((l) => tex.get(`${placed.name}_${kind}${l}`)!);
        const t = this.mix(from, weights.map((w, i) => new THREE.Vector3(...w).multiplyScalar(range[i][0])), range.map((g) => new THREE.Vector4(g[1], g[2], g[3], g[4])));
        from.forEach((f) => f.dispose());
        return t;
      };
      const flat = mix('env_', room.env);
      flat.texture.mapping = THREE.EquirectangularReflectionMapping;
      const env = pmrem.fromEquirectangular(flat.texture);
      flat.dispose();
      const light = mix('', room.light);
      this.garbage.push(env, light);
      this.envs.push(env.texture);
      const shown: Shown = { group: new THREE.Group(), room, placed, env: env.texture, light: light.texture, weights };
      this.furnish(shown, bins.get(placed.name)!, tex, lite, hour.lamps);
      this.backing(shown);
      this.shown.push(shown);
      this.scene.add(shown.group);
    }
    pmrem.dispose();
    this.sky(tex.get('sky')!, new THREE.Vector3(...hour.view).multiplyScalar(files.glow));
    // Send everything to the graphics chip now, so the first steps are smooth.
    for (const [n, t] of tex) if (!names.some((r) => n.startsWith(r + '_'))) this.renderer.initTexture(t);
  }

  private mix(from: THREE.Texture[], k: THREE.Vector3[], hue: THREE.Vector4[]) {
    const { width, height } = from[0].image as HTMLImageElement;
    const target = new THREE.WebGLRenderTarget(width, (height * 2) / 3, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    const m = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { pic: { value: from }, k: { value: k }, hue: { value: hue }, dot1: { value: new THREE.Vector2(1 / width, 1 / height) } },
      vertexShader: 'varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: MIX,
    });
    const g = new THREE.PlaneGeometry(2, 2);
    const s = new THREE.Mesh(g, m);
    s.frustumCulled = false;
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(s, new THREE.Camera());
    this.renderer.setRenderTarget(before);
    g.dispose();
    m.dispose();
    return target;
  }

  /** Makes the meshes of one room. */
  private furnish(to: Shown, bin: ArrayBuffer, tex: Map<string, THREE.Texture>, lite: boolean, lamps: Light) {
    const ready = new Map<string, THREE.Material>();
    const { placed } = to;
    const place = new THREE.Matrix4().makeTranslation(placed.x, 0, placed.z).scale(new THREE.Vector3(placed.flipX, 1, placed.flipZ).divideScalar(this.files.unit));
    for (const p of to.room.parts) {
      const key = `${p.mat} ${p.lit}`;
      let m = ready.get(key);
      if (!m) ready.set(key, (m = this.material(p, to, tex, lite, lamps)));
      const g = new THREE.BufferGeometry();
      let at = p.at;
      const take = (bytes: number) => {
        const from = at;
        at += Math.ceil(bytes / 4) * 4;
        return from;
      };
      // Graphics chips want points on whole multiples of four bytes; the files leave the gaps out.
      const spread = <T extends Int16Array | Int8Array>(from: T, out: T) => {
        for (let i = 0, j = 0; i < p.n * 3; i += 3, j += 4) {
          out[j] = from[i];
          out[j + 1] = from[i + 1];
          out[j + 2] = from[i + 2];
        }
        return out;
      };
      g.setAttribute('position', new THREE.BufferAttribute(spread(new Int16Array(bin, take(p.n * 6), p.n * 3), new Int16Array(p.n * 4)), 4));
      g.setAttribute('normal', new THREE.BufferAttribute(spread(new Int8Array(bin, take(p.n * 3), p.n * 3), new Int8Array(p.n * 4)), 4, true));
      const packed = new Uint16Array(bin, take(p.n * 4), p.n * 2);
      const uv = new Float32Array(p.n * 2);
      for (let i = 0; i < uv.length; i++) uv[i] = p.uv[i & 1] + (packed[i] / 65535) * p.uv[2];
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      if (p.lit === 'map') g.setAttribute('lit', new THREE.BufferAttribute(new Uint16Array(bin, take(p.n * 4), p.n * 2), 2, true));
      else {
        const lit = new Uint16Array(p.n * 4);
        if (p.lit === 'point') {
          const layers = to.weights.map((w) => ({ w, a: new Uint8Array(bin, take(p.n * 4), p.n * 4) }));
          for (let i = 0; i < p.n * 4; i += 4) for (let c = 0; c < 3; c++) {
            let v = 0;
            for (const { w, a } of layers) if (w[c]) v += (a[i + c] / 255) * 2 ** (a[i + 3] - 128) * w[c];
            lit[i + c] = Math.sqrt(Math.min(1, v / TOP)) * 65535 + 0.5;
          }
        }
        g.setAttribute('lit', new THREE.BufferAttribute(lit, 4, true));
      }
      g.setIndex(new THREE.BufferAttribute(p.wide ? new Uint32Array(bin, take(p.i * 4), p.i) : new Uint16Array(bin, take(p.i * 2), p.i), 1));
      const mesh = new THREE.Mesh(g, m);
      mesh.matrix.copy(place);
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = this.files.mats[p.mat].glass ? 2 : 0;
      to.group.add(mesh);
      this.garbage.push(g);
    }
  }

  private material(p: Part, to: Shown, tex: Map<string, THREE.Texture>, lite: boolean, lamps: Light): THREE.Material {
    const d = this.files.mats[p.mat];
    if (d.glow) {
      // Neon signs and screens keep their own colour at every hour.
      const m = new THREE.MeshBasicMaterial(d.neon ? { color: new THREE.Color(...d.color), map: tex.get(d.map ?? '') ?? null } : { color: new THREE.Color(7 * lamps[0], 5.2 * lamps[1], 3.3 * lamps[2]) });
      m.onBeforeCompile = (s) => this.develop(s);
      this.garbage.push(m);
      return m;
    }
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(...d.color), roughness: d.rough, metalness: d.metal,
      map: tex.get(d.map ?? '') ?? null, roughnessMap: tex.get(d.orm ?? '') ?? null, metalnessMap: d.plain ? null : (tex.get(d.orm ?? '') ?? null),
      normalMap: lite ? null : (tex.get(d.nor ?? '') ?? null), envMap: to.env, envMapIntensity: 1,
      side: d.double ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (d.shine) {
      m.emissiveMap = tex.get(d.shine)!;
      m.emissive.setRGB(7 * lamps[0], 5.2 * lamps[1], 3.3 * lamps[2]);
    }
    if (d.nor) m.normalScale.setScalar(0.9);
    if (d.cut) {
      m.alphaTest = 0.5;
      m.alphaToCoverage = true;
    }
    if (d.glass) {
      // Clear glass only adds its reflection.
      m.transparent = true;
      m.opacity = 0.12;
      m.color.setScalar(0.02);
      m.depthWrite = false;
      m.side = THREE.DoubleSide;
    }
    const { placed, room } = to;
    m.defines = { ...m.defines, ...(p.lit === 'map' ? { LIT_MAP: '' } : {}), ...(lite ? { LITE: '' } : {}) };
    const own = {
      lit: { value: to.light }, roomSize: { value: new THREE.Vector3(room.size[0], HEIGHT, room.size[1]) }, roomEye: { value: new THREE.Vector3(...room.eye) },
      flip: { value: new THREE.Vector3(placed.flipX, 1, placed.flipZ) }, roomAt: { value: new THREE.Vector3(placed.x, 0, placed.z) },
    };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, own);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec3 roomAt, flip;' + VERTEX_HEAD)
        .replace('#include <project_vertex>', `#include <project_vertex>\nvPlace = ((modelMatrix * vec4(transformed, 1.)).xyz - roomAt) * flip;\nvLit = lit${p.lit === 'map' ? '' : '.rgb'};`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>' + FRAGMENT_HEAD)
        .replace('#include <lights_fragment_maps>', LIGHTS);
      this.develop(s);
    };
    m.customProgramCacheKey = () => `house ${p.lit} ${lite}`;
    this.garbage.push(m);
    return m;
  }

  /** Lights something that moves through the house: a person or what they hold. The material's envMap is the room they are in. */
  dress(m: THREE.MeshStandardMaterial, own: Record<'envB' | 'mixB' | 'flipA' | 'flipB' | 'glow' | 'tint' | 'flash' | 'flashAt', { value: unknown }>) {
    m.envMap = this.envs[0];
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, own);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHigh;\nvarying vec3 vAt;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.)).xyz;\nvHigh = vAt.y;');
      s.fragmentShader = s.fragmentShader
        .replace('void main() {', MOVING_HEAD + 'void main() {')
        .replace('#include <lights_fragment_maps>', MOVING)
        .replace('#include <opaque_fragment>', `float rim = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 2.2);
          if (flash > .003) {
            vec3 way = flashAt - vAt;
            float near = max(dot(way, way), .03);
            float lit = max(0., dot(transformNormalByInverseViewMatrix(normal, viewMatrix), way / sqrt(near)) * .75 + .25);
            outgoingLight += diffuseColor.rgb * vec3(1., .66, .36) * flash * lit / (near * 2.2 + .12);
          }
          outgoingLight += tint * glow * (rim * 1.6 + .08);\n#include <opaque_fragment>`);
      this.develop(s);
    };
    m.customProgramCacheKey = () => 'moving';
  }

  /** The surface a line meets first, among the rooms on show. */
  touch(ray: THREE.Raycaster): { point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    let best: THREE.Intersection | null = null;
    for (const { group } of this.shown) {
      if (!group.visible) continue;
      const [h] = ray.intersectObject(group, true);
      if (h?.face && (!best || h.distance < best.distance)) best = h;
    }
    if (!best) return null;
    const normal = best.face!.normal.clone().transformDirection(best.object.matrixWorld);
    if (normal.dot(ray.ray.direction) > 0) normal.negate();
    return { point: best.point, normal, distance: best.distance };
  }

  /** Whether the room at this place is being drawn. */
  darken(dim: number) {
    this.dim = dim;
    this.exposure.value = this.bright * dim;
  }
  shows(x: number, z: number) {
    const r = this.roomAt(x, z);
    return r < 0 || this.shown[r].group.visible;
  }

  /** Replaces the usual tone mapping of a material with the colour table. */
  private develop(s: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string }) {
    s.uniforms.tone = this.tone;
    s.uniforms.exposure = this.exposure;
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', `${TONE_HEAD}void main() {`)
      .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = develop(gl_FragColor.rgb);')
      .replace('#include <colorspace_fragment>', '');
  }

  private sky(map: THREE.Texture, glow: THREE.Vector3) {
    const g = new THREE.SphereGeometry(60, 32, 16);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { map: { value: map }, glow: { value: glow }, tone: this.tone, exposure: this.exposure },
      vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `${TONE_HEAD}varying vec3 d;uniform sampler2D map;uniform vec3 glow;void main(){vec3 n=normalize(d);
        gl_FragColor=vec4(texture2D(map,vec2(atan(n.x,-n.z)/6.2831853+.5,asin(n.y)/3.14159265+.5)).rgb*glow,1.);gl_FragColor.rgb=develop(gl_FragColor.rgb);}`,
    });
    const s = new THREE.Mesh(g, m);
    s.position.set(5, 1.35, -5.8);
    this.scene.add(s);
    this.garbage.push(g, m);
  }

  /** A dark layer behind the walls: the sky may only show through windows, never through a hairline gap. */
  private backing({ group, room, placed }: Shown) {
    const m = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(.2,.165,.125,1.);}',
    });
    this.garbage.push(m);
    const [long, deep] = room.size;
    const top = HEIGHT + 0.05;
    const { way: [a, b, high], side: [c, d, tall] } = this.files;
    const hall = placed.name.startsWith('hall');
    const windows = room.windows.map(([p, q, lo, hi]) => [p, q, lo - 0.05, hi]);
    const ways = hall ? [[a, b, -0.1, high], [long - b, long - a, -0.1, high]] : [[a, b, -0.1, high]];
    const stand = new THREE.Matrix4().makeTranslation(placed.x, 0, placed.z).scale(new THREE.Vector3(placed.flipX, 1, placed.flipZ));
    const add = (g: THREE.BufferGeometry, turn: THREE.Matrix4) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.multiplyMatrices(stand, turn);
      group.add(mesh);
      this.garbage.push(g);
    };
    const wall = (len: number, holes: number[][], turn: THREE.Matrix4) => {
      const s = new THREE.Shape([[-0.03, -0.2], [len + 0.03, -0.2], [len + 0.03, top], [-0.03, top]].map(([x, y]) => new THREE.Vector2(x, y)));
      for (const [p, q, lo, hi] of holes) s.holes.push(new THREE.Path([[p, lo], [q, lo], [q, hi], [p, hi]].map(([x, y]) => new THREE.Vector2(x, y))));
      add(new THREE.ShapeGeometry(s), turn);
    };
    const move = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
    // Turned walls run from south to north.
    const turned = (x: number) => move(x, 0, 0).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    wall(long, hall ? ways : windows, move(0, 0, 0.012));
    wall(long, ways, move(0, 0, -deep - 0.03));
    wall(deep, hall ? windows : [], turned(-0.02));
    wall(deep, hall ? [] : [[c, d, -0.1, tall]], turned(long + 0.03));
    for (const y of [-0.03, top]) add(new THREE.PlaneGeometry(long + 0.06, deep + 0.06), move(long / 2, y, -deep / 2).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
  }

  /** Draws only the rooms that can be seen from here, through the openings. */
  look(camera: THREE.PerspectiveCamera) {
    const { doors, rooms } = this.layout;
    const { x, z } = camera.position;
    const on = new Set<number>();
    const p = new THREE.Vector4();
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const walk = (room: number, box: number[], depth: number) => {
      on.add(room);
      if (depth > 4) return;
      for (const door of doors) {
        if (!door.rooms.includes(room)) continue;
        const next = door.rooms[0] === room ? door.rooms[1] : door.rooms[0];
        const [x0, x1, z0, z1] = door.area;
        let to = [1, -1, 1, -1];
        let behind = 0;
        for (const px of [x0, x1]) for (const py of [0, door.height]) for (const pz of [z0, z1]) {
          p.set(px, py, pz, 1).applyMatrix4(view);
          if (p.w < 0.05) behind++;
          else to = [Math.min(to[0], p.x / p.w), Math.max(to[1], p.x / p.w), Math.min(to[2], p.y / p.w), Math.max(to[3], p.y / p.w)];
        }
        if (behind === 8) continue;
        // Partly behind the eye: it may cover anything that was visible so far.
        if (behind) to = box;
        const seen = [Math.max(box[0], to[0]), Math.min(box[1], to[1]), Math.max(box[2], to[2]), Math.min(box[3], to[3])];
        if (seen[0] < seen[1] && seen[2] < seen[3]) walk(next, seen, depth + 1);
      }
    };
    const here = rooms.findIndex((r) => x >= r.area[0] && x <= r.area[1] && z >= r.area[2] && z <= r.area[3]);
    const full = [-1, 1, -1, 1];
    if (here >= 0) walk(here, full, 0);
    else {
      // Standing in a doorway: both sides are visible.
      const door = doors.find(({ area: [a, b, c, d] }) => x >= a && x <= b && z >= c && z <= d);
      for (const r of door ? door.rooms : rooms.keys()) walk(r, full, 1);
    }
    this.shown.forEach((s, i) => (s.group.visible = on.has(i)));
    this.seen = on.size;
  }

  roomAt(x: number, z: number) {
    return this.layout.rooms.findIndex(({ area: [a, b, c, d] }) => x >= a && x <= b && z >= c && z <= d);
  }

  /** Every room, for checks that need more than one house. */
  get rules(): Rules {
    return this.files;
  }

  dispose() {
    this.garbage.splice(0).forEach((g) => g.dispose());
    this.scene.clear();
  }
}
