// Types shared by the user interface and its backends.

import type { ReactNode } from 'react';

import type { CutMesh } from './viewer/lasso';
import type { Frame } from './frame';
import { tr, type Text } from './i18n';

export type Vec3 = [number, number, number];
/** Where the user has put a part, seen from its place in the file: shift, or turn about the origin (quaternion) and then shift */
export type Move = readonly number[];
export type PickKind = 'face' | 'edge' | 'vertex' | 'point';

export interface NodeRef { doc: string; node: number }
export interface Pick extends NodeRef { kind: PickKind; index: number; point: Vec3; normal?: Vec3; on?: { kind: 'face' | 'edge'; index: number } }

export type Geometry =
  | 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform'
  | 'line' | 'circle' | 'ellipse' | 'curve' | 'vertex' | 'point';

export interface Entity {
  geometry: Geometry; exact: boolean; is_hole: boolean;
  area: number | null; length: number | null; perimeter: number | null;
  radius: number | null; radius2: number | null; angle: number | null; axial_length: number | null;
  point: Vec3; direction: Vec3 | null; centroid: Vec3; start: Vec3 | null; end: Vec3 | null;
}
export interface Span { value: number; a: Vec3; b: Vec3 }
export interface PairResult {
  a: Entity; b: Entity; exact: boolean; minimum: Span | null;
  relation: {
    angle: number | null; parallel: boolean; perpendicular: boolean;
    normal_distance: Span | null; axis_distance: Span | null; center_distance: Span | null;
  };
}
export interface PointsResult { points: Vec3[]; angle: number | null; exact: boolean; circle: { center: Vec3; radius: number; axis: Vec3 } | null }
export interface Properties {
  parts: number; volume: number | null; area: number; centroid: Vec3; closed: boolean; exact: boolean;
  box: { min: Vec3; max: Vec3; size: Vec3; exact: boolean };
  minimalBox: { center: Vec3; axes: [Vec3, Vec3, Vec3]; size: Vec3; volume: number } | null;
}
export interface SceneNode { parent: number | null; name: string; part: number | null; transform: number[]; color: [number, number, number, number] | null }
export interface Scene {
  name: string; format: string; exact: boolean; nodes: SceneNode[]; warnings: string[];
  parts: { faces: number; edges: number; triangles: number; min: Vec3; max: Vec3 }[];
}
export interface Job { id: string; name: string; stage: string; progress: number; document: string | null; error: string | null }
export interface Info { version: string; formats: { name: string; extensions: string[]; exact: boolean; /** Needs the CAD kernel */ kernel?: boolean }[]; companions: string[] }

/** What to save, see `export/mod.rs`. */
export interface ExportOptions { format: string; nodes: number[]; paint: Record<number, string>; faces: Record<number, Record<number, string>>; cuts?: Record<number, CutMesh>; date: string }

export class ApiError extends Error {}

/** Where files are read and measured; one implementation per edition in `backend/`. */
export interface Backend {
  info(): Promise<Info>;
  import(files: File[]): Promise<{ jobs: Job[]; skipped: string[] }>;
  job(id: string): Promise<Job>;
  cancel(id: string): Promise<void>;
  scene(doc: string): Promise<Scene>;
  mesh(doc: string): Promise<Container>;
  close(doc: string): void;
  /** Writes a document in another format; `cancel` stops it under the given name. Missing where it is not supported. */
  export?(id: string, doc: string, options: ExportOptions): Promise<Uint8Array>;
  /** The file as it was opened, for saving it together with the work on it. */
  source?(doc: string): Promise<{ name: string; blob: Blob }>;
  /** Puts parts, by node, away from where the file has them; replaces what was set before. */
  place?(doc: string, moves: Record<number, Move>): void;
  entity(p: Pick): Promise<Entity>;
  pair(a: Pick, b: Pick): Promise<PairResult>;
  points(p: Pick[]): Promise<PointsResult>;
  /** With a coordinate system, the box follows its axes and is counted from its origin. */
  properties(nodes: NodeRef[], frame?: Frame): Promise<Properties>;
  section(normal: Vec3, offset: number, nodes: NodeRef[]): Promise<Container>;
}

/** What else differs between the editions. */
export interface Host {
  accepts: Text;
  privacy: Text;
  systemTheme: Text;
  /** Further toolbar entries */
  extras: ReactNode;
  start(on: { follow(job: string): void; offline(is: boolean): void; canSave(is: boolean): void }): () => void;
  /** Call from a click. */
  save(blob: Blob, name: string): Promise<void>;
}

type Typed = Float32Array | Float64Array | Uint32Array | Int16Array | Uint8Array;
const ARRAYS = { f32: Float32Array, f64: Float64Array, u32: Uint32Array, i16: Int16Array, u8: Uint8Array };

export interface Container { meta: any; get<T extends Typed>(name: string): T }

/** Counterpart of `container.rs`: typed views without copying. */
export function parseContainer(buffer: ArrayBuffer): Container {
  const head = new DataView(buffer);
  if (head.getUint32(0, false) !== 0x57424331) throw new ApiError(tr('Unexpected answer from the server', 'Unerwartete Antwort des Servers'));
  const length = head.getUint32(4, true);
  const { meta, blobs } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length)));
  const base = 8 + length;
  return {
    meta,
    get<T extends Typed>(name: string) {
      const b = blobs[name] as { type: keyof typeof ARRAYS; offset: number; len: number };
      return new ARRAYS[b.type](buffer, base + b.offset, b.len) as unknown as T;
    },
  };
}
