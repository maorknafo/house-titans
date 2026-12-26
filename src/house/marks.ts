import * as THREE from 'three';

const MARKS = 40;
const PUFFS = 28;

/** What shots leave behind: burns that glow and cool on whatever was hit, light on the wall, and smoke. */
export class Marks {
  private readonly burns: THREE.InstancedMesh;
  private readonly born = new Float32Array(MARKS).fill(-1e3);
  private readonly time = { value: 0 };
  private burn = 0;
  private readonly puffs: { sprite: THREE.Sprite; age: number; life: number; size: number; dark: number; v: THREE.Vector3 }[] = [];
  private readonly soft: THREE.CanvasTexture;
  private puff = 0;

  constructor(private readonly scene: THREE.Scene) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('born', new THREE.InstancedBufferAttribute(this.born, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { time: this.time },
      // Colours are multiplied by what is behind (1-a) and light is added, so a burn can darken and glow at once.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: 'attribute float born;varying vec2 p;varying float age,seed;uniform float time;void main(){p=uv*2.-1.;age=time-born;seed=fract(born*7.31)*6.28;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 p;varying float age,seed;
        void main(){float d=length(p),a=atan(p.y,p.x);
          float edge=1.+.07*sin(a*3.+seed)+.06*sin(a*5.-seed*2.)+.04*sin(a*11.+seed*3.);
          float hole=1.-smoothstep(.045*edge,.085*edge,d);float soot=pow(max(0.,1.-d/(.5*edge)),1.5);
          float fade=1.-smoothstep(22.,30.,age);float hot=exp(-age*1.5);
          float flash=exp(-age*16.)*pow(max(0.,1.-d),2.);
          float dark=max(hole*.92,soot*.8)*fade;
          vec3 glow=vec3(1.,.36,.07)*hot*(1.-smoothstep(.05,.15*edge,d))*1.5+vec3(1.,.72,.42)*flash*.75;
          gl_FragColor=vec4(vec3(.02,.016,.014)*dark+glow,dark);}`,
    });
    this.burns = new THREE.InstancedMesh(g, m, MARKS);
    this.burns.frustumCulled = false;
    this.burns.renderOrder = 2;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MARKS; i++) this.burns.setMatrixAt(i, none);
    scene.add(this.burns);

    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const x = c.getContext('2d')!;
    // A cloud from many soft balls.
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4;
      const r = Math.sqrt(i / 26) * 26;
      const [px, py, s] = [48 + Math.cos(a) * r, 48 + Math.sin(a) * r, 14 + ((i * 7) % 9)];
      const f = x.createRadialGradient(px, py, 0, px, py, s);
      f.addColorStop(0, 'rgba(255,255,255,.16)');
      f.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = f;
      x.fillRect(0, 0, 96, 96);
    }
    this.soft = new THREE.CanvasTexture(c);
  }

  /** A burn on a surface. */
  hit(at: THREE.Vector3, normal: THREE.Vector3, size = 0.42) {
    const i = (this.burn = (this.burn + 1) % MARKS);
    const o = new THREE.Object3D();
    o.position.copy(at).addScaledVector(normal, 0.004);
    o.lookAt(at.clone().add(normal));
    o.rotateZ(Math.random() * 6.28);
    o.scale.setScalar(size * (0.85 + Math.random() * 0.3));
    o.updateMatrix();
    this.burns.setMatrixAt(i, o.matrix);
    this.burns.instanceMatrix.needsUpdate = true;
    this.born[i] = this.time.value;
    this.burns.geometry.getAttribute('born').needsUpdate = true;
  }

  smoke(at: THREE.Vector3, along: THREE.Vector3, size: number, many = 2) {
    for (let i = 0; i < many; i++) {
      let p = this.puffs[this.puff];
      if (!p) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.soft, transparent: true, depthWrite: false, color: 0x9a948c }));
        sprite.renderOrder = 3;
        this.scene.add(sprite);
        this.puffs[this.puff] = p = { sprite, age: 0, life: 1, size, dark: 1, v: new THREE.Vector3() };
      }
      this.puff = (this.puff + 1) % PUFFS;
      Object.assign(p, { age: 0, life: 0.7 + Math.random() * 0.7, size: size * (0.8 + Math.random() * 0.5) });
      p.v.copy(along).multiplyScalar(0.35 + Math.random() * 0.5);
      p.v.x += (Math.random() - 0.5) * 0.25;
      p.v.y += 0.18 + Math.random() * 0.2;
      p.v.z += (Math.random() - 0.5) * 0.25;
      p.sprite.position.copy(at).addScaledVector(along, 0.04);
      p.sprite.material.rotation = Math.random() * 6.28;
      p.sprite.visible = true;
    }
  }

  frame(dt: number) {
    this.time.value += dt;
    for (const p of this.puffs) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      const t = p.age / p.life;
      p.sprite.visible = t < 1;
      p.sprite.position.addScaledVector(p.v, dt);
      p.v.multiplyScalar(Math.exp(-dt * 2.6));
      p.sprite.scale.setScalar(p.size * (0.35 + Math.sqrt(t) * 1.1));
      p.sprite.material.opacity = 0.5 * Math.min(1, t * 9) * (1 - t) ** 1.5;
      p.sprite.material.rotation += dt * 0.35;
    }
  }

  dispose() {
    this.burns.removeFromParent();
    this.burns.geometry.dispose();
    (this.burns.material as THREE.Material).dispose();
    this.burns.dispose();
    for (const p of this.puffs) {
      p.sprite.removeFromParent();
      p.sprite.material.dispose();
    }
    this.soft.dispose();
  }
}
