import * as THREE from 'three';
import { clamp, Spring } from '../spring';
import { Kit, type Outline, Part, Readout } from './kit';

export type WeaponId = 'pulse' | 'plasma' | 'rail' | 'siege';

export interface Pose { now: number; dt: number; charge: number; heat: number; hot: boolean; since: number }

export abstract class Model extends THREE.Group {
  readonly muzzle = new THREE.Object3D();
  /** Pairs of points that electricity jumps between. */
  readonly arcs: [THREE.Object3D, THREE.Object3D][] = [];
  arcPower = 0;
  protected abstract readout: Readout;
  protected readonly heatMat: THREE.MeshStandardMaterial;
  protected readonly energy: THREE.MeshStandardMaterial;
  abstract readonly recoil: { back: number; up: number; roll: number };

  constructor(protected readonly kit: Kit) {
    super();
    this.heatMat = kit.own('heat');
    this.energy = kit.own('energy');
    this.add(this.muzzle);
  }
  protected part() {
    const p = new Part(this.kit);
    this.add(p);
    return p;
  }
  protected screen(w: number, h: number, label: string, y: number, z: number, tilt: number, x = 0) {
    const r = new Readout(w, h, label, this.kit.screen);
    r.mesh.position.set(x, y, z);
    r.mesh.rotation.x = tilt;
    this.add(r.mesh);
    return r;
  }
  /** Extra kick for moving parts. */
  abstract onFire(): void;
  abstract onEquip(): void;
  protected abstract move(p: Pose): void;
  pose(p: Pose) {
    const flash = Math.exp(-p.since / 70);
    this.heatMat.emissiveIntensity = p.heat ** 3 * 1.3 + flash * 0.5;
    this.energy.emissiveIntensity = 0.35 + p.charge ** 2 * 1.1 + flash * 3;
    this.readout.draw(p.charge, p.heat, p.hot);
    this.move(p);
  }
}

/** Compact sidearm with a reciprocating bolt and a caged energy cell. */
class PulseBlaster extends Model {
  readonly recoil = { back: 1, up: 1, roll: 1 };
  protected readout: Readout;
  private readonly bolt = new Spring(520, 26);
  private readonly slide: Part;
  private readonly flaps: Part[] = [];
  private readonly cells: THREE.MeshStandardMaterial[] = [];
  private readonly flap = new Spring(160, 15);

  constructor(kit: Kit) {
    super(kit);
    const b = this.part();
    // Frame.
    b.plate([[-0.36, 0.02], [-0.3, 0.07], [0.36, 0.07], [0.5, 0.035], [0.5, -0.06], [0.4, -0.1], [-0.2, -0.1], [-0.33, -0.06]], 0.15, 'gun');
    b.pair([[-0.2, 0.045], [0.12, 0.045], [0.18, -0.01], [0.08, -0.075], [-0.16, -0.075]], 0.018, 'ceramic', 0.08);
    b.pair([[0.23, 0.05], [0.44, 0.03], [0.46, -0.035], [0.3, -0.07], [0.2, -0.02]], 0.016, 'steel', 0.079);
    // Raked grip with ribs, trigger guard and trigger.
    b.plate([[-0.3, -0.09], [-0.12, -0.09], [-0.2, -0.42], [-0.37, -0.39]], 0.115, 'black', 0, 0.02, 'black');
    for (let i = 0; i < 6; i++) b.box(0.122, 0.012, 0.13, 'gun', 0, -0.16 - i * 0.036, 0.232 + i * 0.0095, -0.24);
    b.hose([[0, -0.1, 0.12], [0, -0.2, 0.09], [0, -0.215, -0.02], [0, -0.1, -0.08]], 0.011, 'steel');
    b.plate([[-0.03, -0.1], [0.0, -0.1], [-0.015, -0.17], [-0.035, -0.17]], 0.026, 'steel');
    // Energy cell under the barrel.
    b.tube(0.036, 0.25, this.energy, -0.115, -0.12);
    b.pipe(0.05, 0.038, 0.035, 'steel', -0.115, -0.1).pipe(0.05, 0.038, 0.035, 'steel', -0.115, -0.22).pipe(0.05, 0.03, 0.05, 'gun', -0.115, -0.34);
    b.screws([[-0.28, 0.0], [0.14, -0.05], [0.4, -0.02], [-0.14, 0.02], [0.26, 0.02]], 0.09);
    b.seam(0.0, -0.015, 0.2, 0.091, 0.1);
    b.vents(4, 0.0885, -0.03, 0.12, 0.034, 0.042);
    // Barrel, compensator and bore light.
    b.pipe(0.044, 0.024, 0.34, this.heatMat, 0.02, -0.42);
    b.pipe(0.062, 0.03, 0.09, 'gun', 0.02, -0.69);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) b.box(0.012, 0.05, 0.012, 'black', s * 0.058, 0.02, -0.71 - i * 0.022);
    b.ring(0.05, 0.007, this.energy, 0.02, -0.665);
    b.tube(0.02, 0.1, this.energy, 0.02, -0.6);
    for (let i = 0; i < 4; i++) {
      const m = kit.own('energy');
      this.cells.push(m);
      for (const s of [-1, 1]) b.box(0.006, 0.011, 0.05, m, s * 0.0895, 0.058, -0.02 - i * 0.062);
    }
    b.build();

    // Sliding upper with serrations and sights.
    this.slide = this.part();
    this.slide.plate([[-0.37, 0.075], [-0.34, 0.155], [-0.22, 0.175], [0.3, 0.165], [0.44, 0.12], [0.46, 0.075]], 0.122, 'steel');
    this.slide.plate([[-0.12, 0.17], [-0.08, 0.186], [0.2, 0.18], [0.24, 0.166]], 0.05, 'gun', 0, 0.006);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) this.slide.box(0.007, 0.062, 0.01, 'black', s * 0.0605, 0.115, 0.305 - i * 0.021, 0.25);
    this.slide.box(0.07, 0.028, 0.03, 'black', 0, 0.182, 0.28).box(0.016, 0.03, 0.034, 'gun', 0, 0.184, 0.281);
    this.slide.box(0.012, 0.026, 0.04, 'black', 0, 0.165, -0.36).box(0.006, 0.006, 0.042, this.energy, 0, 0.181, -0.36);
    this.slide.seam(0.12, 0.125, 0.2, 0.0615).screws([[0.34, 0.112], [-0.1, 0.112]], 0.061, 0.008);
    this.slide.box(0.124, 0.03, 0.1, this.heatMat, 0, 0.13, -0.16);
    this.slide.build();

    for (const s of [-1, 1]) {
      const f = this.part();
      f.box(0.045, 0.008, 0.16, 'gun', s * 0.022, 0, -0.08).box(0.03, 0.01, 0.012, this.energy, s * 0.022, 0.002, -0.13);
      f.position.set(s * 0.008, 0.186, -0.0);
      f.build();
      this.flaps.push(f);
    }
    this.readout = this.screen(0.098, 0.058, 'PULSE', 0.115, 0.375, -0.32);
    const bezel = this.part();
    bezel.box(0.116, 0.076, 0.014, 'black', 0, 0.1135, 0.364, -0.32).build();
    this.muzzle.position.set(0, 0.02, -0.79);
  }
  onFire() {
    this.bolt.push(6.4);
  }
  onEquip() {
    this.bolt.push(4.6);
  }
  protected move(p: Pose) {
    const x = clamp(this.bolt.step(p.dt), -0.02, 0.15);
    this.slide.position.z = x;
    const open = this.flap.step(p.dt, p.hot ? 1 : p.heat * 0.25);
    this.flaps.forEach((f, i) => {
      f.rotation.z = (i ? 1 : -1) * open * 0.9;
      f.position.z = x;
    });
    this.cells.forEach((m, i) => (m.emissiveIntensity = 0.08 + 1.3 * clamp(p.charge * 4 - i)));
  }
}

/** Heavy launcher. An exposed reactor drum spins up as it charges. */
class PlasmaCannon extends Model {
  readonly recoil = { back: 1.75, up: 1.25, roll: 1.5 };
  protected readout: Readout;
  private readonly drum: Part;
  private readonly core: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial>;
  private readonly claws: THREE.Group[] = [];
  private readonly claw = new Spring(210, 13);
  private readonly fins: Part[] = [];
  private readonly fin = new Spring(140, 14);
  private spin = 0;

  constructor(kit: Kit) {
    super(kit);
    const b = this.part();
    // Rear reactor housing.
    b.plate([[-0.46, 0.02], [-0.38, 0.15], [-0.04, 0.16], [0.03, 0.08], [0.03, -0.14], [-0.08, -0.2], [-0.36, -0.17], [-0.46, -0.08]], 0.27, 'gun', 0, 0.022);
    b.pair([[-0.36, 0.09], [-0.1, 0.1], [-0.05, 0.03], [-0.12, -0.1], [-0.33, -0.1], [-0.39, 0]], 0.026, 'ceramic', 0.142, 0.01);
    b.vents(5, 0.157, -0.02, 0.32, 0.045, 0.085, 0.02, 0.35);
    b.screws([[-0.33, 0.065], [-0.11, 0.075], [-0.13, -0.075], [-0.31, -0.075], [-0.02, -0.11]], 0.1555, 0.013);
    b.seam(-0.22, 0.125, 0.26, 0.1355);
    // Cage bars around the open drum.
    for (const [x, y] of [[-0.105, 0.115], [0.105, 0.115], [-0.13, -0.09], [0.13, -0.09]]) b.tube(0.02, 0.36, 'steel', y, 0, x).tube(0.026, 0.05, 'gun', y, -0.02, x).tube(0.026, 0.05, 'gun', y, -0.29, x);
    b.plate([[0.0, -0.13], [0.36, -0.13], [0.33, -0.2], [0.04, -0.2]], 0.2, 'gun');
    // Front collar and flared nozzle.
    b.pipe(0.17, 0.1, 0.09, 'gun', 0, -0.33, 0, 12).pipe(0.18, 0.13, 0.03, 'copper', 0, -0.36, 0, 24).pipe(0.14, 0.085, 0.2, this.heatMat, 0, -0.42, 0, 12);
    for (let i = 0; i < 5; i++) b.pipe(0.165, 0.13, 0.012, 'steel', 0, -0.445 - i * 0.033, 0, 12);
    b.ring(0.096, 0.014, this.energy, 0, -0.62).tube(0.08, 0.02, this.energy, 0, -0.5);
    // Grip, stock handle, hoses.
    b.plate([[-0.34, -0.17], [-0.17, -0.18], [-0.23, -0.46], [-0.4, -0.43]], 0.12, 'black', 0, 0.02, 'black');
    b.plate([[0.05, -0.2], [0.24, -0.2], [0.2, -0.34], [0.1, -0.34]], 0.09, 'black', 0, 0.018, 'black');
    for (const s of [-1, 1]) {
      b.hose([[s * 0.12, 0.02, 0.0], [s * 0.2, 0.06, -0.12], [s * 0.2, 0.03, -0.28], [s * 0.15, -0.02, -0.4]], 0.018, 'black');
      b.hose([[s * 0.12, -0.05, 0.0], [s * 0.185, -0.06, -0.14], [s * 0.18, -0.07, -0.28], [s * 0.14, -0.05, -0.4]], 0.011, 'copper');
    }
    b.hose([[0, 0.15, 0.32], [0, 0.25, 0.26], [0, 0.255, 0.12], [0, 0.15, 0.04]], 0.017, 'black');
    b.build();

    // Rotating containment drum with fins and glowing slots.
    this.drum = this.part();
    this.drum.pipe(0.1, 0.075, 0.045, 'steel', 0, 0).pipe(0.1, 0.075, 0.045, 'steel', 0, -0.265).pipe(0.094, 0.08, 0.03, 'copper', 0, -0.14);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const at = (r: number) => [Math.cos(a) * r, Math.sin(a) * r] as const;
      const [x, y] = at(0.09);
      this.drum.box(0.034, 0.016, 0.24, 'steel', x, y, -0.155, 0, a);
      const [u, v] = at(0.1);
      this.drum.box(0.01, 0.006, 0.17, this.energy, u, v, -0.155, 0, a);
    }
    this.drum.position.y = 0.005;
    this.drum.build();
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 1), kit.own('hot'));
    this.core.position.set(0, 0.005, -0.155);
    this.add(this.core);

    for (let i = 0; i < 3; i++) {
      const hinge = new THREE.Group();
      const p = new Part(kit);
      p.plate([[0, 0.02], [0.03, 0.05], [0.16, 0.045], [0.27, -0.02], [0.24, -0.035], [0.13, 0], [0, -0.01]], 0.055, 'steel');
      p.box(0.02, 0.006, 0.1, this.energy, 0, -0.004, -0.1, -0.1).screws([[0.045, 0.022]], 0.029, 0.01).build();
      p.position.y = 0.125;
      hinge.add(p);
      hinge.position.z = -0.6;
      hinge.rotation.z = (i / 3) * Math.PI * 2;
      this.add(hinge);
      this.claws.push(hinge);
    }
    for (const s of [-1, 1]) {
      const f = this.part();
      for (let i = 0; i < 4; i++) f.box(0.07, 0.008, 0.036, i % 2 ? 'steel' : this.heatMat, s * 0.035, 0.012 + i * 0.014, 0.0 - i * 0.004);
      f.box(0.08, 0.012, 0.13, 'gun', s * 0.04, 0, -0.02);
      f.position.set(s * 0.045, 0.158, 0.2);
      f.build();
      this.fins.push(f);
    }
    this.readout = this.screen(0.13, 0.076, 'PLASMA', 0.115, 0.468, -0.55);
    this.part().box(0.152, 0.098, 0.02, 'black', 0, 0.111, 0.455, -0.55).build();
    this.muzzle.position.set(0, 0, -0.84);
  }
  onFire() {
    this.claw.push(9);
  }
  onEquip() {
    this.claw.push(6);
  }
  protected move(p: Pose) {
    this.spin += p.dt * (1.2 + p.charge ** 2 * 11);
    this.drum.rotation.z = this.spin;
    this.core.rotation.set(this.spin * 0.7, this.spin * 1.1, 0);
    this.core.scale.setScalar(0.72 + p.charge * 0.3 + Math.sin(p.now / 60) * 0.03 * p.charge);
    this.core.material.emissiveIntensity = 0.4 + p.charge ** 2 * 1.8;
    const open = this.claw.step(p.dt, p.charge * 0.18);
    for (const c of this.claws) (c.children[0] as THREE.Group).rotation.x = clamp(open, -0.1, 0.8);
    const up = this.fin.step(p.dt, p.hot ? 1 : 0);
    this.fins.forEach((f, i) => (f.rotation.z = (i ? -1 : 1) * -up * 0.75));
  }
}

/** Long precision rifle. Its rails part as the capacitors fill, and electricity climbs between them. */
class RailRifle extends Model {
  readonly recoil = { back: 1.35, up: 1.6, roll: 0.7 };
  protected readout: Readout;
  private readonly rails: Part[] = [];
  private readonly gap = new Spring(240, 15);
  private readonly caps: THREE.MeshStandardMaterial[] = [];
  private readonly breech: Part;
  private readonly breechSpring = new Spring(300, 20);
  private readonly vane = new Spring(150, 14);
  private readonly vanes: Part[] = [];

  constructor(kit: Kit) {
    super(kit);
    const b = this.part();
    b.plate([[-0.52, 0.05], [-0.46, 0.09], [0.1, 0.1], [0.34, 0.06], [0.36, -0.05], [0.12, -0.1], [-0.3, -0.09], [-0.52, -0.03]], 0.125, 'gun', 0, 0.015);
    b.pair([[-0.4, 0.06], [-0.16, 0.065], [-0.1, 0], [-0.18, -0.06], [-0.38, -0.05]], 0.02, 'ceramic', 0.066);
    b.plate([[0.1, -0.09], [0.36, -0.05], [0.62, -0.06], [0.56, -0.12], [0.16, -0.16]], 0.09, 'black', 0, 0.014);
    // Capacitor bank along the receiver.
    for (let i = 0; i < 5; i++) {
      const m = kit.own('energy');
      this.caps.push(m);
      for (const s of [-1, 1]) {
        const z = 0.05 - i * 0.066;
        b.put(new THREE.CylinderGeometry(0.017, 0.017, 0.085, 12).translate(s * 0.074, 0.005, z), m);
        b.put(new THREE.CylinderGeometry(0.023, 0.023, 0.018, 12).translate(s * 0.074, 0.055, z), 'copper');
        b.put(new THREE.CylinderGeometry(0.023, 0.023, 0.018, 12).translate(s * 0.074, -0.044, z), 'steel');
      }
    }
    b.screws([[-0.36, 0.03], [-0.19, 0.035], [-0.2, -0.035], [-0.34, -0.03]], 0.0775);
    b.seam(-0.28, 0.0, 0.14, 0.0775).vents(3, 0.0635, 0.0, 0.47, 0.024, 0.05, 0.012);
    b.plate([[-0.28, -0.08], [-0.13, -0.085], [-0.22, -0.39], [-0.36, -0.36]], 0.1, 'black', 0, 0.02, 'black');
    b.hose([[0, -0.09, 0.12], [0, -0.18, 0.09], [0, -0.19, -0.01], [0, -0.1, -0.08]], 0.01, 'steel');
    // Scope on a raised mount.
    b.box(0.04, 0.05, 0.05, 'gun', 0, 0.12, 0.16).box(0.04, 0.05, 0.05, 'gun', 0, 0.12, -0.02);
    b.pipe(0.042, 0.03, 0.27, 'gun', 0.175, 0.2).pipe(0.054, 0.04, 0.07, 'steel', 0.175, -0.06).pipe(0.05, 0.036, 0.05, 'black', 0.175, 0.24);
    b.tube(0.04, 0.004, 'glass', 0.175, -0.105).tube(0.036, 0.004, 'glass', 0.175, 0.22);
    b.put(new THREE.CylinderGeometry(0.018, 0.02, 0.04, 14).translate(0, 0.23, 0.08), 'steel');
    // Accelerator spine between the rails.
    b.tube(0.013, 0.86, this.energy, 0, -0.34);
    for (let i = 0; i < 6; i++) b.ring(0.024, 0.006, 'copper', 0, -0.42 - i * 0.13);
    b.build();

    const outline: Outline = [[0.3, 0.018], [0.32, 0.06], [0.48, 0.075], [1.1, 0.06], [1.24, 0.03], [1.26, 0.012], [0.36, 0.012]];
    for (const s of [1, -1]) {
      const r = this.part();
      r.plate(s > 0 ? outline : outline.map(([f, u]) => [f, -u] as [number, number]).reverse(), 0.074, 'steel');
      r.box(0.03, 0.006, 0.82, this.heatMat, 0, s * 0.013, -0.76);
      for (let i = 0; i < 6; i++) r.box(0.078, 0.034, 0.014, 'gun', 0, s * 0.05, -0.5 - i * 0.11);
      for (const side of [-1, 1]) r.box(0.004, 0.006, 0.56, this.energy, side * 0.0375, s * 0.038, -0.78);
      r.screws([[0.4, s * 0.045], [1.14, s * 0.035]], 0.036, 0.009).build();
      this.rails.push(r);
    }
    for (let i = 0; i < 4; i++) {
      const pair = this.rails.map((r, k) => {
        const o = new THREE.Object3D();
        o.position.set(0, k ? -0.016 : 0.016, -0.46 - i * 0.24);
        r.add(o);
        return o;
      });
      this.arcs.push([pair[0], pair[1]]);
    }
    this.breech = this.part();
    this.breech.plate([[-0.14, 0.098], [-0.1, 0.13], [0.06, 0.13], [0.1, 0.1]], 0.07, 'steel').box(0.05, 0.008, 0.08, this.heatMat, 0, 0.134, 0.02).build();
    for (const s of [-1, 1]) {
      const v = this.part();
      v.plate([[0, -0.03], [0, 0.035], [0.13, 0.03], [0.17, -0.03]], 0.01, 'steel', 0, 0.003).box(0.012, 0.03, 0.008, this.heatMat, 0, 0, -0.05);
      v.position.set(s * 0.066, 0.01, -0.31);
      v.build();
      this.vanes.push(v);
    }
    this.readout = this.screen(0.1, 0.06, 'RAIL', 0.06, 0.532, -0.3);
    this.part().box(0.118, 0.078, 0.014, 'black', 0, 0.058, 0.522, -0.3).build();
    this.muzzle.position.set(0, 0, -1.27);
  }
  onFire() {
    // Rails slam together on discharge, then part again as the capacitors refill.
    this.gap.push(-1.5);
    this.breechSpring.push(3.4);
  }
  onEquip() {
    this.gap.x = 0;
    this.breechSpring.push(2.4);
  }
  protected move(p: Pose) {
    const g = clamp(this.gap.step(p.dt, 0.008 + p.charge ** 1.5 * 0.034), 0, 0.075);
    this.rails.forEach((r, i) => {
      r.position.y = i ? -g : g;
      r.rotation.x = (i ? -1 : 1) * g * 0.35;
    });
    this.arcPower = clamp((p.charge - 0.35) * 1.5) * clamp(g / 0.03);
    this.caps.forEach((m, i) => (m.emissiveIntensity = 0.08 + 1.2 * clamp(p.charge * 5 - i)));
    this.breech.position.z = clamp(this.breechSpring.step(p.dt), 0, 0.12);
    const v = this.vane.step(p.dt, p.hot ? 1 : 0);
    this.vanes.forEach((x, i) => (x.rotation.y = (i ? -1 : 1) * v * 0.6));
  }
}

/** The Titan's arm cannon: enamel armour, a heavy recoiling barrel and shells feeding from a side drum. */
class SiegeCannon extends Model {
  readonly recoil = { back: 2.5, up: 1.7, roll: 1.8 };
  protected readout: Readout;
  private readonly barrel: Part;
  private readonly drum: Part;
  private readonly slide = new Spring(95, 11);
  private readonly turn = new Spring(120, 13);
  private feed = 0;

  constructor(kit: Kit) {
    super(kit);
    this.energy.emissive.set(0xff5312);
    this.energy.color.set(0x2a0c02);
    const b = this.part();
    // Armoured body with stepped plates, like the Titan's own forearm.
    b.plate([[-0.5, 0.06], [-0.4, 0.2], [0.02, 0.22], [0.2, 0.14], [0.22, -0.12], [0.08, -0.22], [-0.4, -0.2], [-0.5, -0.1]], 0.32, 'gun', 0, 0.025);
    b.pair([[-0.42, 0.12], [-0.34, 0.18], [0.0, 0.19], [0.16, 0.11], [0.17, -0.02], [0.02, -0.04], [-0.1, 0.02], [-0.4, 0.02]], 0.04, 'enamel', 0.175, 0.012);
    b.pair([[-0.4, -0.02], [-0.12, -0.02], [0.0, -0.08], [0.12, -0.07], [0.06, -0.17], [-0.36, -0.16]], 0.03, 'signal', 0.17, 0.01);
    b.plate([[-0.3, 0.2], [-0.24, 0.27], [0.0, 0.27], [0.08, 0.2]], 0.2, 'enamel', 0, 0.018);
    b.vents(4, 0.198, 0.09, 0.26, 0.05, 0.07, 0.02, 0.4);
    b.screws([[-0.37, 0.09], [-0.03, 0.16], [0.13, 0.03], [-0.32, -0.12], [0.03, -0.13]], 0.198, 0.016);
    b.box(0.012, 0.022, 0.24, this.energy, 0.198, 0.0, 0.16).box(0.012, 0.022, 0.24, this.energy, -0.198, 0.0, 0.16);
    // Cradle the barrel slides in, with twin recoil pistons.
    b.pipe(0.2, 0.135, 0.12, 'signal', 0, -0.2, 0, 10).pipe(0.215, 0.15, 0.04, 'steel', 0, -0.3, 0, 10);
    for (const s of [-1, 1]) {
      b.tube(0.032, 0.34, 'gun', 0.15, -0.34, s * 0.1).tube(0.018, 0.3, 'steel', 0.15, -0.6, s * 0.1);
      b.hose([[s * 0.17, -0.1, 0.12], [s * 0.25, -0.14, -0.04], [s * 0.2, -0.12, -0.22], [s * 0.15, -0.06, -0.3]], 0.02, 'black');
    }
    b.plate([[-0.36, -0.2], [-0.2, -0.2], [-0.25, -0.46], [-0.4, -0.44]], 0.13, 'black', 0, 0.02, 'black');
    b.build();

    this.barrel = this.part();
    this.barrel.pipe(0.13, 0.085, 0.62, 'gun', 0, -0.2, 0, 24);
    for (let i = 0; i < 4; i++) this.barrel.pipe(0.15, 0.12, 0.03, 'steel', 0, -0.42 - i * 0.08, 0, 24);
    // Slotted muzzle brake.
    this.barrel.pipe(0.185, 0.095, 0.05, 'enamel', 0, -0.76, 0, 8).pipe(0.165, 0.095, 0.07, this.heatMat, 0, -0.81, 0, 8).pipe(0.19, 0.1, 0.07, 'enamel', 0, -0.88, 0, 8);
    this.barrel.ring(0.1, 0.013, this.energy, 0, -0.95).tube(0.084, 0.02, this.energy, 0, -0.62);
    this.barrel.build();

    this.drum = this.part();
    this.drum.pipe(0.14, 0.118, 0.05, 'enamel', 0, 0.1, 0, 12).pipe(0.14, 0.118, 0.05, 'gun', 0, -0.12, 0, 12).tube(0.04, 0.3, 'steel', 0, 0.01);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.drum.tube(0.034, 0.25, 'copper', Math.sin(a) * 0.088, 0.01, Math.cos(a) * 0.088).tube(0.017, 0.262, this.energy, Math.sin(a) * 0.088, 0.01, Math.cos(a) * 0.088);
    }
    this.drum.position.set(-0.27, -0.06, -0.06);
    this.drum.build();
    this.readout = this.screen(0.15, 0.088, 'TITAN', 0.13, 0.51, -0.5);
    this.part().box(0.175, 0.112, 0.02, 'black', 0, 0.126, 0.498, -0.5).build();
    this.muzzle.position.set(0, 0, -1.02);
  }
  onFire() {
    this.slide.x = 0.2;
    this.slide.push(1.2);
    this.feed += Math.PI / 3;
  }
  onEquip() {
    this.turn.push(8);
  }
  protected move(p: Pose) {
    this.barrel.position.z = clamp(this.slide.step(p.dt), -0.02, 0.26);
    this.drum.rotation.z = this.turn.step(p.dt, this.feed);
  }
}

export const makeModel = (id: WeaponId, kit: Kit): Model => (id === 'pulse' ? new PulseBlaster(kit) : id === 'plasma' ? new PlasmaCannon(kit) : id === 'rail' ? new RailRifle(kit) : new SiegeCannon(kit));
