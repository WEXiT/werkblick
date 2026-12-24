import * as THREE from 'three';
import type { Pick, Vec3 } from '../api';
import { surfaceMaterial, setReal } from './materials';
import type { Leaf, Model } from './model';
import { tr, type Text } from '../i18n';

/** A text or picture of the user's on the surface of a part. */
export interface Decal {
  id: string; kind: 'text' | 'image';
  text: string; font: string; bold: boolean; color: string;
  /** Picture as data URL, and its name */
  image: string; name: string;
  /** Makes white transparent */
  cut: boolean;
  engraved: boolean;
  /** mm; 0 until it is placed */
  width: number;
  /** Degrees, clockwise */
  angle: number;
  pick: Pick | null; up: Vec3;
}

export const FONTS: [string, Text][] = [['"Segoe UI", system-ui, sans-serif', 'Modern'], ['Arial, Helvetica, sans-serif', 'Arial'], ['Georgia, "Times New Roman", serif', ['Classic', 'Klassisch']], ['Consolas, "Courier New", monospace', ['Technical', 'Technisch']], ['Impact, "Arial Narrow", sans-serif', ['Strong', 'Kräftig']]];

interface Stamp { texture: THREE.Texture; aspect: number; width: number; height: number }
interface Built { decal: Decal; stamp: Stamp; model: Model; leaf: Leaf; mesh: THREE.Mesh; place: THREE.Matrix4; /** Directions on the part */ axes: THREE.Vector3[] }

const stamps = new Map<string, Stamp | Promise<Stamp>>();
const contents = (d: Decal) => (d.kind === 'text' ? JSON.stringify([d.text, d.font, d.bold, d.color]) : `${d.cut}${d.engraved}${d.image}`);

/** The picture of a decal, once it has been drawn. */
function stamp(d: Decal, ready: () => void): Stamp | null {
  const key = contents(d), known = stamps.get(key);
  if (known) return known instanceof Promise ? null : known;
  if (stamps.size > 60) for (const [k, s] of stamps) { if (!(s instanceof Promise)) { s.texture.dispose(); stamps.delete(k); } if (stamps.size < 30) break; }
  if (d.kind === 'text') {
    const s = finish(write(d));
    stamps.set(key, s);
    return s;
  }
  stamps.set(key, load(d.image).then((image) => {
    const s = finish(picture(image, d));
    stamps.set(key, s);
    ready();
    return s;
  }));
  return null;
}

const load = (url: string) => new Promise<HTMLImageElement>((done, failed) => {
  const i = new Image();
  i.onload = () => done(i);
  i.onerror = () => failed(new Error(tr('The picture cannot be read.', 'Das Bild kann nicht gelesen werden.')));
  i.src = url;
});

function write(d: Decal): HTMLCanvasElement {
  const lines = (d.text.trim() || 'Text').split('\n'), c = document.createElement('canvas'), x = c.getContext('2d')!;
  const font = (size: number) => `${d.bold ? 700 : 400} ${size}px ${d.font}`;
  x.font = font(200);
  const wide = Math.max(...lines.map((l) => x.measureText(l).width), 1), size = Math.min(200, (200 * 1900) / wide);
  c.width = Math.ceil((wide * size) / 200 + size);
  c.height = Math.ceil(size * (1.22 * lines.length + 0.6));
  x.font = font(size);
  x.fillStyle = d.color;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  lines.forEach((l, i) => x.fillText(l, c.width / 2, size * (0.9 + 1.22 * i)));
  return c;
}

function picture(image: HTMLImageElement, d: Decal): HTMLCanvasElement {
  const c = document.createElement('canvas'), k = Math.min(1, 1600 / Math.max(image.width, image.height, 1));
  c.width = Math.max(1, Math.round((image.width || 512) * k));
  c.height = Math.max(1, Math.round((image.height || 512) * k));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(image, 0, 0, c.width, c.height);
  const p = x.getImageData(0, 0, c.width, c.height), a = p.data;
  if (d.cut) for (let i = 0; i < a.length; i += 4) a[i + 3] = Math.min(a[i + 3], Math.max(0, (250 - Math.min(a[i], a[i + 1], a[i + 2])) * 6));
  let solid = true;
  for (let i = 3; i < a.length && solid; i += 4) solid = a[i] > 250;
  // A picture without transparency is engraved where it is dark.
  if (d.engraved && solid) for (let i = 0; i < a.length; i += 4) a[i + 3] = 255 - (0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]);
  x.putImageData(p, 0, 0);
  return c;
}

/** Cuts off empty borders, leaves a small one for soft edges. */
function finish(c: HTMLCanvasElement): Stamp {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let [l, r, t, b] = [c.width, 0, c.height, 0];
  for (let y = 0, i = 3; y < c.height; y++) for (let x = 0; x < c.width; x++, i += 4) if (data[i] > 6) {
    l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
  }
  if (r <= l) [l, r, t, b] = [0, c.width, 0, c.height];
  const out = document.createElement('canvas'), rim = 4;
  out.width = r - l + 2 * rim;
  out.height = b - t + 2 * rim;
  out.getContext('2d')!.drawImage(c, rim - l, rim - t);
  const texture = new THREE.CanvasTexture(out);
  texture.premultiplyAlpha = true;
  texture.anisotropy = 8;
  return { texture, aspect: out.width / out.height, width: out.width, height: out.height };
}

export class Decals {
  private readonly built = new Map<string, Built>();
  private list: Decal[] = [];
  private models: ReadonlyMap<string, Model> = new Map();

  constructor(private readonly changed: () => void) {}

  /** Shows these decals. Pictures may appear a moment later. */
  set(list: Decal[], models: ReadonlyMap<string, Model>) {
    this.list = list;
    this.models = models;
    const keep = new Set<string>();
    list.forEach((d, order) => {
      const model = d.pick && models.get(d.pick.doc), leaf = model && model.byNode.get(d.pick!.node);
      if (!model || !leaf) return;
      const s = stamp(d, () => { this.set(this.list, this.models); this.changed(); });
      const old = this.built.get(d.id);
      if (!s) { if (old && old.leaf === leaf) keep.add(d.id); return; }
      keep.add(d.id);
      if (old?.decal === d && old.leaf === leaf && old.stamp === s) { old.mesh.renderOrder = 1 + order; return; }
      this.drop(d.id);
      const b = this.build(d, s, model, leaf);
      b.mesh.renderOrder = 1 + order;
      this.built.set(d.id, b);
    });
    for (const id of [...this.built.keys()]) if (!keep.has(id)) this.drop(id);
  }

  private drop(id: string) {
    const b = this.built.get(id);
    if (!b) return;
    b.mesh.removeFromParent();
    b.mesh.geometry.dispose();
    (b.mesh.material as THREE.Material).dispose();
    this.built.delete(id);
  }

  private build(d: Decal, stamp: Stamp, model: Model, leaf: Leaf): Built {
    const { part } = leaf, pick = d.pick!, o = new THREE.Vector3(...pick.point), n = new THREE.Vector3(...pick.normal!).normalize();
    const v = new THREE.Vector3(...d.up).projectOnPlane(n).normalize().applyAxisAngle(n, -THREE.MathUtils.degToRad(d.angle)), u = v.clone().cross(n);
    const w = Math.max(d.width, 1e-3), h = w / stamp.aspect;
    const row = (a: THREE.Vector3, k: number, add: number) => [a.x / k, a.y / k, a.z / k, add - a.dot(o) / k] as const;
    const place = new THREE.Matrix4().set(...row(u, w, 0.5), ...row(v, h, 0.5), ...row(n, 1, 0), 0, 0, 0, 1).multiply(leaf.matrix);

    // On flat faces only what lies in their plane, otherwise what follows the curve
    const own = n.clone().transformDirection(leaf.inverse), size = leaf.box.getSize(new THREE.Vector3()).length();
    let flat = pick.kind === 'face';
    for (let i = part.faceStart[pick.index] * 3; flat && i < part.faceStart[pick.index + 1] * 3; i++) {
      const k = part.indices[i] * 4;
      flat = (part.normals[k] * own.x + part.normals[k + 1] * own.y + part.normals[k + 2] * own.z) / 32767 > 0.9995;
    }
    const reach = flat ? size * 2e-4 : Math.max(w, h) * 0.5;

    const m = place.elements, p = part.positions, at = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) at[i + k] = m[k] * p[i] + m[4 + k] * p[i + 1] + m[8 + k] * p[i + 2] + m[12 + k];
    const index: number[] = [], out = (a: number, b: number, c: number, lo: number, hi: number) => (a < lo && b < lo && c < lo) || (a > hi && b > hi && c > hi);
    for (let t = 0; t < part.indices.length; t += 3) {
      const [a, b, c] = [part.indices[t] * 3, part.indices[t + 1] * 3, part.indices[t + 2] * 3];
      if (out(at[a], at[b], at[c], 0, 1) || out(at[a + 1], at[b + 1], at[c + 1], 0, 1) || out(at[a + 2], at[b + 2], at[c + 2], -reach, reach)) continue;
      index.push(a / 3, b / 3, c / 3);
    }
    const g = new THREE.BufferGeometry(), all = part.geometry;
    for (const name of ['position', 'normal', 'faceColor']) g.setAttribute(name, all.getAttribute(name));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
    const material = surfaceMaterial(null, { decal: {
      uPicture: { value: stamp.texture }, uPlace: { value: place }, uFacing: { value: n }, uRight: { value: u }, uUp: { value: v },
      uStamp: { value: new THREE.Vector4(d.engraved ? 1 : 0, reach, 2.5 / stamp.width, 2.5 / stamp.height) },
    } });
    // In front of the surface and of faces with a colour of their own
    material.polygonOffsetFactor = 0;
    material.polygonOffsetUnits = -1;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(leaf.matrix);
    model.group.add(mesh);
    return { decal: d, stamp, model, leaf, mesh, place, axes: [n, u, v].map((a) => a.clone().transformDirection(leaf.inverse)) };
  }

  /** Follows visibility, colours and materials of the parts. */
  refresh(mode: string) {
    for (const { mesh, model, leaf, decal } of this.built.values()) {
      const m = mesh.material as THREE.ShaderMaterial;
      mesh.visible = !leaf.hidden && mode !== 'wire';
      model.faceState(leaf, decal.pick!.index, m.uniforms.uOwn.value);
      setReal(m, mode === 'real');
    }
  }

  /** Stays on parts being moved. */
  follow() {
    for (const { mesh, leaf, axes } of this.built.values()) {
      mesh.matrix.copy(leaf.matrix);
      const u = (mesh.material as THREE.ShaderMaterial).uniforms;
      ['uFacing', 'uRight', 'uUp'].forEach((name, i) => u[name].value.copy(axes[i]).transformDirection(leaf.matrix));
    }
  }

  /** Whether a point on the surface lies on this decal. */
  covers(id: string, p: Pick): boolean {
    const b = this.built.get(id);
    if (!b || p.doc !== b.leaf.doc || p.node !== b.leaf.node) return false;
    const { x, y } = new THREE.Vector3(...p.point).applyMatrix4(b.leaf.inverse).applyMatrix4(b.place);
    return x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05;
  }

  center(id: string): THREE.Vector3 | null {
    const p = this.built.get(id)?.decal.pick;
    return p ? new THREE.Vector3(...p.point) : null;
  }

  /** Width through height; 1 while a picture is loading */
  aspect(d: Decal): number {
    return stamp(d, () => { this.set(this.list, this.models); this.changed(); })?.aspect ?? 1;
  }

  dispose() {
    for (const id of [...this.built.keys()]) this.drop(id);
  }
}
