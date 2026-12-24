// Dimensions as on a drawing: the text stands on the dimension line and takes it along when it
// is dragged. Places are kept in the model, so that everything turns with the part, but their
// distances in pixels, so that texts stay readable at every zoom.

import type { Vec3 } from './api';
import { add, cross, dot, len, mid, sub, unit } from './vectors';
import type { Viewer } from './viewer/viewer';

/** What is dimensioned: a circle across, or from its centre if `radial`, or the way between two points. A sphere has no axis. */
export type Dimensioned =
  | { kind: 'round'; center: Vec3; radius: number; axis: Vec3 | null; rim: Vec3; radial: boolean }
  | { kind: 'line'; a: Vec3; b: Vec3 };

/** Place of the text: `far` pixels in the direction `dir` from the circle (inside it from -1, the centre, to 0) or from the
 *  measured line; along that line the share `along` of its length and `past` pixels beyond its end. */
export interface Place { dir: Vec3; far: number; along: number; past: number }

export const HEAD = 15; // length of an arrow in pixels
const TAIL = HEAD * 2.1, OVER = 5; // line behind arrows standing outside; auxiliary lines beyond the dimension line

export const middle = (d: Dimensioned): Vec3 => (d.kind === 'round' ? d.center : mid(d.a, d.b));
const across = (d: Dimensioned): Vec3 | null => (d.kind === 'round' ? d.axis : unit(sub(d.b, d.a)));
/** The part of `dir` at right angles to the axis or the line; parts may have been turned since. */
function square(d: Dimensioned, dir: Vec3): Vec3 {
  const n = across(d);
  if (!n) return unit(dir);
  const flat = add(dir, n, -dot(dir, n));
  return len(flat) > 1e-6 ? unit(flat) : unit(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
}

export interface Figure { lines: [Vec3, Vec3][]; /** `back`: from the tip into the arrow */ heads: { tip: Vec3; back: Vec3 }[]; /** Middle of the text */ at: Vec3 }

/** Everything to be drawn. `k`: size of a pixel at the dimension. */
export function figure(d: Dimensioned, p: Place, k: number): Figure {
  const w = square(d, p.dir), minus = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
  if (d.kind === 'round') {
    const { center: c, radius: r, radial } = d, on = (s: number) => add(c, w, s);
    const text = p.far < 0 ? r * (1 + p.far) : r + p.far * k, inside = p.far < 0 && (radial ? 1 : 2) * r > HEAD * 2.8 * k;
    const heads = [{ tip: on(r), back: inside ? minus(w) : w }];
    if (!radial) heads.push({ tip: on(-r), back: inside ? w : minus(w) });
    const end = inside ? r - 0.9 * HEAD * k : Math.max(text, r + TAIL * k);
    return { lines: [[on(radial ? 0 : inside ? -end : -r - TAIL * k), on(end)]], heads, at: on(text) };
  }
  const { a, b } = d, t = unit(sub(b, a)), l = len(sub(b, a)), off = p.far * k, on = (s: number) => add(add(a, w, off), t, s);
  const text = p.along * l + p.past * k, inside = l > HEAD * 2.8 * k, h = 0.9 * HEAD * k;
  const from = inside ? h : -TAIL * k, to = inside ? l - h : l + TAIL * k;
  const lines: [Vec3, Vec3][] = [[on(from), on(to)]];
  // As far as the text, if that stands beside it
  if (text < Math.min(0, from)) lines.push([on(text), on(inside ? 0 : from)]);
  if (text > Math.max(l, to)) lines.push([on(inside ? l : to), on(text)]);
  if (off > 3 * k) for (const e of [a, b]) lines.push([e, add(e, w, off + OVER * k)]);
  return { lines, heads: [{ tip: on(0), back: inside ? t : minus(t) }, { tip: on(l), back: inside ? minus(t) : t }], at: on(text) };
}

/** Plane the text moves in: that of the circle; for a line a coordinate plane if it lies in one, so that the auxiliary lines follow the part. */
function plane(d: Dimensioned, eye: Vec3): Vec3 {
  if (d.kind === 'round') return d.axis && Math.abs(dot(d.axis, eye)) > 0.15 ? d.axis : eye;
  const t = across(d)!, seen = (n: Vec3) => Math.abs(dot(n, eye));
  const axes = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).filter((n) => Math.abs(dot(n, t)) < 1e-4 && seen(n) > 0.35).sort((p, q) => seen(q) - seen(p));
  if (axes.length) return axes[0];
  const flat = add(eye, t, -dot(eye, t));
  return len(flat) > 0.05 ? unit(flat) : eye;
}

/** Place of a text whose middle is to be at this point of the screen. */
export function placeAt(d: Dimensioned, v: Viewer, x: number, y: number): Place | null {
  const m = middle(d), k = v.pixelAt(m), p = v.onPlane(x, y, m, plane(d, v.toEye(m)));
  if (!p) return null;
  if (d.kind === 'round') {
    const q = sub(p, d.center), flat = d.axis ? add(q, d.axis, -dot(q, d.axis)) : q, far = len(flat);
    return { dir: far > 1e-9 * d.radius ? unit(flat) : square(d, sub(d.rim, d.center)), far: far >= d.radius ? (far - d.radius) / k : far / d.radius - 1, along: 0, past: 0 };
  }
  const t = across(d)!, l = len(sub(d.b, d.a)), q = sub(p, d.a), s = dot(q, t), e = add(q, t, -s), off = len(e) / k;
  const along = Math.abs(s - l / 2) < 6 * k ? 0.5 : Math.min(1, Math.max(0, s / l)); // the middle is easy to hit
  return { dir: off > 1e-6 ? unit(e) : square(d, [0, 0, 1]), far: off < 6 ? 0 : off, along, past: along === 0.5 ? 0 : (s - along * l) / k };
}

/** How things look on the screen near the dimension */
function screen(d: Dimensioned, v: Viewer, w: number, h: number) {
  const m = middle(d), k = v.pixelAt(m), o = v.project(m);
  /** Direction on the screen, and how much of a length is seen */
  const seen = (dir: Vec3) => { const q = v.project(add(m, dir, 100 * k)), x = (q.x - o.x) / 100, y = (q.y - o.y) / 100, f = Math.hypot(x, y); return { x: x / (f || 1), y: y / (f || 1), f: Math.max(f, 0.2), flat: f < 0.2 }; };
  /** From the middle of the text to its border */
  const reach = (s: { x: number; y: number }) => Math.min(w / Math.max(Math.abs(s.x), 1e-3), h / Math.max(Math.abs(s.y), 1e-3));
  /** Seen length of the measured line beyond what the text and both arrows need; steeply seen lines have no room beside them either. */
  const room = () => { if (d.kind === 'round') return 0; const run = seen(across(d)!); return run.flat ? Infinity : (len(sub(d.b, d.a)) / k) * run.f - 2 * reach(run) - HEAD * 2.6; };
  return { m, k, o, seen, reach, room };
}

/** A step from one place towards another: across a measured line, around a circle. */
export function towards(d: Dimensioned, from: Place, to: Place, share: number): Place {
  const blend = (a: number, b: number) => (Math.abs(b - a) < 1e-3 ? b : a + (b - a) * share), rest = { along: blend(from.along, to.along), past: blend(from.past, to.past) };
  if (d.kind === 'round') {
    const u = square(d, from.dir), w = square(d, to.dir), side = cross(d.axis ?? (Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), u);
    const a = Math.atan2(dot(w, side), dot(w, u)) * share;
    // A sphere has no plane of its own to turn in.
    const dir = d.axis ? add(add([0, 0, 0], u, Math.cos(a)), side, Math.sin(a)) : add(add([0, 0, 0], u, 1 - share), w, share + 1e-3);
    return { dir: len(dir) > 1e-3 ? unit(dir) : w, far: blend(from.far, to.far), ...rest };
  }
  const v = add(add([0, 0, 0], from.dir, from.far * (1 - share)), to.dir, to.far * share), far = len(v);
  return { dir: far > 1e-3 ? unit(v) : to.dir, far, ...rest };
}

/** A sphere looks the same from everywhere: its dimension stays in the plane of the picture. */
export function facing(d: Dimensioned, p: Place, v: Viewer): Place {
  if (d.kind !== 'round' || d.axis) return p;
  const eye = v.toEye(d.center), flat = add(p.dir, eye, -dot(p.dir, eye));
  return len(flat) > 1e-3 ? { ...p, dir: unit(flat) } : p;
}

/** Whether a place chosen earlier, perhaps from another side or distance, is still good. */
export function fits(d: Dimensioned, p: Place, v: Viewer, w: number, h: number): boolean {
  const { seen, reach, room } = screen(d, v, w, h), s = seen(square(d, p.dir));
  if (d.kind === 'round') return !s.flat && p.far * s.f > HEAD * 1.2 + reach(s) * 0.9 && p.far * s.f < 90 + reach(s) * 2;
  if (s.flat && !seen(across(d)!).flat) return false;
  return p.past ? room() < 30 : room() >= -4;
}

/** Good places for a text of this half width and height, best first. */
export function choices(d: Dimensioned, v: Viewer, w: number, h: number): Place[] {
  const { m, o, seen, reach, room } = screen(d, v, w, h), eye = v.toEye(m), out: Place[] = [];
  if (d.kind === 'round') {
    const u = facing(d, { dir: square(d, sub(d.rim, d.center)), far: 0, along: 0, past: 0 }, v).dir, side = cross(d.axis ?? eye, u);
    for (const more of [0, 42, 84, 126]) for (const a of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
      const dir = unit(add(add([0, 0, 0], u, Math.cos(a)), side, Math.sin(a))), s = seen(dir);
      if (!s.flat) out.push({ dir, far: HEAD * 1.7 + (6 + more + reach(s)) / s.f, along: 0, past: 0 });
    }
    return out.length ? out : [{ dir: u, far: HEAD * 4, along: 0, past: 0 }];
  }
  const t = across(d)!, n = plane(d, eye), dir = square(d, cross(n, t)), s = seen(dir), run = seen(t);
  // Away from the model
  const c = v.project(v.center), sign = (o.x - c.x) * s.x + (o.y - c.y) * s.y >= (s.y > 0 ? 4 : -4) ? 1 : -1;
  const needs = reach(run), short = room() < 0;
  for (const far of [34, 70, 106, 142]) for (const way of [sign, -sign]) {
    const p: Place = { dir: way > 0 ? dir : [-dir[0], -dir[1], -dir[2]], far: far / s.f, along: 0.5, past: 0 };
    if (short) for (const end of [1, 0]) out.push({ ...p, along: end, past: (end ? 1 : -1) * (TAIL + (needs + 3) / run.f) });
    else out.push(p);
  }
  return out;
}
