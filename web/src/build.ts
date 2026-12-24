// Dimensions between places that have to be constructed first: centre, edge, wall, the point where
// two elements meet, or the middle between two of them.

import type { Entity, Pick, Span, Vec3 } from './api';
import { describe } from './format';
import { blend, tr, type Text } from './i18n';
import type { PickFilter } from './viewer/picking';
import { add, cross, dot, heart, len, mid, sub, unit } from './vectors';

export type RefKind = 'center' | 'point' | 'edge' | 'face' | 'cross' | 'middle';
/** From where to where */
export type How = readonly [RefKind, RefKind];

interface Kind { id: RefKind; name: Text; about: Text; /** One for each click */ hints: Text[]; filter: PickFilter }
export const KINDS: Kind[] = [
  { id: 'center', name: ['Centre', 'Mitte'], about: ['Centre of a hole, a circle, an edge or a face', 'Mitte von Bohrung, Kreis, Kante oder Fläche'], hints: [['click a hole, a circle or an edge', 'Loch, Kreis oder Kante anklicken']], filter: 'auto' },
  { id: 'point', name: ['Point', 'Punkt'], about: ['Corner or any other place', 'Ecke oder eine beliebige Stelle'], hints: [['click a corner or a place', 'Ecke oder Stelle anklicken']], filter: 'point' },
  { id: 'edge', name: ['Edge', 'Kante'], about: ['Straight edge, or the axis of a circle', 'Gerade Kante oder die Achse eines Kreises'], hints: [['click an edge', 'Kante anklicken']], filter: 'edge' },
  { id: 'face', name: ['Wall / face', 'Wand / Fläche'], about: ['Flat face', 'Ebene Fläche'], hints: [['click a wall', 'Wand anklicken']], filter: 'face' },
  { id: 'cross', name: ['Intersection', 'Schnittpunkt'], about: ['Where two edges, axes or faces meet, even outside of the part', 'Wo sich zwei Kanten, Achsen oder Flächen treffen, auch außerhalb des Teils'], hints: [['click the first edge or face', 'erste Kante oder Fläche anklicken'], ['click the second one, they meet in the intersection', 'zweite anklicken, daraus entsteht der Schnittpunkt']], filter: 'auto' },
  { id: 'middle', name: ['Symmetry', 'Symmetrie'], about: ['The middle between two walls, edges, holes or points', 'Die Mitte zwischen zwei Wänden, Kanten, Bohrungen oder Punkten'], hints: [['click the first side', 'erste Seite anklicken'], ['click the opposite side, the middle counts', 'Gegenseite anklicken, es zählt die Mitte dazwischen']], filter: 'auto' },
];
const kindOf = (id: RefKind) => KINDS.find((k) => k.id === id)!;

export interface BuildStep { slot: 0 | 1; hint: Text; filter: PickFilter }
/** Everything to be clicked, in order */
export const buildSteps = (how: How): BuildStep[] => how.flatMap((id, slot) => { const k = kindOf(id); return k.hints.map((hint) => ({ slot: slot as 0 | 1, hint, filter: k.filter })); });
/** The clicks that belong to one end */
export const share = <T>(how: How, slot: 0 | 1, all: T[]): T[] => { const n = kindOf(how[0]).hints.length; return slot ? all.slice(n) : all.slice(0, n); };

/** One end: a point, a straight line or a plane, with `d` as its direction or normal */
export interface Ref {
  kind: 'point' | 'line' | 'plane'; p: Vec3; d: Vec3; name: Text;
  /** Where it was clicked, so that the dimension stands there */
  at: Vec3;
  /** Axis of a hole: its centre, in case only a point will do */
  heart?: Vec3;
  /** Face: its middle */
  centroid?: Vec3;
  /** The part of the line that exists */
  edge?: [Vec3, Vec3];
  /** How it was constructed */
  guides: Vec3[][]; points: Vec3[];
}

const PARALLEL = 1e-3; // meshes are rarely parallel to the last digit
const parallel = (a: Vec3, b: Vec3) => len(cross(a, b)) < PARALLEL;
const square = (a: Vec3, b: Vec3) => Math.abs(dot(a, b)) < PARALLEL;
const onLine = (q: Vec3, l: { p: Vec3; d: Vec3 }) => add(l.p, l.d, dot(sub(q, l.p), l.d));
const onPlane = (q: Vec3, e: { p: Vec3; d: Vec3 }) => add(q, e.d, -dot(sub(q, e.p), e.d));
const foot = (q: Vec3, r: Ref) => (r.kind === 'plane' ? onPlane(q, r) : r.kind === 'line' ? onLine(q, r) : r.p);

const ROUND = ['cylinder', 'cone', 'circle', 'ellipse', 'torus'];
const point = (p: Vec3, name: Text, at = p, guides: Vec3[][] = [], points = [p]): Ref => ({ kind: 'point', p, d: [0, 0, 1], name, at, guides, points });

/** The element itself: plane, line, axis or point */
function plain(e: Entity, { point: at }: Pick): Ref {
  const d = e.direction && unit(e.direction), name = describe(e), base = { name, at, guides: [], points: [] };
  if (e.geometry === 'plane' && d) return { ...base, kind: 'plane', p: e.point, d, centroid: e.centroid };
  if (e.geometry === 'line' && d) return { ...base, kind: 'line', p: e.start ?? e.point, d, ...(e.start && e.end && { edge: [e.start, e.end] as [Vec3, Vec3] }) };
  if (ROUND.includes(e.geometry) && d) return { ...base, kind: 'line', p: heart(e), d, heart: heart(e), name: blend(name, [': axis', ': Achse']) };
  if (['vertex', 'point', 'sphere'].includes(e.geometry)) return point(heart(e), name, at);
  throw new Error(tr('This shape is neither straight nor flat nor round. Please click another place.', 'Diese Form ist weder gerade noch eben noch rund. Bitte eine andere Stelle anklicken.'));
}

function meet(a: Ref, b: Ref): Ref {
  if (a.kind === 'point' || b.kind === 'point') throw new Error(tr('An intersection needs edges, holes or faces, not a corner.', 'Für einen Schnittpunkt bitte Kanten, Bohrungen oder Flächen anklicken, keine Ecke.'));
  const same = () => new Error(tr('These two run parallel and never meet.', 'Diese beiden laufen parallel und treffen sich nie.'));
  const reach = (r: Ref, q: Vec3): Vec3[][] => (r.edge ? beyond(r.edge, q) : [[r.heart ?? r.at, q]]);
  if (a.kind === 'plane' && b.kind === 'plane') {
    if (parallel(a.d, b.d)) throw same();
    const d = unit(cross(a.d, b.d)), into = unit(cross(d, a.d));
    const p = add(a.p, into, dot(sub(b.p, a.p), b.d) / dot(into, b.d)), line = { p, d }, at = onLine(mid(a.at, b.at), line), half = Math.max(len(sub(a.at, at)), len(sub(b.at, at)), 1e-3) * 0.6;
    return { kind: 'line', p, d, at, name: ['Intersection line', 'Schnittkante'], guides: [[add(at, d, -half), add(at, d, half)]], points: [at] };
  }
  const name: Text = ['Intersection', 'Schnittpunkt'];
  if (a.kind === 'plane' || b.kind === 'plane') {
    const [plane, line] = a.kind === 'plane' ? [a, b] : [b, a];
    if (square(plane.d, line.d)) throw same();
    const q = add(line.p, line.d, dot(sub(plane.p, line.p), plane.d) / dot(line.d, plane.d));
    return point(q, name, q, [...reach(line, q), [plane.at, q]]);
  }
  if (parallel(a.d, b.d)) throw same();
  // Where they pass each other, the place on the first one counts.
  const [q, r] = closest(a, b);
  return point(q, name, q, [...reach(a, q), ...reach(b, r), ...(len(sub(q, r)) > 1e-6 ? [[q, r]] : [])]);
}
/** From the end of an edge to a place outside of it */
const beyond = ([s, e]: [Vec3, Vec3], q: Vec3): Vec3[][] => { const t = dot(sub(q, s), sub(e, s)) / len(sub(e, s)) ** 2; return t < -1e-6 ? [[s, q]] : t > 1 + 1e-6 ? [[e, q]] : []; };
function closest(a: Ref, b: Ref): [Vec3, Vec3] {
  const t = sub(a.p, b.p), c = dot(a.d, b.d), den = 1 - c * c, d = dot(a.d, t), e = dot(b.d, t);
  return [add(a.p, a.d, (c * e - d) / den), add(b.p, b.d, (e - c * d) / den)];
}

function between(a: Ref, b: Ref): Ref {
  const name: Text = ['Symmetry', 'Symmetrie'];
  const ends = (p: Vec3, q: Vec3) => ({ name, guides: [[p, q]], points: [mid(p, q)] });
  // Ends of the same bore: the point half way
  if (a.kind === 'line' && b.kind === 'line' && a.heart && b.heart && parallel(a.d, b.d) && len(sub(a.heart, onLine(a.heart, b))) < 1e-4 * (1 + len(sub(a.heart, b.heart)))) {
    const m = mid(a.heart, b.heart);
    return { ...point(m, name), ...ends(a.heart, b.heart) };
  }
  if (a.kind === 'point' || b.kind === 'point') {
    const [q, other] = a.kind === 'point' ? [a.p, b] : [b.p, a], f = foot(q, other);
    return { ...point(mid(q, f), name), ...ends(q, f) };
  }
  if (a.kind === b.kind ? !parallel(a.d, b.d) : !square(a.d, b.d)) throw new Error(tr('These two are not parallel, so there is no middle between them. Please click two opposite sides.', 'Diese beiden sind nicht parallel, dazwischen gibt es keine Mitte. Bitte zwei gegenüberliegende Seiten anklicken.'));
  const p = foot(a.at, a), q = foot(p, b), at = mid(p, q);
  // Ends of two pins at the same height: half way between their middles
  if (a.centroid && b.centroid && len(sub(p, q)) < 1e-6) return { ...point(mid(a.centroid, b.centroid), name), ...ends(a.centroid, b.centroid) };
  if (a.kind !== 'plane' || b.kind !== 'plane') return { kind: 'line', p: at, d: (a.kind === 'line' ? a : b).d, at, ...ends(p, q) };
  // The plane is shown by a small frame.
  const u = unit(cross(a.d, Math.abs(a.d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v = cross(a.d, u), r = Math.max(len(sub(p, q)) * 0.22, 1e-3), corner = (s: number, t: number) => add(add(at, u, s * r), v, t * r);
  return { kind: 'plane', p: at, d: a.d, at, name, guides: [[p, q], [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)]], points: [at] };
}

/** One end of the dimension from what was clicked for it */
export function refOf(kind: RefKind, e: Entity[], picks: Pick[]): Ref {
  const [first] = e, [p] = picks;
  switch (kind) {
    case 'center': {
      const name = blend(describe(first), [': centre', ': Mitte']);
      if (['cylinder', 'cone'].includes(first.geometry)) return { ...plain(first, p), name, points: [heart(first)] };
      return point(first.geometry === 'line' && first.start && first.end ? mid(first.start, first.end) : ['plane', 'freeform', 'curve'].includes(first.geometry) ? first.centroid : heart(first), ['vertex', 'point'].includes(first.geometry) ? describe(first) : name, p.point);
    }
    case 'point': return point(heart(first), describe(first));
    case 'edge': return plain(first, p);
    case 'face': {
      if (first.geometry !== 'plane') throw new Error(tr('Please click a flat face. For holes there is “Centre”.', 'Bitte eine ebene Fläche anklicken. Für Bohrungen gibt es „Mitte“.'));
      return plain(first, p);
    }
    case 'cross': return meet(plain(first, p), plain(e[1], picks[1]));
    case 'middle': return between(plain(first, p), plain(e[1], picks[1]));
  }
}

/** The way from one end to the other, and lines that show where it begins and ends */
export function span(a: Ref, b: Ref): Span & { guides: Vec3[][] } {
  const tie = (r: Ref, q: Vec3): Vec3[][] => (r.kind === 'point' ? [] : r.edge ? beyond(r.edge, q) : [[r.heart ?? r.at, q]]).filter(([s, t]) => len(sub(s, t)) > 1e-6);
  const make = (p: Vec3, q: Vec3) => {
    const value = len(sub(p, q)), none = value < 1e-6;
    return { value: none ? 0 : value, a: p, b: none ? p : q, guides: [...tie(a, p), ...tie(b, q)] };
  };
  if (a.kind === 'point') return make(a.p, foot(a.p, b));
  if (b.kind === 'point') return make(foot(b.p, a), b.p);
  if (a.kind === 'line' && b.kind === 'line') {
    if (!parallel(a.d, b.d)) return make(...closest(a, b));
    const p = a.heart && !b.heart ? onLine(b.at, a) : onLine(a.at, a);
    return make(p, onLine(p, b));
  }
  if (a.kind === 'plane' && b.kind === 'plane') {
    if (!parallel(a.d, b.d)) throw new Error(tr('These faces are at an angle to each other, so there is no single distance. The tool “Angle” helps here.', 'Diese Flächen stehen schräg zueinander, einen einzelnen Abstand gibt es nicht. Hier hilft das Werkzeug „Winkel“.'));
    const p = onPlane(a.at, a);
    return make(p, onPlane(p, b));
  }
  const [line, plane] = a.kind === 'line' ? [a, b] : [b, a], turned = a.kind === 'plane';
  let q = onLine(line.at, line);
  if (!square(line.d, plane.d)) {
    if (!line.heart) throw new Error(tr('The line runs into this face, so there is no single distance. Please click another wall, or start from “Point” or “Centre”.', 'Die Linie läuft auf diese Fläche zu, einen einzelnen Abstand gibt es nicht. Bitte eine andere Wand anklicken oder von „Punkt“ oder „Mitte“ ausgehen.'));
    q = line.heart;
  }
  const f = onPlane(q, plane);
  return turned ? make(f, q) : make(q, f);
}
