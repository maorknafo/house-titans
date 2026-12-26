import * as THREE from 'three';
import { prefs } from '../prefs';
import { sfx } from '../sound';
import { clamp, Spring } from '../spring';
import { Kit } from '../weapons/kit';
import { makeModel } from '../weapons/models';
import type { OwnWeapon } from '../weapons/rig';
import { Body } from './body';
import { World } from './world';

const EYE = 1.62;
const STRIDE = 0.78;
const STICK = 52;

/** A walk through the house: left thumb moves, the rest of the screen looks around. */
export class Walk {
  onLoad: (part: number) => void = () => {};
  onFirst: () => void = () => {};
  body!: Body;
  stats = '';
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world: World;
  private readonly camera = new THREE.PerspectiveCamera(70, 1, 0.05, 90);
  private readonly hands = new THREE.Scene();
  private readonly handCam = new THREE.PerspectiveCamera(46, 1, 0.05, 20);
  private readonly holder = new THREE.Group();
  private readonly kit = new Kit();
  private readonly model;
  private readonly swayX = new Spring(70, 11);
  private readonly swayY = new Spring(70, 11);
  private readonly rest = new THREE.Vector3();
  private readonly stop = new AbortController();
  private readonly keys = new Set<string>();
  private stick: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private eye: { id: number; x: number; y: number } | null = null;
  private turnX = 0;
  private turnY = 0;
  private raf = 0;
  private last = 0;
  private avg = 0.016;
  private slow = 0;
  private ratio: number;
  private steps = 0;
  private room = -1;
  private moved = false;

  constructor(private readonly root: HTMLElement, private readonly knob: HTMLElement, weapon: OwnWeapon, private readonly no: number, private readonly lite: boolean) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.renderer.autoClear = false;
    this.ratio = Math.min(devicePixelRatio, lite ? 1.25 : 2);
    this.world = new World(this.renderer);
    this.model = makeModel(weapon, this.kit);
    this.holder.add(this.model);
    this.hands.add(this.holder);
    root.prepend(this.renderer.domElement);
  }

  async load() {
    await this.world.load(this.no, (p) => this.onLoad(p), this.lite, this.stop.signal);
    this.body = new Body(this.world.layout);
    this.resize();
    this.place(0);
    await this.renderer.compileAsync(this.world.scene, this.camera);
    if (this.stop.signal.aborted) return;
    this.listen();
    this.play();
  }

  private listen() {
    const o = { signal: this.stop.signal };
    const el = this.root;
    el.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('button')) return;
      el.setPointerCapture(e.pointerId);
      const left = e.pointerType === 'touch' && e.clientX < innerWidth * 0.46 && e.clientY > innerHeight * 0.3;
      if (left && !this.stick) {
        this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
        this.drawStick();
      } else if (!this.eye) this.eye = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }, o);
    el.addEventListener('pointermove', (e) => {
      if (this.stick?.id === e.pointerId) {
        const s = this.stick;
        [s.dx, s.dy] = [(e.clientX - s.x) / STICK, (e.clientY - s.y) / STICK];
        const l = Math.hypot(s.dx, s.dy);
        if (l > 1) {
          // The base follows a thumb that slides away.
          s.x += (s.dx - s.dx / l) * STICK;
          s.y += (s.dy - s.dy / l) * STICK;
          s.dx /= l;
          s.dy /= l;
        }
        this.drawStick();
      } else if (this.eye?.id === e.pointerId) {
        const k = 0.0052;
        const [dx, dy] = [(e.clientX - this.eye.x) * k, (e.clientY - this.eye.y) * k];
        [this.eye.x, this.eye.y] = [e.clientX, e.clientY];
        this.body.look(dx, dy * 0.8);
        this.turnX += dx;
        this.turnY += dy;
        this.first();
      }
    }, o);
    const up = (e: PointerEvent) => {
      if (this.stick?.id === e.pointerId) {
        this.stick = null;
        this.drawStick();
      }
      if (this.eye?.id === e.pointerId) this.eye = null;
    };
    el.addEventListener('pointerup', up, o);
    el.addEventListener('pointercancel', up, o);
    window.addEventListener('keydown', (e) => this.keys.add(e.code), o);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), o);
    window.addEventListener('blur', () => this.letGo(), o);
    window.addEventListener('resize', () => this.resize(), o);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.pause() : this.play()), o);
  }

  private first() {
    if (!this.moved) this.onFirst();
    this.moved = true;
  }

  private letGo() {
    this.keys.clear();
    this.stick = this.eye = null;
    this.drawStick();
  }

  private drawStick() {
    const s = this.stick;
    this.knob.classList.toggle('on', !!s);
    if (s) this.knob.style.cssText = `left:${s.x}px;top:${s.y}px;--x:${s.dx * STICK}px;--y:${s.dy * STICK}px`;
    else this.knob.style.cssText = '';
  }

  private resize() {
    const [w, h] = [this.root.clientWidth, this.root.clientHeight];
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.handCam.aspect = w / h;
    // Upright phones need a taller view to see both sides of a room.
    this.camera.fov = w < h ? 82 : 62;
    this.camera.updateProjectionMatrix();
    this.handCam.updateProjectionMatrix();
    if (w < h) this.rest.set(0.2, -0.36, -0.97);
    else this.rest.set(0.5, -0.4, -1.05);
  }

  play() {
    if (this.raf || !this.body || this.stop.signal.aborted) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  pause() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.letGo();
  }

  private place(now: number) {
    const b = this.body;
    const bob = prefs.lessShake ? 0 : b.speed;
    const phase = (b.walked / STRIDE) * Math.PI;
    this.camera.position.set(b.x + Math.cos(b.yaw) * Math.sin(phase) * 0.011 * bob, EYE - Math.abs(Math.cos(phase)) * 0.026 * bob + 0.013 * bob, b.z - Math.sin(b.yaw) * Math.sin(phase) * 0.011 * bob);
    this.camera.rotation.set(b.pitch, b.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
    const room = this.world.roomAt(b.x, b.z);
    if (room >= 0 && room !== this.room) {
      this.room = room;
      this.hands.environment = this.world.envs[room];
      this.hands.environmentIntensity = 0.8 * this.world.exposure.value;
    }
    const breath = Math.sin(now / 1150) * 0.005 + Math.sin(now / 2630) * 0.003;
    const h = this.holder;
    h.scale.setScalar(this.handCam.aspect < 1 ? 0.76 : 0.72);
    h.position.set(this.rest.x - this.swayX.x * 0.05 + Math.sin(phase) * 0.014 * b.speed, this.rest.y + breath + this.swayY.x * 0.03 - Math.abs(Math.cos(phase)) * 0.016 * b.speed, this.rest.z);
    h.lookAt(0.05, 0.25, -9);
    h.rotateY(Math.PI);
    h.rotateY(this.swayX.x * 0.08);
    h.rotateX(this.swayY.x * 0.06);
  }

  private readonly frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const real = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(real, 0.05);
    const k = this.keys;
    const on = (...c: string[]) => (c.some((x) => k.has(x)) ? 1 : 0);
    let side = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft');
    let ahead = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
    if (this.stick) {
      const l = Math.hypot(this.stick.dx, this.stick.dy);
      const g = l < 0.12 ? 0 : 1;
      side += this.stick.dx * g;
      ahead -= this.stick.dy * g;
    }
    this.body.move(dt, side, ahead);
    if (this.body.speed > 0.2) this.first();
    const steps = Math.floor(this.body.walked / STRIDE);
    if (steps !== this.steps) {
      this.steps = steps;
      sfx.step(/kitchen_a|bath/.test(this.world.layout.rooms[this.room]?.name ?? ''));
    }
    this.swayX.step(dt, clamp((this.turnX / Math.max(dt, 0.004)) * 0.35, -1, 1));
    this.swayY.step(dt, clamp((this.turnY / Math.max(dt, 0.004)) * 0.35, -1, 1));
    this.turnX = this.turnY = 0;
    this.model.pose({ now, dt, charge: 1, heat: 0, hot: false, since: 9000 });
    this.place(now);
    this.world.look(this.camera);
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.world.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.hands, this.handCam);
    this.watch(real);
  };

  /** Draws fewer pixels when the phone cannot keep up. */
  private watch(dt: number) {
    if (dt > 0.5) return;
    this.avg += (dt - this.avg) * 0.05;
    this.slow = this.avg > 0.0205 ? this.slow + 1 : 0;
    if (this.slow > 45 && this.ratio > 1) {
      this.ratio = Math.max(1, this.ratio - 0.25);
      this.slow = -45;
      this.resize();
    }
    const { render } = this.renderer.info;
    this.stats = `${Math.round(this.avg * 1000)} ms  x${this.ratio}  ${render.calls} draws  ${Math.round(render.triangles / 1000)}k  ${this.world.seen} rooms`;
  }

  dispose() {
    this.stop.abort();
    this.pause();
    this.world.dispose();
    this.hands.environment = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
