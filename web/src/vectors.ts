import type { Entity, Vec3 } from './api';

export const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
export const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
export const len = (a: Vec3) => Math.hypot(...a);
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Centre of a round shape. CAD files put the point of a hole anywhere on its axis, so it is taken half way down. */
export const heart = (e: Entity): Vec3 => {
  const d = e.direction && ['cylinder', 'cone'].includes(e.geometry) ? unit(e.direction) : null;
  return d ? add(e.point, d, dot(sub(e.centroid, e.point), d)) : e.point;
};
