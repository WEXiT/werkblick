// Which measurements, marks and notes a video shows one after another, and when.

import type { Pick, Vec3 } from './api';
import { notes } from './callouts';
import type { useStore } from './state';

type State = ReturnType<typeof useStore.getState>;
export interface TourOptions {
  measurements: boolean; marks: boolean; memos: boolean;
  /** Seconds for each */
  each: number;
  /** What has been shown stays. */
  keep: boolean;
  /** `still`: the direction of view as it is, `turn`: once around, `follow`: to where each one was taken from */
  camera: 'still' | 'turn' | 'follow';
  /** Goes close to each one, unless switched off or turning around. */
  zoom?: boolean;
}
/** `at`: points it covers in the model; `pick`: a marked face or edge covers all of it */
export interface Stop { id: string; seen?: number[]; side?: Vec3; at: Vec3[]; pick?: Pick }

const START = 0.8, END = 1.8;
export const zooms = (o: TourOptions) => o.camera !== 'turn' && o.zoom !== false;
/** Going close moves the whole picture, which takes more data. */
export const tourRate = (o: TourOptions) => (zooms(o) ? 1.8 : 1);
/** Seconds from one place to the next */
const moving = (o: TourOptions) => (zooms(o) ? 1.2 : o.camera === 'follow' ? 0.9 : 0);

/** Everything to be shown, in order; hidden ones and tags without text are left out as in the view. */
export function stops(state: State, o: TourOptions): Stop[] {
  const seen = new Map([...state.measurements, ...state.marks, ...state.memos].map((x) => [x.id, x.seen])), byId = new Map(state.measurements.map((m) => [m.id, m]));
  return notes({ ...state, active: null, editing: null }).filter((n) => n.text.trim() && { measurement: o.measurements, mark: o.marks, memo: o.memos }[n.kind]).map((n) => {
    const m = byId.get(n.id), at = m ? [...m.points, ...m.lines.flat()] : [];
    if (m?.round) { const { center: c, rim } = m.round, r = m.main.radius ?? Math.hypot(...rim.map((v, i) => v - c[i])); for (const i of [0, 1, 2]) for (const s of [-r, r]) at.push(c.map((v, k) => (k === i ? v + s : v)) as Vec3); }
    return { id: n.id, seen: seen.get(n.id), side: n.side, at: at.length ? at : [n.anchor], pick: n.kind === 'mark' ? n.pick : undefined };
  });
}

/** Length in seconds */
export const tourLength = (count: number, o: TourOptions) => START + count * (o.each + moving(o)) + moving(o) + END;

/** At a point in time: how far the camera is on its way (0 before the first stop, 1 at it, …, one more for the way back), how many are shown, and whether everything is to be seen together. */
export function tourAt(t: number, count: number, o: TourOptions): { way: number; shown: number; end: boolean } {
  const move = moving(o), one = o.each + move, i = Math.min(count, Math.floor((t - START) / one)), u = t - START - i * one;
  if (t < START) return { way: 0, shown: 0, end: false };
  const e = move ? Math.min(1, u / move) : 1;
  return { way: i + e * e * (3 - 2 * e), shown: i < count && u >= move ? i + 1 : i, end: i === count };
}

/** What is to be seen after `shown` stops; at the end everything together */
export function part(state: State, all: Stop[], shown: number, o: TourOptions, end: boolean): State {
  const now = new Set((o.keep || end ? all.slice(0, shown) : all.slice(Math.max(0, shown - 1), shown)).map((x) => x.id)), some = <T extends { id: string }>(list: T[]) => list.filter((x) => now.has(x.id));
  return { ...state, active: null, editing: null, measurements: some(state.measurements), marks: some(state.marks), memos: some(state.memos) };
}
