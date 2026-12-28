import * as THREE from 'three';
import type { Boost, PowerKind } from '../net';
import type { World } from './world';

export const TINT: Record<Exclude<PowerKind, 'dark'>, number> = { health: 0x35e08a, double: 0xff4a2e, shield: 0x4aa8ff, fast: 0xffd23c, gold: 0xffb21a, crown: 0xffc02e };
/** The outline of each sign, in a box of 100. The same shapes are drawn on the screen. */
export const SIGNS: Record<Exclude<PowerKind, 'dark'>, [number, number][]> = {
  health: [[35, 8], [65, 8], [65, 35], [92, 35], [92, 65], [65, 65], [65, 92], [35, 92], [35, 65], [8, 65], [8, 35], [35, 35]],
  double: [[62, 4], [18, 56], [45, 56], [36, 96], [82, 40], [55, 40]],
  shield: [[50, 5], [88, 20], [85, 58], [50, 96], [15, 58], [12, 20]],
  fast: [[8, 14], [46, 14], [92, 50], [46, 86], [8, 86], [42, 50]],
  gold: [[50, 3], [62, 36], [97, 38], [70, 59], [80, 94], [50, 74], [20, 94], [30, 59], [3, 38], [38, 36]],
  crown: [[10, 86], [6, 30], [31, 54], [50, 12], [69, 54], [94, 30], [90, 86]],
};
export const sign = (kind: Boost | 'health' | 'crown') => `M${SIGNS[kind].map((p) => p.join(' ')).join('L')}Z`;

/** A sign with some body to it. */
const solid = (kind: Exclude<PowerKind, 'dark'>) => new THREE.ExtrudeGeometry(new THREE.Shape(SIGNS[kind].map(([x, y]) => new THREE.Vector2((x - 50) / 215, (50 - y) / 215))),
  { depth: 0.05, bevelSize: 0.014, bevelThickness: 0.018, bevelSegments: 2, curveSegments: 1 }).translate(0, 0, -0.025);

const SHINE = {
  vertexShader: 'varying vec3 n,v;void main(){n=normalMatrix*normal;vec4 p=modelViewMatrix*vec4(position,1.);v=-p.xyz;gl_Position=projectionMatrix*p;}',
  fragmentShader: `varying vec3 n,v;uniform vec3 tint;uniform float k;void main(){vec3 a=normalize(n),b=normalize(v);float up=a.y*.5+.5,rim=pow(1.-abs(dot(a,b)),2.),hot=pow(max(0.,dot(a,normalize(b+vec3(.2,.9,.3)))),24.);
    gl_FragColor=vec4(tint*(.3+.75*up)+mix(tint,vec3(1.),.6)*rim*.7+hot*.8,k);
    #include <colorspace_fragment>
  }`,
};
/** Five points with a pearl on each, and red stones around the band. */
function crownShape() {
  const wall = new THREE.CylinderGeometry(0.118, 0.1, 0.13, 60, 6, true);
  const p = wall.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const up = p.getY(i) / 0.13 + 0.5;
    const turn = ((Math.atan2(p.getX(i), p.getZ(i)) / (Math.PI * 2) + 1) * 5) % 1;
    p.setY(i, up * (0.055 + 0.085 * Math.abs(turn * 2 - 1) ** 1.3));
  }
  wall.computeVertexNormals();
  return wall;
}
const at = (i: number, r: number, y: number) => new THREE.Vector3(Math.sin((i * Math.PI) / 5) * r, y, Math.cos((i * Math.PI) / 5) * r);
export class Crown {
  readonly root = new THREE.Group();
  private readonly shapes: THREE.BufferGeometry[];
  readonly mats: THREE.ShaderMaterial[];
  constructor(k = { value: 1 }) {
    // Darker inside, and with a stronger shine than the other signs.
    const metal = SHINE.fragmentShader.replace('gl_FragColor=', 'up=gl_FrontFacing?up*.8+.25*abs(dot(a,b))+hot*.6:.04;gl_FragColor=');
    const paint = (tint: number, side: THREE.Side = THREE.FrontSide) => new THREE.ShaderMaterial({ ...SHINE, fragmentShader: metal, uniforms: { tint: { value: new THREE.Color(tint) }, k }, transparent: true, side });
    const [gold, pearl, ruby] = (this.mats = [paint(0xffb41f, THREE.DoubleSide), paint(0xfff2cf), paint(0xd3132c)]);
    const [wall, ring, ball, stone] = (this.shapes = [crownShape(), new THREE.TorusGeometry(0.102, 0.0085, 8, 40).rotateX(Math.PI / 2), new THREE.SphereGeometry(0.0125, 12, 8), new THREE.OctahedronGeometry(0.0135)]);
    this.root.add(new THREE.Mesh(wall, gold), new THREE.Mesh(ring, gold), new THREE.Mesh(ring, gold).translateY(0.036));
    for (let i = 0; i < 10; i++) {
      const gem = new THREE.Mesh(i % 2 ? ball : stone, i % 2 ? pearl : ruby);
      gem.position.copy(i % 2 ? at(i, 0.108, 0.02) : at(i, 0.109, 0.02));
      if (i % 2) gem.scale.setScalar(0.62);
      this.root.add(gem);
    }
    for (let i = 0; i < 5; i++) {
      const tip = new THREE.Mesh(ball, pearl);
      tip.position.copy(at(i * 2, 0.119, 0.146));
      this.root.add(tip);
    }
  }
  dispose() {
    this.root.removeFromParent();
    for (const x of [...this.shapes, ...this.mats]) x.dispose();
  }
}

/** A sign everyone sees through the walls. */
export function pin(kind: 'gold' | 'crown') {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d')!;
  const line = new Path2D('M8 8H92V72H62L50 94L38 72H8Z');
  g.translate(8, 8);
  g.scale(0.8, 0.8);
  g.lineWidth = 12;
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(8,14,17,.9)';
  g.stroke(line);
  g.fillStyle = '#ffc02e';
  g.fill(line);
  g.fillStyle = '#141d20';
  g.translate(22, 12);
  g.scale(0.56, 0.56);
  g.fill(new Path2D(sign(kind)));
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, sizeAttenuation: false }));
  sprite.scale.setScalar(0.1);
  sprite.renderOrder = 20;
  return sprite;
}

interface Item { crown?: Crown;  kind: Exclude<PowerKind, 'dark'>; root: THREE.Group; turn: THREE.Object3D; mats: THREE.Material[]; born: number; gone: number; x: number; z: number; beacon: THREE.Sprite | null }
export interface Lying { n: number; kind: PowerKind; x: number; z: number }

/** The powers that lie about in the house: they float, turn and shine, also in the dark. */
export class Powers {
  /** Somebody took it. */
  onTaken: (x: number, z: number, kind: PowerKind) => void = () => {};
  private readonly items = new Map<string, Item>();
  private readonly shapes = new Map<PowerKind, THREE.BufferGeometry>();
  private readonly band = new THREE.BoxGeometry(0.07, 0.345, 0.345);
  private readonly star = solid('gold');
  private readonly disc = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  constructor(private readonly world: World, private readonly dot: THREE.Texture) {}

  private shape(kind: Item['kind']) {
    let g = this.shapes.get(kind);
    if (!g && kind === 'gold') this.shapes.set(kind, (g = new THREE.BoxGeometry(0.4, 0.32, 0.32)));
    if (!g) {
      g = solid(kind);
      this.shapes.set(kind, g);
    }
    return g;
  }

  /** What lies there now. */
  set(all: Lying[], now: number) {
    const key = (p: Lying) => `${p.n} ${p.kind} ${p.x} ${p.z}`;
    const here = new Set(all.map(key));
    for (const [k, i] of this.items) if (!here.has(k) && !i.gone) {
      i.gone = now;
      this.onTaken(i.x, i.z, i.kind);
    }
    for (const p of all) if (p.kind !== 'dark' && !this.items.has(key(p))) this.items.set(key(p), this.make(p.kind, p.x, p.z, now));
  }

  private make(kind: Item['kind'], x: number, z: number, now: number): Item {
    const color = new THREE.Color(TINT[kind]);
    const root = new THREE.Group();
    root.position.set(x, 0, z);
    const body = new THREE.ShaderMaterial({ ...SHINE, uniforms: { tint: { value: color }, k: { value: 1 } }, transparent: true });
    const crown = kind === 'crown' ? new Crown(body.uniforms.k) : undefined;
    const turn = crown?.root ?? new THREE.Mesh(this.shape(kind), body);
    const big = kind === 'gold' || kind === 'crown';
    const light = (opacity: number) => new THREE.MeshBasicMaterial({ map: this.dot, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const pool = new THREE.Mesh(this.disc, light(0.55));
    pool.scale.setScalar(big ? 2.4 : 1.35);
    pool.position.y = 0.025;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    halo.scale.setScalar(big ? 1.5 : 0.85);
    halo.position.y = 0.85;
    const mats: THREE.Material[] = [body, pool.material, halo.material];
    root.add(pool, halo, turn);
    if (kind === 'gold') {
      // Dark iron bands and a star on both long sides.
      const iron = new THREE.ShaderMaterial({ ...SHINE, uniforms: { tint: { value: new THREE.Color(0x2a2f36) }, k: body.uniforms.k }, transparent: true });
      const pale = new THREE.ShaderMaterial({ ...SHINE, uniforms: { tint: { value: new THREE.Color(0xfff0b8) }, k: body.uniforms.k }, transparent: true });
      for (const x of [-0.14, 0.14]) turn.add(new THREE.Mesh(this.band, iron).translateX(x));
      const lid = new THREE.Mesh(this.band, iron);
      lid.scale.set(5.9, 0.12, 1.005);
      lid.position.y = 0.07;
      turn.add(lid);
      for (const side of [1, -1]) {
        const star = new THREE.Mesh(this.star, pale);
        star.scale.setScalar(0.42);
        star.position.set(0, -0.03, side * 0.165);
        turn.add(star);
      }
      mats.push(iron, pale);
    }
    let beacon: THREE.Sprite | null = null;
    if (kind === 'gold' || kind === 'crown') {
      beacon = pin(kind);
      beacon.position.y = 1.55;
      root.add(beacon);
      mats.push(beacon.material);
    }
    this.world.scene.add(root);
    return { crown, kind, root, turn, mats, born: now, gone: 0, x, z, beacon };
  }

  frame(now: number, eye: THREE.Vector3) {
    for (const [k, i] of this.items) {
      const age = (now - i.born) / 1000;
      const out = i.gone ? (now - i.gone) / 320 : 0;
      if (out >= 1) {
        this.drop(i);
        this.items.delete(k);
        continue;
      }
      const seen = this.world.shows(i.x, i.z);
      const [pool, halo] = i.root.children;
      pool.visible = halo.visible = i.turn.visible = seen;
      i.root.visible = seen || !!i.beacon;
      const pop = Math.min(1, age * 3);
      const size = (i.kind === 'gold' ? 1.1 : i.crown ? 2.1 : 1) * (1 + 0.5 * Math.sin(pop * Math.PI)) * pop * (1 + out * 1.1);
      i.turn.scale.setScalar(Math.max(0.001, size));
      // Signs sway, but always show their face.
      i.turn.rotation.y = i.kind === 'gold' || i.crown ? now / 900 : Math.atan2(eye.x - i.x, eye.z - i.z) + Math.sin(now / 520 + i.z) * 0.62;
      i.turn.position.y = 0.85 + Math.sin(now / 420 + i.x) * 0.05 + out * 0.5;
      (i.mats[0] as THREE.ShaderMaterial).uniforms.k.value = 1 - out;
      (i.mats[1] as THREE.MeshBasicMaterial).opacity = (0.45 + Math.sin(now / 300) * 0.1) * (1 - out) * pop;
      (i.mats[2] as THREE.SpriteMaterial).opacity = (0.34 + 0.5 * out * (1 - out) * 4) * (1 - out) * pop;
      if (i.beacon) {
        const d = Math.hypot(eye.x - i.x, eye.z - i.z);
        i.beacon.visible = !i.gone && (d > 2.4 || !seen);
        i.beacon.scale.setScalar(0.1 * (1 + 0.12 * Math.sin(now / 180)));
      }
    }
  }

  private drop(i: Item) {
    i.crown?.dispose();
    i.root.removeFromParent();
    for (const m of i.mats) {
      if (m instanceof THREE.SpriteMaterial && m.map !== this.dot) m.map?.dispose();
      m.dispose();
    }
  }
  dispose() {
    for (const i of this.items.values()) this.drop(i);
    this.items.clear();
    for (const g of this.shapes.values()) g.dispose();
    this.disc.dispose();
    this.band.dispose();
    this.star.dispose();
  }
}
