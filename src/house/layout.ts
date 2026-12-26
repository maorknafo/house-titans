/** Works out a whole house from its number, so every phone that has the number builds the same one. */

export type Area = [x0: number, x1: number, z0: number, z1: number];
export type Light = [r: number, g: number, b: number];
/** Strength of the light from the sky, the sun and the lamps; how bright the garden looks; how open the eye is. */
export interface Hour { sky: Light; sun: Light; lamps: Light; view: Light; exposure: number }
/** What the layout needs to know about a prepared room. Rooms are stored with their windows to the south. */
export interface RoomShape {
  size: [x: number, y: number];
  blocks: [...Area, number][];
  windows: [a: number, b: number, low: number, high: number][];
}
type Opening = [a: number, b: number, height: number];
export interface Rules { way: Opening; side: Opening; wall: number; rooms: Record<string, RoomShape>; times: Record<string, Hour> }

/** One room in its place. flip is -1 where the room is mirrored. */
export interface Placed { name: string; x: number; z: number; flipX: 1 | -1; flipZ: 1 | -1; area: Area; south: boolean }
export interface Door { area: Area; height: number; rooms: [number, number] }
export interface Layout { no: number; time: string; rooms: Placed[]; doors: Door[]; blocks: [...Area, number][]; start: { x: number; z: number; yaw: number } }

export const HOUSES = 9999;
/** Every house has a living room, a kitchen and two of these. The server knows the same list: game.design in 009_rooms.sql. */
const OTHERS = ['bedroom', 'kids', 'study', 'bath', 'dining', 'workshop', 'games', 'garden'];

/** Whole-number arithmetic only: every browser gives the same numbers. */
function dice(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

export const validHouse = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= HOUSES ? n : 0;
};
export const randomHouse = (not = 0): number => {
  const n = 1 + Math.floor(Math.random() * HOUSES);
  return n === not ? randomHouse(not) : n;
};

export function design(no: number, rules: Rules): Layout {
  const roll = dice(no);
  const mix = <T>(list: T[]) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = roll(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const kinds = mix(['living', 'kitchen', ...mix([...OTHERS]).slice(0, 2)]);
  const version = () => (roll(2) ? '_a' : '_b');
  const hall = 'hall' + version();
  const [long, wide] = rules.rooms[hall].size;
  const [w, d] = rules.rooms[kinds[0] + '_a'].size;
  const north = d * 2 + wide + rules.wall * 2;
  const place = (name: string, right: boolean, back: boolean): Placed => ({
    name, x: right ? long : 0, z: back ? -north : 0, flipX: right ? -1 : 1, flipZ: back ? -1 : 1, south: !back,
    area: [right ? long - w : 0, right ? long : w, back ? -north : -d, back ? d - north : 0],
  });
  // The corridor lies in the middle, with two rooms on each side.
  const turned = roll(2) === 1;
  const deep = d + rules.wall;
  const rooms: Placed[] = [
    ...kinds.map((k, i) => place(k + version(), i % 2 === 1, i > 1)),
    { name: hall, x: turned ? long : 0, z: -deep, flipX: turned ? -1 : 1, flipZ: 1, south: false, area: [0, long, -deep - wide, -deep] },
  ];
  const [a, b, high] = rules.way;
  const [c, e, tall] = rules.side;
  const doors: Door[] = [0, 1, 2, 3].map((i) => {
    const [x0, x1] = i % 2 ? [long - b, long - a] : [a, b];
    const z = i > 1 ? -deep - wide - rules.wall : -deep;
    return { area: [x0, x1, z, z + rules.wall], height: high, rooms: [i, 4] };
  });
  doors.push({ area: [w, long - w, -e, -c], height: tall, rooms: [0, 1] }, { area: [w, long - w, c - north, e - north], height: tall, rooms: [2, 3] });
  const blocks = rooms.flatMap((r) => rules.rooms[r.name].blocks.map(([x0, x1, z0, z1, h]): [...Area, number] => {
    const [p, q] = [r.x + r.flipX * x0, r.x + r.flipX * x1];
    const [s, t] = [r.z + r.flipZ * z0, r.z + r.flipZ * z1];
    return [Math.min(p, q), Math.max(p, q), Math.min(s, t), Math.max(s, t), h];
  }));
  const times = Object.keys(rules.times);
  const time = times[roll(times.length)];
  // Visitors come in through the door of the living room.
  const home = rooms[kinds.indexOf('living')];
  const x = home.x + (home.flipX * (a + b)) / 2;
  const z = home.z - home.flipZ * (d - 0.35);
  return { no, time, rooms, doors, blocks, start: { x, z, yaw: Math.atan2(-home.flipX * 2.0, -home.flipZ * 3.2) } };
}
