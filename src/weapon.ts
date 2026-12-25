import * as THREE from 'three';

const DEPTH = 2.2;
const CHARGE = 0xc6ff3d;

/** Original low-poly blaster, drawn over the camera view. Its cells show the cooldown refilling. */
export class Weapon {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(48, 1, 0.1, 20);
  private readonly gun = new THREE.Group();
  private readonly muzzle = new THREE.Object3D();
  private readonly cells: THREE.MeshStandardMaterial[] = [];
  private readonly flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly light = new THREE.PointLight(CHARGE, 0, 6);
  private readonly rest = new THREE.Vector3();
  private readonly slide = new THREE.Group();
  private kick = 0;
  private kickSpeed = 0;
  private swayX = 0;
  private swayY = 0;
  private firedAt = -1e9;
  private raised = 0;

  constructor(canvas: HTMLCanvasElement, private readonly cooldownMs: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14242f, metalness: 0.6, roughness: 0.38, flatShading: true });
    const plate = new THREE.MeshStandardMaterial({ color: 0x3b6474, metalness: 0.5, roughness: 0.42, flatShading: true });
    const pink = new THREE.MeshStandardMaterial({ color: 0xff3d7f, emissive: 0xff3d7f, emissiveIntensity: 0.55 });
    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.x = rx;
      parent.add(mesh);
      return mesh;
    };
    const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
    // Side silhouettes as [forward, up] points, extruded to a bevelled plate.
    const plateOf = (points: number[][], width: number) =>
      new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([f, u]) => new THREE.Vector2(f, u))), {
        depth: width - 0.03, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.018, bevelSegments: 1,
      }).translate(0, 0, (0.03 - width) / 2).rotateY(Math.PI / 2);
    // Receiver, grip and forward rails.
    add(this.gun, plateOf([[-0.42, 0.06], [-0.3, 0.13], [0.34, 0.1], [0.46, 0], [0.34, -0.12], [-0.22, -0.13], [-0.42, -0.04]], 0.17), dark, 0, 0, 0);
    add(this.gun, plateOf([[-0.34, -0.1], [-0.16, -0.1], [-0.24, -0.42], [-0.4, -0.4]], 0.12), dark, 0, 0, 0);
    add(this.gun, plateOf([[0.02, -0.12], [0.3, -0.12], [0.2, -0.22], [0.06, -0.22]], 0.1), plate, 0, 0, 0);
    add(this.slide, plateOf([[-0.36, 0.12], [-0.26, 0.2], [0.2, 0.19], [0.32, 0.11]], 0.13), plate, 0, 0, 0);
    add(this.slide, plateOf([[-0.24, 0.2], [-0.12, 0.29], [-0.04, 0.2]], 0.03), pink, 0, 0, 0);
    add(this.gun, plateOf([[0.3, 0.11], [0.98, 0.12], [1.1, 0.07], [0.42, 0.06]], 0.09), plate, 0, 0, 0);
    add(this.gun, plateOf([[0.36, -0.1], [0.42, -0.04], [1.06, -0.05], [0.9, -0.12]], 0.09), plate, 0, 0, 0);
    add(this.gun, new THREE.CylinderGeometry(0.022, 0.03, 0.7, 8).rotateX(Math.PI / 2), dark, 0, 0.01, -0.7);
    for (const side of [-1, 1]) add(this.gun, box(0.012, 0.022, 0.4), pink, side * 0.09, -0.07, -0.02);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({ color: 0x24330a, emissive: CHARGE, emissiveIntensity: 1 });
      this.cells.push(m);
      add(this.gun, new THREE.TorusGeometry(0.05, 0.014, 6, 14), m, 0, 0.01, -0.5 - i * 0.14);
      for (const side of [-1, 1]) add(this.gun, box(0.014, 0.05, 0.075), m, side * 0.09, 0.02, 0.2 - i * 0.11);
    }
    this.muzzle.position.set(0, 0.01, -1.1);
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.8, 0.8),
      new THREE.MeshBasicMaterial({ map: flareTexture(), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, opacity: 0 }),
    );
    this.muzzle.add(this.flash);
    this.light.position.set(0, 0.2, 0.2);
    this.muzzle.add(this.light);
    this.gun.add(this.muzzle);
    this.gun.scale.setScalar(0.86);
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-2, 3, 2);
    const rim = new THREE.DirectionalLight(0x57e6ff, 1.6);
    rim.position.set(2, 1, -3);
    this.scene.add(this.gun, key, rim, new THREE.HemisphereLight(0xbfefff, 0x10202a, 1.5));
    window.addEventListener('devicemotion', (e) => {
      const r = e.rotationRate;
      if (!r) return;
      const clamp = (v: number) => Math.max(-1, Math.min(1, v / 160));
      this.swayX += (clamp(r.beta ?? 0) - this.swayX) * 0.2;
      this.swayY += (clamp(r.alpha ?? 0) - this.swayY) * 0.2;
    });
  }

  resize(w: number, h: number) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const halfH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * DEPTH;
    this.rest.set(Math.min(halfH * this.camera.aspect * 0.6, 0.8), -halfH * 0.6, -DEPTH);
  }

  fire(now: number) {
    this.firedAt = now;
    this.kickSpeed = 15;
    this.flash.rotation.z = Math.random() * 6;
    this.flash.scale.setScalar(0.85 + Math.random() * 0.4);
  }

  /** Muzzle position in screen pixels. */
  muzzleAt(w: number, h: number) {
    this.gun.updateWorldMatrix(true, true);
    const p = this.muzzle.getWorldPosition(new THREE.Vector3()).project(this.camera);
    return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h };
  }

  frame(now: number, dt: number, up: boolean) {
    // Damped spring recoil.
    this.kickSpeed += (-this.kick * 260 - this.kickSpeed * 19) * dt;
    this.kick += this.kickSpeed * dt;
    this.raised += ((up ? 1 : 0) - this.raised) * Math.min(1, dt * 7);
    const since = now - this.firedAt;
    const idle = Math.sin(now / 900) * 0.012;
    this.gun.position.set(this.rest.x + this.swayY * 0.1, this.rest.y + idle - (1 - this.raised) * 0.9, this.rest.z + this.kick * 0.42);
    this.gun.lookAt(-0.35, 0.1, -7);
    this.gun.rotateY(Math.PI);
    this.gun.rotateX(this.kick * 0.5 + this.swayX * 0.12);
    this.gun.rotateZ(this.swayY * 0.12 - this.kick * 0.12);
    this.slide.position.z = Math.max(0, this.kick) * 0.35;
    const charge = Math.min(1, since / this.cooldownMs) * this.cells.length;
    this.cells.forEach((m, i) => (m.emissiveIntensity = 0.08 + 1.05 * Math.max(0, Math.min(1, charge - i))));
    const glow = Math.max(0, 1 - since / 85);
    this.flash.material.opacity = glow;
    this.light.intensity = glow * 5;
    this.renderer.render(this.scene, this.camera);
  }
}

function flareTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  const core = g.createRadialGradient(0, 0, 2, 0, 0, 40);
  core.addColorStop(0, '#fff');
  core.addColorStop(0.35, '#e2ff9a');
  core.addColorStop(1, '#c6ff3d00');
  g.fillStyle = core;
  g.fillRect(-64, -64, 128, 128);
  g.fillStyle = '#dcff8c';
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(-5, 0);
    g.lineTo(0, i % 2 ? 62 : 40);
    g.lineTo(5, 0);
    g.fill();
  }
  return new THREE.CanvasTexture(c);
}
