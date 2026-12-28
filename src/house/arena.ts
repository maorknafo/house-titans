import * as THREE from 'three';
import type { Player, RoomState } from '../net';
import { from, sfx } from '../sound';
import { clamp } from '../spring';
import { Kit } from '../weapons/kit';
import { BEAMS, progress, readLook } from '../progress';
import { makeModel, type WeaponId } from '../weapons/models';
import type { Wear } from './armour';
import type { Link, Place } from './link';
import { Marks } from './marks';
import { COLORS, PEOPLE, Person } from './people';
import { Shadow } from './shadow';
import { Crown, pin, Powers } from './powers';
import { figure, meets, Sight } from './sight';
import type { Walk } from './walk';

/** The height the server measures shots from. */
const EYE = 1.6;
/** Signal orange belongs to rivals and the Titan, cyan to this player and their side. */
const OURS = 0x59dcff;
const THEIRS = 0xff7a3c;

/**
 * What a shot looks like. The line runs from the muzzle to the mark within `run` seconds, `part` of it lit at a time, and is gone after `life`.
 * Only the picture differs: every shot lands at once.
 */
const SHOTS: Record<WeaponId, { life: number; run: number; part: number; thick: number; flare: number; burst: number; burn: number; smoke: number }> = {
  pulse: { life: 0.17, run: 0.05, part: 0.75, thick: 0.013, flare: 0.36, burst: 11, burn: 0.36, smoke: 2 },
  plasma: { life: 0.3, run: 0.12, part: 0.32, thick: 0.055, flare: 0.75, burst: 18, burn: 0.62, smoke: 4 },
  rail: { life: 0.75, run: 0.01, part: 1, thick: 0.01, flare: 0.5, burst: 14, burn: 0.3, smoke: 2 },
  siege: { life: 0.36, run: 0.1, part: 0.4, thick: 0.085, flare: 1.05, burst: 34, burn: 0.8, smoke: 7 },
};

/** The role a player plays in the round on show. Between rounds nobody has one. */
export const roleIn = (s: RoomState, p: Player) => (s.phase === 'lobby' || s.mode !== 'hunt' ? 'duelist' : p.role);
export const weaponIn = (s: RoomState, p: Player): WeaponId => (roleIn(s, p) === 'titan' ? 'siege' : p.weapon ?? 'pulse');
/** Hunters against the Titan and those who joined it; otherwise everyone for themselves. */
export const allied = (s: RoomState, a: Player, b: Player) => roleIn(s, a) !== 'duelist' && (a.role === 'hunter') === (b.role === 'hunter');

interface Guest { person: Person; shadow: Shadow | null; tag: Tag; seat: number; ready: boolean; out: boolean; safe: boolean; at: Place | null; weapon: WeaponId; wear: Wear; ally: boolean; aura?: number; /** The colour of their shots, if they chose one. */ beam?: number }
export interface Shot { target: string | null; x: number; z: number; dir: number[]; end: number[]; seen: number[] | null }

/** Name and health above a friend. */
class Tag {
  readonly sprite: THREE.Sprite;
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private last = '';
  constructor() {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 96;
    this.g = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.sprite.renderOrder = 5;
  }
  draw(name: string, part: number, color: string) {
    const key = `${name}|${Math.round(part * 20)}|${color}`;
    if (key === this.last) return;
    this.last = key;
    const { g } = this;
    g.clearRect(0, 0, 320, 96);
    g.font = "800 40px Titan, sans-serif";
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(8,14,17,.85)';
    g.strokeText(name, 160, 46, 300);
    g.fillStyle = color;
    g.fillText(name, 160, 46, 300);
    g.fillStyle = 'rgba(8,14,17,.8)';
    g.fillRect(74, 64, 172, 16);
    g.fillStyle = '#fbf8ee';
    g.fillRect(77, 67, 166 * clamp(part), 10);
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.tex.dispose();
    this.sprite.material.dispose();
  }
}

const MAX_SPARKS = 160;

/** Friends, shots and their marks, inside the house on show. */
export class Arena {
  /** A rival is under the crosshair. */
  onTarget = false;
  /** Before anything is drawn. */
  onFrame: (dt: number, now: number) => void = () => {};
  onAim: (on: boolean) => void = () => {};
  onReady: () => void = () => {};
  /** Asked on every frame while the trigger is held. */
  onTrigger: () => void = () => {};
  /** The last shot of this phone, told to the others. */
  shots = 0;
  end: number[] = [0, 0, 0];
  private readonly guests = new Map<string, Guest>();
  private readonly sight: Sight;
  private readonly kit = new Kit();
  private readonly beams: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; coil: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>; age: number; kind: WeaponId }[] = [];
  private readonly coilShape = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 1000 }, (_, i) => new THREE.Vector3(Math.cos(i * 0.4), Math.sin(i * 0.4), -i / 999)));
  private readonly flares: { sprite: THREE.Sprite; age: number; life: number; size: number }[] = [];
  private readonly beamShape = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  private readonly dot: THREE.CanvasTexture;
  private readonly sparks: THREE.Points;
  private readonly sparkAt = new Float32Array(MAX_SPARKS * 3);
  private readonly sparkLife = new Float32Array(MAX_SPARKS);
  private readonly sparkV = new Float32Array(MAX_SPARKS * 3);
  private spark = 0;
  private readonly marks: Marks;
  readonly powers: Powers;
  /** Who wears the crown, on their head and as a sign through the walls. */
  private king: { id: string; crown: Crown; pin: THREE.Sprite } | null = null;
  private readonly ray = new THREE.Raycaster();
  private frames = 0;
  private closed = false;
  private readonly eye = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  constructor(private readonly walk: Walk, private readonly link: Link, private readonly lite: boolean) {
    this.sight = new Sight(walk.world.layout);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const m = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    m.addColorStop(0, '#fff');
    m.addColorStop(0.22, 'rgba(255,255,255,.75)');
    m.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, 64, 64);
    this.dot = new THREE.CanvasTexture(c);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sparkAt, 3));
    sg.setAttribute('life', new THREE.BufferAttribute(this.sparkLife, 1));
    this.sparks = new THREE.Points(sg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float life;varying float a;void main(){a=life;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=life>0.?max(2.,26.*life/-p.z):0.;}',
      fragmentShader: 'varying float a;void main(){float d=1.-length(gl_PointCoord*2.-1.);if(d<0.)discard;gl_FragColor=vec4(mix(vec3(1.,.35,.08),vec3(1.,.9,.7),a)*d*2.,a);}',
    }));
    this.sparks.frustumCulled = false;
    walk.world.scene.add(this.sparks);
    this.marks = new Marks(walk.world.scene);
    this.powers = new Powers(walk.world, this.dot);
    this.powers.onTaken = (x, z) => this.near(new THREE.Vector3(x, 1, z), 0.5, () => sfx.taken());
  }

  get everyoneHere() {
    return [...this.guests.values()].every((g) => g.ready);
  }

  /** The people in the room and how they are. */
  set(s: RoomState, me: string) {
    const { players } = s;
    const mine = players.find((p) => p.id === me);
    for (const [id, g] of this.guests) if (!players.some((p) => p.id === id)) {
      g.person.dispose();
      g.shadow?.dispose();
      g.tag.sprite.removeFromParent();
      g.tag.dispose();
      this.guests.delete(id);
    }
    for (const p of players) {
      if (p.id === me) continue;
      let g = this.guests.get(p.id);
      const seat = (p.slot - 1) % PEOPLE.length;
      const weapon = weaponIn(s, p);
      if (!g) {
        const person = new Person(this.walk.world, PEOPLE[seat], makeModel(weapon, this.kit));
        const guest: Guest = { person, shadow: null, tag: new Tag(), seat, ready: false, out: false, safe: false, at: null, weapon, wear: 'none', ally: false };
        this.guests.set(p.id, (g = guest));
        person.onStep = () => this.near(person.root.position, 0.5, () => sfx.step(false));
        person.space = (dx, dz) => this.sight.far([person.root.position.x, 0.25, person.root.position.z], [dx, 0, dz], 2);
        person.onLand = (gun) => this.near(person.root.position, 0.9, () => (gun ? sfx.clatter() : sfx.thud()));
        person.load(this.lite).then(() => {
          if (this.closed || this.guests.get(p.id) !== guest) return person.dispose();
          this.walk.world.scene.add(person.root, guest.tag.sprite);
          if (!this.lite) guest.shadow = new Shadow(this.walk.world);
          guest.ready = true;
          person.wear(guest.wear, this.kit);
          this.onReady();
        }).catch((e) => console.warn('A friend could not be drawn', e));
      }
      const role = roleIn(s, p);
      g.ally = !!mine && allied(s, mine, p);
      g.wear = role === 'titan' || role === 'minion' ? role : 'none';
      const seen = role === 'duelist' ? readLook(p.look) : null;
      g.beam = seen && seen.beam !== BEAMS[0] ? seen.beam : undefined;
      // Someone who has just fallen changes when they get up again.
      const down = g.out || p.outIn > 0;
      if (!down) this.outfit(g);
      if (g.weapon !== weapon && !down) g.person.hold(makeModel((g.weapon = weapon), this.kit));
      g.tag.draw(p.name, p.health / p.full, role === 'duelist' ? COLORS[seat] : g.ally ? '#8fe6ff' : '#ff8a5c');
      // Hunters see each other's names through the walls.
      (g.tag.sprite.material as THREE.SpriteMaterial).depthTest = !g.ally;
    }
    this.crown(s.crown ?? null);
  }

  private crown(id: string | null) {
    if (this.king?.id === id) return;
    if (this.king) {
      this.king.crown.dispose();
      this.king.pin.removeFromParent();
      this.king.pin.material.map?.dispose();
      this.king.pin.material.dispose();
      this.king = null;
    }
    const g = id ? this.guests.get(id) : null;
    if (!g?.ready) return;
    this.king = { id: id!, crown: new Crown(), pin: pin('crown') };
    g.person.top(this.king.crown.root);
    this.walk.world.scene.add(this.king.pin);
  }

  private outfit(g: Guest) {
    if (g.ready) g.person.wear(g.wear, this.kit);
  }

  /** The Titan falls apart in sparks. */
  burst(id: string) {
    const at = this.guests.get(id)?.at;
    if (!at) return;
    for (const y of [1.5, 1.1, 0.7]) this.land([at.x + (Math.random() - 0.5) * 0.3, y, at.z + (Math.random() - 0.5) * 0.3], [0, -1, 0], null, 'siege');
    this.near(new THREE.Vector3(at.x, 1, at.z), 1, () => sfx.shieldBreak());
    this.quake(at.x, at.z);
  }
  private quake(x: number, z: number) {
    const d = Math.hypot(x - this.walk.body.x, z - this.walk.body.z);
    if (d < 4.5) this.walk.shake(1 - d / 5);
  }

  /** Out players lie where they fell until the clock brings them back somewhere else. */
  mood(id: string, out: boolean, safe: boolean, aura?: number) {
    const g = this.guests.get(id);
    if (!g) return;
    if (g.out && !out) {
      g.at = null;
      g.person.jump();
      this.outfit(g);
    }
    [g.out, g.safe, g.aura] = [out, safe, aura];
  }

  /** Where a sound comes from: how loud, and from which side. Walls make it duller. */
  private near(at: THREE.Vector3, volume: number, play: () => void) {
    const { x, z, yaw } = this.walk.body;
    const [dx, dz] = [at.x - x, at.z - z];
    const d = Math.hypot(dx, dz);
    const open = this.sight.clear([x, EYE, z], [at.x, 1.4, at.z]);
    from((volume * (open ? 1 : 0.55)) / (1 + d * 0.22), d < 0.1 ? 0 : (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d, play);
  }

  /** Whom the crosshair is on, and how far a shot would fly. */
  private look(): { id: string | null; far: number; o: [number, number, number]; dir: [number, number, number] } {
    const { x, z, yaw, pitch } = this.walk.body;
    const o: [number, number, number] = [x, EYE, z];
    const c = Math.cos(pitch);
    const dir: [number, number, number] = [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
    let far = this.sight.far(o, dir);
    let id: string | null = null;
    for (const [key, g] of this.guests) {
      if (!g.at || g.out || !g.ready || g.ally) continue;
      const t = meets(o, dir, far, g.at, ...figure(g.wear === 'titan'));
      if (!t) continue;
      far = Math.max(0.1, t - 0.12);
      id = key;
    }
    return { id, far, o, dir };
  }

  /** Fires from the middle of the screen. Returns what the server must hear. */
  shoot(weapon: WeaponId): Shot {
    const { id, far, o, dir } = this.look();
    const place = id ? null : this.surface(o, dir, far);
    const end = place ? place.point.toArray() : o.map((v, i) => v + dir[i] * far);
    this.shots++;
    this.end = end;
    const { camera } = this.walk;
    // From the weapon in the lower right corner to the middle of the view.
    const side = camera.aspect < 1 ? 0.1 : 0.2;
    const start = camera.localToWorld(new THREE.Vector3(side, -0.17, -0.75));
    this.beam(start, new THREE.Vector3(...end), weapon === 'siege' ? THEIRS : BEAMS[progress().beam], weapon);
    this.land(end, dir, place?.normal ?? null, weapon);
    this.marks.smoke(start, new THREE.Vector3(...dir), weapon === 'siege' ? 0.2 : 0.1, weapon === 'pulse' ? 1 : 2);
    if (weapon === 'siege') this.quake(end[0], end[2]);
    if (!id) this.near(new THREE.Vector3(...end), 0.55, () => sfx.strike());

    this.walk.kick();
    sfx.fire(weapon);
    const at = id ? this.guests.get(id)!.at! : null;
    return { target: id, x: o[0], z: o[2], dir, end, seen: at ? [at.x, at.z] : null };
  }

  /** Someone else fired. */
  shot(id: string, end: [number, number, number]) {
    const g = this.guests.get(id);
    if (!g?.ready || !g.at || g.out) return;
    g.person.fire();
    const start = g.person.muzzle.clone();
    const to = new THREE.Vector3(...end);
    const dir = to.clone().sub(start).normalize();
    this.near(start, 1, () => sfx.fire(g.weapon));
    this.beam(start, to, g.ally && g.wear === 'none' ? OURS : g.beam ?? THEIRS, g.weapon);
    this.flare(start, g.ally && g.wear === 'none' ? 0xa6ecff : 0xffb27a, SHOTS[g.weapon].flare * 1.5, 0.09);
    this.marks.smoke(start, dir, 0.16, 2);
    const long = start.distanceTo(to);
    const place = this.surface(start.toArray(), dir.toArray(), long, 0.12);
    this.land(end, dir.toArray(), place?.normal ?? null, g.weapon);
    if (g.weapon === 'siege') this.quake(end[0], end[2]);
    if (place) this.near(to, 0.7, () => sfx.strike());
    // Close to the ear.
    const { position } = this.walk.camera;
    const along = clamp(dir.dot(position.clone().sub(start)), 0, long);
    const by = start.clone().addScaledVector(dir, along);
    if (along > 0.5 && along < long && by.distanceTo(position) < 0.8) this.near(by, 0.9, () => sfx.whizz());
  }

  /** The real surface near the end of a shot: a wall, a cushion, a cupboard. */
  private surface(o: number[], dir: number[], far: number, more = 0.6) {
    this.ray.set(new THREE.Vector3(...o), new THREE.Vector3(...dir));
    this.ray.near = 0.05;
    this.ray.far = far + more;
    return this.walk.world.touch(this.ray);
  }

  /** Hit by a shot from this place. */
  hit(id: string, x: number, z: number) {
    const g = this.guests.get(id);
    if (g?.at) g.person.flinch(g.at.x - x, g.at.z - z);
  }
  /** Where a player is, as seen here. */
  at(id: string): { x: number; z: number } | null {
    return this.guests.get(id)?.at ?? null;
  }

  private land(end: number[], dir: number[], normal: THREE.Vector3 | null, kind: WeaponId) {
    const soft = !normal;
    const { flare, burst, burn, smoke } = SHOTS[kind];
    const p = new THREE.Vector3(...end);
    if (normal) {
      this.marks.hit(p, normal, burn);
      this.marks.smoke(p, normal, 0.22 + burn * 0.2, smoke);
    } else this.marks.smoke(p, new THREE.Vector3(...dir).negate(), 0.2, 1);
    this.flare(p.clone().addScaledVector(new THREE.Vector3(...dir), -0.03), soft && kind !== 'siege' ? 0xbff2ff : 0xffc08a, flare * (soft ? 1.4 : 1), kind === 'siege' ? 0.28 : 0.16);
    for (let i = 0; i < burst * (soft ? 1.4 : 1); i++) {
      const k = (this.spark = (this.spark + 1) % MAX_SPARKS);
      for (let a = 0; a < 3; a++) {
        this.sparkAt[k * 3 + a] = end[a] - dir[a] * 0.03;
        this.sparkV[k * 3 + a] = (normal ? normal.getComponent(a) : -dir[a]) * Math.random() * 2.6 + (Math.random() - 0.5) * 3;
      }
      this.sparkLife[k] = 0.5 + Math.random() * 0.5;
    }
  }

  private beam(a: THREE.Vector3, b: THREE.Vector3, color: number, kind: WeaponId) {
    const r = SHOTS[kind].thick;
    let free = this.beams.find((x) => x.age > SHOTS[x.kind].life);
    if (!free) {
      const mesh = new THREE.Mesh(this.beamShape, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { color: { value: new THREE.Color() }, k: { value: 1 }, head: { value: 1 }, part: { value: 1 } },
        vertexShader: 'varying float at;varying vec3 n,v;void main(){at=-position.z;vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}',
        fragmentShader: 'varying float at;varying vec3 n,v;uniform vec3 color;uniform float k,head,part;void main(){float c=abs(dot(normalize(n),normalize(v)));float b=(at-head)/part;float lit=at>head?0.:exp(b*3.2);gl_FragColor=vec4((color*1.7+vec3(.9)*c*c)*c*k*lit,1.);}',
      }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      const coil = new THREE.Line(this.coilShape, new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      coil.frustumCulled = false;
      coil.renderOrder = 4;
      this.walk.world.scene.add(mesh, coil);
      this.beams.push((free = { mesh, coil, age: 0, kind }));
    }
    free.age = 0;
    free.kind = kind;
    // Stray current winds around the line of the rail rifle.
    free.coil.visible = kind === 'rail';
    free.coil.position.copy(a);
    free.coil.material.color.setHex(color);
    free.mesh.visible = true;
    free.mesh.position.copy(a);
    free.mesh.lookAt(a.clone().multiplyScalar(2).sub(b));
    free.mesh.scale.set(r, r, a.distanceTo(b));
    free.coil.quaternion.copy(free.mesh.quaternion);
    free.mesh.material.uniforms.color.value.setHex(color);
  }

  private flare(at: THREE.Vector3, color: number, size: number, life: number) {
    let f = this.flares.find((x) => x.age > x.life);
    if (!f) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
      sprite.renderOrder = 4;
      this.walk.world.scene.add(sprite);
      this.flares.push((f = { sprite, age: 0, life, size }));
    }
    Object.assign(f, { age: 0, life, size });
    f.sprite.visible = true;
    f.sprite.position.copy(at);
    f.sprite.material.color.setHex(color);
  }

  frame(dt: number, now: number, walk: Walk) {
    this.onFrame(dt, now);
    const { world, camera } = walk;
    this.eye.copy(camera.position);
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    for (const [id, g] of this.guests) {
      const t = this.link.tracks.get(id);
      if (!g.ready) continue;
      if (!g.out && t?.known) g.at = t.read(now);
      const { root } = g.person;
      root.visible = !!g.at && world.shows(g.at.x, g.at.z);
      g.tag.sprite.visible = !!g.at && (root.visible || g.ally) && !g.out;
      if (!g.at) continue;
      // Also out of sight: their steps are heard.
      g.person.update(dt, now, { ...g.at, out: g.out, safe: g.safe, aura: g.aura });
      if (g.shadow) {
        g.shadow.mesh.visible = root.visible;
        // Far away or in a crowd every second frame is enough.
        if (root.visible && (this.guests.size < 3 || (this.frames + g.seat) % 2 === 0)) g.shadow.draw(walk.renderer, g.person);
      }
      const d = this.eye.distanceTo(root.position);
      const s = clamp(d * 0.105, 0.24, 0.62);
      g.tag.sprite.scale.set(s * 1.7, s * 0.51, 1);
      g.tag.sprite.position.set(g.at.x, (g.wear === 'titan' ? 2.16 : 1.93) + s * 0.2, g.at.z);
    }
    const king = this.king && this.guests.get(this.king.id);
    if (king) {
      const sign = this.king!.pin;
      sign.visible = !!king.at;
      if (king.at) sign.position.set(king.at.x, 2.32 + clamp(this.eye.distanceTo(king.person.root.position) * 0.04, 0.05, 0.3), king.at.z);
      sign.scale.setScalar(0.085 * (1 + 0.08 * Math.sin(now / 220)));
    }
    this.frames++;
    this.marks.frame(dt);
    this.powers.frame(now, this.eye);
    for (const b of this.beams) {
      b.age += dt;
      const { life, run, part } = SHOTS[b.kind];
      const k = 1 - b.age / life;
      b.mesh.visible = k > 0;
      b.coil.visible &&= k > 0;
      if (k <= 0) continue;
      const u = b.mesh.material.uniforms;
      u.k.value = b.kind === 'rail' ? k * k * 1.3 : k;
      // Behind the mark the light runs out, so the tail burns down after the head has arrived.
      u.head.value = Math.min(1, 0.12 + b.age / run);
      u.part.value = part;
      const long = b.mesh.scale.z;
      const wide = 0.014 + (1 - k * k) * 0.03;
      b.coil.scale.set(wide, wide, long);
      b.coil.material.opacity = k * k * 0.8;
    }
    for (const f of this.flares) {
      f.age += dt;
      const k = 1 - f.age / f.life;
      f.sprite.visible = k > 0;
      f.sprite.scale.setScalar(f.size * (1.3 - k * 0.5));
      f.sprite.material.opacity = Math.max(0, k);
    }
    let any = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.sparkLife[i] <= 0) continue;
      any = true;
      this.sparkLife[i] = Math.max(0, this.sparkLife[i] - dt * 2.4);
      this.sparkV[i * 3 + 1] -= 9 * dt;
      for (let a = 0; a < 3; a++) this.sparkAt[i * 3 + a] += this.sparkV[i * 3 + a] * dt;
      if (this.sparkAt[i * 3 + 1] < 0.01) this.sparkV[i * 3 + 1] *= -0.3;
    }
    this.sparks.visible = any;
    if (any) for (const n of ['position', 'life']) this.sparks.geometry.getAttribute(n).needsUpdate = true;
    const on = !!this.look().id;
    if (on !== this.onTarget) this.onAim((this.onTarget = on));
    if (walk.trigger) this.onTrigger();
  }

  dispose() {
    this.closed = true;
    this.crown(null);
    this.marks.dispose();
    this.powers.dispose();
    for (const g of this.guests.values()) {
      g.person.dispose();
      g.shadow?.dispose();
      g.tag.dispose();
    }
    this.guests.clear();
    for (const b of this.beams) {
      b.mesh.material.dispose();
      b.coil.material.dispose();
    }
    this.coilShape.dispose();
    for (const f of this.flares) f.sprite.material.dispose();
    this.beamShape.dispose();
    this.dot.dispose();
    this.sparks.geometry.dispose();
    (this.sparks.material as THREE.Material).dispose();
  }
}
