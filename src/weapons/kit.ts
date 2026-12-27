import * as THREE from 'three';
import { BEAMS, GLOWS, PAINTS } from '../progress';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Weapon space: forward is -z, up is +y. Outlines are [forward, up] points. */
export type Outline = [number, number][];
export type Mat = 'gun' | 'steel' | 'worn' | 'black' | 'ceramic' | 'copper' | 'glass' | 'energy' | 'hot' | 'heat' | 'enamel' | 'signal';

const ENERGY = new THREE.Color(0x0fb2f5);

function canvas(size: number, paint: (g: CanvasRenderingContext2D, s: number) => void, repeat: number, color = false) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.setScalar(repeat);
  t.anisotropy = 4;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const grey = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;

/** Fine lengthwise brushing with scratches and smudges. */
function brushed(base: number, spread: number) {
  return canvas(256, (g, s) => {
    g.fillStyle = grey(base);
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 1500; i++) {
      g.fillStyle = grey(base + (Math.random() - 0.5) * spread, 0.35);
      g.fillRect(Math.random() * s, Math.random() * s, 20 + Math.random() * 140, 0.6 + Math.random());
    }
    for (let i = 0; i < 16; i++) {
      const [x, y, r] = [Math.random() * s, Math.random() * s, 14 + Math.random() * 44];
      const m = g.createRadialGradient(x, y, 0, x, y, r);
      m.addColorStop(0, grey(base + spread * 0.5, 0.28));
      m.addColorStop(1, grey(base, 0));
      g.fillStyle = m;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = grey(Math.random() < 0.5 ? 255 : 20, 0.35);
      g.lineWidth = 0.5 + Math.random() * 0.7;
      g.beginPath();
      const [x, y] = [Math.random() * s, Math.random() * s];
      g.moveTo(x, y);
      g.lineTo(x + (Math.random() - 0.3) * 50, y + (Math.random() - 0.5) * 22);
      g.stroke();
    }
  }, 2.2);
}

/** Broken, uneven paint loss for exposed edges. */
function chipped() {
  return canvas(128, (g, s) => {
    g.fillStyle = '#878e94';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = Math.random() < 0.4 ? '#4a5157' : grey(150 + Math.random() * 70);
      g.globalAlpha = 0.5;
      g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 9, 0.6 + Math.random() * 1.8);
    }
  }, 3.4, true);
}

/** Machine enamel: rolled paint with grime, oil runs and small chips. */
function enamel(base: [number, number, number]) {
  return canvas(512, (g, s) => {
    g.fillStyle = `rgb(${base})`;
    g.fillRect(0, 0, s, s);
    const blot = (n: number, color: string, r0: number, r1: number) => {
      for (let i = 0; i < n; i++) {
        const [x, y, r] = [Math.random() * s, Math.random() * s, r0 + Math.random() * (r1 - r0)];
        const m = g.createRadialGradient(x, y, 0, x, y, r);
        m.addColorStop(0, color);
        m.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = m;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    };
    blot(26, 'rgba(70,52,34,.16)', 40, 130);
    blot(18, 'rgba(255,255,255,.14)', 30, 110);
    for (let i = 0; i < 46; i++) {
      const [x, y, h] = [Math.random() * s, Math.random() * s, 30 + Math.random() * 130];
      const m = g.createLinearGradient(0, y, 0, y + h);
      m.addColorStop(0, `rgba(52,38,26,${0.12 + Math.random() * 0.3})`);
      m.addColorStop(1, 'rgba(52,38,26,0)');
      g.fillStyle = m;
      g.fillRect(x, y, 1 + Math.random() * 4, h);
    }
    for (let i = 0; i < 110; i++) {
      const [x, y, r] = [Math.random() * s, Math.random() * s, 0.6 + Math.random() ** 5 * 8];
      g.fillStyle = Math.random() < 0.7 ? '#3a3f42' : '#7a4a2c';
      g.beginPath();
      for (let k = 0; k < 7; k++) g.lineTo(x + Math.cos(k) * r * (0.4 + Math.random()), y + Math.sin(k) * r * (0.4 + Math.random()));
      g.fill();
    }
  }, 0.55, true);
}

export class Kit {
  readonly mats: Record<Mat, THREE.MeshStandardMaterial>;
  constructor() {
    const rough = brushed(150, 130);
    const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
    const metal = (color: number, roughness: number, bump = 0.6) => std({ color, metalness: 1, roughness, roughnessMap: rough, bumpMap: rough, bumpScale: bump });
    this.mats = {
      gun: metal(0x6b747b, 0.66),
      steel: metal(0xb4bdc3, 0.55),
      worn: std({ color: 0xffffff, map: chipped(), metalness: 1, roughness: 0.36 }),
      black: std({ color: 0x24282c, metalness: 0.3, roughness: 0.68, bumpMap: rough, bumpScale: 0.8 }),
      ceramic: std({ color: 0x838c91, metalness: 0.5, roughness: 0.55, roughnessMap: rough }),
      copper: metal(0xb0643a, 0.45),
      enamel: std({ color: 0xffffff, map: enamel([186, 184, 172]), metalness: 0.2, roughness: 0.46 }),
      signal: std({ color: 0xffffff, map: enamel([196, 84, 30]), metalness: 0.12, roughness: 0.52 }),
      glass: std({ color: 0x06151c, metalness: 0.2, roughness: 0.05, emissive: 0x06303f, emissiveIntensity: 0.6 }),
      energy: std({ color: 0x03212c, emissive: ENERGY, emissiveIntensity: 1.3, roughness: 0.3 }),
      hot: std({ color: 0x88e8ff, emissive: 0xc8f6ff, emissiveIntensity: 2.6 }),
      /** Barrel metal that glows as it overheats. */
      heat: std({ color: 0x5b6063, metalness: 1, roughness: 0.42, roughnessMap: rough, emissive: 0xff6418, emissiveIntensity: 0 }),
    };
  }
  /** The digits on the back of the weapon. */
  screen = '#5fe3ff';
  /** The player's own colours. Models made from now on wear them. */
  dress({ beam, paint }: { beam: number; paint: number }) {
    const { gun, ceramic, steel, energy, glass, hot } = this.mats;
    gun.color.set(PAINTS[paint].gun);
    ceramic.color.set(PAINTS[paint].ceramic);
    steel.color.set(PAINTS[paint].steel);
    const glow = new THREE.Color(GLOWS[beam]);
    energy.emissive.copy(glow);
    energy.color.copy(glow).multiplyScalar(0.12);
    glass.emissive.copy(glow).multiplyScalar(0.25);
    hot.emissive.set(BEAMS[beam]).lerp(new THREE.Color(0xffffff), 0.55);
    hot.color.set(BEAMS[beam]);
    this.screen = `#${BEAMS[beam].toString(16).padStart(6, '0')}`;
  }
  /** Each weapon owns its glowing materials, so parts can pulse separately. */
  own(mat: Mat) {
    return this.mats[mat].clone();
  }
}

/** One rigid piece of a weapon. Its shapes are merged per material to keep draw calls low. */
export class Part extends THREE.Group {
  private readonly bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  constructor(private readonly kit: Kit) {
    super();
  }

  put(geo: THREE.BufferGeometry, mat: Mat | THREE.Material) {
    const m = typeof mat === 'string' ? this.kit.mats[mat] : mat;
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    g.clearGroups();
    this.bins.set(m, [...(this.bins.get(m) ?? []), g]);
    return this;
  }

  /** Bevelled plate; its bevels become worn bare metal. */
  plate(points: Outline, width: number, mat: Mat | THREE.Material = 'gun', x = 0, bevel = 0.012, edge: Mat = 'worn') {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([f, u]) => new THREE.Vector2(f, u))), {
      depth: Math.max(0.002, width - bevel * 2), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1,
    });
    g.translate(0, 0, -Math.max(0.002, width - bevel * 2) / 2).rotateY(Math.PI / 2).translate(x, 0, 0);
    return this.split(g, 'getX', mat, edge);
  }

  /** Slab facing the viewer: [right, up] outline with its depth along the barrel axis. */
  front(points: Outline, depth: number, mat: Mat | THREE.Material, z = 0, bevel = 0.03, edge: Mat = 'worn') {
    const d = Math.max(0.002, depth - bevel * 2);
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), {
      depth: d, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1,
    });
    return this.split(g.translate(0, 0, z - d / 2), 'getZ', mat, edge);
  }

  private split(g: THREE.BufferGeometry, axis: 'getX' | 'getZ', mat: Mat | THREE.Material, edge: Mat) {
    const n = g.getAttribute('normal');
    const pick = (bevels: boolean) => {
      const out = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv']) {
        const a = g.getAttribute(name);
        const data: number[] = [];
        for (let i = 0; i < n.count; i += 3) {
          const k0 = Math.abs(n[axis](i));
          if ((k0 > 0.15 && k0 < 0.95) !== bevels) continue;
          for (let k = i; k < i + 3; k++) for (let c = 0; c < a.itemSize; c++) data.push(a.getComponent(k, c));
        }
        out.setAttribute(name, new THREE.Float32BufferAttribute(data, a.itemSize));
      }
      return out;
    };
    return this.put(pick(false), mat).put(pick(true), edge);
  }

  /** Plate on both sides of the centre line. */
  pair(points: Outline, width: number, mat: Mat | THREE.Material, x: number, bevel = 0.008) {
    return this.plate(points, width, mat, x, bevel).plate(points, width, mat, -x, bevel);
  }

  box(w: number, h: number, l: number, mat: Mat | THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0) {
    return this.put(new THREE.BoxGeometry(w, h, l).rotateX(rx).rotateZ(rz).translate(x, y, z), mat);
  }

  /** Cylinder along the barrel axis from z to z - length. */
  tube(r: number, length: number, mat: Mat | THREE.Material, y: number, z: number, x = 0, tip = r, sides = 20) {
    return this.put(new THREE.CylinderGeometry(r, tip, length, sides).rotateX(Math.PI / 2).translate(x, y, z - length / 2), mat);
  }

  /** Hollow barrel or collar, so the bore is visible. */
  pipe(outer: number, inner: number, length: number, mat: Mat | THREE.Material, y: number, z: number, x = 0, sides = 24) {
    const c = Math.min(0.012, (outer - inner) / 3);
    const p = [[inner, 0], [outer - c, 0], [outer, c], [outer, length - c], [outer - c, length], [inner, length], [inner, 0]].map(([a, b]) => new THREE.Vector2(a, b));
    return this.put(new THREE.LatheGeometry(p, sides).toNonIndexed().rotateX(-Math.PI / 2).translate(x, y, z), mat);
  }

  ring(r: number, thick: number, mat: Mat | THREE.Material, y: number, z: number, x = 0) {
    return this.put(new THREE.TorusGeometry(r, thick, 8, 28).translate(x, y, z), mat);
  }

  /** Row of dark vent slots with a thin bright lip. */
  vents(n: number, x: number, y: number, z: number, gap: number, h = 0.05, w = 0.016, lean = 0.45) {
    for (let i = 0; i < n; i++)
      for (const s of [-1, 1]) {
        this.box(0.008, h, w, 'black', s * x, y, z - i * gap, lean);
        this.box(0.005, h, 0.004, 'worn', s * x, y, z - i * gap - w * 0.7, lean);
      }
    return this;
  }

  /** Hex-socket screws on both sides. */
  screws(at: Outline, x: number, r = 0.011) {
    for (const [f, u] of at)
      for (const s of [-1, 1]) {
        this.put(new THREE.CylinderGeometry(r, r * 1.15, 0.008, 14).rotateZ(-s * Math.PI / 2).translate(s * x, u, -f), 'steel');
        this.put(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 0.0095, 6).rotateZ(Math.PI / 2).translate(s * (x + 0.0006), u, -f), 'black');
      }
    return this;
  }

  /** Recessed panel seam. */
  seam(f: number, u: number, length: number, x: number, tilt = 0) {
    for (const s of [-1, 1]) this.box(0.004, 0.005, length, 'black', s * x, u, -f, tilt);
    return this;
  }

  hose(points: [number, number, number][], r: number, mat: Mat | THREE.Material) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return this.put(new THREE.TubeGeometry(curve, 22, r, 8), mat);
  }

  build() {
    for (const [m, list] of this.bins) this.add(new THREE.Mesh(mergeGeometries(list), m));
    this.bins.clear();
    return this;
  }
}

/** Soft studio with strip lights: gives metal long, clean reflections. */
export function studio(renderer: THREE.WebGLRenderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x39424a);
  const panel = (w: number, h: number, color: number, power: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(7, 2.2, 0xffffff, 9, 0, 6, 1);
  panel(1.6, 6, 0xd8f1ff, 9, -6, 2, 1);
  panel(0.9, 6, 0x4fd4ff, 9, 6, 1, -2);
  panel(5, 0.5, 0xffd2b0, 4, 1, 0.4, 6);
  panel(12, 12, 0x6a7278, 1, 0, -5, 0);
  const gen = new THREE.PMREMGenerator(renderer);
  const env = gen.fromScene(s, 0.03).texture;
  gen.dispose();
  return env;
}

/** Small readout on the back of the weapon. */
export class Readout {
  readonly mesh: THREE.Mesh;
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private last = '';
  constructor(w: number, h: number, private readonly label: string, private readonly light: string) {
    const c = document.createElement('canvas');
    c.width = 192;
    c.height = 112;
    this.g = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false }));
  }
  draw(charge: number, heat: number, hot: boolean) {
    const pct = Math.round(charge * 20) * 5;
    const bars = Math.round(heat * 10);
    const key = `${pct}|${bars}|${hot}`;
    if (key === this.last) return;
    this.last = key;
    const { g } = this;
    const main = hot || this.label === 'TITAN' ? '#ff6a2a' : this.light;
    g.fillStyle = hot ? '#1d0803' : '#021118';
    g.fillRect(0, 0, 192, 112);
    g.fillStyle = main;
    g.font = '700 17px Titan, sans-serif';
    g.fillText(hot ? 'HEAT' : this.label, 10, 22);
    g.font = '700 48px Titan, sans-serif';
    g.fillStyle = '#f2fdff';
    g.fillText(String(pct), 9, 68);
    g.fillStyle = main;
    g.fillRect(10, 80, 172 * charge, 9);
    for (let i = 0; i < 10; i++) {
      g.fillStyle = i < bars ? '#ff6a2a' : '#12333f';
      g.fillRect(10 + i * 17.4, 96, 14, 7);
    }
    this.tex.needsUpdate = true;
  }
}
