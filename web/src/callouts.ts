// Texts at points of the model: measurements, marks and notes. The same places and
// arrows on the screen, in photos and in videos.

import type { Pick, Vec3 } from './api';
import { chosen, offsets, places } from './labels';
import { detail, drawing, labelText, type Measurement } from './measure';
import { choices, facing, figure, fits, middle, placeAt, towards, type Dimensioned, type Place } from './placing';
import type { useStore } from './state';
import { keyOf } from './viewer/model';
import type { Drawing, Viewer } from './viewer/viewer';

type State = ReturnType<typeof useStore.getState>;
export interface Note {
  id: string; kind: 'measurement' | 'mark' | 'memo'; anchor: Vec3; text: string; /** Second, smaller line */ more?: string; pick?: Pick; color?: string; empty?: string;
  /** Its text stands on this dimension line. */
  what?: Dimensioned;
  /** Centre the text is to stand away from */
  from?: Vec3;
  /** Marks and notes: the direction their arrow comes from */
  side?: Vec3;
}

/** Hidden measurements still appear while they are the active one. */
export const isShown = (m: Measurement, active: string | null) => !m.hidden || m.id === active;

/** Draws lines and marked faces of everything given; `lit` stands out. */
export function show(v: Viewer, x: State, lit: string | null, more: Drawing[] = []) {
  v.draw([...x.measurements.filter((m) => isShown(m, x.active)).map((m) => ({ ...drawing(m, x.settings), id: m.id, active: m.id === lit })), ...more]);
  const once = new Map(x.marks.map((m) => [`${m.pick.doc}:${m.pick.node}:${m.pick.kind}:${m.pick.kind === 'point' ? m.id : m.pick.index}`, m]));
  const colors = new Map(x.tags.filter((t) => !t.hidden).map((t) => [t.id, t.color]));
  v.showMarks([...once.values()].flatMap((m) => (colors.has(m.tag) ? [{ pick: m.pick, color: colors.get(m.tag)! }] : [])));
}

export function notes({ measurements, marks, memos, editing, tags, active, settings, hidden, frame }: State): Note[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  return [
    ...measurements.filter((m) => isShown(m, active)).map((m) => {
      const { anchor, arc, what } = drawing(m, settings);
      return { id: m.id, kind: 'measurement' as const, anchor, text: labelText(m, settings, frame), more: m.coords ? detail(m, settings, frame) : '', from: arc?.center, what };
    }),
    ...marks.flatMap((m): Note[] => {
      const t = byId.get(m.tag), own = m.text ?? '';
      if (!t || hidden.has(keyOf(m.pick)) || (m.id !== editing && (t.hidden || !t.text || !(own.trim() || t.name.trim())))) return [];
      return [{ id: m.id, kind: 'mark', anchor: m.pick.point, text: m.id === editing ? own : own.trim() || t.name, empty: t.name, pick: m.pick, color: t.color, side: m.side ?? m.pick.normal }];
    }),
    ...memos.filter((m) => m.id === editing || !hidden.has(keyOf(m.pick))).map((m) => ({ id: m.id, kind: 'memo' as const, anchor: m.pick.point, text: m.text, pick: m.pick, side: m.side ?? m.pick.normal })),
  ];
}

/** Offset that keeps a text clear of its arc. */
function clear(v: Viewer, m: Note, p: { x: number; y: number }, half: number): [number, number] | null {
  if (!m.from) return null;
  const c = v.project(m.from), l = Math.hypot(p.x - c.x, p.y - c.y);
  if (l < 1) return null;
  const [x, y] = [(p.x - c.x) / l, (p.y - c.y) / l];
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

/** Half the width and height of a text */
const sizeOf = (m: Note): [number, number] => [Math.max(m.text.length * 4, (m.more?.length ?? 0) * 3.3) + 10, m.more ? 20 : 12];

/** Texts of a video from picture to picture: they stay where they are, and glide if they have to go somewhere else. */
export type Steady = Map<string, { /** Where it belongs */ goal: Place | number; /** Where it is */ place?: Place; spot?: [number, number]; /** Pictures in which its place was not good */ bad: number; /** Pictures since it last had to move */ age: number }>;
/** Share of the rest of the way per picture; sets off gently. */
const glide = (age: number) => Math.min(0.14, 0.012 * (age + 1));

/** Place of a text on its dimension line. A place once chosen is kept as long as it is good, so that the text turns with the part. */
function settled(v: Viewer, note: Note, what: Dimensioned, [w, h]: [number, number], free: (at: Vec3) => boolean, steady?: Steady): Place {
  const old = offsets.get(note.id);
  if (old) {
    // From the time when texts stood anywhere beside their lines
    const p = v.project(note.anchor), place = placeAt(what, v, p.x + old[0], p.y + old[1]);
    offsets.delete(note.id);
    if (place) places.set(note.id, place);
  }
  const mine = places.get(note.id);
  if (mine) return mine;
  const k = v.pixelAt(middle(what)), at = (p: Place) => figure(what, p, k).at, of = JSON.stringify(what), last = chosen.get(note.id), now = steady?.get(note.id);
  if (now?.place) {
    let goal = facing(what, now.goal as Place, v);
    now.goal = goal;
    const good = fits(what, goal, v, w, h);
    now.age++;
    now.bad = good && free(at(goal)) ? 0 : now.bad + 1;
    if (now.bad > (good ? 12 : 8) && now.age > 40) {
      const better = choices(what, v, w, h).find((p) => free(at(p)));
      if (better) { now.goal = goal = better; now.age = now.bad = 0; }
    }
    now.place = towards(what, facing(what, now.place, v), goal, glide(now.age));
    chosen.set(note.id, { place: now.place, of });
    return now.place;
  }
  const start = (place: Place) => { steady?.set(note.id, { goal: place, place, bad: 0, age: 99 }); return place; };
  const before = last && facing(what, last.place, v);
  if (before && last.of === of && fits(what, before, v, w, h) && free(at(before))) {
    chosen.set(note.id, { place: before, of });
    return start(before);
  }
  const all = choices(what, v, w, h), { width, height } = v.canvasSize;
  const seen = (p: Place) => { const q = v.project(at(p)); return q.x > w && q.x < width - w && q.y > h && q.y < height - h; };
  const place = all.find((p) => free(at(p)) && seen(p)) ?? all.find((p) => free(at(p))) ?? all[0];
  chosen.set(note.id, { place, of });
  return start(place);
}

/** Places all texts for the current view so that they avoid each other. `kept` remembers the places so that they do not jump in a video. */
export function layout(v: Viewer, state: State, kept?: Steady): Spot[] {
  const taken: [number, number, number, number][] = [];
  // Texts the user has placed stay where they are, then the active one chooses, then the others in order.
  const rank = (n: Note) => (places.has(n.id) || offsets.has(n.id) ? 2 : 0) + Number(n.id === state.active);
  return notes(state).sort((a, b) => rank(b) - rank(a)).map((note) => {
    const p = v.project(note.anchor), [long, high] = sizeOf(note), half = note.id === state.editing ? 110 : long;
    const clearOf = (x: number, y: number) => taken.every(([tx, ty, tw, th]) => Math.abs(tx - x) > tw + half || Math.abs(ty - y) > th + high);
    if (note.what) {
      const place = settled(v, note, note.what, [half, high], (at) => { const q = v.project(at); return clearOf(q.x, q.y); }, kept);
      const q = v.project(figure(note.what, place, v.pixelAt(middle(note.what))).at);
      taken.push([q.x, q.y, half, high]);
      return { note, x: q.x, y: q.y, dx: 0, dy: 0, off: q.behind, back: false };
    }
    // Tags and notes vanish with the part of the model a section takes away.
    const off = p.behind || (!!note.pick && v.cutAway(note.pick));
    const free = ([dx, dy]: [number, number]) => clearOf(p.x + dx, p.y + dy);
    const own = clear(v, note, p, half), tries = note.side ? [...outside(v, note, p, half), ...TRIES] : own ? [own, [-own[0], -own[1]] as [number, number], ...TRIES] : TRIES;
    const now = kept?.get(note.id), best = () => Math.max(0, tries.findIndex(free));
    let [dx, dy] = offsets.get(note.id) ?? tries[now ? (now.goal as number) : best()] ?? tries[0];
    if (now?.spot && !offsets.has(note.id)) {
      now.age++;
      now.bad = free([dx, dy]) ? 0 : now.bad + 1;
      if (now.bad > 12 && now.age > 40 && tries.some(free)) { [dx, dy] = tries[(now.goal = best())]; now.age = now.bad = 0; }
      const share = glide(now.age);
      now.spot = [dx, dy] = [now.spot[0] + (dx - now.spot[0]) * share, now.spot[1] + (dy - now.spot[1]) * share];
    } else if (!now) kept?.set(note.id, { goal: best(), spot: [dx, dy], bad: 0, age: 99 });
    if (!off) taken.push([p.x + dx, p.y + dy, half, high]);
    return { note, x: p.x, y: p.y, dx, dy, off, back: !!note.side && v.toEye(note.anchor).reduce((a, e, i) => a + e * note.side![i], 0) < -0.02 };
  });
}

const HALO = 'rgb(255 255 255 / 0.85)';
export const ARROW = [11, 4.2] as const; // length and half the width of the head

/** Draws the texts into a picture; `k` picture pixels per pixel on the screen. `lit` stands out. */
export function paintNotes(ctx: CanvasRenderingContext2D, k: number, v: Viewer, state: State, kept?: Steady, lit = state.active) {
  const css = getComputedStyle(document.documentElement);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Lines first: they never cross a text.
  const spots = layout(v, state, kept);
  for (const texts of [false, true]) for (const { note: m, x: px, y: py, dx, dy, off, back } of spots) {
    if (off || !m.text) continue;
    const font = (small: boolean) => { ctx.font = `${small ? 500 : 600} ${(small ? 10.5 : 12.5) * k}px ${m.kind === 'measurement' ? '"Cascadia Mono", Consolas, monospace' : '"Segoe UI", system-ui, sans-serif'}`; };
    font(true);
    const second = m.more ? ctx.measureText(m.more).width : 0;
    font(false);
    const w = Math.max(ctx.measureText(m.text).width, second) + 14 * k, h = (m.more ? 36 : 22) * k, { width, height } = ctx.canvas;
    // Texts of points in the picture stay inside it, and leave it together with their point.
    const inside = (at: number, half: number, from: number, all: number) => Math.min(Math.max(at, half + 2 * k + 3 * Math.min(0, from)), all - half - 2 * k + 3 * Math.max(0, from - all));
    const x = inside((px + dx) * k, w / 2, px * k, width), y = inside((py + dy) * k, h / 2, py * k, height);
    ctx.globalAlpha = back ? 0.55 : 1;
    ctx.strokeStyle = ctx.fillStyle = m.color ?? css.getPropertyValue(m.kind === 'memo' ? '--accent' : '--measure');
    const color = ctx.strokeStyle;
    if (texts) {
      ctx.setLineDash([]);
      ctx.lineWidth = (m.id === lit ? 2 : 1) * k;
      if (m.id === lit && m.kind === 'measurement') ctx.strokeStyle = css.getPropertyValue('--pick');
      ctx.fillStyle = css.getPropertyValue('--label');
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 4 * k);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = css.getPropertyValue('--text');
      ctx.fillText(m.text, x, m.more ? y - 6.5 * k : y);
      if (m.more) {
        font(true);
        ctx.fillText(m.more, x, y + 8.5 * k);
      }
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
