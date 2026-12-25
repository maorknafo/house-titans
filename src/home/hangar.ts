import * as THREE from 'three';
import { prefs } from '../prefs';
import { clamp, smooth, Spring } from '../spring';
import { Kit, studio } from '../weapons/kit';
import { Titan } from './titan';

const INTRO_S = 4.4;
const WAKE_S = 1.1;
const SPARKS = 70;

const radial = (inner: string, outer: string) => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, inner);
  r.addColorStop(1, outer);
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
};

function cloud() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.random() * 74;
    const [x, y, r] = [128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.6, 20 + Math.random() * 38];
    const m = g.createRadialGradient(x, y, 0, x, y, r);
    m.addColorStop(0, 'rgba(255,255,255,.07)');
    m.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

/** Light shaft: brightest at its source, soft at the sides. */
const shaft = (color: number) =>
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { tint: { value: new THREE.Color(color) }, power: { value: 0 } },
    vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec2 u;uniform vec3 tint;uniform float power;void main(){float e=1.-abs(u.x*2.-1.);gl_FragColor=vec4(tint*power*pow(u.y,1.7)*smoothstep(0.,.8,e),1.);}',
  });

/** House-shaped bay door: the game takes place at home. */
const gable = (w: number, h: number, roof: number) => {
  const s = new THREE.Shape();
  s.moveTo(-w, 0);
  s.lineTo(-w, h);
  s.lineTo(0, h + roof);
  s.lineTo(w, h);
  s.lineTo(w, 0);
  s.closePath();
  return s;
};

/** Live home-screen scene. Pauses when hidden and frees its memory with dispose(). */
export class Hangar {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 60);
  private readonly titan: Titan;
  private readonly key = new THREE.SpotLight(0xffdfbd, 0, 16, 0.62, 0.55, 1.3);
  private readonly back = new THREE.DirectionalLight(0xb7e4ea, 0);
  private readonly rim = new THREE.PointLight(0xb7e4ea, 0, 9, 1.4);
  private readonly beacon = new THREE.SpotLight(0xff8a2a, 0, 14, 0.5, 0.9, 1.2);
  private readonly door: THREE.Mesh<THREE.ShapeGeometry, THREE.ShaderMaterial>;
  private readonly shutters: THREE.Mesh[] = [];
  private readonly shafts: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly mist: { s: THREE.Sprite; x: number; v: number; a: number }[] = [];
  private readonly sparkPos = new Float32Array(SPARKS * 6);
  private readonly sparkCol = new Float32Array(SPARKS * 6);
  private readonly sparks: { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number }[] = [];
  private readonly sparkGeo = new THREE.BufferGeometry();
  private readonly welder = new THREE.PointLight(0xffd9a0, 0, 6, 1.6);
  private readonly tiltX = new Spring(26, 9);
  private readonly tiltY = new Spring(26, 9);
  private aimX = 0;
  private aimY = 0;
  private base: number | null = null;
  private burst = 1.5;
  private weld = 0;
  private flare = 0;
  private time = 0;
  private length = INTRO_S;
  private raf = 0;
  private last = 0;
  private slow = 0;
  private avg = 0.016;
  private quality = 2;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const { scene } = this;
    scene.background = new THREE.Color(0x0c1417);
    scene.fog = new THREE.Fog(0x101d21, 8, 19);
    scene.environment = studio(this.renderer);
    scene.environmentIntensity = 0.16;
    const kit = new Kit();
    this.titan = new Titan(kit);
    scene.add(this.titan);

    // Bay door and the haze in front of it.
    this.door = new THREE.Mesh(new THREE.ShapeGeometry(gable(2.5, 6.3, 2.1)), new THREE.ShaderMaterial({
      uniforms: { power: { value: 0 } },
      vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec3 p;uniform float power;void main(){float h=p.y/8.4;vec3 c=mix(vec3(.25,.37,.38),vec3(.12,.22,.25),smoothstep(.1,1.,h));gl_FragColor=vec4(c*power,1.);}',
    }));
    this.door.position.set(0, -4.1, -5.2);
    scene.add(this.door);
    const wall = new THREE.MeshStandardMaterial({ color: 0x1b2a2f, roughness: 0.85, metalness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x26363b, roughness: 0.6, metalness: 0.6 });
    const outer = new THREE.Shape([[-9, -1], [-9, 11], [9, 11], [9, -1]].map(([x, y]) => new THREE.Vector2(x, y)));
    outer.holes.push(gable(2.5, 6.3, 2.1));
    const front = new THREE.Mesh(new THREE.ExtrudeGeometry(outer, { depth: 0.35, bevelEnabled: false }), wall);
    front.position.set(0, -4.1, -5.1);
    scene.add(front);
    // Shutters part during the intro.
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2.6, 9, 0.1), wall);
      m.position.set(s * 1.3, 0.2, -5.16);
      this.shutters.push(m);
      scene.add(m);
    }
    // Gantries, cables and side bays.
    const beam = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material = steel, rz = 0) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      b.rotation.z = rz;
      scene.add(b);
    };
    for (const z of [-3.6, -1.2, 1.4]) {
      for (const s of [-1, 1]) {
        beam(0.34, 9, 0.4, s * 2.9, 0, z);
        beam(0.12, 9, 0.6, s * 2.66, 0, z);
        beam(0.16, 2.2, 0.2, s * 2.36, 3.2, z, steel, s * 0.75);
      }
      beam(7, 0.32, 0.4, 0, 4.05, z);
      beam(7, 0.08, 0.7, 0, 3.86, z);
    }
    for (const s of [-1, 1]) {
      beam(0.9, 0.08, 7, s * 2.35, -0.55, -1.4);
      beam(0.05, 0.05, 7, s * 1.92, 0.0, -1.4);
      for (let i = 0; i < 6; i++) beam(0.04, 0.55, 0.04, s * 1.92, -0.27, -4.4 + i * 1.2);
      const cable = new THREE.CatmullRomCurve3([new THREE.Vector3(s * 0.5, 4, -1.6), new THREE.Vector3(s * 0.95, 2.35, -1.2), new THREE.Vector3(s * 0.62, 1.15, -0.45)]);
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(cable, 20, 0.035, 6), steel));
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshStandardMaterial({ color: 0x1a2529, roughness: 0.42, metalness: 0.35 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -4.12;
    scene.add(floor);

    // Warm work lamp from the front left, cold daylight from behind, a slow sweeping beacon.
    this.key.position.set(-4.4, 4.4, 3.0);
    this.key.target.position.set(0.1, 0.2, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.03;
    this.back.position.set(1.6, 4, -6);
    this.rim.position.set(1.9, 2.6, -2.2);
    this.beacon.position.set(2.5, 3.5, 2.4);
    this.welder.position.set(-2, 2.9, -0.6);
    scene.add(this.key, this.key.target, this.back, this.rim, this.beacon, this.beacon.target, this.welder);

    const addShaft = (w0: number, w1: number, len: number, color: number, x: number, y: number, z: number, rz: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([-w0, 0, 0, w0, 0, 0, -w1, -len, 0, w1, -len, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
      g.setIndex([0, 2, 1, 1, 2, 3]);
      const m = new THREE.Mesh(g, shaft(color));
      m.position.set(x, y, z);
      m.rotation.z = rz;
      this.shafts.push(m);
      scene.add(m);
    };
    addShaft(0.12, 1.5, 7, 0xffc58a, -1.7, 4.4, 0.9, 0.3);
    addShaft(0.1, 1.1, 6.5, 0xffc58a, 1.75, 4.2, -1.1, -0.2);
    addShaft(1.7, 3, 11, 0x9fd4da, 0, 6.4, -4.4, 0);

    const puff = cloud();
    const layers: [number, number, number, number, number][] = [
      [-1.4, -2.0, 1.2, 4.6, 0.5], [1.5, -2.2, 1.5, 4.8, 0.5], [0, -2.7, 2.0, 5.6, 0.62], [-0.6, -1.2, -1.6, 5.2, 0.34], [1.3, -0.4, -2.4, 5, 0.26], [-1.8, 1.1, -3, 5, 0.2], [0.7, -3.1, 2.6, 5, 0.7],
    ];
    for (const [x, y, z, size, a] of layers) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: z > 0 ? 0x7d9aa0 : 0xa4ccd2, transparent: true, depthWrite: false, opacity: 0, rotation: Math.random() * 6 }));
      s.position.set(x, y, z);
      s.scale.set(size, size * 0.72, 1);
      this.mist.push({ s, x, v: 0.05 + Math.random() * 0.07, a });
      scene.add(s);
    }
    const glare = new THREE.Sprite(new THREE.SpriteMaterial({ map: radial('rgba(255,110,40,.85)', 'rgba(255,80,20,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    glare.scale.set(1.9, 0.5, 1);
    glare.position.set(0, 0, 0.42);
    this.titan.head.add(glare);
    this.glare = glare;

    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    const lines = new THREE.LineSegments(this.sparkGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    lines.frustumCulled = false;
    scene.add(lines);
    for (let i = 0; i < SPARKS; i++) this.sparks.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1 });
    window.addEventListener('deviceorientation', this.onTilt);
    window.addEventListener('pointermove', this.onPointer);
    window.addEventListener('resize', this.resize);
  }
  private readonly glare: THREE.Sprite;

  private readonly onTilt = (e: DeviceOrientationEvent) => {
    if (e.gamma === null || e.beta === null) return;
    // Neutral follows how the phone is held, so the scene never sticks to one side.
    this.base ??= e.beta;
    this.base += (e.beta - this.base) * 0.004;
    this.aimX = clamp(e.gamma / 28, -1, 1);
    this.aimY = clamp((e.beta - this.base) / 24, -1, 1);
  };
  private readonly onPointer = (e: PointerEvent) => {
    this.aimX = clamp((e.clientX / innerWidth) * 2 - 1, -1, 1) * 0.8;
    this.aimY = clamp((e.clientY / innerHeight) * 2 - 1, -1, 1) * 0.5;
  };

  readonly resize = () => {
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** Runs the full opening once, or only a quick power-up. */
  play(intro: boolean) {
    this.length = intro ? INTRO_S : WAKE_S;
    this.time = 0;
    this.resize();
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }
  skip() {
    this.time = Math.max(this.time, this.length - 0.35);
  }
  pause() {
    cancelAnimationFrame(this.raf);
  }
  /** A tap on the Titan wakes a stronger eye pulse and a burst of sparks. */
  poke() {
    this.flare = 1;
    this.burst = 0;
  }
  get awake() {
    return this.time >= this.length;
  }

  private readonly loop = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.step(now, dt);
    this.avg += (dt - this.avg) * 0.05;
    this.slow = this.avg > 0.024 ? this.slow + 1 : 0;
    if (this.slow > 50 && this.quality > 1) {
      this.quality -= 0.5;
      this.slow = 0;
      this.avg = 0.016;
      this.resize();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  step(now: number, dt: number, draw = true) {
    this.time += dt;
    const t = clamp(this.time / this.length);
    const at = (a: number, b: number) => smooth(clamp((t - a) / (b - a)));
    const full = this.length === INTRO_S;
    const open = full ? at(0.04, 0.5) : 1;
    // Lamps strike like old fluorescent tubes.
    const strike = (a: number) => (t < a ? 0 : t < a + 0.09 ? prefs.lessFlash ? (t - a) / 0.09 : Math.sin(t * 900) > 0.1 ? 0.8 : 0.1 : 1);
    const lamp = full ? strike(0.42) : at(0, 0.6);
    const lamp2 = full ? strike(0.52) : at(0, 0.6);
    const power = full ? at(0.6, 0.8) : at(0.2, 0.9);
    const dolly = full ? 1 - (1 - clamp((t - 0.05) / 0.95)) ** 3 : 1;

    const x = this.tiltX.step(dt, this.calm ? 0 : this.aimX);
    const y = this.tiltY.step(dt, this.calm ? 0 : this.aimY);
    const s = now / 1000;
    this.door.material.uniforms.power.value = 0.12 + open * 0.98;
    this.shutters.forEach((m, i) => (m.position.x = (i ? 1 : -1) * (1.3 + open * 2.6)));
    this.back.intensity = open * 2.6;
    this.rim.intensity = open * 34;
    this.key.intensity = lamp * 60;
    this.shafts[0].material.uniforms.power.value = lamp * 0.3;
    this.shafts[1].material.uniforms.power.value = lamp2 * 0.22;
    this.shafts[2].material.uniforms.power.value = open * 0.2;
    // Overhead crane light drifts slowly across the armour.
    const sweep = s * 0.6;
    this.beacon.target.position.set(Math.sin(sweep) * 2.4, 0.3 + Math.cos(sweep * 0.7) * 0.8, 0.2);
    this.beacon.intensity = lamp2 * 34;
    this.titan.rotation.y = -0.3 + x * 0.05;
    this.titan.update(now, dt, power, x, y);
    (this.glare.material as THREE.SpriteMaterial).opacity = power * (0.4 + this.flare * 0.6);
    this.flare = Math.max(0, this.flare - dt * 1.6);
    for (const m of this.mist) {
      m.s.position.x = m.x + Math.sin(s * m.v * 2 + m.x * 3) * 0.7 - x * 0.1 * (m.s.position.z + 3);
      m.s.material.rotation += dt * 0.02 * Math.sign(m.x || 1);
      m.s.material.opacity = Math.min(1, m.a * 1.5) * (0.25 + 0.75 * open);
    }
    this.moveSparks(dt, lamp2 > 0.9);
    const { camera } = this;
    const far = 9.4 + Math.max(0, 0.46 - camera.aspect) * 9;
    camera.position.set(x * 0.42 + Math.sin(s * 0.23) * 0.05, -0.2 - dolly * 0.75 + y * 0.16, 4.2 + dolly * (far - 4.2));
    camera.lookAt(x * 0.08, 1.0 - dolly * 1.75, 0);
    if (draw) this.renderer.render(this.scene, camera);
  }

  private moveSparks(dt: number, on: boolean) {
    this.burst -= dt;
    if (on && !this.calm && this.burst < 0) {
      this.weld = 0.35 + Math.random() * 0.7;
      this.burst = 2.4 + Math.random() * 3.2;
      this.welder.position.x = (Math.random() < 0.5 ? -1 : 1) * (1.75 + Math.random() * 0.4);
      this.welder.position.y = 1.5 + Math.random() * 1.3;
    }
    this.weld = Math.max(0, this.weld - dt);
    this.welder.intensity = this.weld && !prefs.lessFlash ? 8 + Math.random() * 26 : 0;
    let spawn = this.weld ? 3 : 0;
    this.sparks.forEach((k, i) => {
      if (k.life <= 0 && spawn-- > 0) {
        k.p.copy(this.welder.position);
        k.v.set((Math.random() - 0.5) * 2.6, Math.random() * 1.7, (Math.random() - 0.3) * 2);
        k.max = k.life = 0.6 + Math.random() * 0.9;
      }
      const o = i * 6;
      if (k.life <= 0) return void this.sparkCol.fill(0, o, o + 6);
      k.life -= dt;
      k.v.y -= 5.4 * dt;
      k.p.addScaledVector(k.v, dt);
      const q = Math.max(0, k.life / k.max);
      this.sparkPos.set([k.p.x, k.p.y, k.p.z, k.p.x - k.v.x * 0.035, k.p.y - k.v.y * 0.035, k.p.z - k.v.z * 0.035], o);
      this.sparkCol.set([2 * q, 1.25 * q, 0.5 * q, 0.7 * q, 0.2 * q, 0], o);
    });
    this.sparkGeo.attributes.position.needsUpdate = this.sparkGeo.attributes.color.needsUpdate = true;
  }

  dispose() {
    this.pause();
    window.removeEventListener('deviceorientation', this.onTilt);
    window.removeEventListener('pointermove', this.onPointer);
    window.removeEventListener('resize', this.resize);
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
        m.map?.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
