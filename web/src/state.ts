import { create } from 'zustand';
import { api, host } from '#backend';
import type { Entity, Job, Move, NodeRef, Pick, Properties, Scene, Vec3 } from './api';
import { MAX_DECIMALS } from './format';
import { NO_BRAND, type Brand } from './brand';
import { dressed, dyed, isClear, KEEP, lookNumber, type LightId, type RoomId } from './materials';
import { back, isNone, moved, NONE, same, swung, then, tidy, turnAbout } from './placed';
import { FONTS } from './viewer/decals';
import { build, buildOnPart, feature, FILE, FILTER, METHODS, type Feature, type Frame, type MethodId } from './frame';
import { loadTags, PALETTE, storeTags, translated, type Mark, type Tag } from './tags';
import { buildSteps, share, type How, type Ref, type RefKind } from './build';
import { clicks, endOf, forget, measure, repeat, sum, TOOLS, withVariant, type Measurement, type Tool } from './measure';
import { paintNotes, show, type Steady } from './callouts';
import { makeVideo, type Film, type VideoOptions } from './record';
import { part, stops, swayAt, sways, tourAt, tourLength, tourRate, zooms, type TourOptions } from './tour';
import { keyOf, Model, type DisplayMode, type Leaf } from './viewer/model';
import type { Decal } from './viewer/decals';
import { sift, split, subtract, type Area } from './viewer/lasso';
import type { Hit, PickFilter } from './viewer/picking';
import type { Pose } from './viewer/camera';
import type { Viewer } from './viewer/viewer';
import type { Wall, WallEvent } from './viewer/walls';
import { heart } from './vectors';
import { alike, locale, setLanguage, tr, type Language, type Text } from './i18n';
import { told } from './told';

export interface DocEntry { id: string; scene: Scene }
export interface Settings { language: Language; theme: 'system' | 'light' | 'dark'; inch: boolean; decimals: number; radius: boolean; perspective: boolean; mode: DisplayMode; density: number; system: boolean; white: boolean; photoClear: boolean; photoLabels: boolean; video: VideoOptions; tour: TourOptions; saveAs: string; light: LightId; turn: number; grain: number; /** Room around the part, the side it stands on */ room: RoomId; base: number; brand: Brand; /** The user wants the technical view: nothing changes that by itself. */ technical: boolean; speed: number; sheet: Sheet }
/** Data sheet: what stays the same from part to part */
export interface Sheet { company: string; logo: string; views: boolean; measures: boolean }
export interface Section { on: boolean; base: Vec3; tiltA: number; tiltB: number; offset: number; flipped: boolean; walls: boolean; only: boolean; area: number | null; /** Hatched cut surface, unless switched off */ hatch?: boolean; /** What has been cut away stays visible, clear as glass. */ rest?: boolean }
/** A single click in the model that places the section or turns the view. */
export type Aim = 'section-point' | 'section-face' | 'section-edge' | 'view-face' | 'view-x' | 'view-y';
export const AIMS: Record<Aim, { hint: Text; filter: PickFilter }> = {
  'section-point': { hint: ['Click a hole, a corner or a place to cut through', 'Loch, Ecke oder Stelle anklicken, durch die geschnitten wird'], filter: 'auto' },
  'section-face': { hint: ['Choose the face the section is to be parallel to', 'Fläche wählen, zu der der Schnitt parallel liegt'], filter: 'face' },
  'section-edge': { hint: ['Choose the edge the section is to cut at right angles', 'Kante wählen, die der Schnitt senkrecht durchtrennt'], filter: 'edge' },
  'view-face': { hint: ['Choose the face you want to look straight at', 'Fläche wählen, auf die du gerade schauen willst'], filter: 'face' },
  'view-x': { hint: ['Choose the edge that is to be horizontal', 'Kante wählen, die waagrecht liegen soll'], filter: 'edge' },
  'view-y': { hint: ['Choose the edge that is to be vertical', 'Kante wählen, die senkrecht stehen soll'], filter: 'edge' },
};
/** The user's own text at a point of the model. */
export interface Memo { id: string; pick: Pick; text: string; /** Where it was written from */ side?: Vec3; /** See `Measurement` */ seen?: number[] }
/** What the view showed when it was saved. */
export interface SavedView {
  id: string; name: string; pose: Pose; hidden: ReadonlySet<string>; ghost: ReadonlySet<string>; uncut: ReadonlySet<string>; section: Section; mode: DisplayMode;
}
/** Context menu for a measurement, a mark, a note, a part or the empty view. */
export interface MenuState { x: number; y: number; measurement?: string; mark?: string; memo?: string; hit?: Hit | null }
export interface Toast { id: number; text: string; kind: 'error' | 'info' }

const STORAGE = 'werkblick.settings';
const defaults: Settings = { language: 'en', theme: 'system', inch: false, decimals: 2, radius: false, perspective: false, mode: 'edges', density: 0, system: false, white: false, photoClear: true, photoLabels: true, video: { format: 'wide', quality: 'normal', seconds: 8 }, tour: { measurements: true, marks: true, memos: true, each: 2, show: 'all', camera: 'still', zoom: true, sway: true }, saveAs: 'step', light: 'studio', turn: 0, grain: 1, room: 'none', base: 0, brand: NO_BRAND, technical: false, speed: 24, sheet: { company: '', logo: '', views: true, measures: true } };
function stored(): Settings {
  try {
    const s: Settings = { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') };
    return { ...s, language: s.language === 'de' ? 'de' : 'en', decimals: Math.min(MAX_DECIMALS, Math.max(0, Math.round(Number(s.decimals) || 0))) };
  } catch {
    return defaults;
  }
}

interface State {
  /** The start page is shown although files are open. */
  home: boolean;
  /** Coordinate system for all coordinates: that of the file, unless the user has defined one */
  frame: Frame;
  /** How the next one is defined, and whether its origin is the clicked point itself */
  frameBy: MethodId;
  frameExact: boolean;
  docs: DocEntry[];
  jobs: Job[];
  uploading: number;
  selected: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
  ghost: ReadonlySet<string>;
  /** Parts the section leaves whole */
  uncut: ReadonlySet<string>;
  /** Colours chosen for parts */
  paint: ReadonlyMap<string, string>;
  /** Colours chosen for single faces, by part; they cover the part's own. */
  faces: ReadonlyMap<string, ReadonlyMap<number, string>>;
  /** Areas coloured with the lasso, by part; they never overlap and cover everything else. */
  areas: ReadonlyMap<string, readonly Area[]>;
  /** Corners of the lasso on the screen */
  lasso: [number, number][];
  /** Materials of parts and of single faces, for the realistic view */
  materials: ReadonlyMap<string, string>;
  faceMaterials: ReadonlyMap<string, ReadonlyMap<number, string>>;
  /** What the colour tool applies (null: as in the file) and to what */
  /** `texture` is the structure that goes with the material, see `materials.ts`. */
  brush: { kind: 'color' | 'material'; color: string | null; material: string | null; texture: string; what: 'face' | 'body' | 'area'; /** The lasso also reaches what is hidden. */ through: boolean };
  /** How far parts have been moved from their place in the file */
  moves: ReadonlyMap<string, Move>;
  /** The selection is being dragged, by this much so far. */
  shift: Move | null;
  /** The moving tool takes whole files. */
  whole: boolean;
  /** The moving tool turns parts. */
  turning: boolean;
  /** Measurements being taken again as their parts have moved */
  outdated: ReadonlySet<string>;
  /** Texts and pictures on the surface, and the one being edited */
  decals: Decal[];
  decal: string | null;
  /** The panel for presenting is open. */
  staging: boolean;
  /** The presentation is running. */
  showing: boolean;
  tags: Tag[];
  tag: string; // the one being assigned
  marks: Mark[];
  memos: Memo[];
  editing: string | null; // the note being written
  views: SavedView[];
  aim: Aim | null;
  tool: Tool;
  filter: PickFilter;
  picks: Pick[];
  sumItems: { pick: Pick; entity: Entity }[];
  /** What a dimension is built between, and its first end once that has been clicked */
  how: How;
  built: Ref | null;
  busy: boolean;
  measurements: Measurement[];
  active: string | null;
  section: Section;
  settings: Settings;
  properties: { key: string; data: Properties | null; error: string | null } | null;
  toasts: Toast[];
  offline: boolean;
  canSave: boolean;
  /** Progress of the video being made */
  recording: number | null;
  filming: 'turn' | 'tour';
  menu: MenuState | null;
  canUndo: boolean;
}
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };

const START: Section = { on: false, base: [1, 0, 0], tiltA: 0, tiltB: 0, offset: 0, flipped: false, walls: true, only: false, area: null };
/** The section has been somewhere in this model before. */
let placed = false;
const settings = stored();
setLanguage(settings.language);

export const useStore = create<State>()(() => ({
  home: false, frame: FILE, frameBy: 'plp', frameExact: false,
  docs: [], jobs: [], uploading: 0,
  selected: new Set<string>(), hidden: new Set<string>(), ghost: new Set<string>(), uncut: new Set<string>(), paint: new Map<string, string>(), faces: new Map(), materials: new Map(), faceMaterials: new Map(), brush: { kind: 'color', color: PALETTE[0], material: 'steel', texture: '', what: 'face', through: false }, areas: new Map(), lasso: [],
  moves: new Map(), shift: null, whole: false, turning: false, outdated: new Set<string>(),
  decals: [], decal: null, staging: false, showing: false,
  ...loadTags(), marks: [], memos: [], editing: null, views: [], aim: null,
  tool: 'select', filter: 'auto', picks: [], sumItems: [], how: ['center', 'face'], built: null, busy: false,
  measurements: [], active: null,
  section: START,
  settings, properties: null, toasts: [], offline: false, canSave: false, recording: null, filming: 'turn', menu: null, canUndo: false,
}));

const { getState: get, setState: set } = useStore;

/** What the mouse points at. Apart from the rest, as it changes all the time. */
export const useHover = create<{ hit: Hit | null }>()(() => ({ hit: null }));
useStore.subscribe((s, old) => {
  if (s.tool !== old.tool || s.aim !== old.aim || s.docs !== old.docs || s.section !== old.section) useHover.setState({ hit: null });
});

let viewer: Viewer | null = null;
export const getViewer = () => viewer;
export function attachViewer(v: Viewer | null) {
  viewer = v;
  sync();
  v?.setDecals(get().decals, null);
}

function sync() {
  const s = get();
  if (!viewer) return;
  viewer.pickParts = (s.tool === 'select' || s.tool === 'move' || s.tool === 'center' || (s.tool === 'frame' && nextStep(s).want === 'part')) && !s.aim;
  viewer.pickBodies = s.tool === 'paint' && s.brush.what === 'body' && !s.aim;
  if (s.tool === 'paint' && s.brush.kind === 'material' && clearBrush()) [viewer.pickParts, viewer.pickBodies] = [true, false];
  viewer.tracing = !lassoing(s) ? 0 : s.lasso.length ? 2 : 1;
  viewer.filter = s.aim ? AIMS[s.aim].filter : s.filter;
  viewer.wallsMovable = !s.aim;
  viewer.setSnaps(!s.aim && !s.showing && ['auto', 'point'].includes(s.filter) && ((s.tool === 'build' && s.filter === 'point') || ['distance', 'angle3', 'circle3', 'point'].includes(s.tool) || (s.tool === 'frame' && nextStep(s).want !== 'part')));
  viewer.setPerspective(s.settings.perspective);
  viewer.setSystem(s.settings.system, s.frame);
  if (!s.shift) viewer.place(s.moves);
  viewer.apply({ hidden: s.hidden, ghost: s.ghost, selected: s.selected, uncut: s.uncut, paint: s.paint, faces: s.faces, areas: s.areas, mode: s.settings.mode,
    materials: s.materials, faceMaterials: s.faceMaterials, light: s.settings.light, turn: s.settings.turn, grain: s.settings.grain, room: s.settings.room, base: s.settings.base });
  viewer.setMoving(s.tool === 'move' && !s.aim, s.turning);
}

// -------------------------------------------------------------------- undo

const WORK = ['measurements', 'marks', 'memos', 'paint', 'faces', 'areas', 'materials', 'faceMaterials', 'decals', 'moves', 'frame'] as const;
type Work = Pick2<State, (typeof WORK)[number]>;
const work = (s: State) => Object.fromEntries(WORK.map((k) => [k, s[k]])) as unknown as Work;
const past: Work[] = [];
let changed = 0, restoring = false;
useStore.subscribe((s, old) => {
  if (restoring || WORK.every((k) => s[k] === old[k])) return;
  // Parts of one action, such as the area of a marked face arriving later
  const same = performance.now() - changed < 500 || s.editing !== null && s.editing === old.editing;
  changed = performance.now();
  if (same && past.length) return;
  past.push(work(old));
  if (past.length > 100) past.shift();
  set({ canUndo: true });
});
export function undo() {
  if (get().lasso.length) return trace(get().lasso.slice(0, -1));
  const last = past.pop();
  if (!last) return;
  const moved = last.moves !== get().moves || last.frame !== get().frame;
  restoring = true;
  set((s) => ({ ...last, section: cutAlong(s.section, s.frame, last.frame), ...(moved && { properties: null }), shift: null, outdated: new Set(), active: null, editing: null, picks: [], sumItems: [], canUndo: past.length > 0, decal: last.decals.some((d) => d.id === s.decal) ? s.decal : null }));
  restoring = false;
  changed = 0;
  sync();
  refreshSection();
  // They may have been left in the middle of a move.
  if (moved) void remeasure(get().measurements.map((m) => m.id));
}

// ---------------------------------------------------------------- messages

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text || t.kind !== kind).slice(-3), { id, text, kind }] }));
  setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 4000);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');

// ------------------------------------------------------------------- files

/** Takes over the work from a Werkblick file. */
export function restore(data: Partial<State>, settings: Partial<Settings>) {
  restoring = true;
  if (data.section?.on) placed = true;
  set({ ...data, shift: null, outdated: new Set(), active: null, decal: null, tool: 'select', picks: [], selected: new Set(), properties: null });
  restoring = false;
  past.length = 0;
  set({ canUndo: false });
  setSettings(settings);
  if (data.tags) storeTags(data.tags, get().tag);
  sync();
  refreshSection();
}
export const saveProject = async () => { try { await (await import('./project')).saveProject(); } catch (e) { fail(e); } };

/** Another tool, or none if it is active already. */
export function toggleTool(tool: Tool) {
  if (tool === 'move' && !api.place) return;
  const s = get(), on = s.tool === tool && (tool !== 'paint' || s.brush.kind === 'color');
  if (tool === 'paint') set({ brush: { ...s.brush, kind: 'color' } });
  setTool(on ? 'select' : tool);
}

/** Whether closing would lose something. */
export const unsaved = () => { const s = get(); return s.docs.length > 0 && (s.frame !== FILE || WORK.some((k) => { const w = s[k] as { size?: number; length?: number }; return (w.size ?? w.length ?? 0) > 0; })); };

export async function openFiles(files: File[]) {
  if (files.length) set({ home: false });
  const project = files.find((f) => /\.wkk$/i.test(f.name));
  if (project && api.source) {
    try {
      await (await import('./project')).openProject(project);
    } catch (e) {
      fail(e);
    }
    return;
  }
  if (!files.length) return;
  set((s) => ({ uploading: s.uploading + 1 }));
  try {
    const { jobs, skipped } = await api.import(files);
    if (skipped.length) toast(tr(`Not supported: ${skipped.join(', ')}`, `Nicht unterstützt: ${skipped.join(', ')}`), 'error');
    else if (!jobs.length) toast(tr('No CAD file was found.', 'Es wurde keine CAD-Datei gefunden.'), 'error');
    jobs.forEach((j) => void follow(j));
  } catch (e) {
    fail(e);
  } finally {
    set((s) => ({ uploading: s.uploading - 1 }));
  }
}

export const save = (blob: Blob, name: string) => host.save(blob, name).catch(fail);

let abort: AbortController | null = null;
async function record(filming: 'turn' | 'tour', film: (v: Viewer) => Film) {
  if (!viewer || abort) return;
  abort = new AbortController();
  set({ recording: 0, filming, menu: null });
  try {
    const { blob, name } = await makeVideo(get().settings.video, get().settings.brand, film(viewer), (recording) => set({ recording }), abort.signal);
    await save(blob, name);
    toast(tr(`Video saved (${(blob.size / 1e6).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB).`, `Video gespeichert (${(blob.size / 1e6).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB).`));
  } catch (e) {
    if (!abort.signal.aborted) fail(e);
  } finally {
    abort = null;
    set({ recording: null });
  }
}

/** The part turns once. */
export const recordVideo = () => record('turn', (v) => {
  const { seconds, notes = false, start } = get().settings.video, kept: Steady = new Map();
  return { seconds, name: tr('360-degrees', '360-Grad'), open: (width, height, scale) => {
    const table = v.turntable(width, height, scale, { drawings: notes, whole: start === 'whole' });
    return { end: table.end, frame: (t, ctx) => { table.frame(t / seconds, ctx); if (notes) paintNotes(ctx, scale, v, get(), kept); return true; } };
  } };
});

/** Measurements, marks and notes appear one after another. */
export const recordTour = () => record('tour', (v) => {
  const state = get(), o = state.settings.tour, all = stops(state, o), seconds = tourLength(all.length, o), kept: Steady = new Map();
  return { seconds, rate: tourRate(o), name: tr('Measurements', 'Messvideo'), open: (width, height, pixels) => {
    // Here the values are what matters, so they are written larger.
    const scale = pixels * 1.35;
    let last = '';
    const table = v.tour(width, height, scale, all, { camera: o.camera, zoom: zooms(o) });
    return { end: table.end, frame: (t, ctx) => {
      const { way, shown, end } = tourAt(t, all.length, o), now = part(state, all, shown, o, end), lit = end || !shown ? null : all[shown - 1].id;
      const sway = sways(o) ? swayAt(t, seconds) : undefined, at = o.camera === 'turn' ? Math.max(1e-9, t / seconds) : o.camera === 'follow' || zooms(o) ? way : 0, seen = `${shown} ${end}`, picture = `${seen} ${at} ${sway}`;
      if (last === picture) return false; // the same picture again
      if (!last.startsWith(`${seen} `)) {
        show(v, now, lit);
        v.showPicks(now.measurements.find((m) => m.id === lit)?.picks ?? [], false);
      }
      last = picture;
      table.frame(at, ctx, sway);
      paintNotes(ctx, scale, v, now, kept, lit);
      return true;
    } };
  } };
});
export const stopVideo = () => abort?.abort();

export async function followJob(id: string) {
  try {
    await follow(await api.job(id));
  } catch (e) {
    fail(e);
  }
}

/** Returns the document, or nothing if it failed or was cancelled. */
export async function follow(job: Job): Promise<string | undefined> {
  set((s) => ({ jobs: [...s.jobs, job] }));
  const drop = () => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== job.id) }));
  try {
    while (job.stage !== 'done' && job.stage !== 'failed') {
      await new Promise((r) => setTimeout(r, 150));
      if (!get().jobs.some((j) => j.id === job.id)) return; // cancelled
      job = await api.job(job.id);
      set((s) => ({ jobs: s.jobs.map((j) => (j.id === job.id ? job : j)) }));
    }
    if (job.stage === 'failed') throw new Error(`${job.name}: ${job.error}`);
    await load(job.document!);
    return job.document!;
  } catch (e) {
    fail(e);
  } finally {
    drop();
  }
}

/** Saves the visible parts of a file with the colours on screen. */
export async function saveAs(doc: string, format: string) {
  const entry = get().docs.find((d) => d.id === doc);
  if (!entry || !viewer || !api.export) return;
  const file = `${entry.scene.name.replace(/\.[^.]*$/, '')}.${format}`, prefix = `${doc}:`;
  const exact = ['step', 'igs', 'brep'].includes(format);
  if (exact && [...get().areas.keys()].some((k) => k.startsWith(prefix))) toast(tr('This format only knows colours of whole faces: areas coloured with the lasso are missing in the file. 3MF, OBJ, GLB and .wkk keep them.', 'Dieses Format kennt nur Farben ganzer Flächen: Mit dem Lasso eingefärbte Bereiche fehlen in der Datei. In 3MF, OBJ, GLB und .wkk bleiben sie erhalten.'));
  const own = <T, U>(m: ReadonlyMap<string, T>, f: (v: T) => U) => Object.fromEntries([...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), f(v)]));
  const job: Job = { id: `save${++saves}`, name: file, stage: 'write', progress: 0, document: null, error: null };
  const running = () => get().jobs.some((j) => j.id === job.id);
  set((s) => ({ jobs: [...s.jobs, job] }));
  try {
    const bytes = await api.export(job.id, doc, {
      format, nodes: viewer.visible().filter((n) => n.doc === doc).map((n) => n.node), date: new Date().toISOString(),
      paint: own(get().paint, (c) => c), faces: own(get().faces, (m) => Object.fromEntries(m)),
      cuts: exact ? {} : own(new Map([...get().areas].filter(([k]) => k.startsWith(prefix)).map(([k, a]) => [k, split(viewer!.models.get(doc)!.byNode.get(parse(k).node)!.part, a)])), (c) => c),
    });
    if (!running()) return;
    await save(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), file);
    toast(tr(`“${file}” saved (${(bytes.length / 1e6).toLocaleString(locale(), { maximumSignificantDigits: 2 })} MB).`, `„${file}“ gespeichert (${(bytes.length / 1e6).toLocaleString(locale(), { maximumSignificantDigits: 2 })} MB).`));
  } catch (e) {
    if (running()) fail(e);
  } finally {
    set((s) => ({ jobs: s.jobs.filter((j) => j.id !== job.id) }));
  }
}
let saves = 0;

export function cancelJob(id: string) {
  set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
  api.cancel(id).catch(fail);
}

async function load(id: string) {
  if (get().docs.some((d) => d.id === id)) {
    toast(tr('This file is already open.', 'Diese Datei ist bereits geöffnet.'));
    return;
  }
  const [scene, mesh] = await Promise.all([api.scene(id), api.mesh(id)]);
  if (!viewer || get().docs.some((d) => d.id === id)) return;
  const first = !get().docs.length;
  viewer.add(new Model(id, scene, mesh));
  set((s) => ({ docs: [...s.docs, { id, scene }] }));
  scene.warnings.forEach((w) => toast(`${scene.name}: ${told(w)}`));
  if (first) setTool('select');
  sync();
  viewer.fit(undefined, first ? undefined : viewer.rig.rotation);
  refreshSection();
}

export function closeDoc(id: string) {
  viewer?.remove(id);
  api.close(id);
  const keep = (s: ReadonlySet<string>) => new Set([...s].filter((k) => !k.startsWith(`${id}:`)));
  set((s) => ({
    moves: new Map([...s.moves].filter(([k]) => !k.startsWith(`${id}:`))), shift: null,
    docs: s.docs.filter((d) => d.id !== id), selected: keep(s.selected), hidden: keep(s.hidden), ghost: keep(s.ghost), uncut: keep(s.uncut), memos: s.memos.filter((m) => m.pick.doc !== id), editing: null,
    materials: new Map([...s.materials].filter(([k]) => !k.startsWith(`${id}:`))), faceMaterials: new Map([...s.faceMaterials].filter(([k]) => !k.startsWith(`${id}:`))), decals: s.decals.filter((d) => d.pick?.doc !== id), decal: null,
    areas: new Map([...s.areas].filter(([k]) => !k.startsWith(`${id}:`))), lasso: [],
    paint: new Map([...s.paint].filter(([k]) => !k.startsWith(`${id}:`))), faces: new Map([...s.faces].filter(([k]) => !k.startsWith(`${id}:`))), marks: s.marks.filter((m) => m.pick.doc !== id), aim: null,
    picks: [], sumItems: [], measurements: s.measurements.filter((m) => m.picks.every((p) => p.doc !== id)), properties: null,
  }));
  if (!get().docs.length) {
    set({ views: [], staging: false, decals: [], frame: FILE, home: false });
    if (own) setSettings(own);
    own = null;
    setSection(START);
    placed = false;
  }
  past.length = 0;
  set({ canUndo: false });
  sync();
  refreshSection();
}

// --------------------------------------------------------------- selection

export const parse = (key: string): NodeRef => { const i = key.lastIndexOf(':'); return { doc: key.slice(0, i), node: Number(key.slice(i + 1)) }; };

export function select(keys: string[], mode: 'replace' | 'toggle' | 'add' = 'replace') {
  const next = new Set(mode === 'replace' ? [] : get().selected);
  const off = mode === 'toggle' && keys.every((k) => next.has(k));
  keys.forEach((k) => (off ? next.delete(k) : next.add(k)));
  set({ selected: next, properties: null });
  sync();
}

export function setHidden(keys: Iterable<string>, hide: boolean) {
  const next = new Set(get().hidden);
  for (const k of keys) hide ? next.add(k) : next.delete(k);
  set({ hidden: next });
  sync();
  refreshSection();
}

export function isolate(keys: ReadonlySet<string>) {
  if (!viewer || !keys.size) return;
  set({ hidden: new Set(viewer.leaves().map(keyOf).filter((k) => !keys.has(k))) });
  sync();
  viewer.fit();
  refreshSection();
}

export function showAll() {
  set({ hidden: new Set(), ghost: new Set() });
  sync();
  refreshSection();
}

export function toggleGhost(keys: Iterable<string>) {
  const list = [...keys], next = new Set(get().ghost);
  const off = list.every((k) => next.has(k));
  list.forEach((k) => (off ? next.delete(k) : next.add(k)));
  set({ ghost: next });
  sync();
}

/** Leaves parts whole beside the section, or cuts them again. */
export function toggleUncut(keys: Iterable<string>) {
  const list = [...keys], next = new Set(get().uncut);
  const off = list.every((k) => next.has(k));
  list.forEach((k) => (off ? next.delete(k) : next.add(k)));
  set({ uncut: next });
  sync();
  refreshSection();
}

/** Materials with a colour of their own take on the one chosen now, or get theirs back. */
function dye(keys: Iterable<string>, on: boolean): Pick2<State, 'materials' | 'faceMaterials'> {
  const materials = new Map(get().materials), faceMaterials = new Map(get().faceMaterials);
  for (const k of keys) {
    const m = materials.get(k), single = faceMaterials.get(k);
    if (m) materials.set(k, dyed(m, on));
    if (single) faceMaterials.set(k, new Map([...single].map(([f, x]) => [f, dyed(x, on)])));
  }
  return { materials, faceMaterials };
}

/** Colours parts; without `keys` the selection or else the whole model. `null` restores the file's colours. */
export function colour(color: string | null, keys?: Iterable<string>) {
  if (!viewer) return;
  const { selected } = get(), next = new Map(get().paint), faces = new Map(get().faces), areas = new Map(get().areas), list = [...(keys ?? (selected.size ? selected : viewer.leaves().map(keyOf)))];
  for (const k of list) {
    color ? next.set(k, color) : next.delete(k);
    faces.delete(k); // the last choice counts
    areas.delete(k);
  }
  set({ paint: next, faces, areas, ...dye(list, !!color) });
  sync();
  refreshSection();
}

/** Gives every kind of part a colour of its own. */
export function colourParts() {
  if (!viewer) return;
  const kinds = new Map<unknown, string>(), next = new Map<string, string>();
  for (const l of viewer.leaves()) {
    // Golden angle: neighbouring numbers get clearly different hues.
    if (!kinds.has(l.part)) kinds.set(l.part, hsl((kinds.size * 137.508 + 210) % 360, 0.45, 0.6 - 0.12 * (kinds.size % 3)));
    next.set(keyOf(l), kinds.get(l.part)!);
  }
  set({ paint: next, faces: new Map(), areas: new Map(), ...dye(next.keys(), true) });
  sync();
  refreshSection();
}

export function setBrush(brush: Partial<State['brush']>) {
  set((s) => ({ brush: { ...s.brush, ...brush }, ...(brush.what && { lasso: [] }) }));
  sync();
}
export const colourAll = (color: string | null) => colour(color, viewer?.leaves().map(keyOf) ?? []);

/** Colours the clicked face, or the whole body it belongs to. */
export function paintAt(pick: Pick, { color, what }: Pick2<State['brush'], 'color' | 'what'> = get().brush) {
  const leaf = viewer?.models.get(pick.doc)?.byNode.get(pick.node), key = keyOf(pick);
  if (!leaf) return;
  const whole = what === 'body' && (pick.kind !== 'face' || leaf.part.bodies.count === 1);
  if (whole) return colour(color, [key]);
  if (pick.kind !== 'face') return;
  const all = new Map(get().faces), mine = new Map(all.get(key));
  const material = get().materials.get(key), faceMaterials = new Map(get().faceMaterials), finish = new Map(faceMaterials.get(key));
  const chosen = new Set(what === 'body' ? leaf.part.body(pick.index) : [pick.index]), areas = new Map(get().areas);
  const left = (areas.get(key) ?? []).flatMap((a) => sift(a, (t) => !chosen.has(leaf.part.faceOfTriangle(t))) ?? []);
  left.length ? areas.set(key, left) : areas.delete(key);
  for (const f of chosen) {
    const m = finish.get(f) ?? material;
    if (m) dyed(m, !!color) === material ? finish.delete(f) : finish.set(f, dyed(m, !!color));
    if (color) mine.set(f, color);
    // On a part with a new colour the file's own has to be put on top.
    else if (get().paint.has(key)) mine.set(f, viewer!.models.get(pick.doc)!.fileColor(leaf, f));
    else mine.delete(f);
  }
  mine.size ? all.set(key, mine) : all.delete(key);
  finish.size ? faceMaterials.set(key, finish) : faceMaterials.delete(key);
  set({ faces: all, faceMaterials, areas });
  sync();
}

// ------------------------------------------------------------------- lasso

const lassoing = (s: State) => s.tool === 'paint' && s.brush.kind === 'color' && s.brush.what === 'area' && !s.aim;
export function trace(lasso: State['lasso']) {
  set({ lasso });
  sync();
}
/** Sets a corner; on the first or the last one again it closes the polygon. */
function corner(at: [number, number]) {
  const { lasso } = get(), near = (p: [number, number] | undefined, r: number) => !!p && Math.hypot(p[0] - at[0], p[1] - at[1]) < r;
  if (lasso.length > 2 && (near(lasso[0], 10) || near(lasso.at(-1), 5))) return void closeLasso();
  if (!near(lasso.at(-1), 5)) trace([...lasso, at]);
}

/** Colours what is inside the polygon, or takes the colours away there. */
export async function closeLasso() {
  const { lasso, brush: { color, through }, busy } = get();
  if (lasso.length < 3 || busy || !viewer) return;
  set({ busy: true });
  try {
    const found = await viewer.region(lasso, through), s = get(), areas = new Map(s.areas), fresh = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!found.size) return toast(tr('There is no part in this area.', 'In diesem Bereich liegt kein Bauteil.'));
    for (const [leaf, p] of found) {
      const key = keyOf(leaf), next = subtract(areas.get(key) ?? [], p);
      const add = (color: string, keep: (i: number) => boolean) => {
        const list = p.of.flatMap((_, i) => (keep(i) ? [i] : []));
        next.push({ id: fresh(), color, over: true, of: Uint32Array.from(list, (i) => p.of[i]), at: Float32Array.from(list.flatMap((i) => p.at.slice(i * 6, i * 6 + 6))) });
      };
      if (!s.docs.some((d) => d.id === leaf.doc)) continue;
      if (color) add(color, () => true);
      else {
        // Where a colour has been chosen for more than this area, the file's own is put on top.
        const model = viewer.models.get(leaf.doc)!, own = p.of.map((t) => { const f = leaf.part.faceOfTriangle(t); return s.paint.has(key) || s.faces.get(key)?.has(f) ? model.fileColor(leaf, f) : ''; });
        for (const c of new Set(own)) if (c) add(c, (i) => own[i] === c);
      }
      next.length ? areas.set(key, next) : areas.delete(key);
    }
    set({ areas });
  } catch (e) {
    fail(e);
  } finally {
    set({ busy: false, lasso: [] });
    sync();
  }
}

// ------------------------------------------------------------------ moving

const leavesOf = (keys: Iterable<string>) => [...keys].flatMap((k) => { const { doc, node } = parse(k); return viewer?.models.get(doc)?.byNode.get(node) ?? []; });
/** How far the middle of these parts is from its place in the file */
export function shiftOf(keys: Iterable<string>, moves = get().moves): Vec3 {
  const leaves = leavesOf(keys), home = viewer?.middle(leaves, true)?.toArray();
  return home ? moved(home, moves.get(keyOf(leaves[0])) ?? NONE).map((v, i) => Number((v - home[i]).toFixed(6)) + 0) as Vec3 : [0, 0, 0];
}
/** The tool that moves parts, or the one that turns them */
export function setMover(turning: boolean) {
  set({ turning });
  setTool('move');
}

// The calculations follow, whatever changes the places: the mouse, undo, a file.
useStore.subscribe((s, old) => {
  if (s.moves === old.moves) return;
  forget();
  for (const { id } of s.docs) {
    const own = (m: ReadonlyMap<string, Move>) => Object.fromEntries([...m].filter(([k]) => k.startsWith(`${id}:`)).map(([k, v]) => [parse(k).node, v]));
    const now = own(s.moves);
    if (JSON.stringify(now) !== JSON.stringify(own(old.moves))) api.place?.(id, now);
  }
});

type Attached = { pick: Pick | null; side?: Vec3; up?: Vec3 };
const attached = (p: Pick, by: Move) => ({ point: moved(p.point, by), ...(p.normal && { normal: swung(p.normal, by) }) });
const carry = <T extends Attached>(x: T, by: Move): T => ({ ...x, pick: x.pick && { ...x.pick, ...attached(x.pick, by) }, ...(x.side && { side: swung(x.side, by) }), ...(x.up && { up: swung(x.up, by) }) });

/** Moves parts for good; everything attached to them comes along. */
function moveTo(next: Iterable<readonly [string, Move]>) {
  const { moves: old, marks, memos, decals, measurements, outdated } = get(), moves = new Map(old), by = new Map<string, Move>();
  for (const [k, to] of next) {
    const from = old.get(k) ?? NONE, v = tidy(to);
    if (same(from, v)) continue;
    isNone(v) ? moves.delete(k) : moves.set(k, v);
    by.set(k, then(back(from), v));
  }
  if (!by.size) {
    set({ shift: null });
    return sync();
  }
  const along = <T extends Pick | null>(p: T): T => { const d = p && by.get(keyOf(p)); return d ? { ...p, ...attached(p, d) } : p; };
  const carried = <T extends Attached>(list: T[]) => (list.some((x) => x.pick && by.has(keyOf(x.pick))) ? list.map((x) => { const d = x.pick && by.get(keyOf(x.pick)); return d ? carry(x, d) : x; }) : list);
  const touched = measurements.filter((m) => outdated.has(m.id) || [...m.picks, ...(m.nodes ?? [])].some((p) => by.has(keyOf(p)))).map((m) => m.id), again = new Set(touched);
  set({ shift: null, moves, marks: carried(marks), memos: carried(memos), decals: carried(decals), properties: null,
    ...(touched.length && { outdated: again, measurements: measurements.map((m) => (again.has(m.id) ? { ...m, picks: m.picks.map(along) } : m)) }) });
  sync();
  refreshSection();
  void remeasure(touched);
}

/** Takes measurements again at the present places. They keep their names. */
export async function remeasure(ids: string[]) {
  if (!ids.length) return set({ outdated: new Set() });
  const { moves, measurements, frame } = get(), found = new Map<string, Measurement | null>();
  set({ outdated: new Set(ids) });
  await Promise.all(measurements.filter((m) => ids.includes(m.id)).map(async (m) => found.set(m.id, await repeat(m, frame).catch(() => null))));
  if (get().moves !== moves || get().frame !== frame) return; // the next move or undo takes care of them
  // Belongs to the move: nothing to undo on its own
  restoring = true;
  set((s) => ({ outdated: new Set(), measurements: s.measurements.flatMap((m) => {
    const n = found.get(m.id);
    return n === undefined ? [m] : n ? [{ ...n, id: m.id, coords: m.coords, seen: m.seen, name: m.name ?? (typeof m.title === 'string' && !alike(n.title, m.title) ? m.title : undefined), hidden: m.hidden }] : [];
  }) }));
  restoring = false;
  const lost = [...found.values()].filter((m) => !m).length;
  if (lost) toast(lost === 1 ? tr('One measurement no longer exists at the new place, it was removed.', 'Ein Maß gibt es an der neuen Stelle nicht mehr, es wurde entfernt.') : tr(`${lost} measurements no longer exist at the new place, they were removed.`, `${lost} Maße gibt es an der neuen Stelle nicht mehr, sie wurden entfernt.`));
}

export const moveBy = (keys: Iterable<string>, by: Move) => { const { moves } = get(); moveTo([...keys].map((k) => [k, then(moves.get(k) ?? NONE, by)] as const)); };
/** Turns parts together about their middle; `axis` 0 to 2 for X to Z */
export function turnBy(keys: Iterable<string>, axis: number, degrees: number) {
  const all = [...keys], center = viewer?.middle(leavesOf(all));
  if (center) moveBy(all, turnAbout(center, axis, degrees));
}
export const putBack = (keys: Iterable<string>) => moveTo([...keys].map((k) => [k, NONE] as const));

/** Parts that go together with this one */
const group = (l: NodeRef) => (get().whole ? viewer?.models.get(l.doc)?.leaves.map(keyOf) ?? [] : [keyOf(l)]);
export function setWhole(whole: boolean) {
  const { selected } = get();
  set({ whole });
  if (whole && selected.size) select([...new Set([...selected].flatMap((k) => group(parse(k))))]);
}

/** A part has been taken hold of; if it is selected, all that is selected comes along. */
export function grab(leaf: Leaf | null) {
  openMenu(null);
  if (leaf && !get().selected.has(keyOf(leaf))) select(group(leaf));
  viewer?.setCaps(null);
  set({ shift: NONE, active: null });
}
export function drag(shift: Move) {
  const { moves, selected } = get(), next = new Map(moves);
  for (const k of selected) next.set(k, then(moves.get(k) ?? NONE, shift));
  viewer?.place(next, true);
  set({ shift });
}
export function drop(cancelled: boolean) {
  const { shift, selected } = get();
  if (shift && !cancelled) return moveBy(selected, shift);
  set({ shift: null });
  sync();
  refreshSection();
}

/** The state as it is to be seen while parts are dragged or measured again */
export function live(s: State): State {
  const { shift, selected, outdated } = s;
  if (!shift && !outdated.size) return s;
  const along = <T extends Attached & { pick: Pick }>(list: T[]) => (shift ? list.map((x) => (selected.has(keyOf(x.pick)) ? carry(x, shift) : x)) : list);
  return { ...s, marks: along(s.marks), memos: along(s.memos), measurements: s.measurements.filter((m) => !outdated.has(m.id) && !(shift && [...m.picks, ...(m.nodes ?? [])].some((p) => selected.has(keyOf(p))))) };
}

// --------------------------------------------------------------- materials

/** The tool holds a clear material: only whole parts can have it. */
export const clearBrush = () => isClear(lookNumber(get().brush.material ?? undefined));
/** Gives whole parts what the tool holds, or takes all materials off. */
export function setMaterial(off: boolean, keys: Iterable<string> = viewer?.leaves().map(keyOf) ?? []) {
  const s = get(), materials = new Map(s.materials), faceMaterials = new Map(s.faceMaterials);
  const { material: choice, texture } = s.brush;
  for (const k of keys) {
    const material = off ? null : dressed(materials.get(k), choice, texture);
    material ? materials.set(k, material) : materials.delete(k);
    const single = faceMaterials.get(k);
    // Only a structure: faces with a material of their own keep it.
    if (single && !off && choice === KEEP) faceMaterials.set(k, new Map([...single].map(([f, m]) => [f, dressed(m, KEEP, texture) ?? 'none'])));
    else faceMaterials.delete(k);
  }
  set({ materials, faceMaterials, areas: covered(keys) });
  sync();
  refreshSection();
}

/** A material chosen now has its own colour, also where areas have been coloured before. */
function covered(keys: Iterable<string>): State['areas'] {
  const areas = new Map(get().areas);
  if (get().brush.material !== KEEP) for (const k of keys) if (areas.has(k)) areas.set(k, areas.get(k)!.map((a) => ({ ...a, over: false })));
  return areas;
}

function materialAt(pick: Pick) {
  const { material: choice, texture, what } = get().brush, leaf = viewer?.models.get(pick.doc)?.byNode.get(pick.node), key = keyOf(pick);
  if (!leaf) return;
  // Clear materials only make sense for a whole part.
  if (clearBrush() || choice === KEEP && isClear(lookNumber(get().materials.get(key))) || pick.kind !== 'face' || (what === 'body' && leaf.part.bodies.count === 1)) return setMaterial(false, [key]);
  const all = new Map(get().faceMaterials), mine = new Map(all.get(key));
  for (const f of what === 'body' ? leaf.part.body(pick.index) : [pick.index]) {
    const material = dressed(mine.get(f) ?? get().materials.get(key), choice, texture);
    if (material) mine.set(f, material);
    else if (get().materials.has(key)) mine.set(f, 'none');
    else mine.delete(f);
  }
  mine.size ? all.set(key, mine) : all.delete(key);
  set({ faceMaterials: all, areas: covered([key]) });
  sync();
}

/** Takes up a material to be applied by clicking. */
export function takeMaterial(material: string | null, texture = material !== null && get().tool === 'paint' && get().brush.kind === 'material' ? get().brush.texture : '') {
  set((s) => ({ brush: { ...s.brush, kind: 'material', material, texture, what: s.brush.kind === 'material' && s.brush.what !== 'area' ? s.brush.what : 'body' } }));
  setTool('paint');
}

// ------------------------------------------------------------ texts, logos

function refreshDecals() {
  const s = get();
  // They are built on the parts where these are now.
  if (!s.shift) viewer?.place(s.moves);
  viewer?.setDecals(s.decals, s.tool === 'decal' ? s.decal : null);
}
useStore.subscribe((s, old) => { if (s.decals !== old.decals || s.decal !== old.decal || s.tool !== old.tool || s.docs !== old.docs) refreshDecals(); });

export function addDecal(part: Partial<Decal>) {
  const d: Decal = { id: `d${Date.now().toString(36)}`, kind: 'text', text: 'Text', font: FONTS[0][0], bold: true, color: '#1a1d20', image: '', name: '', cut: false, engraved: false, width: 0, angle: 0, pick: null, up: [0, 0, 1], ...part };
  set((s) => ({ decals: [...s.decals.filter((x) => x.pick), d], decal: d.id }));
  setTool('decal');
}
export const patchDecal = (id: string, patch: Partial<Decal>) => set((s) => ({ decals: s.decals.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
export const removeDecal = (id: string) => { set((s) => ({ decals: s.decals.filter((d) => d.id !== id), decal: s.decal === id ? null : s.decal })); if (get().tool === 'decal') setTool('select'); };
export function editDecal(id: string | null) {
  set({ decal: id });
  setTool(id ? 'decal' : 'select');
}

/** Puts the active decal where the mouse is; in the same plane it stays turned as it was. */
export function placeDecal(pick: Pick) {
  const d = get().decals.find((x) => x.id === get().decal);
  if (!d || pick.kind !== 'face' || !pick.normal) return;
  const same = d.pick?.normal && d.pick.normal.reduce((a, v, i) => a + v * pick.normal![i], 0) > 0.999;
  const place = same ? null : viewer?.placing(pick, d);
  patchDecal(d.id, { pick, ...(place && { up: place.up, width: d.width || place.width }) });
}

/** Reads a picture for a decal or the data sheet, no larger than needed. */
export async function readImage(file: File, limit = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const i = new Image();
    await new Promise((done, failed) => { i.onload = done; i.onerror = () => failed(new Error(tr('The browser cannot read this picture. PNG, JPG, SVG and WebP are suitable.', 'Dieses Bild kann der Browser nicht lesen. Geeignet sind PNG, JPG, SVG und WebP.'))); i.src = url; });
    const [w, h] = [i.naturalWidth || 1000, i.naturalHeight || 1000], k = /svg/.test(file.type) ? limit / Math.max(w, h) : Math.min(1, limit / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ------------------------------------------------------------ presentation

/** A view chosen by hand; only that switches between technical and realistic from then on. */
export const chooseMode = (mode: DisplayMode) => setSettings({ mode, technical: mode !== 'real' });

export function setRoom(patch: { room?: RoomId; base?: number }) {
  const { room, base } = get().settings;
  setSettings(patch);
  if (get().settings.room !== 'none' && (room === 'none' || base !== get().settings.base)) viewer?.settle();
}

/** Takes off everything the presentation panel can add. Colours, measurements and notes stay. */
export function resetStage() {
  const { room, light, turn, grain, white, perspective } = defaults;
  setTool('select');
  set((s) => ({ materials: new Map(), faceMaterials: new Map(), decals: [], decal: null, brush: { ...s.brush, texture: '' } }));
  setSettings({ room, base: 0, light, turn, grain, white, perspective, brand: NO_BRAND, mode: 'edges', technical: false });
  refreshSection();
  toast(tr('Presentation switched off. Undo brings back materials, logos and texts.', 'Präsentation ausgeschaltet. Rückgängig holt Materialien, Logos und Texte zurück.'));
}

export function setStaging(staging: boolean) {
  set({ staging });
  if (staging && !get().settings.technical) setSettings({ mode: 'real' });
  const { tool, brush } = get();
  if (!staging && (tool === 'decal' || (tool === 'paint' && brush.kind === 'material'))) setTool('select');
}

let before: DisplayMode | null = null;
export function startShow() {
  if (!viewer || get().showing) return;
  setTool('select');
  select([]);
  before = get().settings.mode;
  set({ showing: true, menu: null, settings: { ...get().settings, ...(!get().settings.technical && { mode: 'real' as const }) } });
  sync();
  viewer.present({ speed: get().settings.speed });
  // Full screen may be forbidden or never answered; then the window has to do.
  document.documentElement.requestFullscreen?.().catch(() => {});
}
export function endShow() {
  if (!get().showing) return;
  set({ showing: false, settings: { ...get().settings, mode: before ?? get().settings.mode } });
  viewer?.present(null);
  sync();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function hsl(h: number, s: number, l: number): string {
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

// -------------------------------------------------------------------- tags

const fresh = (() => { let n = 0; return (kind: string) => `${kind}${Date.now().toString(36)}${(++n).toString(36)}`; })();
/** Outside of a face, otherwise where the viewer is */
const sideOf = (p: Pick): Vec3 | undefined => (p.kind === 'face' ? p.normal : viewer?.toEye(p.point));

/** Marks a place with a tag, as often as wanted. */
export async function mark(pick: Pick, tag = get().tag) {
  if (!get().tags.some((t) => t.id === tag)) return;
  const m: Mark = { id: fresh('f'), tag, pick, side: sideOf(pick), seen: seen(), area: null, exact: false };
  set((s) => ({ marks: [...s.marks, m] }));
  if (pick.kind !== 'face') return;
  try {
    const e = await api.entity(pick);
    set((s) => ({ marks: s.marks.map((x) => (x.id === m.id ? { ...x, area: e.area, exact: e.exact } : x)) }));
  } catch (e) {
    fail(e);
  }
}
export const unmark = (id: string) => set((s) => ({ marks: s.marks.filter((m) => m.id !== id) }));
export const retag = (id: string, tag: string) => set((s) => ({ marks: s.marks.map((m) => (m.id === id ? { ...m, tag } : m)) }));

function setTags(tags: Tag[], tag = get().tag) {
  set({ tags, tag });
  storeTags(tags, tag);
}
export const chooseTag = (id: string) => setTags(get().tags, id);
export const patchTag = (id: string, patch: Partial<Tag>) => setTags(get().tags.map((t) => (t.id === id ? { ...t, ...patch } : t)));
export function addTag(): string {
  const { tags } = get(), id = `t${Date.now().toString(36)}`;
  let n = tags.length + 1;
  while (tags.some((t) => t.name === `Tag ${n}`)) n++;
  setTags([...tags, { id, name: `Tag ${n}`, color: PALETTE[tags.length % PALETTE.length], hidden: false, text: true }], id);
  return id;
}
export function removeTag(id: string) {
  const tags = get().tags.filter((t) => t.id !== id);
  set((s) => ({ marks: s.marks.filter((m) => m.tag !== id) }));
  setTags(tags, get().tag === id ? tags[0]?.id ?? '' : get().tag);
}

// ------------------------------------------------------------------- notes

export function addMemo(pick: Pick) {
  const m: Memo = { id: fresh('n'), pick, side: sideOf(pick), seen: seen(), text: '' };
  set((s) => ({ memos: [...s.memos, m], editing: m.id }));
}
/** Also for marks, whose own text replaces the name of the tag */
export const writeMemo = (id: string, text: string) => set((s) => (s.marks.some((m) => m.id === id) ? { marks: s.marks.map((m) => (m.id === id ? { ...m, text } : m)) } : { memos: s.memos.map((m) => (m.id === id ? { ...m, text } : m)) }));
export const editMemo = (id: string) => set({ editing: id });
export const removeMemo = (id: string) => set((s) => ({ memos: s.memos.filter((m) => m.id !== id), editing: s.editing === id ? null : s.editing }));
/** Notes left empty disappear. */
export const finishMemo = (id: string) =>
  set((s) => ({ memos: s.memos.filter((m) => m.id !== id || m.text.trim()), editing: s.editing === id ? null : s.editing }));

// ------------------------------------------------------------- saved views

export function saveView() {
  if (!viewer) return;
  const { views, hidden, ghost, uncut, section, settings } = get();
  let n = views.length + 1;
  while (views.some((v) => v.name === tr(`View ${n}`, `Ansicht ${n}`))) n++;
  const v: SavedView = { id: `v${Date.now().toString(36)}${n}`, name: tr(`View ${n}`, `Ansicht ${n}`), pose: viewer.pose(), hidden, ghost, uncut, section, mode: settings.mode };
  set({ views: [...views, v] });
  toast(tr(`“${v.name}” saved.`, `„${v.name}“ gespeichert.`));
}
export function showView(id: string) {
  const v = get().views.find((x) => x.id === id);
  if (!v || !viewer) return;
  set({ hidden: v.hidden, ghost: v.ghost, uncut: v.uncut, section: v.section, aim: null });
  setSettings({ mode: v.mode });
  viewer.goTo(v.pose);
  refreshSection();
}
export const renameView = (id: string, name: string) => set((s) => ({ views: s.views.map((v) => (v.id === id ? { ...v, name } : v)) }));
export const removeView = (id: string) => set((s) => ({ views: s.views.filter((v) => v.id !== id) }));

export async function loadProperties() {
  const { selected, moves, frame } = get();
  const key = [...selected].sort().join();
  if (!key || get().properties?.key === key) return;
  set({ properties: { key, data: null, error: null } });
  const done = (p: Partial<NonNullable<State['properties']>>) => {
    if (get().properties?.key === key && get().moves === moves && get().frame === frame) set({ properties: { key, data: null, error: null, ...p } });
  };
  try {
    done({ data: await api.properties([...selected].map(parse), frame === FILE ? undefined : frame) });
  } catch (e) {
    done({ error: (e as Error).message });
  }
}

// --------------------------------------------------------------- measuring

export function setTool(tool: Tool) {
  const first = tool === 'select' ? 'auto' : tool === 'frame' ? FILTER[method().steps[0].want] : tool === 'build' ? buildSteps(get().how)[0].filter : TOOLS[tool].filters[0];
  set((s) => ({ tool, home: false, picks: [], sumItems: [], built: null, lasso: [], filter: first, aim: null, ...(tool === 'decal' ? { staging: true } : { decal: null, decals: s.decals.every((d) => d.pick) ? s.decals : s.decals.filter((d) => d.pick) }) }));
  sync();
  showWalls();
}

/** Continues a measurement of one element with the distance to a second one. */
export function measureFrom(pick: Pick) {
  setTool('distance');
  set({ picks: [pick], active: null });
}

/** Size and weight: with a single part there is nothing to choose. */
export function showPart() {
  setTool('select');
  const all = viewer?.leaves() ?? [];
  if (all.length === 1) select([keyOf(all[0])]);
  else if (!get().selected.size) toast(tr('Now click the part.', 'Klicke jetzt auf das Bauteil.'));
}

export function setFilter(filter: PickFilter) {
  // Edges and faces cannot be added up together.
  set((s) => ({ filter, ...(s.tool === 'sum' ? { picks: [], sumItems: [] } : {}) }));
  sync();
}

export async function click(hit: Hit | null, event: { ctrlKey: boolean; shiftKey: boolean; metaKey: boolean; offsetX: number; offsetY: number }) {
  const s = get();
  if (s.showing) return;
  if (s.aim) {
    if (hit) await take(s.aim, hit.pick).catch(fail);
    return;
  }
  if (s.tool === 'select' || s.tool === 'move') {
    if (hit) select(s.tool === 'move' ? group(hit.leaf) : [keyOf(hit.leaf)], event.ctrlKey || event.metaKey || event.shiftKey ? 'toggle' : 'replace');
    else if (!event.ctrlKey && !event.shiftKey) select([]);
    return;
  }
  if (lassoing(s) && !s.busy) return corner([event.offsetX, event.offsetY]);
  if (!hit || s.busy) return;
  if (s.tool === 'paint') return s.brush.kind === 'material' ? materialAt(hit.pick) : paintAt(hit.pick);
  if (s.tool === 'decal') return placeDecal(hit.pick);
  if (s.tool === 'tag') return mark(hit.pick);
  if (s.tool === 'note') return addMemo(hit.pick);
  if (s.tool === 'sum') return addToSum(hit.pick);
  if (s.tool === 'frame') return takeForFrame(hit);
  const tool = s.tool, picks = [...s.picks, hit.pick];
  set({ picks });
  if (picks.length < clicks(tool, s.how)) return tool === 'build' ? buildOn(picks) : undefined;
  set({ busy: true });
  let left: Pick[] = [];
  try {
    const m = await measure(tool, picks, s.frame, { how: s.how, nodes: tool === 'center' ? group(hit.leaf).map(parse) : undefined });
    if (get().tool === tool) set((x) => ({ measurements: [...x.measurements, { ...m, seen: seen() }], active: m.id }));
  } catch (e) {
    fail(e);
    // Only the second end has to be clicked again.
    if (tool === 'build') left = share(s.how, 0, picks);
  } finally {
    set({ busy: false });
    if (get().tool !== tool) set({ picks: [] });
    else if (tool === 'build') buildTo(left, left.length ? get().built : null);
    else set({ picks: [] });
  }
}
/** Orientation of the view, to come back to it in a video */
const seen = () => viewer?.rig.rotation.toArray();

function buildTo(picks: Pick[], built = get().built) {
  const { how } = get();
  set({ picks, built, filter: buildSteps(how)[picks.length].filter });
  sync();
}
/** Goes on to the next click; the first end is constructed as soon as it can be. */
async function buildOn(picks: Pick[]) {
  const { how } = get();
  if (share(how, 1, picks).length || share(how, 0, picks).length < share(how, 0, buildSteps(how)).length) return buildTo(picks);
  set({ busy: true });
  const same = () => get().tool === 'build' && get().how === how && get().picks === picks;
  try {
    const first = await endOf(how, 0, picks);
    if (same()) buildTo(picks, first);
  } catch (e) {
    fail(e);
    if (same()) buildTo([], null);
  } finally {
    set({ busy: false });
  }
}
export function buildBack() {
  const { picks, how, built } = get(), left = picks.slice(0, -1);
  buildTo(left, left.length < share(how, 0, buildSteps(how)).length ? null : built);
}
export function setHows(how: How) {
  set({ how });
  setTool('build');
}
export function setHow(slot: 0 | 1, kind: RefKind) {
  const { how, picks, tool } = get(), next: How = slot ? [how[0], kind] : [kind, how[1]];
  // What has been clicked for the first end stays when only the second one changes.
  const kept = slot && tool === 'build' ? share(how, 0, picks) : [];
  set({ how: next });
  if (kept.length) buildTo(kept); else setTool('build');
}

async function addToSum(pick: Pick) {
  const same = (p: Pick) => p.doc === pick.doc && p.node === pick.node && p.index === pick.index;
  let items = get().sumItems;
  if (items.some((i) => same(i.pick))) items = items.filter((i) => !same(i.pick));
  else {
    set({ busy: true });
    try {
      items = [...items, { pick, entity: await api.entity(pick) }];
    } catch (e) {
      return fail(e);
    } finally {
      set({ busy: false });
    }
  }
  if (get().tool !== 'sum') return;
  set({ sumItems: items, picks: items.map((i) => i.pick) });
}

export function commitSum() {
  const { sumItems } = get();
  if (!sumItems.length) return;
  const m = sum(sumItems);
  set((s) => ({ measurements: [...s.measurements, m], active: m.id, sumItems: [], picks: [] }));
}

export const setVariant = (id: string, v: number) =>
  set((s) => ({ measurements: s.measurements.map((m) => (m.id === id ? withVariant(m, v) : m)), active: id }));
export const patchMeasurement = (id: string, patch: Partial<{ name: Text; hidden: boolean; coords: boolean }>) =>
  set((s) => ({ measurements: s.measurements.map((m) => (m.id === id ? { ...m, ...patch } : m)), ...(patch.hidden && s.active === id ? { active: null } : {}) }));
export const activate = (id: string | null) => set({ active: id });
export const removeMeasurement = (id: string) => set((s) => ({ measurements: s.measurements.filter((m) => m.id !== id), active: s.active === id ? null : s.active }));
export const openMenu = (menu: MenuState | null) => set({ menu });
export const clearMeasurements = () => set({ measurements: [], active: null });

/** Escape: step back one level at a time. */
export function escape() {
  const s = get();
  if (s.showing) return endShow();
  if (s.home) set({ home: false });
  else if (s.aim) setAim(null);
  else if (s.lasso.length) trace([]);
  else if (s.picks.length) s.tool === 'frame' ? stepBack() : s.tool === 'build' ? buildBack() : set({ picks: [], sumItems: [] });
  else if (s.tool !== 'select') setTool('select');
  else {
    select([]);
    set({ active: null });
  }
}

// ----------------------------------------------------------------- section

export function sectionNormal(s: Section): Vec3 {
  const [x, y, z] = s.base, [, second, third] = get().frame.axes;
  // Two axes perpendicular to the base normal, rotated one after another
  const up = Math.abs(x * third[0] + y * third[1] + z * third[2]) > 0.9 ? second : third;
  const c = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const n = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
  const u = n(c(up, [x, y, z])), v = n(c([x, y, z], u));
  const a = (s.tiltA * Math.PI) / 180, b = (s.tiltB * Math.PI) / 180;
  const out = [x, y, z].map((q, i) => (q * Math.cos(a) + u[i] * Math.sin(a)) * Math.cos(b) + v[i] * Math.sin(b)) as Vec3;
  return s.flipped ? (out.map((q) => -q) as Vec3) : out;
}

/** Range of useful offsets along the current normal. */
export function sectionRange(s: Section): [number, number] {
  const n = sectionNormal(s);
  let lo = Infinity, hi = -Infinity;
  for (const l of viewer?.leaves() ?? []) {
    const { min, max } = l.box;
    let a = 0, b = 0;
    [[min.x, max.x], [min.y, max.y], [min.z, max.z]].forEach(([p, q], i) => { a += Math.min(p * n[i], q * n[i]); b += Math.max(p * n[i], q * n[i]); });
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  }
  return lo <= hi ? [lo, hi] : [0, 0];
}

export function setSection(patch: Partial<Section>) {
  const old = get().section;
  if (patch.on && !old.on && !patch.base) {
    // Back to where it was, or for the first time across the direction of view, through the middle
    const [lo, hi] = sectionRange(old);
    if (placed && old.offset > lo && old.offset < hi) patch = { ...patch, offset: old.offset };
    else patch = { ...patch, ...towards([...get().frame.axes].sort((a, b) => facing(b) - facing(a))[0]) };
  }
  const next = { ...old, ...patch };
  if (next.on) placed = true;
  if (patch.on === false) next.only = false;
  if (patch.offset === undefined) {
    const turned = (patch.base && patch.base !== old.base) || patch.tiltA === 0 && patch.tiltB === 0 && !!(old.tiltA || old.tiltB) || patch.tiltA !== undefined || patch.tiltB !== undefined || (patch.on && !old.on);
    if (turned) {
      const [lo, hi] = sectionRange(next);
      next.offset = (lo + hi) / 2;
    } else if (next.flipped !== old.flipped) next.offset = -old.offset;
  }
  set({ section: next, ...(next.on ? {} : { aim: null }) });
  sync();
  refreshSection();
}

const eye = (): Vec3 => viewer?.toEye(viewer.center) ?? [0, 0, 1];
const facing = (d: Vec3) => Math.round(Math.abs(d.reduce((a, v, i) => a + v * eye()[i], 0)) * 100);
/** Direction of a cut whose open side is turned to the viewer */
const towards = (base: Vec3) => ({ base, tiltA: 0, tiltB: 0, flipped: base.reduce((a, v, i) => a + v * eye()[i], 0) < 0 });
export const cutAcross = (base: Vec3) => setSection(towards(base));
/** Cuts at right angles to `base` through a point. */
function cutThrough(base: Vec3, at: Vec3) {
  const t = towards(base);
  setSection({ ...t, on: true, offset: at.reduce((a, v, i) => a + v * base[i], 0) * (t.flipped ? -1 : 1) });
}
export function resetSection() {
  set({ section: { ...START } });
  placed = false;
  setSection({ on: true });
}

export function setAim(aim: Aim | null) {
  set({ aim, picks: [] });
  sync();
}

async function take(aim: Aim, p: Pick) {
  if (aim === 'section-point') {
    const e = await api.entity(p), s = get().section, axis = e.direction, round = e.radius !== null && axis, at = round || e.geometry === 'sphere' ? heart(e) : p.point, n = sectionNormal(s);
    // Holes are cut open along their axis.
    if (round && Math.abs(axis.reduce((a, v, i) => a + v * n[i], 0)) > 0.5) {
      const across = get().frame.axes.filter((a) => Math.abs(a.reduce((q, v, i) => q + v * axis[i], 0)) < 1e-3).sort((a, b) => facing(b) - facing(a))[0];
      if (across) { cutThrough(across, at); return setAim(null); }
    }
    setSection({ on: true, offset: at.reduce((a, v, i) => a + v * n[i], 0) });
    return setAim(null);
  }
  if (p.kind === 'face' && p.normal) {
    if (aim === 'section-face') alignSection(p);
    else viewer?.face(p.normal);
    return setAim(null);
  }
  if (p.kind !== 'edge') return;
  const e = await api.entity(p);
  let dir = e.geometry === 'line' ? e.direction : null;
  if (aim === 'section-edge' && e.geometry === 'circle' && e.direction) {
    // Across the arc where it was clicked
    const [a, b, c] = e.direction, [x, y, z] = p.point.map((v, i) => v - e.point[i]);
    dir = [b * z - c * y, c * x - a * z, a * y - b * x];
  }
  if (!dir) return toast(aim === 'section-edge' ? tr('Choose a straight edge or an arc.', 'Wähle eine gerade Kante oder einen Kreisbogen.') : tr('Choose a straight edge.', 'Wähle eine gerade Kante.'));
  if (aim === 'section-edge') {
    const l = Math.hypot(...dir);
    cutThrough(dir.map((v) => v / l) as Vec3, p.point);
  } else viewer?.level(dir, aim === 'view-x' ? 'x' : 'y');
  setAim(null);
}

const COLORS = ['#d8453b', '#3d9a45', '#3b74d8'];
const planes = () => get().frame.axes.map((base, i) => ({ key: 'XYZ'[i], base, color: COLORS[i] }));

/** The cutting plane and the other coordinate planes, waiting beside the model. */
function sectionWalls(s: Section): Wall[] {
  const all = planes(), active = s.tiltA || s.tiltB ? undefined : all.find((w) => w.base.every((v, i) => v === s.base[i]));
  const rest = all.filter((w) => w !== active).map((w): Wall =>
    ({ key: w.key, label: w.key, normal: w.base, color: w.color, active: false, offset: sectionRange({ ...s, base: w.base, tiltA: 0, tiltB: 0, flipped: false })[1] }));
  return [...rest, { key: active?.key ?? 'cut', label: active?.key ?? '', normal: sectionNormal(s), offset: s.offset, color: active?.color ?? '#e08a1e', active: true }];
}

export function wallEvent({ wall, kind, offset }: WallEvent) {
  const s = get().section;
  if (kind === 'flip') return setSection({ flipped: !s.flipped });
  const plane = planes().find((w) => w.key === wall.key);
  // An idle wall becomes the cutting one as soon as it is touched.
  const turn = !wall.active && plane ? towards(plane.base) : null;
  if (kind === 'select') {
    if (turn) setSection(turn);
    return;
  }
  const [lo, hi] = sectionRange({ ...s, ...turn });
  setSection({ ...turn, offset: Math.min(hi, Math.max(lo, turn?.flipped ? -offset : offset)) });
}

/** Looks straight at the cut. */
export function faceSection() {
  viewer?.face(sectionNormal(get().section));
}

export function alignSection(p: Pick) {
  // Cut away what lies in front of the face; start slightly below its surface.
  const base = p.normal!, probe = { ...get().section, base, tiltA: 0, tiltB: 0, flipped: false };
  const n = sectionNormal(probe), [lo, hi] = sectionRange(probe);
  const at = p.point.reduce((a, v, i) => a + v * n[i], 0);
  setSection({ on: true, base, tiltA: 0, tiltB: 0, flipped: false, offset: at - (hi - lo) * 0.001 });
}

/** A section along an axis stays with that axis when the coordinate system changes. */
function cutAlong(section: Section, from: Frame, to: Frame): Section {
  const i = from === to ? -1 : from.axes.findIndex((a) => a.every((v, k) => v === section.base[k]));
  if (i < 0 || to.axes[i].every((v, k) => v === section.base[k])) return section;
  const next = { ...section, base: to.axes[i] }, [lo, hi] = section.on ? sectionRange(next) : [0, 0];
  return { ...next, offset: (lo + hi) / 2 };
}

// ------------------------------------------------------- coordinate system

const method = () => METHODS.find((m) => m.id === get().frameBy)!;
/** What the next click is for */
export const nextStep = (s: State) => { const { steps } = METHODS.find((m) => m.id === s.frameBy)!; return steps[Math.min(s.picks.length, steps.length - 1)]; };
let features: Feature[] = [];

export function setMethod(frameBy: MethodId) {
  set({ frameBy });
  setTool('frame');
}
function stepTo(picks: Pick[]) {
  set({ picks });
  set((s) => ({ filter: FILTER[nextStep(s).want] }));
  sync();
}
export const stepBack = () => stepTo(get().picks.slice(0, -1));

async function takeForFrame(hit: Hit) {
  const { picks, frameBy, frameExact, frame } = get(), { steps } = method(), { want } = nextStep(get());
  set({ busy: true });
  try {
    if (want === 'part') {
      const p = await api.properties(group(hit.leaf).map(parse), frame === FILE ? undefined : frame);
      if (get().tool === 'frame') setFrame(buildOnPart(frameBy, p, frame));
      return;
    }
    const f = feature(want, await api.entity(hit.pick), hit.pick);
    if (get().tool !== 'frame' || get().frameBy !== frameBy) return;
    features = [...features.slice(0, picks.length), f];
    if (features.length < steps.length) return stepTo([...picks, hit.pick]);
    const next = build(frameBy, features, frame, frameExact);
    stepTo([]);
    setFrame(next);
    toast(tr('New coordinate system set. All coordinates now refer to it.', 'Neues Koordinatensystem gesetzt. Alle Koordinaten beziehen sich jetzt darauf.'));
  } catch (e) {
    fail(e);
  } finally {
    set({ busy: false });
  }
}

/** All coordinates, sizes, views and sections follow. */
export function setFrame(frame: Frame) {
  const old = get().frame;
  if (frame === old) return;
  set((s) => ({ frame, properties: null, section: cutAlong(s.section, old, frame) }));
  if (frame !== FILE && !get().settings.system) setSettings({ system: true });
  sync();
  refreshSection();
  void remeasure(get().measurements.map((m) => m.id));
}

// -------------------------------------------------------------- start page

/** The user's own way of showing models while the demo model is open, which brings its own. */
let own: Partial<Settings> | null = null;

/** Opens the example that comes with the program, in the language chosen now. */
export async function openDemo() {
  const { mode, light, turn, grain, room, base, white, perspective, technical } = get().settings, mine = own ?? { mode, light, turn, grain, room, base, white, perspective, technical };
  set((s) => ({ uploading: s.uploading + 1 }));
  try {
    const answer = await fetch(tr('demo/demo-en.wkk', 'demo/demo-de.wkk'));
    if (!answer.ok) throw new Error(tr('The demo model could not be loaded.', 'Das Demo-Modell konnte nicht geladen werden.'));
    if (await (await import('./project')).openProject(new File([await answer.blob()], 'demo.wkk'))) own = mine;
  } catch (e) {
    fail(e instanceof TypeError ? new Error(tr('The demo model could not be loaded.', 'Das Demo-Modell konnte nicht geladen werden.')) : e);
  } finally {
    set((s) => ({ uploading: s.uploading - 1 }));
  }
}

/** The logo leads there. Nothing is closed: it lies in front of the open files. */
export const goHome = () => { if (get().docs.length) { setTool('select'); set({ home: true, menu: null }); } };
export function closeAll() {
  if (unsaved() && !confirm(tr('Close all files? Measurements and colours that have not been saved will be lost.', 'Alle Dateien schließen? Nicht gespeicherte Maße und Farben gehen verloren.'))) return;
  for (const d of get().docs) closeDoc(d.id);
}

/** While measuring, only the cutting plane is there: the others would catch the clicks. */
function showWalls() {
  const { section: s, tool } = get();
  if (s.on) viewer?.setWalls(s.walls ? sectionWalls(s).filter((w) => w.active || tool === 'select') : []);
}

let running = false;
let again = false;
/** Requests new caps; only the latest state matters while dragging. */
export async function refreshSection() {
  if (!viewer) return;
  const s = get().section;
  if (!s.on) {
    viewer.setSection(null);
    viewer.setWalls([]);
    return;
  }
  const normal = sectionNormal(s);
  viewer.setSection({ normal, offset: s.offset, only: s.only }, { hatch: s.hatch !== false, rest: !!s.rest });
  showWalls();
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const { uncut } = get();
    const data = await api.section(normal, s.offset, viewer.visible().filter((l) => !uncut.has(keyOf(l))));
    if (!again && get().section.on) {
      viewer.setCaps(data);
      set((x) => ({ section: { ...x.section, area: data.meta.area } }));
    }
  } catch (e) {
    // Outdated requests may refer to files closed meanwhile.
    if (!again && get().section.on) fail(e);
  } finally {
    running = false;
    if (again) {
      again = false;
      void refreshSection();
    }
  }
}

// ---------------------------------------------------------------- settings

export function setSettings(patch: Partial<Settings>) {
  const settings = { ...get().settings, ...patch };
  if (patch.language) {
    // Before anything is drawn again
    setLanguage(patch.language);
    set((s) => ({ tags: translated(s.tags, patch.language!), views: s.views.map((v) => ({ ...v, name: v.name.replace(/^(View|Ansicht) (\d+)$/, tr('View $2', 'Ansicht $2')) })) }));
    storeTags(get().tags, get().tag);
  }
  set({ settings });
  try {
    localStorage.setItem(STORAGE, JSON.stringify({ ...settings, ...own, room: 'none', ...(get().showing && before && { mode: before }) }));
  } catch { /* private mode: settings last for this session */ }
  if (['mode', 'perspective', 'system', 'light', 'turn', 'grain', 'room', 'base'].some((k) => k in patch)) sync();
  if ('speed' in patch && get().showing) viewer?.present({ speed: settings.speed });
}

export function leafName(l: Pick | Leaf): string {
  return get().docs.find((d) => d.id === l.doc)?.scene.nodes[l.node]?.name ?? '';
}
