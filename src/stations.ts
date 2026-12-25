import { renderSVG } from 'uqr';

/** Rooms a station can hang in. Never stairs, balconies or bathrooms. */
export const ROOMS = ['living', 'kitchen', 'bedroom', 'kids', 'hall', 'study'] as const;
export type RoomName = (typeof ROOMS)[number];
export const isRoom = (s: unknown): s is RoomName => ROOMS.includes(s as RoomName);

/** Short text keeps the squares of the code large, so it reads from across a room. */
const PREFIX = 'TITAN';
export const stationCode = (n: number) => renderSVG(PREFIX + n, { border: 0, ecc: 'H' });
export const readStation = (text: string) => Number(new RegExp(`^${PREFIX}([1-6])$`).exec(text)?.[1] ?? 0);
