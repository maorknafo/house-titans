import * as THREE from 'three';
import { clamp, smooth, Spring } from '../spring';
import { Kit, studio } from './kit';
import { BEAMS, progress } from '../progress';
import { makeModel, type Model, type WeaponId } from './models';

/** Weapons a player can choose. The Titan's own cannon is handed out by its role. */
export type OwnWeapon = Exclude<WeaponId, 'siege'>;
export const WEAPONS: OwnWeapon[] = ['pulse', 'plasma', 'rail'];
/** Damage and pace in the house of characters, as in supabase/rules.sql. With the camera all three are equal. */
export const ARMS: Record<OwnWeapon, { damage: number; cooldownMs: number }> = {
  pulse: { damage: 20, cooldownMs: 500 }, plasma: { damage: 34, cooldownMs: 900 }, rail: { damage: 50, cooldownMs: 1500 },
};

const DEPTH = 2.05;
const LOWER_MS = 170;
const HEAT_PER_SHOT = 0.17;
const COOLING = 0.13;
export interface Point { x: number; y: number }
type View = 'hand' | 'inspect';

/**
 * Holds and animates the current weapon. Purely visual: with the camera the three weapons share the same stats,
 * and heat never blocks a shot.
 */
export class Rig {
  readonly canvas = document.createElement('canvas');
  id: WeaponId = 'pulse';
  onOverheat: () => void = () => {};
  onReady: () => void = () => {};
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(46, 1, 0.05, 20);
  private readonly kit = new Kit();
  private readonly models = new Map<WeaponId, Model>();
  private readonly holder = new THREE.Group();
  private readonly light = new THREE.PointLight(0x59dcff, 0, 4, 1.6);
  private readonly key = new THREE.DirectionalLight(0xffffff, 1.6);
  private model!: Model;
  private view: View = 'hand';
  private next: WeaponId | null = null;
  private lowerAt = 0;
  private firedAt = -1e9;
  private charged = true;
  private heat = 0;
  private hot = false;
  private w = 1;
  private h = 1;
  private quality = 2;
  private readonly rest = new THREE.Vector3();
  // Independent springs keep the motion organic.
  private readonly back = new Spring(230, 17);
  private readonly pitch = new Spring(150, 13);
  private readonly roll = new Spring(170, 12);
  private readonly side = new Spring(120, 13);
  private readonly swayX = new Spring(70, 11);
  private readonly swayY = new Spring(70, 11);
  private readonly raise = new Spring(95, 13);
  private turn = 0;
  private lean = 0;
  private step = 0;
  private walk = 0;
  private lastAcc = 0;
  private spinY = 0.35;
  private spinV = 0;

  constructor(public cooldownMs: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene.environment = studio(this.renderer);
    this.scene.environmentIntensity = 1.25;
    this.key.position.set(-2, 4, 2);
    const rim = new THREE.DirectionalLight(0x6fdcff, 1.4);
    rim.position.set(3, 1.5, -3);
    this.scene.add(this.holder, this.key, rim);
    this.dress();
    window.addEventListener('devicemotion', (e) => {
      const r = e.rotationRate;
      if (r) {
        this.turn = clamp((r.alpha ?? 0) / 170, -1, 1);
        this.lean = clamp((r.beta ?? 0) / 170, -1, 1);
      }
      const a = e.accelerationIncludingGravity;
      if (a?.x == null) return;
      const m = Math.hypot(a.x, a.y ?? 0, a.z ?? 0);
      // Footsteps show up as quick changes in total acceleration.
      this.walk += (clamp(Math.abs(m - this.lastAcc) / 2.2) - this.walk) * 0.05;
      this.lastAcc = m;
    });
  }

  /** In the colours the player chose. */
  dress() {
    this.kit.dress(progress());
    for (const m of this.models.values()) m.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    this.models.clear();
    this.use(this.id);
  }

  private use(id: WeaponId) {
    this.id = id;
    let m = this.models.get(id);
    if (!m) this.models.set(id, (m = makeModel(id, this.kit)));
    this.model = m;
    this.holder.clear();
    this.holder.add(m);
    m.muzzle.add(this.light);
    this.light.color.set(id === 'siege' ? 0xff6a24 : BEAMS[progress().beam]);
    m.onEquip();
    this.heat = 0;
    this.hot = false;
  }

  /** Moves the drawing surface between the armoury and the match. */
  mount(parent: HTMLElement, view: View) {
    this.view = view;
    parent.prepend(this.canvas);
    this.raise.x = view === 'hand' ? 0 : 1;
    this.model.onEquip();
    this.resize(parent.clientWidth, parent.clientHeight);
  }

  resize(w: number, h: number) {
    if (!w || !h) return;
    this.w = w;
    this.h = h;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const halfH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * DEPTH;
    this.rest.set(Math.min(halfH * this.camera.aspect * 0.44, 0.42), -halfH * 0.5, -DEPTH + 0.18);
  }

  /** Fewer pixels when the phone cannot keep up. */
  setQuality(level: number) {
    this.quality = [2, 1.5, 1][Math.min(level, 2)];
    this.resize(this.w, this.h);
  }

  select(id: WeaponId, now: number) {
    if (id === (this.next ?? this.id)) return;
    if (this.view === 'inspect') {
      this.use(id);
      this.spinV = 5;
      return;
    }
    this.next = id;
    this.lowerAt = now;
  }

  get target() {
    return this.next ?? this.id;
  }

  fire(now: number) {
    if (this.next) {
      // A shot never waits for the switch animation.
      this.use(this.next);
      this.next = null;
      this.raise.x = 0.8;
    }
    const r = this.model.recoil;
    const j = 0.85 + Math.random() * 0.3;
    this.firedAt = now;
    this.charged = false;
    // Displacement as well as velocity: the kick is visible on the very next frame.
    this.back.x += 0.045 * r.back;
    this.back.push(2.1 * r.back * j);
    this.pitch.x += 0.035 * r.up;
    this.pitch.push(2.3 * r.up * j);
    this.roll.push((Math.random() < 0.5 ? -1 : 1) * 1.3 * r.roll);
    this.side.push((Math.random() - 0.4) * 0.7 * r.back);
    this.model.onFire();
    this.heat = Math.min(1, this.heat + HEAT_PER_SHOT);
    if (this.heat > 0.88 && !this.hot) {
      this.hot = true;
      this.onOverheat();
    }
  }

  get overheated() {
    return this.hot;
  }

  private project(o: THREE.Object3D): Point {
    const p = o.getWorldPosition(new THREE.Vector3()).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.w, y: ((1 - p.y) / 2) * this.h };
  }
  muzzle(): Point {
    this.holder.updateWorldMatrix(true, true);
    return this.project(this.model.muzzle);
  }
  /** Screen-space gaps where electricity should jump. */
  arcs(): { power: number; pairs: [Point, Point][] } {
    const power = this.model.arcPower * smooth(clamp(this.raise.x));
    return { power, pairs: power > 0.05 ? this.model.arcs.map(([a, b]) => [this.project(a), this.project(b)]) : [] };
  }

  drag(dx: number) {
    this.spinV = clamp(this.spinV + dx * 0.05, -9, 9);
  }

  frame(now: number, dt: number, up: boolean) {
    if (this.next && now - this.lowerAt > LOWER_MS) {
      this.use(this.next);
      this.next = null;
      this.raise.x = Math.min(this.raise.x, 0);
      this.raise.v = 0;
    }
    const since = now - this.firedAt;
    const charge = clamp(since / this.cooldownMs);
    if (charge === 1 && !this.charged) {
      this.charged = true;
      this.onReady();
    }
    this.heat = Math.max(0, this.heat - COOLING * dt);
    if (this.hot && this.heat < 0.45) this.hot = false;
    this.model.pose({ now, dt, charge, heat: this.heat, hot: this.hot, since });
    this.light.intensity = Math.exp(-since / 45) * 9 + (this.id === 'plasma' ? charge * 0.25 : 0);

    const h = this.holder;
    if (this.view === 'inspect') {
      this.spinV += (0.28 - this.spinV) * Math.min(1, dt * 2.2);
      this.spinY += this.spinV * dt;
      h.position.set(0, 0.05 + Math.sin(now / 1100) * 0.02, -2.35);
      h.rotation.set(0.16 + Math.sin(now / 1700) * 0.04, Math.PI / 2 + Math.sin(this.spinY) * 0.75, 0);
      const len = this.id === 'rail' ? 0.98 : this.id === 'pulse' ? 1.5 : 1.25;
      h.scale.setScalar(len * Math.min(1, this.camera.aspect * 1.05));
      this.model.position.z = this.id === 'rail' ? 0.36 : 0.18;
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.model.position.z = 0;
    const k = this.back.step(dt);
    const p = this.pitch.step(dt);
    const r = this.roll.step(dt);
    const s = this.side.step(dt);
    const e = this.raise.step(dt, up && !this.next ? 1 : -0.12);
    const sx = this.swayX.step(dt, this.turn);
    const sy = this.swayY.step(dt, this.lean);
    // Two breathing rhythms never line up, so idle does not look looped.
    const breath = Math.sin(now / 1150) * 0.006 + Math.sin(now / 2630) * 0.004;
    this.step += dt * (5.5 + this.walk * 5);
    const bob = this.walk * 0.032;
    h.scale.setScalar(this.id === 'siege' ? 0.74 : this.id === 'plasma' ? 0.78 : 0.88);
    h.position.set(
      this.rest.x + sx * 0.09 + s * 0.12 + Math.sin(this.step) * bob,
      this.rest.y + breath + sy * 0.05 - Math.abs(Math.cos(this.step)) * bob - (1 - e) * 0.85,
      this.rest.z + k * 0.62,
    );
    h.lookAt(-0.5, 0.3, -7);
    h.rotateY(Math.PI);
    h.rotateX(p * 0.62 - (1 - e) * 0.75 + sy * 0.09 + breath * 0.8);
    h.rotateY(sx * 0.12 - s * 0.1 + (1 - e) * 0.35);
    h.rotateZ(r * 0.16 + sx * 0.14 + Math.sin(this.step) * bob * 0.9 + (1 - e) * 0.4);
    this.renderer.render(this.scene, this.camera);
  }
}
