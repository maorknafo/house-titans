import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clamp, smooth, Spring } from '../spring';
import type { Kit } from '../weapons/kit';
import type { Model } from '../weapons/models';
import { armour, type Slot, type Wear } from './armour';
import { freed, type World } from './world';

/** People by seat in the room. Each has a colour, used for the name above them and in the score. */
export const PEOPLE = ['red', 'green', 'blue', 'purple', 'vest', 'stripes'] as const;
export const COLORS = ['#ff6a55', '#4fd6a0', '#5aa8ff', '#c88bff', '#f2c14e', '#e9e4d6'];
const BASE = './house/people/';
const RUN = 2.35;
/** Weapons are drawn larger in the armoury than they are held here. */
const GUN = 0.44;

interface Move { at: number; frames: number; step: number; length: number }
interface Moves { bones: string[]; moves: Record<'idle' | 'walk' | 'run' | 'crouch', Move>; bin: ArrayBuffer }

let moves: Promise<Moves> | null = null;
const loadMoves = () => (moves ??= Promise.all([fetch(BASE + 'moves.json').then((r) => r.json()), fetch(BASE + 'moves.bin').then((r) => r.arrayBuffer())])
  .then(([info, bin]) => ({ ...info, bin }) as Moves)
  .catch((e) => { moves = null; throw e; }));

const [q1, q2, q3, q4] = Array.from({ length: 4 }, () => new THREE.Quaternion());
const [v1, v2, v3, v4, v5, v6] = Array.from({ length: 6 }, () => new THREE.Vector3());
const m1 = new THREE.Matrix4();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/** Turns the axes of a direction and an up into a rotation. */
const facing = (out: THREE.Quaternion, ahead: THREE.Vector3, up: THREE.Vector3) => {
  const x = v5.crossVectors(ahead, up).normalize();
  return out.setFromRotationMatrix(m1.makeBasis(x, v6.crossVectors(x, ahead).normalize(), v4.copy(ahead).negate()));
};

/** What moves a person: the place comes from the network, everything else is worked out here. */
export interface Stance { x: number; z: number; yaw: number; pitch: number; out: boolean; safe: boolean; /** The colour of a power at work. */ aura?: number }

/** A friend in the house, with their weapon in their hands. */
export class Person {
  readonly root = new THREE.Group();
  /** Where the weapon points from, in the world. */
  readonly muzzle = new THREE.Vector3();
  /** Distance walked since the last step was heard. */
  onStep: () => void = () => {};
  private readonly body = new THREE.Group();
  private rig!: THREE.Object3D;
  private readonly bones: THREE.Object3D[] = [];
  private readonly named: Record<string, THREE.Object3D> = {};
  private readonly rest: THREE.Quaternion[] = [];
  private data!: Moves;
  private tall = 1;
  private readonly garbage: { dispose(): void }[] = [];
  private readonly shade: THREE.Mesh;
  /** Everything that throws a shadow. */
  readonly solid: THREE.Mesh[] = [];
  private readonly flash = { value: 0 };
  private readonly flashAt = { value: new THREE.Vector3() };
  private readonly glow = { value: 0 };
  private readonly tint = { value: new THREE.Color(0.05, 0.75, 1) };
  private readonly room = { envB: { value: null as THREE.Texture | null }, mixB: { value: 1 }, flipA: { value: new THREE.Vector3(1, 1, 1) }, flipB: { value: new THREE.Vector3(1, 1, 1) } };
  private readonly mats: THREE.MeshStandardMaterial[] = [];
  private inRoom = -1;
  private phase = 0;
  private idle = Math.random() * 3;
  private speed = 0;
  private turn = 0;
  private lean = 0;
  private lx = NaN;
  private lz = NaN;
  private down = 0;
 /** The jolt of a hit: along the shot, across it, and the shift of weight that follows. */
  private readonly jolt = [new Spring(210, 13), new Spring(210, 13), new Spring(60, 9)];
  /** Where the last shot came from pushes to, seen by the person. */
  private readonly push = new THREE.Vector2(0, -1);
  private readonly fallTo = new THREE.Vector2(0, -1);
  private stand = NaN;
  private stepping = false;
  private readonly sway = new Spring(120, 14);
  private lastYaw = NaN;
  private readonly drop = { v: new THREE.Vector3(), spin: new THREE.Vector3(), on: false, rest: false };
  /** How far one can fall in a direction of the house before furniture or a wall. */
  space: (dx: number, dz: number) => number = () => 9;
  onLand: (gun: boolean) => void = () => {};
  /** Turns while going down, to end on the back or the front: 1 falls forward, -1 backward. */
  private pivot = 0;
  private front = -1;
  private landed = false;
  /** Nobody falls the same way twice. */
  private loose = [0.5, 0.5, 0.5];
  private kick = 0;
  private since = 9000;
  private readonly hands: Record<'L' | 'R', { grip: THREE.Quaternion }> = { L: { grip: new THREE.Quaternion() }, R: { grip: new THREE.Quaternion() } };

  private hat: THREE.Object3D | null = null;
  /** Where armour sits on each bone, learned while the person stands as they were made. */
  private readonly slots = new Map<Slot, { bone: THREE.Object3D; at: THREE.Matrix4 }>();
  private worn: Wear = 'none';
  private readonly gear: THREE.Object3D[] = [];
  private readonly gearTrash: { dispose(): void }[] = [];
  private readonly gunTrash: { dispose(): void }[] = [];
  private readonly hair: THREE.Object3D[] = [];
  private ready = false;

  constructor(private readonly world: World, readonly look: (typeof PEOPLE)[number], private gun: Model) {
    this.root.add(this.body);
    this.body.rotation.y = Math.PI;
    const g = new THREE.PlaneGeometry(1.25, 1.25).rotateX(-Math.PI / 2);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: { k: { value: 0.95 } },
      vertexShader: 'varying vec2 p;void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec2 p;uniform float k;void main(){float d=length(p*vec2(1.15,1.));float f=min(length(p-vec2(.17,.02)),length(p+vec2(.17,.02)));gl_FragColor=vec4(.03,.02,.015,k*max(pow(max(0.,1.-d),1.5)*.75,pow(max(0.,1.-f*3.2),1.2)*.8));}',
    });
    this.shade = new THREE.Mesh(g, m);
    this.shade.position.y = 0.012;
    this.shade.renderOrder = 1;
    this.root.add(this.shade);
    this.garbage.push(g, m);
    gun.scale.setScalar(GUN);
    this.root.add(gun);
    this.root.visible = false;
  }

  async load(lite: boolean) {
    const loader = new GLTFLoader();
    const [data, glb] = await Promise.all([loadMoves(), fetch(`${BASE}${this.look}.glb`).then((r) => r.arrayBuffer()).then((b) => loader.parseAsync(b, ''))]);
    this.data = data;
    this.rig = glb.scene.getObjectByName('Bip01')!;
    this.tall = this.rig.position.y / 0.895;
    const texture = async (part: string, kind: 'color' | 'normal') => {
      const img = new Image();
      img.src = `${BASE}${this.look}_${part}_${kind}.webp`;
      await img.decode();
      const t = new THREE.Texture(img);
      t.flipY = false;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = lite ? 1 : 4;
      if (kind === 'color') t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      t.onUpdate = freed;
      this.garbage.push(t);
      return t;
    };
    const jobs: Promise<unknown>[] = [];
    glb.scene.traverse((o) => {
      if (!(o instanceof THREE.SkinnedMesh)) return;
      const part = (o.material as THREE.Material).name;
      const hair = part === 'opacity';
      const m = new THREE.MeshStandardMaterial({ roughness: part === 'head' ? 0.62 : 0.86, metalness: 0, side: hair ? THREE.DoubleSide : THREE.FrontSide });
      if (hair) {
        m.alphaTest = 0.45;
        m.alphaToCoverage = true;
        this.hair.push(o);
      }
      this.solid.push(o);
      jobs.push(texture(part, 'color').then((t) => (m.map = t)));
      if (!hair && !lite) jobs.push(texture(part, 'normal').then((t) => (m.normalMap = t)));
      this.world.dress(m, { ...this.room, glow: this.glow, tint: this.tint, flash: this.flash, flashAt: this.flashAt });
      o.material = m;
      // Its box is that of the pose it was made in.
      o.frustumCulled = false;
      this.mats.push(m);
      this.garbage.push(m, o.geometry, o.skeleton);
    });
    await Promise.all(jobs);
    this.body.add(glb.scene);
    for (const name of data.bones) {
      const b = glb.scene.getObjectByName(name)!;
      this.named[name.slice(6)] = b;
      this.bones.push(b);
      this.rest.push(b.quaternion.clone());
    }
    this.learnHands();
    this.learnSlots();
    this.dressAll(this.gun, this.gunTrash);
    this.ready = true;
  }

  /** Gives things made for the armoury the light of the house. */
  private dressAll(top: THREE.Object3D, trash: { dispose(): void }[]) {
    top.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (!(o.material instanceof THREE.Material) || !o.material.transparent) this.solid.push(o);
      trash.push(o.geometry);
      if (!(o.material instanceof THREE.MeshStandardMaterial)) return;
      const m = o.material.clone();
      this.world.dress(m, { ...this.room, glow: { value: 0 }, tint: this.tint, flash: this.flash, flashAt: this.flashAt });
      m.envMap = this.world.envs[Math.max(0, this.inRoom)];
      o.material = m;
      this.mats.push(m);
      trash.push(m);
    });
  }
  private undress(top: THREE.Object3D[], trash: { dispose(): void }[]) {
    for (const o of top) {
      o.removeFromParent();
      o.traverse((c) => {
        const i = this.solid.indexOf(c as THREE.Mesh);
        if (i >= 0) this.solid.splice(i, 1);
      });
    }
    for (const d of trash) {
      const i = this.mats.indexOf(d as THREE.MeshStandardMaterial);
      if (i >= 0) this.mats.splice(i, 1);
      d.dispose();
    }
    trash.length = 0;
  }

  /** Takes another weapon in hand. */
  hold(gun: Model) {
    this.undress([this.gun], this.gunTrash);
    this.drop.on = false;
    this.gun = gun;
    gun.scale.setScalar(GUN);
    this.root.add(gun);
    if (this.ready) this.dressAll(gun, this.gunTrash);
  }

  /** Something to wear on top of the head. */
  top(what: THREE.Object3D | null) {
    this.hat?.removeFromParent();
    this.hat = null;
    if (!what || !this.ready) return;
    const { bone, at } = this.slots.get('head')!;
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    g.matrix.copy(at);
    what.position.set(0, 0.048, 0.008);
    what.rotation.x = -0.1;
    g.add(what);
    bone.add((this.hat = g));
  }

  /** Puts armour on, or takes it off. */
  wear(what: Wear, kit: Kit) {
    if (what === this.worn || !this.ready) return;
    this.worn = what;
    this.undress(this.gear.splice(0), this.gearTrash);
    for (const [slot, piece] of Object.entries(armour(what, kit)) as [Slot, THREE.Object3D][]) {
      const { bone, at } = this.slots.get(slot)!;
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.matrix.copy(at);
      g.add(piece);
      bone.add(g);
      this.dressAll(g, this.gearTrash);
      this.gear.push(g);
    }
    for (const h of this.hair) h.visible = what !== 'titan';
    // The one everybody hunts stands out in a room, and still fits through its doors.
    this.root.scale.setScalar(what === 'titan' ? 1.06 : 1);
  }

  private learnSlots() {
    const at = (n: string) => this.named[n].getWorldPosition(new THREE.Vector3());
    const ahead = new THREE.Vector3(0, 0, -1);
    const add = (slot: Slot, bone: string, from: THREE.Vector3, up: THREE.Vector3) => {
      const y = up.normalize();
      const z = ahead.clone().addScaledVector(y, -ahead.dot(y)).normalize();
      const world = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z).setPosition(from);
      const b = this.named[bone];
      this.slots.set(slot, { bone: b, at: b.matrixWorld.clone().invert().multiply(world) });
    };
    const Up = () => new THREE.Vector3(0, 1, 0);
    const head = at('Head');
    add('head', 'Head', head.clone().add(new THREE.Vector3(0, 0.095 * this.tall, -0.02)), Up());
    const chest = at('Spine2');
    add('chest', 'Spine2', new THREE.Vector3(0, 1.27 * this.tall, chest.z), Up());
    add('waist', 'Spine1', new THREE.Vector3(0, 1.06 * this.tall, at('Spine1').z), Up());
    add('hips', 'Pelvis', at('Pelvis'), Up());
    for (const s of ['L', 'R'] as const) for (const [a, b] of [['UpperArm', 'Forearm'], ['Forearm', 'Hand'], ['Thigh', 'Calf'], ['Calf', 'Foot']] as const) {
      const from = at(`${s}_${a}`);
      add(`${s}_${a}` as Slot, `${s}_${a}`, from, from.clone().sub(at(`${s}_${b}`)));
    }
    for (const s of ['L', 'R'] as const) add(`${s}_Foot`, `${s}_Foot`, at(`${s}_Foot`), Up());
  }

  /** Finds out how the hands are built: which way the fingers point and where the palm looks. */
  private learnHands() {
    this.root.updateMatrixWorld(true);
    const at = (n: string) => this.named[n].getWorldPosition(new THREE.Vector3());
    for (const s of ['L', 'R'] as const) {
      const ahead = at(`${s}_Finger2`).sub(at(`${s}_Hand`)).normalize();
      const thumb = at(`${s}_Finger1`).sub(at(`${s}_Finger4`)).normalize();
      const palm = new THREE.Vector3().crossVectors(ahead, thumb).multiplyScalar(s === 'R' ? -1 : 1).normalize();
      const frame = facing(new THREE.Quaternion(), ahead, palm);
      this.hands[s].grip.copy(frame.invert()).multiply(this.named[`${s}_Hand`].getWorldQuaternion(new THREE.Quaternion()));
    }
  }

  /** Reads one bone of a movement at a time in seconds. 0 is the whole body, then the bones. */
  private read(m: Move, time: number, bone: number, out: THREE.Quaternion) {
    const row = this.data.bones.length + 1;
    const f = (((time / m.step) % m.frames) + m.frames) % m.frames;
    const [i, k] = [Math.floor(f), f % 1];
    const j = (i + 1) % m.frames;
    const a = new Int16Array(this.data.bin, m.at, m.frames * row * 4);
    const [p, q] = [(i * row + bone) * 4, (j * row + bone) * 4];
    out.set(a[p], a[p + 1], a[p + 2], a[p + 3]).normalize();
    return out.slerp(q4.set(a[q], a[q + 1], a[q + 2], a[q + 3]).normalize(), k);
  }
  private place(m: Move, time: number, out: THREE.Vector3) {
    const row = this.data.bones.length + 1;
    const f = (((time / m.step) % m.frames) + m.frames) % m.frames;
    const [i, k] = [Math.floor(f), f % 1];
    const at = m.at + m.frames * row * 8;
    // The places are not on a multiple of four bytes in every movement.
    const d = new DataView(this.data.bin, at);
    const get = (n: number, c: number) => d.getFloat32((n * 3 + c) * 4, true);
    const j = (i + 1) % m.frames;
    return out.set(get(i, 0) + (get(j, 0) - get(i, 0)) * k, get(i, 1) + (get(j, 1) - get(i, 1)) * k, get(i, 2) + (get(j, 2) - get(i, 2)) * k);
  }

  fire() {
    this.flash.value = 1;
    this.flashAt.value.copy(this.muzzle);
    this.kick = 1;
    this.since = 0;
    this.gun.onFire();
  }
  /** Hit by a shot flying this way. */
  flinch(dx: number, dz: number) {
    const l = Math.hypot(dx, dz) || 1;
    const { y } = this.root.rotation;
    // Into the axes of the person: x to their left, y ahead.
    this.push.set((-dx * Math.cos(y) + dz * Math.sin(y)) / l, (-dx * Math.sin(y) - dz * Math.cos(y)) / l);
    this.jolt[0].push(this.push.y * 9.5);
    this.jolt[1].push(this.push.x * 7.5 + (Math.random() - 0.5) * 1.6);
    this.jolt[2].push(2.4);
    this.flash.value = Math.max(this.flash.value, 0.5);
    this.flashAt.value.set(this.root.position.x - (dx / l) * 0.45, 1.35, this.root.position.z - (dz / l) * 0.45);
  }

  /** Puts someone elsewhere without walking there. */
  jump() {
    this.lx = this.stand = NaN;
    this.drop.on = false;
  }

  update(dt: number, now: number, s: Stance) {
    const { root } = this;
    if (Number.isNaN(this.lx)) [this.lx, this.lz, this.speed] = [s.x, s.z, 0];
    const [dx, dz] = [s.x - this.lx, s.z - this.lz];
    [this.lx, this.lz] = [s.x, s.z];
    const went = Math.hypot(dx, dz);
    const v = dt > 0 ? Math.min(went / dt, 4) : 0;
    this.speed += (v - this.speed) * (1 - Math.exp(-dt * 9));
    root.position.set(s.x, 0, s.z);
    root.rotation.y = s.yaw;

    // Legs follow the way of walking; walking backwards plays the steps in reverse.
    let way = 0;
    let back = 1;
    if (went > 1e-4) {
      way = Math.atan2(-dx, -dz) - s.yaw;
      way = Math.atan2(Math.sin(way), Math.cos(way));
      if (Math.abs(way) > 1.75) {
        way -= Math.sign(way) * Math.PI;
        back = -1;
      }
      way = clamp(way, -1.35, 1.35);
    }
    const walking = clamp(this.speed / 0.5);
    let moving = walking;
    // Standing feet stay where they are until the body has turned too far, then they step around.
    const round = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    if (Number.isNaN(this.stand)) this.stand = this.lastYaw = s.yaw;
    if (walking > 0.35) {
      this.stand = s.yaw + way * walking;
      this.stepping = false;
    } else {
      const off = round(s.yaw - this.stand);
      if (Math.abs(off) > 0.62) this.stepping = true;
      if (this.stepping && !s.out) {
        const by = clamp(off * 9, -6.5, 6.5) * dt;
        this.stand += Math.abs(by) > Math.abs(off) ? off : by;
        if (Math.abs(off) < 0.06) this.stepping = false;
        this.phase += Math.abs(by) * 0.32;
        moving = Math.max(moving, 0.42);
      }
      // Never further than a person can twist.
      const now2 = round(s.yaw - this.stand);
      if (Math.abs(now2) > 1.2) this.stand = s.yaw - Math.sign(now2) * 1.2;
    }
    const spin = dt > 0 ? round(s.yaw - this.lastYaw) / dt : 0;
    this.lastYaw = s.yaw;
    this.sway.step(dt, clamp(spin * 0.045, -0.2, 0.2));
    for (const j of this.jolt) j.step(dt);
    const feet = round(this.stand - s.yaw);
    this.turn += round(feet - this.turn) * (1 - Math.exp(-dt * 12));
    const { idle, walk, run, crouch } = this.data.moves;
    const mix = clamp((this.speed - 1.1) / (RUN - 1.1));
    const stride = walk.length + (run.length - walk.length) * mix;
    const before = Math.floor(this.phase * 2);
    this.phase += (back * this.speed * dt) / (stride * this.tall);
    if (moving > 0.4 && Math.floor(this.phase * 2) !== before && !s.out) this.onStep();
    this.idle += dt;
    const [tw, tr] = [this.phase * walk.frames * walk.step, this.phase * run.frames * run.step];

    // Falling: the knees give way, then the body tips over the way the shot pushed, faster and faster, and settles.
    if (s.out && !this.down) {
      // The way of the shot, or the nearest way with room for a whole body.
      const way = Math.atan2(this.push.x * 0.45, this.push.y || -1);
      let most = -9;
      for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
        const [x, y] = [Math.sin(way + turn), Math.cos(way + turn)];
        const room = this.space(-x * Math.cos(s.yaw) - y * Math.sin(s.yaw), x * Math.sin(s.yaw) - y * Math.cos(s.yaw));
        const good = Math.min(room, 1.5) * 3 - Math.abs(turn) * 0.4;
        if (good <= most) continue;
        most = good;
        this.fallTo.set(x, y);
      }
      this.front = this.fallTo.y > 0.25 ? 1 : -1;
      this.pivot = Math.atan2(this.fallTo.x * this.front, this.fallTo.y * this.front);
      this.loose = [Math.random(), Math.random(), Math.random()];
      this.landed = false;
      this.letGo();
    }
    this.down = s.out ? this.down + dt : 0;
    const t = this.down;
    const tip = clamp((t - 0.16) / 0.62);
    const after = Math.max(0, t - 0.78);
    const over = tip < 1 ? tip ** 2.1 : 1 - Math.exp(-after * 9) * Math.abs(Math.sin(after * 15)) * 0.075;
    const fold = s.out ? Math.sin(clamp(t / 0.9) * Math.PI) * 0.62 + over * 0.1 : 0.13 * (1 - walking * 0.6) + this.jolt[2].x * 0.5;
    const hold = 1 - smooth(clamp(t / 0.16));
    if (tip >= 1 && !this.landed) {
      this.landed = true;
      this.onLand(false);
    }

    const blend = (bone: number, out: THREE.Quaternion, legs: boolean) => {
      this.read(idle, this.idle, bone, out);
      const k = legs ? moving : moving * 0.45;
      if (k > 0.001) {
        this.read(walk, tw, bone, q1);
        if (mix > 0.001) q1.slerp(this.read(run, tr, bone, q2), mix);
        out.slerp(q1, k);
      }
      if (fold > 0.001) out.slerp(this.read(crouch, 0, bone, q2), clamp(legs ? fold : fold * 0.6));
      return out;
    };
    const { rig } = this;
    blend(0, rig.quaternion, true);
    this.place(idle, this.idle, rig.position);
    this.place(walk, tw, v1).lerp(this.place(run, tr, v2), mix);
    rig.position.lerp(v1, moving);
    this.place(crouch, 0, v1);
    rig.position.y += (v1.y - rig.position.y) * clamp(fold);
    rig.position.multiplyScalar(this.tall);
    this.bones.forEach((b, i) => {
      const name = this.data.bones[i];
      if (name.includes('Finger')) b.quaternion.copy(this.rest[i]);
      else blend(i + 1, b.quaternion, /Pelvis|Thigh|Calf|Foot|Toe|Spine$/.test(name));
    });
    // The whole body turns into the way of walking; the chest stays with the weapon.
    rig.quaternion.premultiply(q1.setFromAxisAngle(Y, this.turn));
    if (over > 0) {
      const { x, y } = this.fallTo;
      rig.quaternion.premultiply(this.tipped(q1, over, t));
      rig.position.y += (0.13 - rig.position.y) * over;
      rig.position.x += x * over * 0.4;
      rig.position.z += y * over * 0.4;
    } else {
      // The weight goes with the blow.
      rig.position.x += this.push.x * this.jolt[2].x * 0.35;
      rig.position.z += this.push.y * this.jolt[2].x * 0.35;
    }
    root.updateMatrixWorld(true);

    this.kick = Math.max(0, this.kick - dt * 6.5);
    const pitch = clamp(s.pitch, -1.1, 1.1);
    this.lean += (pitch - this.lean) * (1 - Math.exp(-dt * 16));
    if (hold > 0) {
      // Untwist the chest, bring the right shoulder back a little and lean with the aim.
      const back3 = (n: string, yaw: number, tilt: number) => this.turnBone(this.named[n], yaw, tilt, s.yaw);
      back3('Spine1', (-this.turn * 0.55 - 0.16 + this.jolt[1].x * 0.5) * hold, (this.lean * 0.22 - 0.07 - this.jolt[0].x * 0.55 + this.kick ** 2 * 0.05) * hold);
      back3('Spine2', (-this.turn * 0.45 - 0.2 + this.jolt[1].x * 0.5) * hold, (this.lean * 0.2 - 0.04 - this.jolt[0].x * 0.6 + this.kick ** 2 * 0.04) * hold);
      back3('Head', (0.32 - this.jolt[1].x * 0.6 + this.sway.x) * hold, (this.lean * 0.45 + 0.09 + this.jolt[0].x * 0.9) * hold);
      this.aim(hold, now);
    }
    if (s.out) this.limp(over, t);
    if (this.drop.on) this.tumble(dt);
    else this.gun.visible = !s.out;
    this.flash.value *= Math.exp(-dt * 15);
    this.since += dt * 1000;
    this.gun.pose({ now, dt, charge: clamp(this.since / 500), heat: 0, hot: false, since: this.since });
    if (s.safe) this.tint.value.setRGB(0.05, 0.75, 1);
    else if (s.aura) this.tint.value.set(s.aura);
    this.glow.value += (((s.safe || s.aura) && !s.out ? 0.42 + Math.sin(now / (s.safe ? 90 : 160)) * 0.25 : 0) - this.glow.value) * (1 - Math.exp(-dt * 12));
    this.shade.scale.set(1 + over * (0.5 + Math.abs(this.fallTo.x) * 0.6), 1, 1 + over * 1.1 * Math.abs(this.fallTo.y));
    // The person's own left is minus x here, and ahead is minus z.
    this.shade.position.x = -this.fallTo.x * over * 0.5;
    this.shade.position.z = -this.fallTo.y * over * 0.5;
    this.light(dt, s.x, s.z);
  }

  /** How the whole body is turned while falling. */
  private tipped(out: THREE.Quaternion, over: number, t: number) {
    return out.setFromAxisAngle(Y, this.pivot * smooth(clamp(t / 0.6))).multiply(new THREE.Quaternion().setFromAxisAngle(X, this.front * over * 1.5));
  }

  /** The arms fly out and the legs come to rest, one knee bent. */
  private limp(over: number, t: number) {
    const face = this.root.rotation.y;
    const { front } = this;
    this.tipped(q3, over, t).premultiply(q1.setFromAxisAngle(Y, face + Math.PI));
    // Ahead of the chest, in the world.
    const chest = new THREE.Vector3(0, 0, 1).applyQuaternion(q3);
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(q3);
    const [a, b, c] = this.loose;
    // The hand of the weapon lets go first; the other reaches for the floor late.
    const left = Math.sin(clamp((t - 0.22) / 0.62) * Math.PI) * (0.25 + a * 0.35) + over * (0.15 + a * 0.75);
    const right = Math.sin(clamp(t / 0.5) * Math.PI) * (0.2 + b * 0.25) + over * (0.2 + b * 0.9);
    const q = new THREE.Quaternion();
    this.turnWorld(this.named.L_UpperArm, q.setFromAxisAngle(chest, left));
    this.turnWorld(this.named.R_UpperArm, q.setFromAxisAngle(chest, -right));
    this.turnWorld(this.named.L_Forearm, q.setFromAxisAngle(chest, over * (0.9 * c - 0.2)));
    if (front < 0) {
      const leg = c > 0.5 ? 'R' : 'L';
      this.turnWorld(this.named[`${leg}_Thigh`], q.setFromAxisAngle(side, -over * (0.2 + b * 0.4)));
      this.turnWorld(this.named[`${leg}_Calf`], q.setFromAxisAngle(side, over * (0.4 + b * 0.6)));
    }
    this.turnWorld(this.named.R_Thigh, q.setFromAxisAngle(chest, -over * 0.16));
    this.turnWorld(this.named.Head, q.setFromAxisAngle(new THREE.Vector3().crossVectors(chest, side), over * (c - 0.5) * 1.5));
  }

  /** The weapon leaves the hands. */
  private letGo() {
    const { drop, gun } = this;
    drop.on = true;
    drop.rest = false;
    drop.v.set(0.35 + Math.random() * 0.5, 0.25, -0.35 + this.push.y * 0.35);
    drop.spin.set(2.5 + Math.random() * 3, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 7);
    gun.visible = true;
  }
  private tumble(dt: number) {
    const { drop, gun } = this;
    if (drop.rest) return;
    drop.v.y -= 9.8 * dt;
    gun.position.addScaledVector(drop.v, dt);
    gun.quaternion.premultiply(q1.setFromAxisAngle(v1.copy(drop.spin).normalize(), drop.spin.length() * dt));
    if (gun.position.y > 0.07) return;
    gun.position.y = 0.07;
    // Settles on its side.
    q1.setFromUnitVectors(v1.set(1, 0, 0).applyQuaternion(gun.quaternion), v2.set(0, 1, 0));
    gun.quaternion.premultiply(q2.identity().slerp(q1, 0.75));
    if (drop.v.y < -0.8) this.onLand(true);
    if (drop.v.y > -0.6) {
      gun.quaternion.premultiply(q1.setFromUnitVectors(v1.set(1, 0, 0).applyQuaternion(gun.quaternion), v2.set(0, 1, 0)));
      drop.rest = true;
    }
    drop.v.multiplyScalar(0.45);
    drop.v.y *= -0.55;
    drop.spin.multiplyScalar(0.3);
  }

  /** Turns one bone about the axes of the person, whatever its own axes are. */
  private turnBone(b: THREE.Object3D, yaw: number, tilt: number, face: number) {
    q3.setFromAxisAngle(Y, face);
    q1.setFromAxisAngle(Y, yaw);
    q2.setFromAxisAngle(X, tilt);
    q1.multiply(q2);
    // World turn = face * turn * face^-1.
    q1.premultiply(q3).multiply(q3.invert());
    this.turnWorld(b, q1);
  }
  private turnWorld(b: THREE.Object3D, turn: THREE.Quaternion) {
    b.parent!.getWorldQuaternion(q2);
    q4.copy(q2).invert();
    b.quaternion.premultiply(q2).premultiply(turn).premultiply(q4);
    b.updateMatrixWorld(true);
  }

  /** Holds the weapon in line with the eyes and brings both hands to it. */
  private aim(hold: number, now: number) {
    const { gun, root } = this;
    const breath = Math.sin(now / 900) * 0.004;
    const bob = Math.sin(this.phase * Math.PI * 4) * 0.012 * clamp(this.speed);
    q1.setFromAxisAngle(X, this.lean + this.kick ** 2 * 0.09 - this.jolt[0].x * 0.5);
    q1.premultiply(q2.setFromAxisAngle(Y, -this.sway.x * 0.5 + this.jolt[1].x * 0.35));
    q1.multiply(q2.setFromAxisAngle(v1.set(0, 0, 1), this.sway.x * 0.7));
    // From the shoulder, forward along the aim.
    gun.position.set(0.1, -0.1 + breath + bob, -0.34 + this.kick ** 2 * 0.075).applyQuaternion(q1);
    gun.position.add(v1.set(0.05, 1.47 * this.tall, 0.02));
    gun.quaternion.copy(q1);
    gun.updateMatrixWorld(true);
    gun.muzzle.getWorldPosition(this.muzzle);
    const face = root.quaternion;
    const elbow = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(face);
    // Right hand on the grip: fingers forward, palm to the left.
    this.reach('R', v1.set(0.045, -0.2, 0.345), new THREE.Vector3(-0.12, -0.34, -1), new THREE.Vector3(-1, 0.1, 0.1), elbow(0.75, -0.8, 0.35), hold);
    // Left hand under the barrel, palm up.
    this.reach('L', v1.set(-0.045, -0.215, -0.05), new THREE.Vector3(0.62, 0.1, -0.8), new THREE.Vector3(0.12, 1, 0), elbow(-0.65, -1, 0.1), hold);
    this.curl('R', 1.05 * hold);
    this.curl('L', 0.62 * hold);
  }

  private reach(side: 'L' | 'R', at: THREE.Vector3, ahead: THREE.Vector3, palm: THREE.Vector3, bend: THREE.Vector3, hold: number) {
    const gunQ = this.gun.getWorldQuaternion(new THREE.Quaternion());
    const goal = this.gun.localToWorld(at.clone());
    const [upper, fore, hand] = [this.named[`${side}_UpperArm`], this.named[`${side}_Forearm`], this.named[`${side}_Hand`]];
    const s = upper.getWorldPosition(new THREE.Vector3());
    const e = fore.getWorldPosition(new THREE.Vector3());
    const h = hand.getWorldPosition(new THREE.Vector3());
    goal.lerp(h, 1 - hold);
    const [a, b] = [s.distanceTo(e), e.distanceTo(h)];
    const to = goal.clone().sub(s);
    const d = clamp(to.length(), 0.05, (a + b) * 0.995);
    to.normalize();
    // Where the elbow goes: on the circle both bones can reach, on the side it bends to.
    const along = (a * a - b * b + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    const side3 = bend.addScaledVector(to, -bend.dot(to)).normalize();
    const elbow = s.clone().addScaledVector(to, along).addScaledVector(side3, out);
    const turn = new THREE.Quaternion().setFromUnitVectors(e.sub(s).normalize(), elbow.clone().sub(s).normalize());
    this.turnWorld(upper, turn);
    const wrist = s.addScaledVector(to, d);
    fore.getWorldPosition(e);
    hand.getWorldPosition(h);
    turn.setFromUnitVectors(h.sub(e).normalize(), wrist.sub(e).normalize());
    this.turnWorld(fore, turn);
    const want = facing(new THREE.Quaternion(), ahead.normalize(), palm.normalize()).multiply(this.hands[side].grip).premultiply(gunQ);
    fore.getWorldQuaternion(q2).invert();
    hand.quaternion.slerp(want.premultiply(q2), hold);
    hand.updateMatrixWorld(true);
  }

  /** Closes the fingers around whatever the palm rests on. */
  private curl(side: 'L' | 'R', by: number) {
    const hand = this.named[`${side}_Hand`].getWorldPosition(v3);
    const a = this.named[`${side}_Finger2`].getWorldPosition(v1).sub(hand).normalize();
    const across = this.named[`${side}_Finger1`].getWorldPosition(v2).sub(this.named[`${side}_Finger4`].getWorldPosition(new THREE.Vector3())).normalize();
    void a;
    const axis = new THREE.Vector3().copy(across).multiplyScalar(side === 'R' ? 1 : -1);
    const q = new THREE.Quaternion();
    for (const f of [1, 2, 3, 4]) for (const [j, k] of [['', 0.55], ['1', 1], ['2', 0.8]] as const) this.turnWorld(this.named[`${side}_Finger${f}${j}`], q.setFromAxisAngle(axis, by * k * (side === 'R' && f === 1 ? 0.55 : 1)));
  }

  /** Light and reflections of the room; in a doorway they fade from one to the other. */
  private light(dt: number, x: number, z: number) {
    const r = this.world.roomAt(x, z);
    const { envB, mixB, flipA, flipB } = this.room;
    if (r >= 0 && r !== this.inRoom) {
      const { flipX, flipZ } = this.world.layout.rooms[r];
      envB.value = this.inRoom < 0 ? this.world.envs[r] : this.mats[0].envMap;
      flipB.value.copy(flipA.value);
      flipA.value.set(flipX, 1, flipZ);
      if (this.inRoom < 0) flipB.value.copy(flipA.value);
      mixB.value = 1;
      this.inRoom = r;
      for (const m of this.mats) m.envMap = this.world.envs[r];
    }
    mixB.value = Math.max(0, mixB.value - dt * 3);
  }

  dispose() {
    this.root.removeFromParent();
    for (const g of [this.garbage, this.gunTrash, this.gearTrash]) g.splice(0).forEach((d) => d.dispose());
  }
}
