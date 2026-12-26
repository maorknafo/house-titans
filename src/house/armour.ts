import * as THREE from 'three';
import { Titan } from '../home/titan';
import { type Kit, type Outline, Part } from '../weapons/kit';

/** What a player wears: nothing, the Titan's armour, or the gear of those who joined the Titan. */
export type Wear = 'none' | 'titan' | 'minion';
/**
 * Where a piece sits. Limbs begin at their upper joint and hang down; every piece faces the way the person faces.
 * Sizes are in metres.
 */
export type Slot = 'head' | 'chest' | 'waist' | 'hips' | `${'L' | 'R'}_${'UpperArm' | 'Forearm' | 'Thigh' | 'Calf' | 'Foot'}`;

const glow = (power: number) => new THREE.MeshStandardMaterial({ color: 0x1a0702, emissive: 0xff3a04, emissiveIntensity: power, roughness: 0.4 });
const flip = (o: Outline): Outline => o.map(([x, y]) => [-x, y] as [number, number]).reverse();

/** Eight-sided plating around a limb, from one height to another. */
const sleeve = (p: Part, top: number, bottom: number, from: number, to: number, mat: 'gun' | 'black' | 'enamel' | 'steel', z = 0) =>
  p.put(new THREE.CylinderGeometry(top, bottom, from - to, 8, 1).rotateY(Math.PI / 8).translate(0, (from + to) / 2, z), mat);

export function armour(wear: Wear, kit: Kit): Partial<Record<Slot, THREE.Object3D>> {
  if (wear === 'none') return {};
  const light = glow(1.5);
  if (wear === 'minion') {
    const head = new Part(kit);
    // A visor strapped over the eyes.
    head.put(new THREE.CylinderGeometry(0.105, 0.105, 0.034, 20, 1, true).scale(0.86, 1, 1.12).translate(0, 0.022, 0.005), 'black');
    head.front([[-0.078, 0.004], [-0.086, 0.034], [-0.07, 0.058], [0.07, 0.058], [0.086, 0.034], [0.078, 0.004], [0.024, -0.01], [-0.024, -0.01]], 0.05, 'gun', 0.108, 0.008);
    head.box(0.136, 0.013, 0.006, light, 0, 0.03, 0.134);
    head.build();
    const chest = new Part(kit);
    chest.front([[-0.085, 0.07], [-0.06, 0.1], [0.06, 0.1], [0.085, 0.07], [0.07, -0.06], [0, -0.1], [-0.07, -0.06]], 0.06, 'signal', 0.135, 0.01);
    chest.pipe(0.05, 0.034, 0.02, 'gun', 0.01, 0.185).put(new THREE.CircleGeometry(0.035, 20).translate(0, 0.01, 0.172), light);
    for (const s of [-1, 1]) chest.hose([[s * 0.06, 0.08, 0.14], [s * 0.11, 0.17, 0.09], [s * 0.12, 0.2, -0.02], [s * 0.09, 0.1, -0.13], [0, 0, -0.145]], 0.013, 'black');
    chest.build();
    const arm = new Part(kit);
    sleeve(arm, 0.072, 0.064, -0.05, -0.17, 'black');
    arm.front([[-0.06, 0.0], [-0.03, 0.05], [0.05, 0.05], [0.08, 0], [0.07, -0.15], [0.02, -0.19], [-0.05, -0.16]], 0.15, 'signal', 0, 0.014);
    arm.build();
    return { head, chest, L_UpperArm: arm };
  }

  // The same helmet and chest as the walker of the home screen, at the size of a person.
  const titan = new Titan(kit);
  for (const m of [titan.eye, titan.reactor]) {
    m.emissive.setHex(0xff3a04);
    m.emissiveIntensity = 1.6;
  }
  const loose = (o: THREE.Object3D) => {
    const lamps: THREE.Object3D[] = [];
    o.traverse((c) => c instanceof THREE.PointLight && lamps.push(c));
    lamps.forEach((l) => l.removeFromParent());
    return o;
  };
  const head = new THREE.Group();
  titan.head.position.set(0, 0.012, -0.008);
  titan.head.rotation.set(0, 0, 0);
  titan.head.scale.set(0.4, 0.46, 0.5);
  head.add(loose(titan.head));
  const nape = new Part(kit);
  nape.front([[-0.11, -0.11], [-0.125, 0.06], [-0.085, 0.135], [0.085, 0.135], [0.125, 0.06], [0.11, -0.11]], 0.07, 'enamel', -0.135, 0.018);
  for (let i = 0; i < 4; i++) nape.box(0.12 - i * 0.012, 0.008, 0.008, 'black', 0, 0.05 - i * 0.024, -0.171);
  head.add(nape.build());
  const chest = new THREE.Group();
  // Everything of the trunk but its arms, which are groups that hold a cannon or a claw.
  const trunk = titan.torso.children.filter((c) => c instanceof Part || c instanceof THREE.Mesh);
  chest.add(...trunk);
  chest.scale.set(0.235, 0.27, 0.285);
  // A power pack on the back, with two hot exhausts. Written in the units of the walker.
  const pack = new Part(kit);
  const blade: Outline = [[0.1, 0.8], [0.62, 0.78], [0.9, 0.5], [0.84, 0.1], [0.5, -0.2], [0.1, -0.3]];
  for (const o of [blade, flip(blade)]) pack.front(o, 0.2, 'enamel', -0.56, 0.04);
  pack.front([[-0.3, 0.62], [-0.38, 0.4], [-0.32, -0.12], [0.32, -0.12], [0.38, 0.4], [0.3, 0.62]], 0.36, 'gun', -0.72, 0.05);
  for (const k of [-1, 1]) {
    pack.put(new THREE.CylinderGeometry(0.13, 0.1, 0.62, 14).rotateX(0.25).translate(k * 0.46, 0.5, -0.76), 'steel');
    pack.put(new THREE.CylinderGeometry(0.095, 0.095, 0.01, 14).rotateX(0.25).translate(k * 0.46, 0.812, -0.682), light);
    pack.hose([[k * 0.42, 0.2, -0.76], [k * 0.6, -0.1, -0.74], [k * 0.4, -0.4, -0.5]], 0.05, 'copper');
  }
  for (let i = 0; i < 4; i++) pack.box(0.4, 0.035, 0.03, 'black', 0, 0.4 - i * 0.09, -0.905);
  pack.box(0.3, 0.05, 0.02, light, 0, 0.0, -0.9);
  chest.add(pack.build());
  const out: Partial<Record<Slot, THREE.Object3D>> = { head, chest };

  // Overlapping rings over the belly, so that it can bend.
  const waist = new Part(kit);
  for (let i = 0; i < 4; i++) waist.put(new THREE.CylinderGeometry(0.178 - i * 0.002, 0.17, 0.07, 10).rotateY(Math.PI / 10).scale(1, 1, 0.86).translate(0, 0.11 - i * 0.056, 0.005), i % 2 ? 'gun' : 'black');
  waist.front([[-0.05, 0.13], [-0.065, 0.05], [-0.04, -0.07], [0.04, -0.07], [0.065, 0.05], [0.05, 0.13]], 0.04, 'enamel', 0.155, 0.01);
  out.waist = waist.build();

  const hips = new Part(kit);
  sleeve(hips, 0.182, 0.2, 0.125, -0.05, 'black');
  hips.front([[-0.06, 0.07], [-0.075, -0.05], [0, -0.16], [0.075, -0.05], [0.06, 0.07]], 0.05, 'enamel', 0.16, 0.012);
  for (const s of [-1, 1]) {
    const plate: Outline = [[0.09, 0.075], [0.19, 0.055], [0.215, -0.09], [0.15, -0.14], [0.095, -0.06]];
    hips.front(s > 0 ? plate : flip(plate), 0.05, 'gun', 0.125, 0.012);
    hips.box(0.03, 0.2, 0.17, 'enamel', s * 0.205, -0.03, 0, 0, s * 0.08);
  }
  hips.box(0.05, 0.016, 0.012, light, 0, 0.03, 0.19);
  out.hips = hips.build();

  for (const side of ['L', 'R'] as const) {
    // Away from the body.
    const s = side === 'L' ? 1 : -1;
    const o = (p: Outline) => (s > 0 ? p : flip(p));
    const arm = new Part(kit);
    sleeve(arm, 0.074, 0.066, -0.06, -0.24, 'gun');
    arm.front(o([[-0.055, 0.06], [-0.02, 0.105], [0.07, 0.095], [0.13, 0.03], [0.135, -0.07], [0.105, -0.15], [0.075, -0.11], [0.06, -0.02], [0.0, 0.03]]), 0.22, 'enamel', 0, 0.018);
    arm.front(o([[0.0, 0.085], [0.05, 0.085], [0.11, 0.025], [0.115, -0.04], [0.085, -0.04], [0.07, 0.01], [0.03, 0.045]]), 0.235, 'signal', 0, 0.008);
    for (const [x, y] of [[-0.02, 0.07], [0.115, -0.08]]) arm.put(new THREE.CylinderGeometry(0.009, 0.011, 0.012, 6).rotateX(Math.PI / 2).translate(s * x, y, 0.115), 'steel');
    out[`${side}_UpperArm`] = arm.build();

    const fore = new Part(kit);
    fore.put(new THREE.CylinderGeometry(0.052, 0.052, 0.12, 14).rotateX(Math.PI / 2), 'steel');
    sleeve(fore, 0.074, 0.056, -0.03, -0.215, 'enamel');
    sleeve(fore, 0.066, 0.062, -0.19, -0.235, 'gun');
    fore.front(o([[0.03, -0.02], [0.095, -0.05], [0.09, -0.16], [0.055, -0.2], [0.03, -0.18]]), 0.09, 'signal', 0, 0.01);
    for (const z of [-0.072, 0.072]) fore.box(0.05, 0.012, 0.006, light, 0, -0.09, z).box(0.05, 0.012, 0.006, light, 0, -0.12, z);
    out[`${side}_Forearm`] = fore.build();

    const thigh = new Part(kit);
    sleeve(thigh, 0.112, 0.08, -0.09, -0.4, 'black');
    thigh.front(o([[-0.07, -0.06], [0.05, -0.05], [0.1, -0.12], [0.085, -0.31], [0.03, -0.36], [-0.06, -0.33], [-0.08, -0.16]]), 0.06, 'enamel', 0.092, 0.014);
    thigh.front(o([[0.06, -0.07], [0.125, -0.09], [0.12, -0.28], [0.08, -0.3]]), 0.17, 'enamel', 0, 0.014);
    out[`${side}_Thigh`] = thigh.build();

    const calf = new Part(kit);
    calf.front([[-0.06, 0.06], [0.06, 0.06], [0.075, 0.0], [0.045, -0.075], [-0.045, -0.075], [-0.075, 0.0]], 0.06, 'signal', 0.085, 0.014);
    sleeve(calf, 0.084, 0.07, -0.035, -0.36, 'gun');
    calf.front([[-0.05, -0.08], [0.05, -0.08], [0.088, -0.13], [0.07, -0.32], [0.045, -0.37], [-0.045, -0.37], [-0.07, -0.32], [-0.088, -0.13]], 0.06, 'enamel', 0.078, 0.014);
    calf.front([[-0.06, -0.09], [0.06, -0.09], [0.07, -0.18], [0.05, -0.33], [-0.05, -0.33], [-0.07, -0.18]], 0.05, 'enamel', -0.078, 0.014);
    calf.box(0.012, 0.11, 0.006, light, 0, -0.22, 0.111);
    // Hydraulics behind the knee.
    calf.hose([[0.05, 0.03, -0.07], [0.055, -0.05, -0.1], [0.04, -0.14, -0.09]], 0.009, 'copper').hose([[-0.05, 0.03, -0.07], [-0.055, -0.05, -0.1], [-0.04, -0.14, -0.09]], 0.009, 'black');
    out[`${side}_Calf`] = calf.build();

    const boot = new Part(kit);
    sleeve(boot, 0.075, 0.082, 0.05, -0.05, 'black', -0.005);
    // Seen from the side: heel, arch and a heavy toe cap. Plates count backwards along the way ahead.
    boot.plate([[-0.215, -0.075], [-0.2, -0.02], [-0.1, 0.025], [0.05, 0.03], [0.085, -0.01], [0.085, -0.075]], 0.125, 'enamel', 0, 0.014);
    boot.plate([[-0.235, -0.09], [-0.235, -0.07], [0.095, -0.07], [0.095, -0.09]], 0.14, 'gun', 0, 0.006);
    boot.plate([[-0.232, -0.078], [-0.215, -0.03], [-0.15, -0.012], [-0.14, -0.078]], 0.134, 'signal', 0, 0.01);
    out[`${side}_Foot`] = boot.build();
  }
  return out;
}
