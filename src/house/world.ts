import * as THREE from 'three';

/** Address of the prepared house. The number changes with the files, so phones may keep them for good. */
const BASE = './house/1/';

export type Area = [x0: number, x1: number, z0: number, z1: number];
interface Mat { color: [number, number, number]; rough: number; metal: number; map?: string; nor?: string; orm?: string; plain?: 1; cut?: 1; double?: 1; glow?: 1; glass?: 1 }
interface Part { room: number; mat: string; lit: 'map' | 'point' | 'none'; n: number; i: number; wide: 0 | 1; at: number }
export interface Plan {
  unit: number; light: number; sun: number; glow: number; names: string[]; rooms: Area[]; doors: Area[]; blocks: [...Area, number][];
  windows: [side: 'south' | 'west', a: number, b: number, low: number, high: number][];
  mats: Record<string, Mat>; parts: Part[];
}

const HEIGHT = 2.7;
/** Where each room's reflections were taken from. */
const EYES = [new THREE.Vector3(2.2, 1.35, -2.2), new THREE.Vector3(8.3, 1.35, -2.3), new THREE.Vector3(5.9, 1.35, -5.55)];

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
uniform vec3 roomMin, roomMax, roomEye;
uniform float lightScale;
#ifdef LIT_MAP
varying vec2 vLit;
uniform sampler2D lit, litSun;
uniform float sunScale;
#else
varying vec3 vLit;
uniform float sunScale;
#endif
// The pictures were taken facing north.
vec3 toPicture(vec3 d) { return vec3(-d.z, d.y, d.x); }
`;
/** Light comes from the prepared bake; reflections come from the room's own picture, corrected for where you stand. */
const LIGHTS = `
#ifdef LIT_MAP
vec3 baked = texture2D(lit, vLit).rgb * lightScale + texture2D(litSun, vLit).rgb * sunScale;
#else
vec3 baked = vLit * vLit * sunScale;
#endif
#ifdef USE_ENVMAP
vec3 bumped = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
#if defined(USE_NORMALMAP_TANGENTSPACE) && !defined(LITE)
vec3 flatN = transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
vec3 a = textureLod(envMap, envMapRotation * toPicture(bumped), ENVMAP_MAX_LOD).rgb;
vec3 b = textureLod(envMap, envMapRotation * toPicture(flatN), ENVMAP_MAX_LOD).rgb;
baked *= clamp((a + .004) / (b + .004), .6, 1.6);
#endif
vec3 ray = reflect(-geometryViewDir, geometryNormal);
ray = normalize(mix(ray, geometryNormal, pow4(material.roughness)));
ray = transformDirectionByInverseViewMatrix(ray, viewMatrix);
vec3 from = clamp(vPlace, roomMin + .01, roomMax - .01);
vec3 far = max((roomMax - from) / ray, (roomMin - from) / ray);
ray = from + ray * min(min(far.x, far.y), far.z) - roomEye;
// Dark corners must not shine.
float open = clamp(dot(baked, vec3(.3, .55, .15)) * 2.2, .06, 1.);
radiance += textureLod(envMap, envMapRotation * toPicture(ray), roughnessToMip(material.roughness)).rgb * envMapIntensity * open;
#endif
irradiance += baked * PI;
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

/** The prepared house: geometry, materials, baked light and the view outside. */
export class World {
  readonly scene = new THREE.Scene();
  readonly envs: THREE.Texture[] = [];
  plan!: Plan;
  readonly exposure = { value: 1.07 };
  private readonly tone = { value: null as THREE.Data3DTexture | null };
  private readonly garbage: { dispose(): void }[] = [];

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  async load(onPart: (part: number) => void, lite: boolean, signal: AbortSignal) {
    const get = async (f: string) => {
      const r = await fetch(BASE + f, { signal });
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r;
    };
    const plan: Plan = (this.plan = await (await get('house.json')).json());
    const files = new Set(['light', 'sun', 'sky', ...plan.names.map((n) => 'env_' + n)]);
    for (const m of Object.values(plan.mats)) for (const f of [m.map, m.orm, m.nor]) if (f) files.add(f);
    let done = 0;
    const step = () => onPart(++done / (files.size + 1));
    const table = (this.tone.value = new THREE.Data3DTexture(new Uint8Array(await (await get('colors.bin')).arrayBuffer()), TABLE, TABLE, TABLE));
    table.minFilter = table.magFilter = THREE.LinearFilter;
    table.unpackAlignment = 1;
    table.needsUpdate = true;
    this.garbage.push(table);
    const color = new Set(Object.values(plan.mats).map((m) => m.map));
    const tex = new Map<string, THREE.Texture>();
    const picture = async (name: string) => {
      const img = new Image();
      img.src = `${BASE}${name}.webp`;
      await img.decode();
      const t = new THREE.Texture(img);
      const special = name === 'light' || name === 'sun' || name === 'sky' || name.startsWith('env_');
      t.colorSpace = special || color.has(name) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (!special) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = lite ? 2 : 8;
      } else if (name !== 'light' && name !== 'sun') {
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        if (name !== 'sky') t.mapping = THREE.EquirectangularReflectionMapping;
      }
      t.needsUpdate = true;
      tex.set(name, t);
      this.garbage.push(t);
      step();
    };
    // A few at a time: a phone that decodes everything at once can run out of memory.
    const queue = [...files];
    const [bin] = await Promise.all([
      get('house.bin').then((r) => r.arrayBuffer()).then((b) => (step(), b)),
      ...Array.from({ length: 6 }, async () => {
        for (let f = queue.shift(); f && !signal.aborted; f = queue.shift()) await picture(f);
      }),
    ]);
    signal.throwIfAborted();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    for (const n of plan.names) {
      const t = pmrem.fromEquirectangular(tex.get('env_' + n)!);
      this.garbage.push(t);
      this.envs.push(t.texture);
    }
    pmrem.dispose();

    const ready = new Map<string, THREE.Material>();
    for (const p of plan.parts) {
      const key = `${p.room} ${p.mat} ${p.lit}`;
      let m = ready.get(key);
      if (!m) ready.set(key, (m = this.material(p, tex, lite)));
      const g = new THREE.BufferGeometry();
      let at = p.at;
      const block = <T>(make: (b: ArrayBuffer, o: number, n: number) => T, bytes: number, n: number) => {
        const a = make(bin, at, n);
        at += Math.ceil(bytes / 4) * 4;
        return a;
      };
      g.setAttribute('position', new THREE.BufferAttribute(block((b, o, n) => new Int16Array(b, o, n), p.n * 8, p.n * 4), 4));
      g.setAttribute('normal', new THREE.BufferAttribute(block((b, o, n) => new Int8Array(b, o, n), p.n * 4, p.n * 4), 4, true));
      g.setAttribute('uv', new THREE.BufferAttribute(block((b, o, n) => new Float32Array(b, o, n), p.n * 8, p.n * 2), 2));
      if (p.lit === 'map') g.setAttribute('lit', new THREE.BufferAttribute(block((b, o, n) => new Uint16Array(b, o, n), p.n * 4, p.n * 2), 2, true));
      else g.setAttribute('lit', new THREE.BufferAttribute(block((b, o, n) => new Uint16Array(b, o, n), p.n * 8, p.n * 4), 4, true));
      g.setIndex(new THREE.BufferAttribute(p.wide ? block((b, o, n) => new Uint32Array(b, o, n), p.i * 4, p.i) : block((b, o, n) => new Uint16Array(b, o, n), p.i * 2, p.i), 1));
      const mesh = new THREE.Mesh(g, m);
      mesh.scale.setScalar(1 / plan.unit);
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = plan.mats[p.mat].glass ? 2 : 0;
      this.scene.add(mesh);
      this.garbage.push(g);
    }
    this.sky(tex.get('sky')!, plan.glow);
    this.backing();
    // Send everything to the graphics chip now, so the first steps are smooth.
    for (const t of tex.values()) if (t.mapping !== THREE.EquirectangularReflectionMapping) this.renderer.initTexture(t);
  }

  private material(p: Part, tex: Map<string, THREE.Texture>, lite: boolean): THREE.Material {
    const d = this.plan.mats[p.mat];
    if (d.glow) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 5.2, 3.3) });
      m.onBeforeCompile = (s) => this.develop(s);
      this.garbage.push(m);
      return m;
    }
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(...d.color), roughness: d.rough, metalness: d.metal,
      map: tex.get(d.map ?? '') ?? null, roughnessMap: tex.get(d.orm ?? '') ?? null, metalnessMap: d.plain ? null : (tex.get(d.orm ?? '') ?? null),
      normalMap: lite ? null : (tex.get(d.nor ?? '') ?? null), envMap: this.envs[p.room], envMapIntensity: this.plan.glow,
      side: d.double ? THREE.DoubleSide : THREE.FrontSide,
    });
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
    const [x0, x1, z0, z1] = this.plan.rooms[p.room];
    m.defines = { ...m.defines, ...(p.lit === 'map' ? { LIT_MAP: '' } : {}), ...(lite ? { LITE: '' } : {}) };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        lit: { value: tex.get('light') }, litSun: { value: tex.get('sun') }, lightScale: { value: this.plan.light }, sunScale: { value: this.plan.sun },
        roomMin: { value: new THREE.Vector3(x0, 0, z0) }, roomMax: { value: new THREE.Vector3(x1, HEIGHT, z1) }, roomEye: { value: EYES[p.room] },
      });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>' + VERTEX_HEAD)
        .replace('#include <project_vertex>', `#include <project_vertex>\nvPlace = (modelMatrix * vec4(transformed, 1.)).xyz;\nvLit = lit${p.lit === 'map' ? '' : '.rgb'};`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>' + FRAGMENT_HEAD)
        .replace('#include <lights_fragment_maps>', LIGHTS);
      this.develop(s);
    };
    m.customProgramCacheKey = () => `house ${p.lit} ${lite}`;
    this.garbage.push(m);
    return m;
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

  private sky(map: THREE.Texture, glow: number) {
    const g = new THREE.SphereGeometry(60, 32, 16);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { map: { value: map }, glow: { value: glow }, tone: this.tone, exposure: this.exposure },
      vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `${TONE_HEAD}varying vec3 d;uniform sampler2D map;uniform float glow;void main(){vec3 n=normalize(d);
        gl_FragColor=vec4(texture2D(map,vec2(atan(n.x,-n.z)/6.2831853+.5,asin(n.y)/3.14159265+.5)).rgb*glow,1.);gl_FragColor.rgb=develop(gl_FragColor.rgb);}`,
    });
    const s = new THREE.Mesh(g, m);
    s.position.set(5, 1.35, -3);
    this.scene.add(s);
    this.garbage.push(g, m);
  }

  /** A dark layer behind the walls: the sky may only show through windows, never through a hairline gap. */
  private backing() {
    const m = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(.3,.25,.19,1.);}',
    });
    const [far, deep, top] = [10.4, 6.7, HEIGHT + 0.06];
    const wall = (side: 'south' | 'west' | '', len: number) => {
      const s = new THREE.Shape([[-0.3, -0.2], [len, -0.2], [len, top], [-0.3, top]].map(([x, y]) => new THREE.Vector2(x, y)));
      for (const [w, a, b, lo, hi] of this.plan.windows) if (w === side) s.holes.push(new THREE.Path([[a, lo - 0.05], [b, lo - 0.05], [b, hi], [a, hi]].map(([x, y]) => new THREE.Vector2(x, y))));
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(s), m);
      this.garbage.push(mesh.geometry);
      this.scene.add(mesh);
      return mesh;
    };
    wall('south', far).position.z = 0.012;
    wall('', far).position.z = -deep;
    // Turned walls run along the house from south to north.
    const west = wall('west', deep);
    west.rotation.y = Math.PI / 2;
    west.position.x = -0.012;
    const east = wall('', deep);
    east.rotation.y = Math.PI / 2;
    east.position.x = far - 0.1;
    for (const y of [-0.03, top]) {
      const g = new THREE.PlaneGeometry(far + 0.6, deep + 0.6);
      const mesh = new THREE.Mesh(g, m);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(far / 2, y, -deep / 2);
      this.garbage.push(g);
      this.scene.add(mesh);
    }
    this.garbage.push(m);
  }

  roomAt(x: number, z: number) {
    const i = this.plan.rooms.findIndex(([a, b, c, d]) => x >= a && x <= b && z >= c && z <= d);
    return i;
  }

  dispose() {
    this.garbage.splice(0).forEach((g) => g.dispose());
    this.scene.clear();
  }
}
