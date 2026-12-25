import * as THREE from 'three';
import type { Box } from './geometry';
import { Titan } from './home/titan';
import { clamp, Spring } from './spring';
import { Kit, studio } from './weapons/kit';

// Titan model space covered by a sprite: feet at the bottom, antenna at the top.
const TOP = 1.95;
const TALL = 6.15;
const WIDE = 4.3;
const PX = 150;
const TURNS = [-0.5, 0, 0.5];
/** Model units from the top of the head to the floor, matched to the height of a person. */
const BODY = 5.75;
/** Consecutive sightings before the armour appears, and how long it survives without one. */
const SURE = 2;
const KEEP_MS = 420;
const KEEP_LOOKS = 2.6;

/**
 * Titan armour worn by the real Titan player. The 3D model is drawn once from three sides,
 * so following a person costs one image per frame.
 */
export class Armor {
  private readonly views: HTMLCanvasElement[] = [];
  private readonly s = { x: new Spring(240, 29), y: new Spring(240, 29), u: new Spring(120, 22) };
  private goal = { x: 0, y: 0, u: 0 };
  private seen = 0;
  private seenAt = -1e9;
  private lookedAt = 0;
  /** Average time between detections: slow phones hold the armour longer, so it never flickers. */
  private gap = 100;
  private show = 0;
  private flash = 0;
  private turn = 0;
  private time = 0;

  constructor() {
    const canvas = document.createElement('canvas');
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1);
    r.setSize(WIDE * PX, TALL * PX, false);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.2;
    const scene = new THREE.Scene();
    scene.environment = studio(r);
    const key = new THREE.DirectionalLight(0xfff2e2, 2.4);
    key.position.set(-3, 5, 5);
    const rim = new THREE.DirectionalLight(0xff7a3c, 1.8);
    rim.position.set(4, 1, -3);
    const titan = new Titan(new Kit());
    titan.eye.emissiveIntensity = 2.4;
    titan.reactor.emissiveIntensity = 1.8;
    scene.add(titan, key, rim);
    const mid = TOP - TALL / 2;
    const cam = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(TALL / 2 / 14)), WIDE / TALL, 1, 40);
    cam.position.set(0, mid, 14);
    for (const turn of TURNS) {
      titan.rotation.y = turn;
      titan.head.rotation.y = -turn * 0.4;
      r.render(scene, cam);
      const c = document.createElement('canvas');
      c.width = canvas.width;
      c.height = canvas.height;
      c.getContext('2d')!.drawImage(canvas, 0, 0);
      this.views.push(c);
    }
    scene.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    r.dispose();
    r.forceContextLoss();
  }

  /** `cut` means the person's feet are outside the picture, so only their width tells the size. */
  track(b: Box | null, cut: boolean) {
    const now = performance.now();
    this.gap += (Math.min(600, now - this.lookedAt) - this.gap) * 0.2;
    this.lookedAt = now;
    if (!b) return void (this.seen = 0);
    const x = b.x + b.w / 2;
    const u = Math.max(b.h / BODY, cut ? b.w * 0.36 : 0);
    if (now - this.seenAt < this.keep) this.turn = clamp(this.turn * 0.8 + ((x - this.goal.x) / u) * 0.5, -1, 1);
    this.goal = { x, y: b.y, u };
    this.seenAt = now;
    if (++this.seen < SURE || this.show > 0) return;
    this.s.x.x = x;
    this.s.y.x = b.y;
    this.s.u.x = u;
    this.s.x.v = this.s.y.v = this.s.u.v = this.turn = 0;
    this.show = 0.01;
  }

  private get keep() {
    return Math.max(KEEP_MS, this.gap * KEEP_LOOKS);
  }

  hit() {
    this.flash = 1;
  }
  clear() {
    this.seen = this.show = this.flash = 0;
    this.seenAt = -1e9;
  }

  /** In the dark only the visor and reactor can be seen. Returns where damage smoke should rise from, or null while the armour is hidden. */
  draw(g: CanvasRenderingContext2D, dt: number, glow: CanvasImageSource, dark = false): { x: number; y: number; u: number } | null {
    const on = this.show > 0 && performance.now() - this.seenAt < this.keep;
    this.show = clamp(this.show + (on ? dt * 5 : -dt * 4));
    if (!this.show) return null;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 5);
    const u = this.s.u.step(dt, this.goal.u);
    const jolt = this.flash * Math.sin(this.time * 90) * u * 0.05;
    const x = this.s.x.step(dt, this.goal.x) + jolt;
    // The helmet sits slightly above the head it covers.
    const y = this.s.y.step(dt, this.goal.y) - u * 0.06 + Math.sin(this.time * 2.2) * u * 0.012;
    const view = this.views[this.turn < -0.35 ? 0 : this.turn > 0.35 ? 2 : 1];
    const [left, top] = [x - (WIDE / 2) * u, y - (TOP - 1.5) * u];
    // Assembles from the chest outward.
    const open = this.show * TALL * u;
    const from = Math.max(0, 2.2 * u - open * 0.6);
    g.save();
    g.beginPath();
    g.rect(left, top + from, WIDE * u, open);
    g.clip();
    g.globalAlpha = Math.min(1, this.show * 2) * (dark ? 0.1 : 1);
    g.drawImage(view, left, top, WIDE * u, TALL * u);
    if (this.flash > 0.02) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = this.flash * 0.75;
      g.drawImage(view, left, top, WIDE * u, TALL * u);
    }
    g.restore();
    // Visor and reactor stay alive on top of the still image.
    g.save();
    g.globalCompositeOperation = 'lighter';
    const beat = 0.6 + 0.25 * Math.sin(this.time * 5);
    const at = (ax: number, ay: number, r: number, a: number, squash = 1) => {
      g.globalAlpha = clamp(a * this.show * (dark ? 1.5 : 1));
      g.drawImage(glow, x + (ax - r) * u, top + (TOP - ay - r * squash) * u, r * 2 * u, r * 2 * squash * u);
    };
    at(0, 1.13, 0.6, beat, 0.35);
    at(0, 0.02, 0.62, beat);
    g.restore();
    return { x, y: top + TOP * u, u };
  }
}
