import type { Entity, Geometry, Vec3 } from './api';

export type Quantity = 'length' | 'area' | 'volume' | 'angle' | 'mass' | 'count';
/** `radius`: show round dimensions as R instead of Ø. */
export interface Units { inch: boolean; decimals: number; radius: boolean }

const SCALE = { length: 1 / 25.4, area: 1 / 25.4 ** 2, volume: 1 / 25.4 ** 3 };
const METRIC = { length: 'mm', area: 'mm²', volume: 'mm³' };
const IMPERIAL = { length: 'in', area: 'in²', volume: 'in³' };

/** Value in display units, without unit symbol. */
export function convert(value: number, q: Quantity, u: Units): number {
  if (q === 'angle') return (value * 180) / Math.PI;
  return u.inch && (q === 'length' || q === 'area' || q === 'volume') ? value * SCALE[q] : value;
}

export function unitOf(q: Quantity, u: Units): string {
  if (q === 'angle') return '°';
  if (q === 'mass') return 'g';
  if (q === 'count') return '';
  return (u.inch ? IMPERIAL : METRIC)[q];
}

export function number(value: number, decimals: number): string {
  // Avoid "-0,00"
  const v = Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value;
  return v.toLocaleString('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Never more than three; an inch is 25.4 mm and gets one digit more. */
export const MAX_DECIMALS = 3;
export const lengthDecimals = (u: Units) => Math.min(MAX_DECIMALS, u.decimals + (u.inch ? 1 : 0));

export function format(value: number, q: Quantity, u: Units): string {
  if (q === 'mass') return value >= 1000 ? `${number(value / 1000, 3)} kg` : `${number(value, 2)} g`;
  if (q === 'count') return number(value, 0);
  const d = q === 'angle' ? u.decimals : lengthDecimals(u);
  return `${number(convert(value, q, u), d)}${q === 'angle' ? '' : ' '}${unitOf(q, u)}`;
}

export const formatPoint = (p: Vec3, u: Units) =>
  p.map((v, i) => `${'XYZ'[i]} ${number(convert(v, 'length', u), lengthDecimals(u))}`).join('   ');

const NAMES: Record<Geometry, string> = {
  plane: 'Ebene Fläche', cylinder: 'Zylinderfläche', cone: 'Kegelfläche', sphere: 'Kugelfläche', torus: 'Torusfläche', freeform: 'Freiformfläche',
  line: 'Gerade Kante', circle: 'Kreiskante', ellipse: 'Ellipsenkante', curve: 'Kurvenkante', vertex: 'Eckpunkt', point: 'Punkt',
};

export function describe(e: Entity): string {
  if (e.geometry === 'cylinder' && e.is_hole) return isFull(e) ? 'Bohrung' : 'Innenrundung';
  if (e.geometry === 'circle' && !isFull(e)) return 'Kreisbogen';
  return NAMES[e.geometry];
}

export const isFull = (e: Entity) => e.angle !== null && e.angle > Math.PI * 2 - 1e-3;
export const deg = (a: number) => (a * 180) / Math.PI;
