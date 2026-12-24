// Turns server answers into displayable measurements.

import { api } from '#backend';
import type { Entity, Pick, Span, Vec3 } from './api';
import { describe, format, isFull, type Quantity, type Units } from './format';
import { onArc, type Arc } from './viewer/dimension';
import type { PickFilter } from './viewer/picking';

export type Tool = 'select' | 'element' | 'distance' | 'angle' | 'angle3' | 'circle3' | 'point' | 'wall' | 'sum' | 'tag' | 'note' | 'paint' | 'decal' | 'move';

export interface Row { label: string; value: number; quantity: Quantity }
/** What belongs to a value in the model */
interface Shape { lines: Vec3[][]; anchor: Vec3; guides?: Vec3[][]; arc?: Arc }
/** One way to read a distance (shortest, perpendicular, between axes …) or an angle. */
export interface Variant extends Shape { name: string; value: number; /** Follows one coordinate axis only */ axis?: boolean }
export interface Measurement {
  id: string; tool: Tool; title: string; exact: boolean;
  /** With `radius` set, the user's choice of Ø or R decides about the value. */
  main: { prefix: string; value: number; quantity: Quantity; radius?: number };
  /** Second line in lists, such as the depth of a bore */
  sub?: Row;
  text?: string; // replaces `main` in labels (coordinates)
  rows: Row[];
  variants: Variant[]; variant: number;
  /** Drawn for round elements in addition to `lines`: across as Ø, from the centre as R. */
  round?: { center: Vec3; rim: Vec3; label: 'rim' | 'middle' };
  lines: Vec3[][]; points: Vec3[]; anchor: Vec3;
  /** Thin auxiliary lines */
  guides?: Vec3[][];
  arc?: Arc;
  picks: Pick[]; hidden?: boolean;
}

export function mainText(m: Measurement, u: Units): string {
  const { prefix, value, quantity, radius } = m.main;
  if (radius === undefined) return prefix + format(value, quantity, u);
  return `${prefix}${u.radius ? 'R ' : 'Ø '}${format(u.radius ? radius : radius * 2, 'length', u)}`;
}

/** What is drawn in the model, depending on the choice of Ø or R. */
export function drawing(m: Measurement, u: Units): Pick3 {
  if (!m.round) return m;
  const { center, rim, label } = m.round;
  const from = u.radius ? center : add(center, sub(center, rim));
  return { lines: [[from, rim], ...m.lines], points: u.radius ? [...m.points, center] : m.points, anchor: label === 'rim' ? rim : mid(from, rim) };
}
type Pick3 = { lines: Vec3[][]; points: Vec3[]; guides?: Vec3[][]; arc?: Arc; anchor: Vec3 };

export const TOOLS: Record<Exclude<Tool, 'select'>, { name: string; hint: string[]; filters: PickFilter[]; key: string; picks: number }> = {
  distance: { name: 'Abstand', hint: ['Erste Stelle anklicken', 'Jetzt die zweite Stelle anklicken'], filters: ['auto', 'face', 'edge', 'point'], key: 'D', picks: 2 },
  element: { name: 'Loch / Länge', hint: ['Loch, Kante oder Fläche anklicken'], filters: ['auto', 'face', 'edge'], key: 'E', picks: 1 },
  angle: { name: 'Winkel', hint: ['Erste Fläche oder gerade Kante anklicken', 'Jetzt die zweite Fläche oder Kante anklicken'], filters: ['auto', 'face', 'edge'], key: 'W', picks: 2 },
  angle3: { name: 'Winkel 3 Punkte', hint: ['Punkt auf dem ersten Schenkel anklicken', 'Jetzt den Scheitelpunkt anklicken', 'Jetzt einen Punkt auf dem zweiten Schenkel anklicken'], filters: ['point'], key: 'Q', picks: 3 },
  circle3: { name: 'Kreis 3 Punkte', hint: ['Ersten Punkt auf dem Kreis anklicken', 'Jetzt den zweiten Punkt anklicken', 'Jetzt den dritten Punkt anklicken'], filters: ['point'], key: 'K', picks: 3 },
  wall: { name: 'Wandstärke', hint: ['Erste Seite der Wand anklicken', 'Jetzt die gegenüberliegende Seite anklicken'], filters: ['face'], key: 'T', picks: 2 },
  point: { name: 'Koordinate', hint: ['Punkt anklicken'], filters: ['point'], key: 'P', picks: 1 },
  sum: { name: 'Summe', hint: ['Kanten oder Flächen nacheinander anklicken, dann Enter drücken'], filters: ['edge', 'face'], key: 'U', picks: Infinity },
  tag: { name: 'Markieren', hint: ['Stellen anklicken, um sie zu markieren'], filters: ['auto', 'face', 'edge', 'point'], key: 'G', picks: 1 },
  paint: { name: 'Farbe', hint: ['Zum Einfärben anklicken'], filters: ['face'], key: 'L', picks: 1 },
  decal: { name: 'Logo / Text', hint: ['Stelle am Bauteil anklicken'], filters: ['face'], key: 'X', picks: 1 },
  move: { name: 'Verschieben', hint: ['Teil anfassen und ziehen'], filters: ['face'], key: 'Y', picks: Infinity },
  note: { name: 'Notiz', hint: ['Stelle anklicken, an der die Notiz stehen soll'], filters: ['auto', 'face', 'edge', 'point'], key: 'N', picks: 1 },
};

const PI = Math.PI;
let counter = 0;
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
const len = (a: Vec3) => Math.hypot(...a);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function create(tool: Tool, title: string, m: Partial<Measurement> & Pick2): Measurement {
  return { id: `m${Date.now().toString(36)}${(++counter).toString(36)}`, tool, title, rows: [], variants: [], variant: 0, lines: [], points: [], ...m };
}
type Pick2 = { exact: boolean; main: Measurement['main']; anchor: Vec3; picks: Pick[] };

/** Elements asked for lately: pointing at one already fetches what a click shows. */
const known = new Map<string, Promise<Entity>>();
function entity(p: Pick): Promise<Entity> {
  if (p.kind === 'point') return api.entity(p);
  const key = `${p.doc}:${p.node}:${p.kind}:${p.index}`;
  let e = known.get(key);
  if (!e) {
    if (known.size > 2000) known.clear();
    known.set(key, (e = api.entity(p)));
    e.catch(() => known.delete(key));
  }
  return e;
}

/** Call when parts have moved. */
export const forget = () => known.clear();

/** What a click on this element will show. */
export const preview = async (p: Pick): Promise<Measurement> => element(p, await entity(p));

export async function measure(tool: Tool, picks: Pick[]): Promise<Measurement> {
  switch (tool) {
    case 'element': return element(picks[0], await entity(picks[0]));
    case 'point': return coordinate(picks[0], await entity(picks[0]));
    case 'distance': return distance(picks);
    case 'angle': return angle(picks);
    case 'angle3': case 'circle3': return threePoints(tool, picks);
    case 'wall': return wall(picks);
    default: throw new Error('Kein Messwerkzeug aktiv');
  }
}

function coordinate(p: Pick, e: Entity): Measurement {
  return create('point', 'Koordinate', {
    exact: e.exact, main: { prefix: '', value: 0, quantity: 'length' }, text: 'xyz', anchor: e.point, picks: [p], points: [e.point],
    rows: e.point.map((v, i) => ({ label: 'XYZ'[i], value: v, quantity: 'length' })),
  });
}

function element(p: Pick, e: Entity): Measurement {
  if (e.geometry === 'vertex' || e.geometry === 'point') return coordinate(p, e);
  const rows: Row[] = [];
  const row = (label: string, value: number | null, quantity: Quantity) => { if (value !== null) rows.push({ label, value, quantity }); };
  let main: Measurement['main'];
  let points: Vec3[] = [], circle: Measurement['round'];
  const round = e.radius !== null && ['cylinder', 'circle', 'sphere'].includes(e.geometry);
  if (round) {
    main = { prefix: '', value: e.radius! * 2, quantity: 'length', radius: e.radius! };
    row('Durchmesser', e.radius! * 2, 'length');
    row('Radius', e.radius, 'length');
  } else if (e.length !== null) main = { prefix: 'L ', value: e.length, quantity: 'length' };
  else main = { prefix: 'A ', value: e.area ?? 0, quantity: 'area' };
  if (e.geometry === 'cone') {
    row('Kegelwinkel', e.angle === null ? null : e.angle * 2, 'angle');
    row('Durchmesser 1', e.radius! * 2, 'length');
    row('Durchmesser 2', e.radius2! * 2, 'length');
  }
  if (e.geometry === 'torus') { row('Großer Radius', e.radius, 'length'); row('Kleiner Radius', e.radius2, 'length'); }
  if (e.geometry === 'ellipse') { row('Große Halbachse', e.radius, 'length'); row('Kleine Halbachse', e.radius2, 'length'); }
  row(e.geometry === 'cylinder' && e.is_hole ? 'Tiefe' : 'Höhe', e.axial_length, 'length');
  if (round && !isFull(e)) row('Öffnungswinkel', e.angle, 'angle');
  row(e.geometry === 'circle' && !isFull(e) ? 'Bogenlänge' : 'Länge', e.length, 'length');
  row('Fläche', e.area, 'area');
  row('Umfang der Fläche', e.perimeter, 'length');
  if (round) {
    const c = e.point;
    c.forEach((v, i) => row(`Mittelpunkt ${'XYZ'[i]}`, v, 'length'));
    // Level with the click, at right angles to the axis
    const t = sub(p.point, c), d = e.geometry === 'sphere' ? null : e.direction;
    const center = d ? add(c, d, dot(t, d)) : c;
    circle = { center, rim: add(center, unit(sub(p.point, center)), e.radius!), label: 'rim' };
  } else if (e.start && e.end) points = [e.start, e.end];
  return create('element', describe(e), { exact: e.exact, main, rows, points, round: circle, anchor: p.point, picks: [p],
    sub: e.geometry === 'cylinder' && e.axial_length !== null ? { label: e.is_hole ? 'Tiefe' : 'Höhe', value: e.axial_length, quantity: 'length' } : undefined });
}

async function distance(picks: Pick[]): Promise<Measurement> {
  const r = await api.pair(picks[0], picks[1]);
  const variants: Variant[] = [];
  const put = (name: string, span: Span | null, guides?: Vec3[][]) => { if (span) variants.push(along(name, span, guides)); };
  const edges = r.a.geometry === 'line' && r.b.geometry === 'line' && r.relation.angle! < 1e-4;
  if (edges) {
    // Where the user clicked, unless the edges do not lie side by side there
    const d = r.b.direction!, a = picks[0].point, b = add(r.b.point, d, dot(sub(a, r.b.point), d)), span = { value: r.relation.axis_distance!.value, a, b };
    if (r.minimum && r.minimum.value > span.value * (1 + 1e-6) + 1e-9) put('Kürzester Abstand', r.minimum);
    put(variants.length ? 'Senkrechter Abstand' : 'Abstand', span, [[b, picks[1].point]]);
  } else put('Kürzester Abstand', r.minimum);
  // Where the user clicked, not somewhere on the face
  const n = r.relation.normal_distance, flat = r.a.geometry === 'plane' ? 0 : 1, other = [r.b, r.a][flat];
  if (n && r.relation.parallel && ['plane', 'line'].includes(other.geometry)) {
    const [from, to] = other.geometry === 'plane' ? [0, 1] : [1 - flat, flat];
    const a = picks[from].point, b = foot(a, [r.a, r.b][to]);
    put('Senkrechter Abstand', { value: n.value, a, b }, [[b, picks[to].point]]);
  } else put('Senkrechter Abstand', n);
  if (!edges) put('Achsabstand', r.relation.axis_distance);
  put('Mittelpunktabstand', r.relation.center_distance);
  if (!variants.length) throw new Error('Zwischen diesen Elementen lässt sich kein Abstand bestimmen.');
  const round = (e: Entity) => ['cylinder', 'circle', 'cone', 'torus'].includes(e.geometry);
  // The reading an engineer usually wants for this pair of elements
  const wanted = round(r.a) && round(r.b) && r.relation.parallel ? 'Achsabstand'
    : round(r.a) && round(r.b) && r.relation.center_distance ? 'Mittelpunktabstand'
    : r.a.geometry === 'plane' && r.b.geometry === 'plane' && r.relation.parallel ? 'Senkrechter Abstand' : 'Kürzester Abstand';
  const variant = Math.max(0, variants.findIndex((v) => v.name === wanted));
  // The same span along one coordinate axis only
  const [a, b] = variants[variant].lines[0], parts = sub(b, a), size = len(parts);
  if (parts.filter((v) => Math.abs(v) > 1e-6 * size).length > 1) parts.forEach((v, i) => {
    if (Math.abs(v) > 1e-6 * size) {
      const end = a.map((x, k) => (k === i ? b[k] : x)) as Vec3;
      variants.push({ ...along(`Nur in ${'XYZ'[i]}`, { value: Math.abs(v), a, b: end }, [[end, b]]), axis: true });
    }
  });
  const rows: Row[] = [];
  if (r.relation.angle !== null) rows.push({ label: 'Winkel', value: r.relation.angle, quantity: 'angle' });
  return withVariant(create('distance', `${describe(r.a)} – ${describe(r.b)}`, {
    exact: r.exact, main: { prefix: '', value: 0, quantity: 'length' }, rows, variants, anchor: [0, 0, 0], picks,
  }), variant);
}

const along = (name: string, { value, a, b }: Span, guides?: Vec3[][]): Variant => ({ name, value, lines: [[a, b]], guides, anchor: mid(a, b) });
/** Foot of the perpendicular from `p` onto a plane */
const foot = (p: Vec3, plane: Entity): Vec3 => add(p, plane.direction!, -dot(sub(p, plane.point), plane.direction!));

export function withVariant(m: Measurement, variant: number): Measurement {
  const { value, lines, guides, arc, anchor } = m.variants[variant];
  return { ...m, variant, main: { ...m.main, value }, lines, guides, arc, anchor, points: [] };
}

/** The same measurement after its parts, and with them its picks, have moved. */
export async function repeat(m: Measurement): Promise<Measurement> {
  if (m.tool === 'sum') return { ...m, anchor: m.picks[m.picks.length - 1].point };
  const next = await measure(m.tool, m.picks), i = next.variants.findIndex((v) => v.name === m.variants[m.variant]?.name);
  return i >= 0 && i !== next.variant ? withVariant(next, i) : next;
}

/** ΔX/ΔY/ΔZ of the active distance reading. */
export function deltas(m: Measurement): Row[] {
  if (m.tool !== 'distance' || m.variants.some((v) => v.axis)) return [];
  const [a, b] = m.variants[m.variant].lines[0];
  return sub(b, a).map((v, i) => ({ label: `Δ${'XYZ'[i]}`, value: Math.abs(v), quantity: 'length' }));
}

const FLAT = PI / 360; // below half a degree the legs meet too far away to be drawn

async function angle(picks: Pick[]): Promise<Measurement> {
  const r = await api.pair(picks[0], picks[1]);
  const a = r.relation.angle;
  if (a === null) throw new Error('Für einen Winkel bitte ebene Flächen, gerade Kanten, Bohrungen oder Kreise wählen.');
  const m = create('angle', `${describe(r.a)} – ${describe(r.b)}`, {
    exact: r.a.exact && r.b.exact, main: { prefix: '∠ ', value: a, quantity: 'angle' }, picks, anchor: mid(picks[0].point, picks[1].point),
  });
  const [p, q] = [picks[0].point, picks[1].point];
  if (a < FLAT) return { ...m, guides: [[p, q]], rows: [{ label: 'Winkel', value: a, quantity: 'angle' }] };
  const { apex, legs: [u, w], reach, guides } = corner(r.a, r.b, p, q);
  // Between the clicked sides first, then with the second side extended beyond the apex
  const between = dot(u, w) < 0 ? PI - a : a;
  return withVariant({ ...m, variants: [opened('Winkel', between, apex, u, w, reach, guides), opened('Ergänzungswinkel', PI - between, apex, u, add([0, 0, 0], w, -1), reach, guides)] }, 0);
}

/** Where two elements meet and which way they run from there towards the clicked points. */
function corner(a: Entity, b: Entity, p: Vec3, q: Vec3): { apex: Vec3; legs: [Vec3, Vec3]; reach: [number, number]; guides: Vec3[][] } {
  const da = a.direction!, db = b.direction!, flatA = a.geometry === 'plane', flatB = b.geometry === 'plane';
  /** Direction `d` turned towards `to`, and how far that is */
  const leg = (apex: Vec3, d: Vec3, to: Vec3): [Vec3, number] => { const s = dot(sub(to, apex), d); return [s < 0 ? add([0, 0, 0], d, -1) : d, Math.abs(s)]; };
  let apex: Vec3, u: Vec3, w: Vec3;
  const guides: Vec3[][] = [];
  if (flatA && flatB) {
    // At right angles to the common line, level with the first click
    const h = unit(cross(da, db));
    u = unit(cross(h, da));
    w = unit(cross(h, db));
    apex = add(p, u, -dot(sub(p, b.point), db) / dot(u, db));
  } else if (flatA || flatB) {
    const [plane, line, on] = flatA ? [a, b, p] : [b, a, q], n = plane.direction!, d = line.direction!;
    apex = add(line.point, d, -dot(sub(line.point, plane.point), n) / dot(d, n));
    // Shadow of the line; a perpendicular one has none, then towards the click
    let shadow = add(d, n, -dot(d, n));
    if (len(shadow) < 1e-6) shadow = add(sub(on, apex), n, -dot(sub(on, apex), n));
    if (len(shadow) < 1e-9) shadow = cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    [u, w] = flatA ? [unit(shadow), d] : [d, unit(shadow)];
  } else {
    // Closest points of both lines; if they pass each other, the second one is shifted.
    const t = sub(a.point, b.point), c = dot(da, db), den = 1 - c * c, d = dot(da, t), e = dot(db, t);
    apex = add(a.point, da, (c * e - d) / den);
    const second = add(b.point, db, (e - c * d) / den);
    if (len(sub(second, apex)) > 1e-6 * len(sub(p, q))) guides.push([apex, second]);
    [u, w] = [da, db];
  }
  const [first, ra] = leg(apex, u, p), [last, rb] = leg(apex, w, q);
  return { apex, legs: [first, last], reach: [ra, rb], guides };
}

function opened(name: string, value: number, apex: Vec3, u: Vec3, w: Vec3, [ra, rb]: [number, number], more: Vec3[][]): Variant {
  const small = Math.min(ra, rb), large = Math.max(ra, rb);
  const radius = small > large * 0.02 ? Math.min(Math.sqrt(small * large), 3 * small) : large * 0.3 || 1;
  const arc: Arc = { center: apex, u, v: unit(add(w, u, -dot(u, w))), radius, angle: value };
  return { name, value, lines: [], arc, anchor: onArc(arc, value / 2), guides: [[apex, add(apex, u, radius * 1.2)], [apex, add(apex, w, radius * 1.2)], ...more] };
}

async function threePoints(tool: 'angle3' | 'circle3', picks: Pick[]): Promise<Measurement> {
  const r = await api.points(picks);
  const [a, b, c] = r.points;
  if (tool === 'angle3') {
    if (r.angle === null) throw new Error('Die Punkte müssen verschieden sein.');
    const u = unit(sub(a, b)), w = sub(c, b);
    const arc: Arc = { center: b, u, v: unit(add(w, u, -dot(u, w))), radius: Math.min(len(sub(a, b)), len(w)) * 0.5, angle: r.angle };
    return create('angle3', 'Winkel über drei Punkte', {
      exact: r.exact, main: { prefix: '∠ ', value: r.angle, quantity: 'angle' }, picks,
      rows: [{ label: 'Winkel', value: r.angle, quantity: 'angle' }, { label: 'Außenwinkel', value: 2 * PI - r.angle, quantity: 'angle' }],
      lines: [], guides: [[a, b, c]], arc: r.angle > FLAT ? arc : undefined, points: [a, b, c], anchor: onArc(arc, r.angle / 2),
    });
  }
  if (!r.circle) throw new Error('Die drei Punkte liegen auf einer Geraden.');
  const { center, radius } = r.circle;
  const u = unit(sub(a, center)), v = cross(r.circle.axis, u);
  const ring = Array.from({ length: 73 }, (_, i) => { const t = (i / 72) * 2 * PI; return add(add(center, u, radius * Math.cos(t)), v, radius * Math.sin(t)); });
  return create('circle3', 'Kreis über drei Punkte', {
    exact: r.exact, main: { prefix: '', value: radius * 2, quantity: 'length', radius }, picks,
    rows: [
      { label: 'Durchmesser', value: radius * 2, quantity: 'length' }, { label: 'Radius', value: radius, quantity: 'length' },
      { label: 'Umfang', value: 2 * PI * radius, quantity: 'length' },
      ...center.map((x, i): Row => ({ label: `Mittelpunkt ${'XYZ'[i]}`, value: x, quantity: 'length' })),
    ],
    lines: [ring], points: [a, b, c], anchor: center, round: { center, rim: a, label: 'middle' },
  });
}

/** Thickness between two clicked sides of a wall. */
async function wall(picks: Pick[]): Promise<Measurement> {
  const [p, q] = picks;
  if (p.kind === 'face' && q.kind === 'face' && p.doc === q.doc && p.node === q.node && p.index === q.index) throw new Error('Das ist zweimal dieselbe Fläche. Bitte die beiden Seiten der Wand anklicken.');
  const r = await api.pair(p, q), { a, b, relation } = r;
  let s: Span | null, guides: Vec3[][] = [];
  if (a.geometry === 'plane' && b.geometry === 'plane' && relation.angle! < 1e-3) {
    // Meshes are rarely parallel to the last digit.
    const end = foot(p.point, b);
    s = { value: relation.normal_distance?.value ?? len(sub(p.point, end)), a: p.point, b: end };
    guides = [[end, q.point]];
  } else if (a.geometry === 'cylinder' && b.geometry === 'cylinder' && relation.angle! < 1e-3 && relation.axis_distance!.value < 1e-3 * a.radius!) {
    // Pipe: from one radius to the other, level with the first click
    const center = add(a.point, a.direction!, dot(sub(p.point, a.point), a.direction!)), out = unit(sub(p.point, center));
    s = { value: Math.abs(a.radius! - b.radius!), a: add(center, out, a.radius!), b: add(center, out, b.radius!) };
  } else s = r.minimum;
  if (!s || s.value < 1e-6) throw new Error('Diese Flächen berühren sich. Bitte zwei gegenüberliegende Seiten der Wand anklicken.');
  return create('wall', 'Wandstärke', {
    exact: r.exact, main: { prefix: 'Wand ', value: s.value, quantity: 'length' }, rows: [{ label: 'Wandstärke', value: s.value, quantity: 'length' }], picks,
    lines: [[s.a, s.b]], guides, anchor: mid(s.a, s.b),
  });
}

/** Adds up picked edges (contour length) or faces (total area). */
export function sum(items: { pick: Pick; entity: Entity }[]): Measurement {
  const faces = items[0].pick.kind === 'face';
  const quantity = faces ? 'area' : 'length';
  const total = items.reduce((a, i) => a + ((faces ? i.entity.area : i.entity.length) ?? 0), 0);
  return create('sum', faces ? `Gesamtfläche aus ${items.length}` : `Kontur aus ${items.length} Kanten`, {
    exact: items.every((i) => i.entity.exact), main: { prefix: 'Σ ', value: total, quantity }, picks: items.map((i) => i.pick),
    rows: [{ label: faces ? 'Fläche' : 'Länge', value: total, quantity }, { label: 'Elemente', value: items.length, quantity: 'count' }],
    anchor: items[items.length - 1].pick.point,
  });
}
