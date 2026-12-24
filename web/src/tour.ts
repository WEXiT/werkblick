// Which measurements, marks and notes a video shows one after another, and when.

import type { Vec3 } from './api';
import { notes } from './callouts';
import type { useStore } from './state';

type State = ReturnType<typeof useStore.getState>;
export interface TourOptions {
  measurements: boolean; marks: boolean; memos: boolean;
  /** Seconds for each */
  each: number;
  /** What has been shown stays. */
  keep: boolean;
  /** `still`: the view as it is, `turn`: once around, `follow`: to where each one was taken from */
  camera: 'still' | 'turn' | 'follow';
}
export interface Stop { id: string; seen?: number[]; side?: Vec3 }

const START = 0.8, END = 1.8, MOVE = 0.9;

/** Everything to be shown, in order; hidden ones and tags without text are left out as in the view. */
export function stops(state: State, o: TourOptions): Stop[] {
  const seen = new Map([...state.measurements, ...state.marks, ...state.memos].map((x) => [x.id, x.seen]));
  return notes({ ...state, active: null, editing: null }).filter((n) => n.text.trim() && { measurement: o.measurements, mark: o.marks, memo: o.memos }[n.kind]).map((n) => ({ id: n.id, seen: seen.get(n.id), side: n.side }));
}

/** Length in seconds */
export const tourLength = (count: number, o: TourOptions) => START + count * (o.each + (o.camera === 'follow' ? MOVE : 0)) + END;

/** At a point in time: how far the camera is on its way (0 before the first stop, 1 at it, …), and how many are shown. */
export function tourAt(t: number, count: number, o: TourOptions): { way: number; shown: number } {
  const move = o.camera === 'follow' ? MOVE : 0, one = o.each + move, i = Math.floor((t - START) / one), u = t - START - i * one;
  if (t < START) return { way: 0, shown: 0 };
  if (i >= count) return { way: count, shown: count };
  const e = move ? Math.min(1, u / move) : 1;
  return { way: i + e * e * (3 - 2 * e), shown: u >= move ? i + 1 : i };
}

/** What is to be seen after `shown` stops; at the end everything together */
export function part(state: State, all: Stop[], shown: number, o: TourOptions, end: boolean): State {
  const now = new Set((o.keep || end ? all.slice(0, shown) : all.slice(Math.max(0, shown - 1), shown)).map((x) => x.id)), some = <T extends { id: string }>(list: T[]) => list.filter((x) => now.has(x.id));
  return { ...state, active: null, editing: null, measurements: some(state.measurements), marks: some(state.marks), memos: some(state.memos) };
}
