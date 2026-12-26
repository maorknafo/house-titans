import * as THREE from 'three';
import type { Person } from './people';
import type { World } from './world';

const SIZE = 112;
const REACH = 1.25;
const black = new THREE.MeshBasicMaterial({ color: 0 });

/** A soft shadow in the shape of the person, away from the window by day and from the lamp in the evening. */
export class Shadow {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, generateMipmaps: false });
  private readonly eye = new THREE.OrthographicCamera(-REACH, REACH, REACH, -REACH, 0.1, 8);
  private readonly to = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor(private readonly world: World) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: { map: { value: this.target.texture }, see: { value: new THREE.Matrix4() }, foot: { value: new THREE.Vector3() }, area: { value: new THREE.Vector4() }, k: { value: 0.5 } },
      vertexShader: 'varying vec3 at;void main(){vec4 p=modelMatrix*vec4(position,1.);at=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
      // The further from the feet, the softer and weaker.
      fragmentShader: `varying vec3 at;uniform sampler2D map;uniform mat4 see;uniform vec3 foot;uniform vec4 area;uniform float k;
        void main(){if(at.x<area.x||at.x>area.y||at.z<area.z||at.z>area.w)discard;
          vec2 uv=(see*vec4(at,1.)).xy*.5+.5;float d=distance(at.xz,foot.xz);float r=.008+d*.022;float s=0.;
          for(int i=0;i<12;i++){float a=float(i)*2.4;s+=texture2D(map,uv+vec2(cos(a),sin(a))*r*sqrt((float(i)+.5)/12.)).r;}
          vec2 e=smoothstep(vec2(0.),vec2(.04),uv)*smoothstep(vec2(0.),vec2(.04),1.-uv);
          gl_FragColor=vec4(.035,.022,.015,s/12.*k*e.x*e.y*(1.-smoothstep(.5,2.1,d)));}`,
    }));
    this.mesh.position.y = 0.013;
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    world.scene.add(this.mesh);
  }

  draw(renderer: THREE.WebGLRenderer, person: Person) {
    const { x, z } = person.root.position;
    const { layout } = this.world;
    const room = layout.rooms[Math.max(0, this.world.roomAt(x, z))];
    const [x0, x1, z0, z1] = room.area;
    const u = this.mesh.material.uniforms;
    const hall = room.name.startsWith('hall');
    const evening = layout.time === 'evening';
    // Where most light comes from: the window, or the lamp in the middle.
    this.to.set(hall ? x : (x0 + x1) / 2, 2.6, hall || evening ? (z0 + z1) / 2 : room.flipZ > 0 ? z1 + 0.6 : z0 - 0.6);
    const dir = this.to.sub(person.root.position);
    const flat = Math.hypot(dir.x, dir.z);
    const steep = Math.min(1, 1.35 / Math.max(flat, 0.01)) * 2.1;
    dir.set((dir.x * steep) / 2.1, 2.1, (dir.z * steep) / 2.1).normalize();
    const { eye } = this;
    eye.position.set(x, 0.85, z).addScaledVector(dir, 4);
    eye.up.set(0, 0, flat < 0.05 ? 1 : 0).addScaledVector(dir, -dir.z * (flat < 0.05 ? 1 : 0));
    if (flat >= 0.05) eye.up.set(0, 1, 0);
    eye.lookAt(x, 0.85, z);
    eye.updateMatrixWorld();
    u.see.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
    u.foot.value.set(x, 0, z);
    u.area.value.set(x0, x1, z0, z1);
    u.k.value = hall || evening ? 0.42 : 0.55;
    this.mesh.position.x = x;
    this.mesh.position.z = z;

    const was = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.getClearColor(this.color);
    const alpha = renderer.getClearAlpha();
    black.color.setRGB(1, 1, 1);
    const kept = person.solid.map((m) => m.material);
    for (const m of person.solid) m.material = black;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0, 0);
    renderer.autoClear = true;
    renderer.render(person.root, eye);
    person.solid.forEach((m, i) => (m.material = kept[i]));
    renderer.setRenderTarget(was);
    renderer.setClearColor(this.color, alpha);
    renderer.autoClear = auto;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.target.dispose();
  }
}
