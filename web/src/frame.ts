// Coordinate systems the user defines on the part, as in metrology: a plane levels it,
// a line turns it, a point sets the origin; or from points, lines and planes alone.

import type { Entity, Pick, Properties, Vec3 } from './api';
import { tr, type Text } from './i18n';
import type { PickFilter } from './viewer/picking';
import { add, cross, dot, heart, len, mid, sub, unit } from './vectors';

/** Origin and axes, seen from the coordinate system of the file */
export interface Frame { origin: Vec3; axes: readonly [Vec3, Vec3, Vec3] }
export const FILE: Frame = { origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };

/** Parts of a direction along the axes of the frame */
export const along = (v: Vec3, f: Frame): Vec3 => [dot(v, f.axes[0]), dot(v, f.axes[1]), dot(v, f.axes[2])];
/** Coordinates of a point in the frame, and back */
export const inside = (p: Vec3, f: Frame): Vec3 => (f === FILE ? p : along(sub(p, f.origin), f));
export const outside = (p: Vec3, f: Frame): Vec3 => (f === FILE ? p : f.axes.reduce((a, d, i) => add(a, d, p[i]), f.origin));

type Want = 'plane' | 'flat' | 'line' | 'point' | 'part';
interface Step { want: Want; hint: Text }
export interface Method { id: MethodId; name: Text; about: Text; steps: Step[] }
export type MethodId = 'plp' | 'planePoints' | 'planes' | 'lines' | 'points' | 'twoPoints' | 'origin' | 'centre' | 'box';

/** What each step takes at first; the user can choose something else. */
export const FILTER: Record<Want, PickFilter> = { plane: 'face', flat: 'face', line: 'edge', point: 'auto', part: 'auto' };

const PLANE: Step = { want: 'plane', hint: ['Click the plane for XY (or a hole)', 'Ebene für XY anklicken (oder eine Bohrung)'] };
export const METHODS: Method[] = [
  { id: 'plp', name: ['Plane, line, point (3-2-1)', 'Ebene, Gerade, Punkt (3-2-1)'],
    about: ['The plane sets Z and its zero, the line the X direction and Y zero, the point X zero.', 'Die Ebene gibt Z und dessen Null vor, die Gerade die X-Richtung und Y-Null, der Punkt X-Null.'],
    steps: [PLANE, { want: 'line', hint: ['Now click the edge along X (or a face)', 'Jetzt die Kante längs X anklicken (oder eine Fläche)'] }, { want: 'point', hint: ['Now click the origin: corner, hole or edge', 'Jetzt den Nullpunkt anklicken: Ecke, Bohrung oder Kante'] }] },
  { id: 'planePoints', name: ['Plane, 2 points', 'Ebene, 2 Punkte'],
    about: ['The plane sets Z. The first point is the origin, X runs to the second one, for example from hole to hole.', 'Die Ebene gibt Z vor. Der erste Punkt ist der Nullpunkt, X läuft zum zweiten, zum Beispiel von Bohrung zu Bohrung.'],
    steps: [PLANE, { want: 'point', hint: ['Now click the origin: corner, hole or edge', 'Jetzt den Nullpunkt anklicken: Ecke, Bohrung oder Kante'] }, { want: 'point', hint: ['Now click the point X runs to', 'Jetzt den Punkt anklicken, zu dem X läuft'] }] },
  { id: 'planes', name: ['3 planes', '3 Ebenen'],
    about: ['The first plane becomes XY, the second one YZ. The origin is where all three meet.', 'Die erste Ebene wird zu XY, die zweite zu YZ. Der Nullpunkt liegt, wo sich alle drei treffen.'],
    steps: [{ want: 'flat', hint: ['Click the plane that becomes XY', 'Ebene anklicken, die zu XY wird'] }, { want: 'flat', hint: ['Now click the plane that becomes YZ', 'Jetzt die Ebene anklicken, die zu YZ wird'] }, { want: 'flat', hint: ['Now click the third plane', 'Jetzt die dritte Ebene anklicken'] }] },
  { id: 'lines', name: ['2 lines', '2 Geraden'],
    about: ['The first line becomes X, the second one points to Y. The origin is where they meet. Edges and axes of holes will do.', 'Die erste Gerade wird zu X, die zweite zeigt nach Y. Der Nullpunkt liegt in ihrem Schnittpunkt. Es gehen Kanten und Bohrungsachsen.'],
    steps: [{ want: 'line', hint: ['Click the line that becomes X', 'Gerade anklicken, die zu X wird'] }, { want: 'line', hint: ['Now click the second line, towards Y', 'Jetzt die zweite Gerade in Richtung Y anklicken'] }] },
  { id: 'points', name: ['3 points', '3 Punkte'],
    about: ['First the origin, then a point on X, then one in the XY plane.', 'Zuerst der Nullpunkt, dann ein Punkt auf X, dann einer in der XY-Ebene.'],
    steps: [{ want: 'point', hint: ['Click the origin: corner, hole or edge', 'Nullpunkt anklicken: Ecke, Bohrung oder Kante'] }, { want: 'point', hint: ['Now click a point on the X axis', 'Jetzt einen Punkt auf der X-Achse anklicken'] }, { want: 'point', hint: ['Now click a point on the side of Y', 'Jetzt einen Punkt auf der Seite von Y anklicken'] }] },
  { id: 'twoPoints', name: ['2 points', '2 Punkte'],
    about: ['The first point is the origin, X runs to the second one. Z stays as close to where it is as possible.', 'Der erste Punkt ist der Nullpunkt, X läuft zum zweiten. Z bleibt so nah wie möglich an der bisherigen Richtung.'],
    steps: [{ want: 'point', hint: ['Click the origin: corner, hole or edge', 'Nullpunkt anklicken: Ecke, Bohrung oder Kante'] }, { want: 'point', hint: ['Now click the point X runs to', 'Jetzt den Punkt anklicken, zu dem X läuft'] }] },
  { id: 'origin', name: ['Only move the origin', 'Nur den Nullpunkt versetzen'],
    about: ['The axes keep their directions.', 'Die Achsen behalten ihre Richtung.'],
    steps: [{ want: 'point', hint: ['Click the new origin: corner, hole or edge', 'Neuen Nullpunkt anklicken: Ecke, Bohrung oder Kante'] }] },
  { id: 'centre', name: ['Origin at the centre of the part', 'Nullpunkt in die Bauteilmitte'],
    about: ['The axes keep their directions, the origin goes to the middle of the overall size.', 'Die Achsen behalten ihre Richtung, der Nullpunkt kommt in die Mitte der Außenmaße.'],
    steps: [{ want: 'part', hint: ['Click the part', 'Bauteil anklicken'] }] },
  { id: 'box', name: ['Align to a slanted part', 'An schief liegendem Teil ausrichten'],
    about: ['The axes follow the smallest box around the part, the origin is its middle. For parts that lie at an angle in the file.', 'Die Achsen folgen der kleinsten Hüllbox des Teils, der Nullpunkt ist ihre Mitte. Für Teile, die schief in der Datei liegen.'],
    steps: [{ want: 'part', hint: ['Click the part', 'Bauteil anklicken'] }] },
];

/** What a clicked element contributes */
export interface Feature { kind: 'plane' | 'axis' | 'line' | 'point'; point: Vec3; direction: Vec3; /** Where it was clicked */ at: Vec3 }

const ROUND = ['cylinder', 'cone', 'circle', 'ellipse', 'torus'];
export function feature(want: Want, e: Entity, p: Pick): Feature {
  const d = e.direction && unit(e.direction), at = p.point;
  if (want === 'point') {
    // The middle of what was clicked; with the filter on points, the place itself
    const point = e.geometry === 'line' && e.start && e.end ? mid(e.start, e.end) : e.geometry === 'plane' ? e.centroid : ['freeform', 'curve'].includes(e.geometry) ? at : heart(e);
    return { kind: 'point', point, direction: d ?? [0, 0, 1], at };
  }
  if (e.geometry === 'plane' && d) return { kind: 'plane', point: e.point, direction: p.normal && dot(p.normal, d) < 0 ? sub([0, 0, 0], d) : d, at };
  if (want === 'flat') throw new Error(tr('Please click a flat face.', 'Bitte eine ebene Fläche anklicken.'));
  if (d && ROUND.includes(e.geometry)) return { kind: 'axis', point: e.point, direction: d, at };
  if (want === 'line' && d && e.geometry === 'line') return { kind: 'line', point: e.start ?? e.point, direction: d, at };
  throw new Error(want === 'line' ? tr('Please click a straight edge, a hole or a flat face.', 'Bitte eine gerade Kante, eine Bohrung oder eine ebene Fläche anklicken.') : tr('Please click a flat face or a hole.', 'Bitte eine ebene Fläche oder eine Bohrung anklicken.'));
}

const TINY = 1e-5;
const clean = (v: Vec3) => v.map((x) => (Math.abs(x) < 1e-12 ? 0 : x)) as Vec3;
/** What is left of `v` at right angles to `n` */
const across = (v: Vec3, n: Vec3) => add(v, n, -dot(v, n));
/** Turned so that it points the way of the present axis it is closest to */
const forward = (v: Vec3, f: Frame) => { const c = along(v, f); return c.reduce((a, x) => (Math.abs(x) > Math.abs(a) + TINY ? x : a), 0) < 0 ? sub([0, 0, 0], v) : v; };
function frame(origin: Vec3, z: Vec3, x: Vec3): Frame {
  const u = unit(across(x, unit(z))), w = unit(z);
  return { origin: clean(origin), axes: [clean(u), clean(cross(w, u)), clean(w)] };
}

/** The coordinate system from all clicked elements. `exactly`: the origin is the point itself, not its place on plane and line. */
export function build(id: MethodId, f: Feature[], now: Frame, exactly: boolean): Frame {
  const [a, b, c] = f;
  /** Level with the first element: on the plane, or on the axis of the hole */
  const level = (p: Vec3) => (exactly ? p : a.kind === 'plane' ? add(p, a.direction, dot(sub(a.point, p), a.direction)) : add(a.point, a.direction, dot(sub(p, a.point), a.direction)));
  const up = () => (a.kind === 'plane' ? a.direction : forward(a.direction, now));
  switch (id) {
    case 'plp': {
      const z = up(), d = across(b.kind === 'plane' ? cross(b.direction, z) : b.direction, z);
      if (len(d) < TINY) throw new Error(b.kind === 'plane' ? tr('Both faces are parallel. Please click a face at an angle to the first one.', 'Beide Flächen sind parallel. Bitte eine Fläche anklicken, die schräg oder quer zur ersten steht.') : tr('This line is perpendicular to the plane and gives no direction. Please click another edge.', 'Diese Gerade steht senkrecht auf der Ebene und gibt keine Richtung vor. Bitte eine andere Kante anklicken.'));
      const x = forward(unit(d), now), y = cross(z, x);
      return frame(level(exactly || a.kind !== 'plane' ? c.point : add(c.point, y, dot(sub(b.point, c.point), y))), z, x);
    }
    case 'planePoints': {
      const z = up(), d = across(sub(c.point, b.point), z);
      if (len(d) < TINY) throw new Error(tr('Both points lie above each other. Please click two different places.', 'Beide Punkte liegen übereinander. Bitte zwei verschiedene Stellen anklicken.'));
      return frame(level(b.point), z, d);
    }
    case 'planes': {
      const [p, q, r] = f.map((x) => x.direction), det = dot(p, cross(q, r));
      if (Math.abs(det) < TINY) throw new Error(tr('These three planes do not meet in one point.', 'Diese drei Ebenen treffen sich nicht in einem Punkt.'));
      const [s, t, u] = f.map((x) => dot(x.point, x.direction));
      const origin = add(add(add([0, 0, 0], cross(q, r), s / det), cross(r, p), t / det), cross(p, q), u / det);
      // Into the part, so that it has positive X
      return frame(origin, p, sub([0, 0, 0], q));
    }
    case 'lines': {
      if (f.some((x) => x.kind === 'plane')) throw new Error(tr('Please click straight edges or holes.', 'Bitte gerade Kanten oder Bohrungen anklicken.'));
      const between = sub(b.point, a.point), k = dot(a.direction, b.direction), den = 1 - k * k;
      if (den < TINY) {
        const y = across(between, a.direction);
        if (len(y) < TINY) throw new Error(tr('That is the same line twice.', 'Das ist zweimal dieselbe Gerade.'));
        const x = forward(a.direction, now);
        return frame(a.point, cross(x, unit(y)), x);
      }
      const origin = add(a.point, a.direction, (dot(between, a.direction) - k * dot(between, b.direction)) / den);
      const towards = (l: Feature) => (dot(sub(l.at, origin), l.direction) < 0 ? sub([0, 0, 0], l.direction) : l.direction);
      // Z keeps to the side it is on now, Y points to where the second line was clicked.
      const y = towards(b), first = towards(a), z = cross(first, y), over = dot(z, now.axes[2]) < -TINY;
      return over ? frame(origin, sub([0, 0, 0], z), sub([0, 0, 0], first)) : frame(origin, z, first);
    }
    case 'points': {
      const x = sub(b.point, a.point), z = cross(x, sub(c.point, a.point));
      if (len(z) < TINY * Math.max(1, len(x) ** 2)) throw new Error(tr('The three points lie on a straight line.', 'Die drei Punkte liegen auf einer Geraden.'));
      return frame(a.point, z, x);
    }
    case 'twoPoints': {
      const x = sub(b.point, a.point);
      if (len(x) < TINY) throw new Error(tr('The points must be different.', 'Die Punkte müssen verschieden sein.'));
      const z = Math.abs(dot(unit(x), now.axes[2])) < 0.99 ? now.axes[2] : now.axes[0];
      return frame(a.point, across(z, unit(x)), x);
    }
    default: return { origin: clean(a.point), axes: now.axes };
  }
}

/** The middle of the overall size in the frame it was calculated for */
export const centreOf = (p: Properties, f: Frame): Vec3 => outside(mid(p.box.min, p.box.max), f);

export function buildOnPart(id: MethodId, p: Properties, now: Frame): Frame {
  const m = p.minimalBox;
  if (id !== 'box' || !m) return { origin: clean(centreOf(p, now)), axes: now.axes };
  // Each axis goes to the present one it is closest to.
  const nearest = (to: Vec3, list: Vec3[]) => list.reduce((a, b) => (Math.abs(dot(b, to)) > Math.abs(dot(a, to)) + TINY ? b : a));
  const face = (v: Vec3, to: Vec3) => (dot(v, to) < 0 ? sub([0, 0, 0], v) : v);
  const z = nearest(now.axes[2], m.axes), x = nearest(now.axes[0], m.axes.filter((v) => v !== z));
  return frame(m.center, face(z, now.axes[2]), face(x, now.axes[0]));
}

/** Turned about one of its own axes, or moved along them */
export function turned({ origin, axes }: Frame, axis: number, degrees: number): Frame {
  const i = (axis + 1) % 3, j = (axis + 2) % 3, a = (degrees * Math.PI) / 180, [c, s] = degrees % 90 ? [Math.cos(a), Math.sin(a)] : [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  const next = [...axes] as [Vec3, Vec3, Vec3];
  next[i] = clean(add(add([0, 0, 0], axes[i], c), axes[j], s));
  next[j] = clean(add(add([0, 0, 0], axes[j], c), axes[i], -s));
  return { origin, axes: next };
}
export const shifted = (f: Frame, by: Vec3): Frame => ({ origin: clean(outside(by, { ...f })), axes: f.axes });
