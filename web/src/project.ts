// Werkblick's own format (.wkk): the original files together with all the work on them.
// It is a ZIP archive with the models in `modell/` and everything else in `werkblick.json`.

import * as THREE from 'three';
import { api, host } from '#backend';
import { forgetPlaces, offsets, places } from './labels';
import { dyed } from './materials';
import * as s from './state';
import type { Tag } from './tags';
import type { Pose } from './viewer/camera';
import { unzip, zip } from './zip';
import { locale, tr } from './i18n';
import { FILE } from './frame';

const VERSION = 4; // since 2, parts can be turned; since 3, there are coordinate systems of the user's own; since 4, built dimensions
function base64(a: Uint32Array | Float32Array): string {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), out: string[] = [];
  for (let i = 0; i < b.length; i += 24_576) out.push(btoa(String.fromCharCode(...b.subarray(i, i + 24_576))));
  return out.join('');
}
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
/** Sets and maps survive as tagged lists, positions of the camera as plain numbers. */
const pack = (_: string, v: unknown) => (v instanceof Uint32Array ? { $u32: base64(v) } : v instanceof Float32Array ? { $f32: base64(v) } : v instanceof Set ? { $set: [...v] } : v instanceof Map ? { $map: [...v] } : v);
const unpack = (_: string, v: any) => (typeof v?.$u32 === 'string' ? new Uint32Array(bytes(v.$u32)) : typeof v?.$f32 === 'string' ? new Float32Array(bytes(v.$f32)) : Array.isArray(v?.$set) ? new Set(v.$set) : Array.isArray(v?.$map) ? new Map(v.$map) : v);
const flat = (p: Pose) => ({ target: p.target.toArray(), rotation: p.rotation.toArray(), height: p.height });
const pose = (p: { target: number[]; rotation: number[]; height: number }): Pose =>
  ({ target: new THREE.Vector3().fromArray(p.target), rotation: new THREE.Quaternion().fromArray(p.rotation), height: p.height });

const STATE = ['hidden', 'ghost', 'uncut', 'paint', 'faces', 'areas', 'materials', 'faceMaterials', 'decals', 'marks', 'memos', 'measurements', 'section', 'moves', 'frame'] as const;
const SETTINGS = ['inch', 'decimals', 'radius', 'perspective', 'mode', 'density', 'system', 'white', 'light', 'turn', 'grain', 'room', 'base', 'technical', 'brand'] as const;
const pick = <T extends object, K extends keyof T>(o: T, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, o[k]])) as Pick<T, K>;

/** How many faces each part has: single faces are known by number only. */
const shape = (doc: string) => s.useStore.getState().docs.find((d) => d.id === doc)?.scene.parts.map((p) => p.faces).join() ?? '';

export async function saveProject() {
  const x = s.useStore.getState(), viewer = s.getViewer();
  if (!viewer || !api.source || !x.docs.length) return;
  const files = await Promise.all(x.docs.map(async (d, i) => {
    const { name, blob } = await api.source!(d.id);
    return { id: d.id, name, path: `modell/${i + 1}-${name.replace(/[\\/:*?"<>|]/g, '_')}`, shape: shape(d.id), data: new Uint8Array(await blob.arrayBuffer()) };
  }));
  const json = JSON.stringify({
    format: 'Werkblick', version: x.measurements.some((m) => m.tool === 'build') ? VERSION : x.frame !== FILE || x.measurements.some((m) => m.tool === 'center') ? 3 : [...x.moves.values()].some((m) => m.length > 3) ? 2 : 1, saved: new Date().toISOString(), files: files.map(({ data: _, ...f }) => f),
    state: { ...pick(x, STATE), decals: x.decals.filter((d) => d.pick) }, tags: x.tags.filter((t) => x.marks.some((m) => m.tag === t.id)),
    views: x.views.map((v) => ({ ...v, pose: flat(v.pose) })), pose: flat(viewer.pose()), offsets: [...offsets], places: [...places], settings: pick(x.settings, SETTINGS), dyes: true,
  }, pack);
  const blob = await zip([{ name: 'werkblick.json', data: new TextEncoder().encode(json) }, ...files.map((f) => ({ name: f.path, data: f.data }))]);
  const name = `${x.docs[0].scene.name.replace(/\.[^.]*$/, '')}.wkk`;
  await host.save(blob, name);
  s.toast(tr(`“${name}” saved (${(blob.size / 1e6).toLocaleString(locale(), { maximumSignificantDigits: 2 })} MB).`, `„${name}“ gespeichert (${(blob.size / 1e6).toLocaleString(locale(), { maximumSignificantDigits: 2 })} MB).`));
}

/** Whether the file has been opened. */
export async function openProject(file: File): Promise<boolean> {
  let found: Map<string, Uint8Array<ArrayBuffer>>, head: { version: number; format: string; files: { id: string; name: string; path: string; shape: string }[] }, json: string;
  try {
    found = await unzip(file);
    json = new TextDecoder().decode(found.get('werkblick.json'));
    head = JSON.parse(json);
    if (head.format !== 'Werkblick' || !head.files.length || head.files.some((f) => !found.has(f.path))) throw new Error();
  } catch {
    throw new Error(tr(`${file.name}: The file is damaged or not a Werkblick file.`, `${file.name}: Die Datei ist beschädigt oder keine Werkblick-Datei.`));
  }
  if (head.version > VERSION) throw new Error(tr(`${file.name}: the file comes from a newer version of Werkblick. Please reload the page.`, `${file.name}: Die Datei stammt aus einer neueren Version von Werkblick. Bitte die Seite neu laden.`));
  if (s.unsaved() && !confirm(tr('The open models will be closed. Measurements and colours that have not been saved will be lost. Continue?', 'Die geöffneten Modelle werden geschlossen. Nicht gespeicherte Maße und Farben gehen verloren. Fortfahren?'))) return false;
  for (const d of s.useStore.getState().docs) s.closeDoc(d.id);

  const { jobs } = await api.import(head.files.map((f) => new File([found.get(f.path)!], f.name)));
  if (jobs.length !== head.files.length) throw new Error(tr(`${file.name}: one of the models cannot be read.`, `${file.name}: Eines der Modelle kann nicht gelesen werden.`));
  const ids = await Promise.all(jobs.map(s.follow));
  const viewer = s.getViewer();
  if (!viewer || ids.some((id) => !id)) return false; // reported or cancelled

  s.useStore.setState((x) => ({ docs: [...x.docs].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) }));
  // Documents may be known by other names this time.
  const names = new Map(head.files.map((f, i) => [f.id, ids[i]!]));
  const data = JSON.parse(json.replace(new RegExp([...names.keys()].join('|'), 'g'), (id) => names.get(id)!), unpack);
  const work = pick(data.state as ReturnType<typeof s.useStore.getState>, STATE);
  if (head.files.some((f, i) => f.shape !== shape(ids[i]!))) {
    // Read differently by a newer version: what hangs on single faces could end up on others.
    Object.assign(work, { faces: new Map(), areas: new Map(), faceMaterials: new Map(), marks: [] });
    s.toast(tr('Colours and marks of single faces no longer match the model and were left out.', 'Farben und Markierungen einzelner Flächen passen nicht mehr zum Modell und wurden weggelassen.'), 'error');
  }
  work.moves ??= new Map(); // older files
  work.areas ??= new Map();
  if (!work.frame || JSON.stringify(work.frame) === JSON.stringify(FILE)) work.frame = FILE;
  // Before `dyes`, a colour next to a material had always been chosen after it.
  if (!data.dyes) work.materials = new Map([...(work.materials ?? [])].map(([k, m]) => [k, dyed(m, work.paint.has(k))]));
  const mine = [...s.useStore.getState().tags];
  for (const t of data.tags as Tag[]) {
    const same = mine.find((m) => m.name === t.name && m.color === t.color);
    if (same) work.marks = work.marks.map((m) => (m.tag === t.id ? { ...m, tag: same.id } : m));
    else {
      const id = mine.some((m) => m.id === t.id) ? `${t.id}-${Date.now().toString(36)}` : t.id;
      work.marks = work.marks.map((m) => (m.tag === t.id ? { ...m, tag: id } : m));
      mine.push({ ...t, id });
    }
  }
  forgetPlaces();
  for (const [k, v] of data.offsets) offsets.set(k, v);
  for (const [k, v] of data.places ?? []) places.set(k, v);
  s.restore({ ...work, tags: mine, views: data.views.map((v: { pose: Parameters<typeof pose>[0] }) => ({ ...v, pose: pose(v.pose) })), staging: work.decals.length > 0 || work.materials.size > 0 }, { grain: 1, room: 'none', base: 0, technical: data.settings.mode !== 'real' && work.materials.size > 0, ...data.settings });
  viewer.goTo(pose(data.pose));
  // Files from the time before there were two languages contain German labels only. Up to version
  // 1.1 the user's names took the place of the title, which is always in two languages by itself.
  const old = work.measurements.filter((m) => (typeof m.title === 'string' && !m.name) || (m.round && m.round.axis === undefined) || m.variants.some((v) => typeof v.name === 'string') || m.rows.some((r) => typeof r.label === 'string' && /[a-z]/i.test(r.label.slice(1))));
  if (old.length) await s.remeasure(old.map((m) => m.id));
  return true;
}
