import * as THREE from 'three';
import { type Kit, type Outline, Part } from '../weapons/kit';

const mirror = (o: Outline): Outline => o.map(([x, y]) => [-x, y] as [number, number]).reverse();

/** Painted markings: hull number, warning stripes, service text. */
function decal(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  paint(g);
  // Scuff the print so it sits in the paint.
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 240; i++) {
    g.globalAlpha = Math.random() * 0.8;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 9, 1 + Math.random() * 3);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
}

/** The Titan: an original heavy walker in worn enamel. Origin is the middle of its chest. */
export class Titan extends THREE.Group {
  readonly head = new THREE.Group();
  readonly torso = new THREE.Group();
  readonly cannon = new THREE.Group();
  readonly eye: THREE.MeshStandardMaterial;
  readonly reactor: THREE.MeshStandardMaterial;
  private readonly eyeLight = new THREE.PointLight(0xff5a1c, 0, 3.2, 1.7);
  private readonly coreLight = new THREE.PointLight(0xff7a2c, 0, 3.4, 1.6);
  private readonly spinner: Part;

  constructor(kit: Kit) {
    super();
    const glow = (power: number) => new THREE.MeshStandardMaterial({ color: 0x1a0702, emissive: 0xff5312, emissiveIntensity: power });
    this.eye = glow(0);
    this.reactor = glow(0);
    const part = (parent: THREE.Object3D) => {
      const p = new Part(kit);
      parent.add(p);
      return p;
    };

    // ---- Torso
    const t = part(this.torso);
    t.front([[-0.82, -0.2], [-0.98, 0.35], [-0.8, 0.82], [0.8, 0.82], [0.98, 0.35], [0.82, -0.2], [0.42, -0.5], [-0.42, -0.5]], 1.0, 'black', 0, 0.05);
    // Two chest plates, split by a deep keel that holds the reactor.
    const chest: Outline = [[0.13, 0.78], [0.62, 0.86], [0.98, 0.6], [1.0, 0.22], [0.72, -0.12], [0.34, -0.06], [0.24, 0.2], [0.13, 0.32]];
    const rib: Outline = [[0.3, -0.12], [0.7, -0.18], [0.6, -0.42], [0.36, -0.5], [0.24, -0.36]];
    for (const m of [chest, mirror(chest)]) t.front(m, 0.34, 'enamel', 0.52, 0.04);
    for (const m of [rib, mirror(rib)]) t.front(m, 0.26, 'gun', 0.46, 0.03);
    // Raised inner panels, louvres and bolts.
    const inset: Outline = [[0.36, 0.66], [0.64, 0.7], [0.84, 0.52], [0.84, 0.3], [0.68, 0.14], [0.44, 0.17]];
    for (const m of [inset, mirror(inset)]) t.front(m, 0.05, 'enamel', 0.705, 0.012);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) t.box(0.2, 0.022, 0.05, 'black', s * 0.62, 0.5 - i * 0.055, 0.735, 0.5);
      for (const [x, y] of [[0.24, 0.7], [0.9, 0.58], [0.93, 0.27], [0.7, -0.02], [0.4, 0.02]]) t.put(new THREE.CylinderGeometry(0.026, 0.03, 0.03, 6).rotateX(Math.PI / 2).translate(s * x, y, 0.7), 'steel');
      // Feed hoses into the shoulders.
      t.hose([[s * 0.35, 0.8, 0.3], [s * 0.42, 1.04, 0.36], [s * 0.72, 1.06, 0.3], [s * 0.92, 0.8, 0.2]], 0.045, 'black');
      t.hose([[s * 0.28, 0.8, 0.14], [s * 0.36, 1.12, 0.16], [s * 0.74, 1.12, 0.12], [s * 1.0, 0.82, 0.05]], 0.03, 'copper');
      t.front([[s * 0.28, 0.82], [s * 0.36, 1.02], [s * 0.6, 1.0], [s * 0.7, 0.82]].sort((a, b) => (s > 0 ? 0 : a[1] - b[1])) as Outline, 0.6, 'gun', -0.12, 0.03);
    }
    // Reactor: turbine behind a guard.
    t.pipe(0.21, 0.15, 0.2, 'gun', 0.02, 0.62, 0, 28).pipe(0.235, 0.205, 0.05, 'copper', 0.02, 0.6, 0, 28);
    t.put(new THREE.CircleGeometry(0.15, 28).translate(0, 0.02, 0.5), this.reactor);
    t.box(0.34, 0.03, 0.03, 'steel', 0, 0.02, 0.64).box(0.03, 0.34, 0.03, 'steel', 0, 0.02, 0.64);
    t.box(0.1, 0.42, 0.2, 'gun', 0, 0.52, 0.52).box(0.04, 0.36, 0.05, 'black', 0, 0.52, 0.64);
    // Collar ring the head sits in.
    t.front([[-0.42, 0.74], [-0.5, 1.0], [-0.34, 1.08], [-0.26, 0.88], [0.26, 0.88], [0.34, 1.08], [0.5, 1.0], [0.42, 0.74]], 0.44, 'steel', 0.3, 0.03);
    // Waist: overlapping segments and hydraulics.
    for (let i = 0; i < 4; i++) {
      const w = 0.46 - i * 0.035;
      const y = -0.52 - i * 0.15;
      t.front([[-w, y], [-w + 0.05, y - 0.15], [w - 0.05, y - 0.15], [w, y]], 0.62 - i * 0.04, i % 2 ? 'gun' : 'black', 0.05, 0.025);
    }
    for (const s of [-1, 1]) t.put(new THREE.CylinderGeometry(0.045, 0.045, 0.62, 12).rotateZ(s * 0.2).translate(s * 0.52, -0.72, 0.28), 'steel').put(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 12).rotateZ(s * 0.2).translate(s * 0.56, -0.56, 0.28), 'gun');
    t.build();
    this.spinner = part(this.torso);
    for (let i = 0; i < 9; i++) this.spinner.put(new THREE.BoxGeometry(0.035, 0.12, 0.012).rotateY(0.6).translate(0, 0.08, 0).rotateZ((i / 9) * Math.PI * 2), 'black');
    this.spinner.position.set(0, 0.02, 0.56);
    this.spinner.build();
    const number = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.17), decal(256, 144, (g) => {
      g.fillStyle = '#1c2326';
      g.font = '900 138px Titan, sans-serif';
      g.textAlign = 'center';
      g.fillText('07', 128, 122);
    }));
    number.position.set(-0.62, 0.61, 0.737);
    this.torso.add(number);

    // ---- Hips and legs, mostly lost in the mist.
    const l = part(this);
    l.front([[-0.5, -1.1], [-0.72, -1.3], [-0.5, -1.62], [0.5, -1.62], [0.72, -1.3], [0.5, -1.1]], 0.8, 'gun', 0, 0.05);
    l.front([[-0.2, -1.14], [-0.26, -1.5], [0, -1.86], [0.26, -1.5], [0.2, -1.14]], 0.24, 'enamel', 0.46, 0.035);
    for (const s of [-1, 1]) {
      const thigh: Outline = [[0.34, -1.36], [0.78, -1.32], [0.96, -1.75], [0.86, -2.35], [0.5, -2.4], [0.36, -1.9]];
      const shin: Outline = [[0.44, -2.55], [0.98, -2.5], [1.1, -3.1], [0.96, -3.9], [0.52, -3.9], [0.4, -3.1]];
      const side = (o: Outline): Outline => {
        const wide = o.map(([x, y]) => [x * 1.12 + (x > 0.7 ? 0.1 : 0), y] as [number, number]);
        return s > 0 ? wide : mirror(wide);
      };
      l.front(side(thigh), 0.56, 'enamel', 0.1, 0.05).front(side(shin), 0.7, 'enamel', 0.12, 0.05);
      l.put(new THREE.CylinderGeometry(0.2, 0.2, 0.62, 18).rotateZ(Math.PI / 2).translate(s * 0.7, -2.46, 0.1), 'steel');
      l.front(side([[0.5, -2.24], [0.9, -2.24], [0.86, -2.62], [0.54, -2.62]]), 0.16, 'signal', 0.5, 0.03);
      l.box(0.7, 0.24, 1.2, 'gun', s * 0.74, -4.0, 0.2);
    }
    l.build();

    // ---- Head: low, heavy brow, a visor slit and one offset lens.
    const h = part(this.head);
    h.front([[-0.27, -0.24], [-0.33, 0.06], [-0.2, 0.25], [0.2, 0.25], [0.33, 0.06], [0.27, -0.24]], 0.5, 'black', 0, 0.04);
    h.front([[-0.36, 0.045], [-0.34, 0.17], [-0.2, 0.31], [0.2, 0.31], [0.34, 0.17], [0.36, 0.045], [0.18, 0.02], [-0.18, 0.02]], 0.56, 'enamel', 0.05, 0.035);
    h.front([[-0.34, -0.045], [-0.34, -0.17], [-0.17, -0.32], [0.17, -0.32], [0.34, -0.17], [0.34, -0.045], [0.12, -0.075], [-0.12, -0.075]], 0.5, 'enamel', 0.06, 0.03);
    h.box(0.58, 0.05, 0.02, this.eye, 0, -0.014, 0.275);
    h.pipe(0.075, 0.05, 0.06, 'gun', -0.012, 0.35, 0.13, 20).put(new THREE.CircleGeometry(0.052, 20).translate(0.13, -0.012, 0.32), this.eye);
    for (let i = 0; i < 4; i++) h.box(0.16 - i * 0.02, 0.012, 0.03, 'black', 0, -0.15 - i * 0.034, 0.312);
    for (const s of [-1, 1]) h.put(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 18).rotateZ(Math.PI / 2).translate(s * 0.35, -0.02, -0.02), 'gun').put(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 6).rotateZ(Math.PI / 2).translate(s * 0.36, -0.02, -0.02), 'steel');
    h.box(0.05, 0.1, 0.42, 'signal', 0, 0.32, 0.02);
    h.put(new THREE.CylinderGeometry(0.01, 0.014, 0.62, 8).translate(-0.34, 0.36, -0.08), 'steel').put(new THREE.CylinderGeometry(0.008, 0.01, 0.4, 8).translate(-0.29, 0.26, -0.12), 'steel');
    h.build();
    this.head.position.set(0, 1.14, 0.3);
    this.eyeLight.position.set(0, -0.05, 0.75);
    this.head.add(this.eyeLight);
    this.coreLight.position.set(0, 0.02, 0.9);
    this.torso.add(this.coreLight, this.head);

    // ---- Shoulders and arms.
    for (const s of [-1, 1]) {
      const arm = s > 0 ? this.cannon : new THREE.Group();
      const a = part(arm);
      const f = (o: Outline) => (s > 0 ? o : mirror(o));
      a.put(new THREE.SphereGeometry(0.3, 20, 14).translate(0, 0, 0), 'gun');
      a.front(f([[-0.24, 0.1], [-0.16, 0.46], [0.2, 0.52], [0.58, 0.3], [0.68, -0.1], [0.6, -0.42], [0.42, -0.3], [0.34, 0.02], [0.08, 0.14]]), 0.86, 'enamel', 0, 0.05);
      a.front(f([[0.0, 0.36], [0.18, 0.4], [0.46, 0.22], [0.54, -0.06], [0.44, -0.06], [0.36, 0.12], [0.12, 0.26]]), 0.92, 'signal', 0, 0.02);
      a.front(f([[0.4, -0.16], [0.64, -0.2], [0.58, -0.62], [0.36, -0.52]]), 0.7, 'gun', 0, 0.04);
      for (const [x, y] of [[-0.1, 0.36], [0.16, 0.44], [0.6, -0.02], [0.57, -0.3]]) a.put(new THREE.CylinderGeometry(0.03, 0.035, 0.03, 6).rotateX(Math.PI / 2).translate(s * x, y, 0.435), 'steel');
      a.put(new THREE.CylinderGeometry(0.16, 0.14, 0.7, 14).translate(s * 0.2, -0.5, 0), 'gun');
      a.put(new THREE.CylinderGeometry(0.2, 0.2, 0.42, 20).rotateX(Math.PI / 2).translate(s * 0.24, -0.88, 0.02), 'steel').put(new THREE.CylinderGeometry(0.1, 0.1, 0.46, 6).rotateX(Math.PI / 2).translate(s * 0.24, -0.88, 0.02), 'black');
      if (s > 0) {
        // Heavy cannon replaces the right forearm, aimed at the ground.
        const c = part(arm);
        c.front([[-0.28, 0.1], [-0.32, -0.62], [-0.2, -0.78], [0.2, -0.78], [0.32, -0.62], [0.28, 0.1]], 0.56, 'enamel', 0, 0.045);
        c.front([[-0.2, -0.02], [-0.22, -0.46], [0.22, -0.46], [0.2, -0.02]], 0.62, 'gun', 0, 0.02);
        for (let i = 0; i < 5; i++) c.box(0.28, 0.026, 0.04, 'black', 0, -0.1 - i * 0.07, 0.32);
        const down = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
        const pipe = (outer: number, inner: number, len: number, y: number, mat: 'gun' | 'steel' | 'copper') => {
          const pts = [[inner, 0], [outer, 0.012], [outer, len - 0.012], [inner, len], [inner, 0]].map(([r, q]) => new THREE.Vector2(r, q));
          c.put(new THREE.LatheGeometry(pts, 24).toNonIndexed().rotateX(Math.PI).translate(0, y, 0), mat);
        };
        pipe(0.24, 0.1, 0.14, -0.78, 'copper');
        pipe(0.19, 0.12, 0.74, -0.9, 'gun');
        for (let i = 0; i < 4; i++) pipe(0.225, 0.15, 0.045, -1.0 - i * 0.13, 'steel');
        pipe(0.25, 0.15, 0.2, -1.56, 'gun');
        c.put(down(new THREE.CircleGeometry(0.14, 24)).translate(0, -1.6, 0), this.reactor);
        for (let i = 0; i < 3; i++) c.box(0.03, 0.42, 0.02, this.reactor, -0.12 + i * 0.12, -1.18, 0.185);
        c.hose([[-0.2, -0.1, 0.26], [-0.36, -0.4, 0.3], [-0.34, -0.8, 0.24], [-0.18, -1.0, 0.1]], 0.035, 'black');
        c.position.set(0.28, -0.98, 0.06);
        c.rotation.set(-0.16, 0, -0.05);
        c.build();
      } else {
        const c = part(arm);
        c.front([[-0.24, 0.1], [-0.34, -0.3], [-0.26, -0.82], [0.2, -0.82], [0.28, -0.3], [0.22, 0.1]], 0.54, 'enamel', 0, 0.045);
        c.front([[-0.16, -0.1], [-0.2, -0.34], [-0.15, -0.62], [0.12, -0.62], [0.16, -0.34], [0.13, -0.1]], 0.05, 'gun', 0.285, 0.012);
        c.front([[-0.24, -0.84], [-0.26, -1.16], [0.22, -1.16], [0.2, -0.84]], 0.4, 'gun', 0, 0.035);
        for (let i = 0; i < 3; i++) {
          const x = -0.18 + i * 0.16;
          c.box(0.12, 0.22, 0.17, 'steel', x, -1.26, 0.06, 0.12).box(0.1, 0.24, 0.14, 'gun', x, -1.46, 0.0, 0.42).box(0.085, 0.13, 0.11, 'black', x, -1.61, -0.08, 0.8);
        }
        c.box(0.11, 0.26, 0.15, 'steel', 0.28, -1.12, 0.12, 0.1, 0.45).box(0.09, 0.2, 0.12, 'gun', 0.32, -1.32, 0.12, 0.2, -0.1);
        c.position.set(-0.28, -0.98, 0.06);
        c.rotation.set(-0.12, 0, 0.06);
        c.build();
      }
      a.build();
      const stripes = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.3), decal(128, 192, (g) => {
        g.fillStyle = '#1c2326';
        for (let i = -3; i < 7; i++) {
          g.beginPath();
          g.moveTo(0, i * 44);
          g.lineTo(128, i * 44 - 74);
          g.lineTo(128, i * 44 - 52);
          g.lineTo(0, i * 44 + 22);
          g.fill();
        }
      }));
      stripes.position.set(s * 0.5, -0.39, 0.352);
      arm.add(stripes);
      arm.position.set(s * 1.12, 0.46, 0);
      arm.scale.setScalar(1.1);
      arm.rotation.z = s * 0.03;
      this.torso.add(arm);
    }
    this.add(this.torso);
    this.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
  }

  /** power: 0 is asleep, 1 is fully awake. look: gentle head direction, -1 to 1. */
  update(now: number, dt: number, power: number, lookX: number, lookY: number) {
    const s = now / 1000;
    const breath = Math.sin(s * 0.9);
    const flicker = power < 1 && Math.random() > power * 1.3 ? 0.15 : 1;
    this.torso.position.y = breath * 0.012;
    this.torso.rotation.set(0.05 + breath * 0.006, lookX * 0.05, 0);
    this.head.rotation.set(0.14 - lookY * 0.16 + (1 - power) * 0.3, 0.22 + lookX * 0.4 + Math.sin(s * 0.31) * 0.05, 0);
    this.cannon.rotation.x = Math.sin(s * 0.9 + 0.6) * 0.012;
    this.spinner.rotation.z -= dt * (0.3 + power * 2.2);
    this.eye.emissiveIntensity = power * flicker * (3.4 + Math.sin(s * 2.1) * 0.3);
    this.reactor.emissiveIntensity = power * (1.5 + breath * 0.35);
    this.eyeLight.intensity = power * flicker * 0.5;
    this.coreLight.intensity = power * (0.9 + breath * 0.25);
  }
}
