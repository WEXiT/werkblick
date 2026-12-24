// Turns server answers into displayable measurements.

import { api } from '#backend';
import type { Entity, NodeRef, Pick, Span, Vec3 } from './api';
import { refOf, share, buildSteps, span as spanOf, type How, type Ref } from './build';
import { convert, describe, format, formatPoint, isFull, lengthDecimals, number, type Quantity, type Units } from './format';
import type { Dimensioned } from './placing';
import { along as partsOf, centreOf, FILE, inside, type Frame } from './frame';
import { onArc, type Arc } from './viewer/dimension';
import type { PickFilter } from './viewer/picking';
import { alike, blend, say, tr, type Text } from './i18n';
import { add, cross, dot, heart, len, mid, sub, unit } from './vectors';

export type Tool = 'select' | 'element' | 'distance' | 'build' | 'angle' | 'angle3' | 'circle3' | 'point' | 'wall' | 'sum' | 'tag' | 'note' | 'paint' | 'decal' | 'move' | 'center' | 'frame';

export interface Row { label: Text; value: number; quantity: Quantity }
/** What belongs to a value in the model */
interface Shape { lines: Vec3[][]; anchor: Vec3; guides?: Vec3[][]; arc?: Arc }
/** One way to read a distance (shortest, perpendicular, between axes …) or an angle. */
export interface Variant extends Shape { name: Text; value: number; /** Follows one coordinate axis only */ axis?: boolean; /** What belongs to this way only */ points?: Vec3[]; rows?: Row[] }
export interface Measurement {
  id: string; tool: Tool; title: Text; exact: boolean;
  /** Given by the user; also shown in the model. May be blank while it is being written. */
  name?: Text;
  /** With `radius` set, the user's choice of Ø or R decides about the value. */
  main: { prefix: Text; value: number; quantity: Quantity; radius?: number };
  /** Second line in lists, such as the depth of a bore */
  sub?: Row;
  text?: string; // replaces `main` in labels (coordinates)
  rows: Row[];
  variants: Variant[]; variant: number;
  /** Drawn for round elements in addition to `lines`: across as Ø, from the centre as R. A sphere has no axis. */
  round?: { center: Vec3; rim: Vec3; label: 'rim' | 'middle'; axis?: Vec3 | null };
  lines: Vec3[][]; points: Vec3[]; anchor: Vec3;
  /** Thin auxiliary lines */
  guides?: Vec3[][];
  arc?: Arc;
  picks: Pick[]; hidden?: boolean;
  /** Coordinates of the centre, or the parts along X, Y and Z, stand below the value in the model. */
  coords?: boolean;
  /** Orientation of the view it was taken in, for the video that shows one after another */
  seen?: number[];
  /** What the two ends of a built dimension are */
  how?: How;
  /** Centre finder: all parts that belong together */
  nodes?: NodeRef[];
}

/** The user's name for it, or else what was measured */
export const nameOf = (m: Measurement): string => (m.name && say(m.name).trim()) || say(m.title);

export function mainText(m: Measurement, u: Units): string {
  const { prefix, value, quantity, radius } = m.main;
  if (radius === undefined) return say(prefix) + format(value, quantity, u);
  return `${say(prefix)}${u.radius ? 'R ' : 'Ø '}${format(u.radius ? radius : radius * 2, 'length', u)}`;
}

/** What is drawn in the model, depending on the choice of Ø or R. */
export function drawing(m: Measurement, u: Units): Pick3 {
  if (m.round) {
    const { center, rim, label, axis = null } = m.round, radius = m.main.radius ?? len(sub(rim, center));
    return { lines: m.lines, points: [...m.points, center], anchor: label === 'rim' ? rim : u.radius ? mid(center, rim) : center, what: { kind: 'round', center, radius, axis, rim, radial: u.radius } };
  }
  // Distances, walls, and the length of a straight edge
  const edge = m.tool === 'element' && m.main.prefix === 'L ' && m.points.length === 2 && Math.abs(len(sub(m.points[1], m.points[0])) - m.main.value) < 1e-4 * m.main.value;
  const span = edge ? m.points : ['distance', 'build', 'wall'].includes(m.tool) ? m.lines[0] : [];
  if (span.length !== 2 || len(sub(span[1], span[0])) < 1e-9) return m;
  return { lines: edge ? m.lines : m.lines.slice(1), points: edge ? m.points : [...m.points, ...span], guides: m.guides, arc: m.arc, anchor: m.anchor, what: { kind: 'line', a: span[0], b: span[1] } };
}
type Pick3 = { lines: Vec3[][]; points: Vec3[]; guides?: Vec3[][]; arc?: Arc; anchor: Vec3; what?: Dimensioned };

/** Coordinates that go with a value: centre of a round shape, or a distance along the axes. */
export function detail(m: Measurement, u: Units, f: Frame): string {
  const way = (m.tool === 'distance' || m.tool === 'build') && !m.variants[m.variant].axis ? m.lines[0] : null;
  const values = m.round ? inside(m.round.center, f) : way ? partsOf(sub(way[1], way[0]), f).map(Math.abs) : [];
  return values.length ? `(${values.map((v) => number(convert(v, 'length', u), lengthDecimals(u))).join(tr(', ', '; '))})` : '';
}

/** What stands at a measurement in the model */
export const labelText = (m: Measurement, u: Units, f: Frame): string => [m.name ? say(m.name).trim() : '', shownText(m, u, f)].filter(Boolean).join(' ');
/** Coordinates, for points, or the value */
export const shownText = (m: Measurement, u: Units, f: Frame): string => (m.text ? formatPoint(inside(m.anchor, f), u) : mainText(m, u));

export const TOOLS: Record<Exclude<Tool, 'select'>, { name: Text; hint: Text[]; filters: PickFilter[]; key: string; picks: number }> = {
  distance: { name: ['Distance', 'Abstand'], hint: [['Click the first place', 'Erste Stelle anklicken'], ['Now click the second place', 'Jetzt die zweite Stelle anklicken']], filters: ['auto', 'face', 'edge', 'point'], key: 'D', picks: 2 },
  // Its steps depend on what is to be measured, see `build.ts`.
  build: { name: ['Build', 'Bauen'], hint: [''], filters: ['auto'], key: '8', picks: Infinity },
  element: { name: ['Hole / length', 'Loch / Länge'], hint: [['Click a hole, an edge or a face', 'Loch, Kante oder Fläche anklicken']], filters: ['auto', 'face', 'edge'], key: 'E', picks: 1 },
  angle: { name: ['Angle', 'Winkel'], hint: [['Click the first face or straight edge', 'Erste Fläche oder gerade Kante anklicken'], ['Now click the second face or edge', 'Jetzt die zweite Fläche oder Kante anklicken']], filters: ['auto', 'face', 'edge'], key: 'W', picks: 2 },
  angle3: { name: ['Angle, 3 points', 'Winkel 3 Punkte'], hint: [['Click a point on the first leg', 'Punkt auf dem ersten Schenkel anklicken'], ['Now click the vertex', 'Jetzt den Scheitelpunkt anklicken'], ['Now click a point on the second leg', 'Jetzt einen Punkt auf dem zweiten Schenkel anklicken']], filters: ['point'], key: 'Q', picks: 3 },
  circle3: { name: ['Circle, 3 points', 'Kreis 3 Punkte'], hint: [['Click the first point on the circle', 'Ersten Punkt auf dem Kreis anklicken'], ['Now click the second point', 'Jetzt den zweiten Punkt anklicken'], ['Now click the third point', 'Jetzt den dritten Punkt anklicken']], filters: ['point'], key: 'K', picks: 3 },
  wall: { name: ['Wall', 'Wandstärke'], hint: [['Click the first side of the wall', 'Erste Seite der Wand anklicken'], ['Now click the opposite side', 'Jetzt die gegenüberliegende Seite anklicken']], filters: ['face'], key: 'T', picks: 2 },
  point: { name: ['Coordinate', 'Koordinate'], hint: [['Click a point', 'Punkt anklicken']], filters: ['point'], key: 'P', picks: 1 },
  sum: { name: ['Sum', 'Summe'], hint: [['Click edges or faces one after another, then press Enter', 'Kanten oder Flächen nacheinander anklicken, dann Enter drücken']], filters: ['edge', 'face'], key: 'U', picks: Infinity },
  tag: { name: ['Mark', 'Markieren'], hint: [['Click places to mark them', 'Stellen anklicken, um sie zu markieren']], filters: ['auto', 'face', 'edge', 'point'], key: 'G', picks: 1 },
  paint: { name: ['Colour', 'Farbe'], hint: [['Click to colour', 'Zum Einfärben anklicken']], filters: ['face'], key: 'L', picks: 1 },
  decal: { name: ['Logo / text', 'Logo / Text'], hint: [['Click a place on the part', 'Stelle am Bauteil anklicken']], filters: ['face'], key: 'X', picks: 1 },
  move: { name: ['Move', 'Verschieben'], hint: [['Take hold of a part and drag it', 'Teil anfassen und ziehen']], filters: ['face'], key: 'Y', picks: Infinity },
  center: { name: ['Centre finder', 'Mittelpunktfinder'], hint: [['Click a part to find its centre', 'Bauteil anklicken, um seinen Mittelpunkt zu finden']], filters: ['auto'], key: 'Z', picks: 1 },
  // Its steps depend on the method, see `frame.ts`.
  frame: { name: ['Coordinate system', 'Koordinatensystem'], hint: [''], filters: ['auto', 'face', 'edge', 'point'], key: 'J', picks: Infinity },
  note: { name: ['Note', 'Notiz'], hint: [['Click the place where the note belongs', 'Stelle anklicken, an der die Notiz stehen soll']], filters: ['auto', 'face', 'edge', 'point'], key: 'N', picks: 1 },
};

const PI = Math.PI;
let counter = 0;

function create(tool: Tool, title: Text, m: Partial<Measurement> & Pick2): Measurement {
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

/** What a click will show that completes a measurement; for a few tools it would take too long or say nothing. */
export const preview = async (tool: Tool, picks: Pick[], f: Frame, how: How): Promise<Measurement | null> =>
  (['element', 'distance', 'build', 'angle', 'angle3', 'circle3', 'point', 'wall'].includes(tool) && picks.length === clicks(tool, how) ? measure(tool, picks, f, { how }) : null);
/** How many clicks a measurement takes */
export const clicks = (tool: Tool, how: How) => (tool === 'build' ? buildSteps(how).length : tool === 'select' ? Infinity : TOOLS[tool].picks);

/** One end of a dimension being built, or nothing as long as clicks are missing */
export async function endOf(how: How, slot: 0 | 1, picks: Pick[]): Promise<Ref | null> {
  const mine = share(how, slot, picks), steps = buildSteps(how).filter((x) => x.slot === slot).length;
  return mine.length < steps ? null : refOf(how[slot], await Promise.all(mine.slice(0, steps).map(entity)), mine);
}
async function built(picks: Pick[], f: Frame, how: How): Promise<Measurement> {
  const [a, b] = (await Promise.all([endOf(how, 0, picks), endOf(how, 1, picks)])) as [Ref, Ref], s = spanOf(a, b), exact = (await Promise.all(picks.map(entity))).every((e) => e.exact);
  const variants = [along(['Distance', 'Abstand'], s, [...a.guides, ...b.guides, ...s.guides])];
  return withVariant(create('build', blend(a.name, ' – ', b.name), {
    exact, main: { prefix: '', value: 0, quantity: 'length' }, rows: [], variants: [...variants, ...inAxes(s, f)], anchor: [0, 0, 0], picks, how,
  }), 0);
}

/** `f` is the coordinate system the coordinates are for, `nodes` the parts the centre finder takes together. */
export async function measure(tool: Tool, picks: Pick[], f: Frame, { nodes, how }: { nodes?: NodeRef[]; how?: How } = {}): Promise<Measurement> {
  switch (tool) {
    case 'element': return element(picks[0], await entity(picks[0]), f);
    case 'point': return coordinate(picks[0], await entity(picks[0]), f);
    case 'distance': return distance(picks, f);
    case 'build': return built(picks, f, how ?? ['center', 'face']);
    case 'angle': return angle(picks);
    case 'angle3': case 'circle3': return threePoints(tool, picks, f);
    case 'wall': return wall(picks);
    case 'center': return center(picks[0], nodes ?? [{ doc: picks[0].doc, node: picks[0].node }], f);
    default: throw new Error('No measuring tool');
  }
}

const xyz = (p: Vec3, f: Frame, label: (axis: string) => Text = (a) => a): Row[] => inside(p, f).map((value, i) => ({ label: label('XYZ'[i]), value, quantity: 'length' }));
const centre = (a: string): Text => [`Centre ${a}`, `Mittelpunkt ${a}`];

function coordinate(p: Pick, e: Entity, f: Frame): Measurement {
  const at = heart(e);
  return create('point', ['Coordinate', 'Koordinate'], {
    exact: e.exact, main: { prefix: '', value: 0, quantity: 'length' }, text: 'xyz', anchor: at, picks: [p], points: [at],
    rows: xyz(at, f),
  });
}

function element(p: Pick, e: Entity, f: Frame): Measurement {
  if (e.geometry === 'vertex' || e.geometry === 'point') return coordinate(p, e, f);
  const rows: Row[] = [];
  const row = (label: Text, value: number | null, quantity: Quantity) => { if (value !== null) rows.push({ label, value, quantity }); };
  let main: Measurement['main'];
  let points: Vec3[] = [], circle: Measurement['round'];
  const round = e.radius !== null && ['cylinder', 'circle', 'sphere'].includes(e.geometry);
  if (round) {
    main = { prefix: '', value: e.radius! * 2, quantity: 'length', radius: e.radius! };
    row(['Diameter', 'Durchmesser'], e.radius! * 2, 'length');
    row(['Radius', 'Radius'], e.radius, 'length');
  } else if (e.length !== null) main = { prefix: 'L ', value: e.length, quantity: 'length' };
  else main = { prefix: 'A ', value: e.area ?? 0, quantity: 'area' };
  if (e.geometry === 'cone') {
    row(['Cone angle', 'Kegelwinkel'], e.angle === null ? null : e.angle * 2, 'angle');
    row(['Diameter 1', 'Durchmesser 1'], e.radius! * 2, 'length');
    row(['Diameter 2', 'Durchmesser 2'], e.radius2! * 2, 'length');
  }
  if (e.geometry === 'torus') { row(['Major radius', 'Großer Radius'], e.radius, 'length'); row(['Minor radius', 'Kleiner Radius'], e.radius2, 'length'); }
  if (e.geometry === 'ellipse') { row(['Major semi-axis', 'Große Halbachse'], e.radius, 'length'); row(['Minor semi-axis', 'Kleine Halbachse'], e.radius2, 'length'); }
  row(e.geometry === 'cylinder' && e.is_hole ? ['Depth', 'Tiefe'] : ['Height', 'Höhe'], e.axial_length, 'length');
  if (round && !isFull(e)) row(['Opening angle', 'Öffnungswinkel'], e.angle, 'angle');
  row(e.geometry === 'circle' && !isFull(e) ? ['Arc length', 'Bogenlänge'] : ['Length', 'Länge'], e.length, 'length');
  row(['Area', 'Fläche'], e.area, 'area');
  row(['Perimeter of the face', 'Umfang der Fläche'], e.perimeter, 'length');
  if (round) {
    const c = heart(e);
    rows.push(...xyz(c, f, centre));
    // Level with the click, at right angles to the axis
    const t = sub(p.point, c), d = e.geometry === 'sphere' ? null : e.direction;
    const center = d ? add(c, d, dot(t, d)) : c;
    circle = { center, rim: add(center, unit(sub(p.point, center)), e.radius!), label: 'rim', axis: d && unit(d) };
  } else if (e.start && e.end) points = [e.start, e.end];
  return create('element', describe(e), { exact: e.exact, main, rows, points, round: circle, anchor: p.point, picks: [p],
    sub: e.geometry === 'cylinder' && e.axial_length !== null ? { label: e.is_hole ? ['Depth', 'Tiefe'] : ['Height', 'Höhe'], value: e.axial_length, quantity: 'length' } : undefined });
}

async function distance(picks: Pick[], f: Frame): Promise<Measurement> {
  const r = await api.pair(picks[0], picks[1]);
  const variants: Variant[] = [];
  const put = (name: Text, span: Span | null, guides?: Vec3[][]) => { if (span) variants.push(along(name, span, guides)); };
  const edges = r.a.geometry === 'line' && r.b.geometry === 'line' && r.relation.angle! < 1e-4;
  if (edges) {
    // Where the user clicked, unless the edges do not lie side by side there
    const d = r.b.direction!, a = picks[0].point, b = add(r.b.point, d, dot(sub(a, r.b.point), d)), span = { value: r.relation.axis_distance!.value, a, b };
    if (r.minimum && r.minimum.value > span.value * (1 + 1e-6) + 1e-9) put(['Shortest distance', 'Kürzester Abstand'], r.minimum);
    put(variants.length ? ['Perpendicular distance', 'Senkrechter Abstand'] : ['Distance', 'Abstand'], span, [[b, picks[1].point]]);
  } else put(['Shortest distance', 'Kürzester Abstand'], r.minimum);
  // Where the user clicked, not somewhere on the face
  const n = r.relation.normal_distance, flat = r.a.geometry === 'plane' ? 0 : 1, other = [r.b, r.a][flat];
  if (n && r.relation.parallel && ['plane', 'line'].includes(other.geometry)) {
    const [from, to] = other.geometry === 'plane' ? [0, 1] : [1 - flat, flat];
    const a = picks[from].point, b = foot(a, [r.a, r.b][to]);
    put(['Perpendicular distance', 'Senkrechter Abstand'], { value: n.value, a, b }, [[b, picks[to].point]]);
  } else put(['Perpendicular distance', 'Senkrechter Abstand'], n);
  if (!edges) put(['Distance between axes', 'Achsabstand'], r.relation.axis_distance);
  put(['Distance between centres', 'Mittelpunktabstand'], r.relation.center_distance);
  if (!variants.length) throw new Error(tr('No distance can be determined between these elements.', 'Zwischen diesen Elementen lässt sich kein Abstand bestimmen.'));
  const round = (e: Entity) => ['cylinder', 'circle', 'cone', 'torus'].includes(e.geometry);
  // The reading an engineer usually wants for this pair of elements
  const wanted: Text = round(r.a) && round(r.b) && r.relation.parallel ? ['Distance between axes', 'Achsabstand']
    : round(r.a) && round(r.b) && r.relation.center_distance ? ['Distance between centres', 'Mittelpunktabstand']
    : r.a.geometry === 'plane' && r.b.geometry === 'plane' && r.relation.parallel ? ['Perpendicular distance', 'Senkrechter Abstand'] : ['Shortest distance', 'Kürzester Abstand'];
  const variant = Math.max(0, variants.findIndex((v) => alike(v.name, wanted)));
  const [a, b] = variants[variant].lines[0];
  variants.push(...inAxes({ a, b }, f));
  const rows: Row[] = [];
  if (r.relation.angle !== null) rows.push({ label: ['Angle', 'Winkel'], value: r.relation.angle, quantity: 'angle' });
  return withVariant(create('distance', blend(describe(r.a), ' – ', describe(r.b)), {
    exact: r.exact, main: { prefix: '', value: 0, quantity: 'length' }, rows, variants, anchor: [0, 0, 0], picks,
  }), variant);
}

/** The same way along one coordinate axis only, if it is not along one anyway */
function inAxes({ a, b }: { a: Vec3; b: Vec3 }, f: Frame): Variant[] {
  const parts = partsOf(sub(b, a), f), size = len(parts), counts = (v: number) => Math.abs(v) > 1e-6 * size;
  if (parts.filter(counts).length < 2) return [];
  return parts.flatMap((v, i) => (counts(v) ? [{ ...along([`Only in ${'XYZ'[i]}`, `Nur in ${'XYZ'[i]}`], { value: Math.abs(v), a, b: add(a, f.axes[i], v) }, [[add(a, f.axes[i], v), b]]), axis: true }] : []));
}

const along = (name: Text, { value, a, b }: Span, guides?: Vec3[][]): Variant => ({ name, value, lines: [[a, b]], guides, anchor: mid(a, b) });
/** Foot of the perpendicular from `p` onto a plane */
const foot = (p: Vec3, plane: Entity): Vec3 => add(p, plane.direction!, -dot(sub(p, plane.point), plane.direction!));

export function withVariant(m: Measurement, variant: number): Measurement {
  const { value, lines, guides, arc, anchor, points = [], rows = m.rows } = m.variants[variant];
  return { ...m, variant, main: { ...m.main, value }, lines, guides, arc, anchor, points, rows };
}

/** The same measurement after its parts, and with them its picks, have moved, or in another coordinate system. */
export async function repeat(m: Measurement, f: Frame): Promise<Measurement> {
  if (m.tool === 'sum') return { ...m, anchor: m.picks[m.picks.length - 1].point };
  const next = await measure(m.tool, m.picks, f, m), old = m.variants[m.variant]?.name, i = old === undefined ? -1 : next.variants.findIndex((v) => alike(v.name, old));
  return i >= 0 && i !== next.variant ? withVariant(next, i) : next;
}

/** ΔX/ΔY/ΔZ of the active distance reading. */
export function deltas(m: Measurement, f: Frame): Row[] {
  if ((m.tool !== 'distance' && m.tool !== 'build') || m.variants.some((v) => v.axis)) return [];
  const [a, b] = m.variants[m.variant].lines[0];
  return partsOf(sub(b, a), f).map((v, i) => ({ label: `Δ${'XYZ'[i]}`, value: Math.abs(v), quantity: 'length' }));
}

const FLAT = PI / 360; // below half a degree the legs meet too far away to be drawn

async function angle(picks: Pick[]): Promise<Measurement> {
  const r = await api.pair(picks[0], picks[1]);
  const a = r.relation.angle;
  if (a === null) throw new Error(tr('For an angle please choose flat faces, straight edges, holes or circles.', 'Für einen Winkel bitte ebene Flächen, gerade Kanten, Bohrungen oder Kreise wählen.'));
  const m = create('angle', blend(describe(r.a), ' – ', describe(r.b)), {
    exact: r.a.exact && r.b.exact, main: { prefix: '∠ ', value: a, quantity: 'angle' }, picks, anchor: mid(picks[0].point, picks[1].point),
  });
  const [p, q] = [picks[0].point, picks[1].point];
  if (a < FLAT) return { ...m, guides: [[p, q]], rows: [{ label: ['Angle', 'Winkel'], value: a, quantity: 'angle' }] };
  const { apex, legs: [u, w], reach, guides } = corner(r.a, r.b, p, q);
  // Between the clicked sides first, then with the second side extended beyond the apex
  const between = dot(u, w) < 0 ? PI - a : a;
  return withVariant({ ...m, variants: [opened(['Angle', 'Winkel'], between, apex, u, w, reach, guides), opened(['Supplementary angle', 'Ergänzungswinkel'], PI - between, apex, u, add([0, 0, 0], w, -1), reach, guides)] }, 0);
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

function opened(name: Text, value: number, apex: Vec3, u: Vec3, w: Vec3, [ra, rb]: [number, number], more: Vec3[][]): Variant {
  const small = Math.min(ra, rb), large = Math.max(ra, rb);
  const radius = small > large * 0.02 ? Math.min(Math.sqrt(small * large), 3 * small) : large * 0.3 || 1;
  const arc: Arc = { center: apex, u, v: unit(add(w, u, -dot(u, w))), radius, angle: value };
  return { name, value, lines: [], arc, anchor: onArc(arc, value / 2), guides: [[apex, add(apex, u, radius * 1.2)], [apex, add(apex, w, radius * 1.2)], ...more] };
}

async function threePoints(tool: 'angle3' | 'circle3', picks: Pick[], f: Frame): Promise<Measurement> {
  const r = await api.points(picks);
  const [a, b, c] = r.points;
  if (tool === 'angle3') {
    if (r.angle === null) throw new Error(tr('The points must be different.', 'Die Punkte müssen verschieden sein.'));
    const u = unit(sub(a, b)), w = sub(c, b);
    const arc: Arc = { center: b, u, v: unit(add(w, u, -dot(u, w))), radius: Math.min(len(sub(a, b)), len(w)) * 0.5, angle: r.angle };
    return create('angle3', ['Angle through three points', 'Winkel über drei Punkte'], {
      exact: r.exact, main: { prefix: '∠ ', value: r.angle, quantity: 'angle' }, picks,
      rows: [{ label: ['Angle', 'Winkel'], value: r.angle, quantity: 'angle' }, { label: ['Outer angle', 'Außenwinkel'], value: 2 * PI - r.angle, quantity: 'angle' }],
      lines: [], guides: [[a, b, c]], arc: r.angle > FLAT ? arc : undefined, points: [a, b, c], anchor: onArc(arc, r.angle / 2),
    });
  }
  if (!r.circle) throw new Error(tr('The three points lie on a straight line.', 'Die drei Punkte liegen auf einer Geraden.'));
  const { center, radius } = r.circle;
  const u = unit(sub(a, center)), v = cross(r.circle.axis, u);
  const ring = Array.from({ length: 73 }, (_, i) => { const t = (i / 72) * 2 * PI; return add(add(center, u, radius * Math.cos(t)), v, radius * Math.sin(t)); });
  return create('circle3', ['Circle through three points', 'Kreis über drei Punkte'], {
    exact: r.exact, main: { prefix: '', value: radius * 2, quantity: 'length', radius }, picks,
    rows: [
      { label: ['Diameter', 'Durchmesser'], value: radius * 2, quantity: 'length' }, { label: ['Radius', 'Radius'], value: radius, quantity: 'length' },
      { label: ['Circumference', 'Umfang'], value: 2 * PI * radius, quantity: 'length' },
      ...xyz(center, f, centre),
    ],
    lines: [ring], points: [a, b, c], anchor: center, round: { center, rim: a, label: 'middle', axis: unit(r.circle.axis) },
  });
}

/** Thickness between two clicked sides of a wall. */
async function wall(picks: Pick[]): Promise<Measurement> {
  const [p, q] = picks;
  if (p.kind === 'face' && q.kind === 'face' && p.doc === q.doc && p.node === q.node && p.index === q.index) throw new Error(tr('That is the same face twice. Please click both sides of the wall.', 'Das ist zweimal dieselbe Fläche. Bitte die beiden Seiten der Wand anklicken.'));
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
  if (!s || s.value < 1e-6) throw new Error(tr('These faces touch each other. Please click two opposite sides of the wall.', 'Diese Flächen berühren sich. Bitte zwei gegenüberliegende Seiten der Wand anklicken.'));
  return create('wall', ['Wall thickness', 'Wandstärke'], {
    exact: r.exact, main: { prefix: ['Wall ', 'Wand '], value: s.value, quantity: 'length' }, rows: [{ label: ['Wall thickness', 'Wandstärke'], value: s.value, quantity: 'length' }], picks,
    lines: [[s.a, s.b]], guides, anchor: mid(s.a, s.b),
  });
}

/** Centre of parts: of their overall size, of their mass, and of the hole or face that was clicked. */
async function center(p: Pick, nodes: NodeRef[], f: Frame): Promise<Measurement> {
  const [q, e] = await Promise.all([api.properties(nodes, f === FILE ? undefined : f), entity(p)]), { min, max, size } = q.box, middle = centreOf(q, f);
  const at = (x: number, y: number, z: number) => add(add(add(middle, f.axes[0], (x * size[0]) / 2), f.axes[1], (y * size[1]) / 2), f.axes[2], (z * size[2]) / 2);
  // Outline of the overall size, and through its middle a line along each axis
  const box: Vec3[][] = [[at(-1, 0, 0), at(1, 0, 0)], [at(0, -1, 0), at(0, 1, 0)], [at(0, 0, -1), at(0, 0, 1)]];
  for (const a of [-1, 1]) for (const b of [-1, 1]) box.push([at(-1, a, b), at(1, a, b)], [at(a, -1, b), at(a, 1, b)], [at(a, b, -1), at(a, b, 1)]);
  const sizes = size.map((value, i): Row => ({ label: [`Size ${'XYZ'[i]}`, `Größe ${'XYZ'[i]}`], value, quantity: 'length' }));
  const from = (to: Vec3, name: Text): Row[] => (len(sub(to, middle)) > 1e-6 * len(sub(max, min)) ? [{ label: name, value: len(sub(to, middle)), quantity: 'length' }] : []), away: Text = ['From the middle of the size', 'Zur Mitte der Außenmaße'];
  const put = (name: Text, c: Vec3, rows: Row[], guides?: Vec3[][]): Variant => ({ name, value: 0, lines: [], guides, anchor: c, points: [c], rows: [...xyz(c, f), ...rows] });
  const variants = [put(['Middle of the overall size', 'Mitte der Außenmaße'], middle, sizes, box), put(['Centre of mass', 'Schwerpunkt'], q.centroid, from(q.centroid, away), len(sub(q.centroid, middle)) > 0 ? [[middle, q.centroid]] : undefined)];
  if (['cylinder', 'circle', 'sphere', 'cone', 'torus', 'ellipse'].includes(e.geometry)) variants.push(put(blend(describe(e), [': centre', ': Mitte']), heart(e), from(heart(e), away)));
  else if (e.geometry === 'plane') variants.push(put(['Clicked face: centre', 'Angeklickte Fläche: Mitte'], e.centroid, from(e.centroid, away)));
  return withVariant(create('center', nodes.length > 1 ? [`Centre of ${nodes.length} parts`, `Mittelpunkt von ${nodes.length} Bauteilen`] : ['Centre of the part', 'Mittelpunkt des Bauteils'], {
    exact: q.exact && q.box.exact, main: { prefix: '', value: 0, quantity: 'length' }, text: 'xyz', variants, nodes, anchor: middle, picks: [p],
  }), 0);
}

/** Adds up picked edges (contour length) or faces (total area). */
export function sum(items: { pick: Pick; entity: Entity }[]): Measurement {
  const faces = items[0].pick.kind === 'face';
  const quantity = faces ? 'area' : 'length';
  const total = items.reduce((a, i) => a + ((faces ? i.entity.area : i.entity.length) ?? 0), 0);
  return create('sum', faces ? [`Total area of ${items.length}`, `Gesamtfläche aus ${items.length}`] : [`Contour of ${items.length} edges`, `Kontur aus ${items.length} Kanten`], {
    exact: items.every((i) => i.entity.exact), main: { prefix: 'Σ ', value: total, quantity }, picks: items.map((i) => i.pick),
    rows: [{ label: faces ? ['Area', 'Fläche'] : ['Length', 'Länge'], value: total, quantity }, { label: ['Elements', 'Elemente'], value: items.length, quantity: 'count' }],
    anchor: items[items.length - 1].pick.point,
  });
}
