// Texts at points of the model: measurements, marks and notes. The same places and
// arrows on the screen, in photos and in videos.

import type { Pick, Vec3 } from './api';
import { formatPoint, type Units } from './format';
import { offsets } from './labels';
import { drawing, mainText, type Measurement } from './measure';
import type { useStore } from './state';
import { keyOf } from './viewer/model';
import type { Viewer } from './viewer/viewer';

type State = ReturnType<typeof useStore.getState>;
export interface Note {
  id: string; kind: 'measurement' | 'mark' | 'memo'; anchor: Vec3; text: string; pick?: Pick; color?: string; empty?: string;
  /** Line the text is to stand beside, or centre it is to stand away from */
  beside?: [Vec3, Vec3]; from?: Vec3;
  /** Marks and notes: the direction their arrow comes from */
  side?: Vec3;
}

export const labelText = (m: Measurement, u: Units) => (m.text ? formatPoint(m.anchor, u) : mainText(m, u));
/** Hidden measurements still appear while they are the active one. */
export const isShown = (m: Measurement, active: string | null) => !m.hidden || m.id === active;

export function notes({ measurements, marks, memos, editing, tags, active, settings, hidden }: State): Note[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  return [
    ...measurements.filter((m) => isShown(m, active)).map((m) => {
      const { anchor, arc, lines: [first] } = drawing(m, settings);
      return { id: m.id, kind: 'measurement' as const, anchor, text: labelText(m, settings), from: arc?.center, beside: first?.length === 2 ? first as [Vec3, Vec3] : undefined };
    }),
    ...marks.flatMap((m): Note[] => {
      const t = byId.get(m.tag), own = m.text ?? '';
      if (!t || hidden.has(keyOf(m.pick)) || (m.id !== editing && (t.hidden || !t.text || !(own.trim() || t.name.trim())))) return [];
      return [{ id: m.id, kind: 'mark', anchor: m.pick.point, text: m.id === editing ? own : own.trim() || t.name, empty: t.name, pick: m.pick, color: t.color, side: m.side ?? m.pick.normal }];
    }),
    ...memos.filter((m) => m.id === editing || !hidden.has(keyOf(m.pick))).map((m) => ({ id: m.id, kind: 'memo' as const, anchor: m.pick.point, text: m.text, pick: m.pick, side: m.side ?? m.pick.normal })),
  ];
}

/** Offset that keeps a text clear of its dimension line or arc. */
function clear(v: Viewer, m: Note, p: { x: number; y: number }, half: number): [number, number] | null {
  let x: number, y: number;
  if (m.from) {
    const c = v.project(m.from);
    [x, y] = [p.x - c.x, p.y - c.y];
  } else if (m.beside) {
    const [a, b] = m.beside.map((q) => v.project(q));
    [x, y] = [b.y - a.y, a.x - b.x];
    if (y > 0) [x, y] = [-x, -y]; // above
  } else return null;
  const l = Math.hypot(x, y);
  if (l < 1) return null;
  [x, y] = [x / l, y / l];
  const d = half * Math.abs(x) + 12 * Math.abs(y) + 9;
  return [x * d, y * d];
}

/** Where the text goes so that its arrow comes from the side that is meant. */
function outside(v: Viewer, m: Note, p: { x: number; y: number }, half: number): [number, number][] {
  const k = v.pixelAt(m.anchor) * 74, q = v.project(m.anchor.map((a, i) => a + m.side![i] * k) as Vec3);
  let [x, y] = [q.x - p.x, q.y - p.y];
  const l = Math.hypot(x, y);
  if (l < 8) [x, y] = [0, -1]; else [x, y] = [x / l, y / l];
  // The arrow has to stick out from under the text.
  const least = 32 + Math.min(half, (12 * Math.abs(x)) / Math.max(Math.abs(y), 0.05));
  const out: [number, number][] = [];
  for (const far of [1, 1.5, 2.1]) for (const turn of [0, 0.5, -0.5, 1, -1]) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)], d = Math.max(l, least) * far;
    out.push([(x * c - y * s) * d, (x * s + y * c) * d]);
  }
  return out;
}

const TRIES: [number, number][] = [[0, -20], [0, 20], [0, -46], [0, 46], [70, -20], [-70, -20], [70, 20], [-70, 20], [90, -50], [-90, -50], [90, 50], [-90, 50], [0, -76], [0, 76]];

/** `x`, `y` point of the model; `dx`, `dy` from there to the text; `off`: not to be seen; `back`: on the far side of the model */
export interface Spot { note: Note; x: number; y: number; dx: number; dy: number; off: boolean; back: boolean }

/** Places all texts for the current view so that they avoid each other. `kept` remembers the places so that they do not jump in a video. */
export function layout(v: Viewer, state: State, kept?: Map<string, number>): Spot[] {
  const taken: [number, number, number][] = [];
  // The active label chooses its place first, then the others in order.
  return notes(state).sort((a, b) => Number(b.id === state.active) - Number(a.id === state.active)).map((note) => {
    const p = v.project(note.anchor), half = note.id === state.editing ? 110 : note.text.length * 4 + 10;
    // Tags and notes vanish with the part of the model a section takes away.
    const off = p.behind || (!!note.pick && v.cutAway(note.pick));
    const free = ([dx, dy]: [number, number]) => taken.every(([tx, ty, th]) => Math.abs(tx - p.x - dx) > th + half || Math.abs(ty - p.y - dy) > 25);
    const own = clear(v, note, p, half), tries = note.side ? [...outside(v, note, p, half), ...TRIES] : own ? [own, [-own[0], -own[1]] as [number, number], ...TRIES] : TRIES;
    const last = kept?.get(note.id), chosen = last !== undefined && tries[last] && free(tries[last]) ? last : Math.max(0, tries.findIndex(free));
    kept?.set(note.id, chosen);
    const [dx, dy] = offsets.get(note.id) ?? tries[chosen];
    if (!off) taken.push([p.x + dx, p.y + dy, half]);
    return { note, x: p.x, y: p.y, dx, dy, off, back: !!note.side && v.toEye(note.anchor).reduce((a, e, i) => a + e * note.side![i], 0) < -0.02 };
  });
}

const HALO = 'rgb(255 255 255 / 0.85)';
export const ARROW = [11, 4.2] as const; // length and half the width of the head

/** Draws the texts into a picture; `k` picture pixels per pixel on the screen. */
export function paintNotes(ctx: CanvasRenderingContext2D, k: number, v: Viewer, state: State, kept?: Map<string, number>) {
  const css = getComputedStyle(document.documentElement);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Lines first: they never cross a text.
  const spots = layout(v, state, kept);
  for (const texts of [false, true]) for (const { note: m, x: px, y: py, dx, dy, off, back } of spots) {
    if (off || !m.text) continue;
    ctx.font = `600 ${12.5 * k}px ${m.kind === 'measurement' ? '"Cascadia Mono", Consolas, monospace' : '"Segoe UI", system-ui, sans-serif'}`;
    const w = ctx.measureText(m.text).width + 14 * k, h = 22 * k, { width, height } = ctx.canvas;
    // Texts of points in the picture stay inside it.
    const inside = (at: number, half: number, from: number, all: number) => (from > 0 && from < all ? Math.min(Math.max(at, half + 2 * k), all - half - 2 * k) : at);
    const x = inside((px + dx) * k, w / 2, px * k, width), y = inside((py + dy) * k, h / 2, py * k, height);
    ctx.globalAlpha = back ? 0.55 : 1;
    ctx.strokeStyle = ctx.fillStyle = m.color ?? css.getPropertyValue(m.kind === 'memo' ? '--accent' : '--measure');
    const color = ctx.strokeStyle;
    if (texts) {
      ctx.setLineDash([]);
      ctx.lineWidth = k;
      ctx.fillStyle = css.getPropertyValue('--label');
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 4 * k);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = css.getPropertyValue('--text');
      ctx.fillText(m.text, x, y);
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(px * k, py * k);
    ctx.lineTo(x, y);
    if (m.side) {
      // Stands out on faces of the same colour, too
      ctx.strokeStyle = HALO;
      ctx.lineWidth = 4 * k;
      ctx.stroke();
      ctx.strokeStyle = color;
    }
    ctx.lineWidth = (m.side ? 1.6 : 1) * k;
    ctx.setLineDash(back ? [4 * k, 3 * k] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (m.side) {
      const [ex, ey] = [x / k - px, y / k - py], l = Math.hypot(ex, ey) || 1, [ux, uy] = [ex / l, ey / l], [long, half] = ARROW;
      ctx.beginPath();
      ctx.moveTo(px * k, py * k);
      ctx.lineTo((px + ux * long - uy * half) * k, (py + uy * long + ux * half) * k);
      ctx.lineTo((px + ux * long + uy * half) * k, (py + uy * long - ux * half) * k);
      ctx.closePath();
      ctx.strokeStyle = HALO;
      ctx.lineWidth = 1.4 * k;
      ctx.stroke();
      ctx.fill();
      ctx.strokeStyle = color;
    }
  }
  ctx.restore();
}
