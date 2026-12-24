// Browser version: the Rust code runs as WebAssembly in web workers, there is
// no server. Every import gets a worker of its own, so it can be cancelled,
// cannot damage open documents and returns its memory. One more measures.
//
// Meshes need a small module only. The large one with the CAD kernel is loaded
// with the first STEP file and then measures everything.

import cadUrl from '../../wasm/werkblick-cad.wasm?url';
import wasmUrl from '../../wasm/werkblick.wasm?url';
import { ApiError, parseContainer, type Backend, type Host, type Job, type Scene } from '../api';
import { placed } from '../placed';
import ModuleWorker from './worker?worker&inline';
import { tr } from '../i18n';
import { told } from '../told';

const MAX_FILE = 700e6;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

type Core = 'mesh' | 'cad';
const compiled: Partial<Record<Core, Promise<WebAssembly.Module>>> = {};
function compile(core: Core): Promise<WebAssembly.Module> {
  const module = compiled[core] ??= fetch(new URL(core === 'cad' ? cadUrl : wasmUrl, document.baseURI)).then(async (r) => {
    if (!r.ok) throw new Error(String(r.status));
    return WebAssembly.compile(await r.arrayBuffer());
  });
  return module.catch(() => {
    delete compiled[core];
    throw new ApiError(tr('The calculation core could not be loaded. Please check the connection and reload the page.', 'Der Rechenkern konnte nicht geladen werden. Bitte die Verbindung prüfen und die Seite neu laden.'));
  });
}

type Input = (string | Uint8Array)[];

type Progress = (stage: string, fraction: number) => void;

class Engine {
  private readonly worker = new ModuleWorker();
  private readonly waiting = new Map<number, { resolve(o: Uint8Array[]): void; reject(e: Error): void; progress?: Progress }>();
  private next = 0;
  dead = false;

  constructor(module: WebAssembly.Module, readonly core: Core) {
    this.worker.postMessage({ module, cad: core === 'cad' });
    this.worker.onmessage = ({ data }) => {
      const w = this.waiting.get(data.id);
      if (data.progress) return w?.progress?.(...(data.progress as [string, number]));
      this.waiting.delete(data.id);
      if (data.crashed) {
        w?.reject(new ApiError(tr('The browser does not have enough memory for this, or the file is damaged.', 'Dafür reicht der Speicher im Browser nicht aus, oder die Datei ist beschädigt.')));
        this.stop();
      } else if (data.error !== undefined) w?.reject(new ApiError(told(data.error)));
      else w?.resolve(data.output);
    };
    this.worker.onerror = () => this.stop();
  }

  run(input: Input, progress?: Progress): Promise<Uint8Array[]> {
    if (this.dead) return Promise.reject(new ApiError(tr('The calculation was cancelled.', 'Die Berechnung wurde abgebrochen.')));
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject, progress });
      this.worker.postMessage({ id, input });
    });
  }

  stop() {
    this.dead = true;
    this.worker.terminate();
    this.waiting.forEach((w) => w.reject(new ApiError(tr('The calculation was cancelled.', 'Die Berechnung wurde abgebrochen.'))));
    this.waiting.clear();
  }
}

/** Imported files: scene, mesh, recognised shapes and, from CAD files, exact geometry. */
const documents = new Map<string, Uint8Array[]>();
/** Scenes as in the files, of documents with parts moved */
const homes = new Map<string, Uint8Array>();
/** The files themselves; browsers may keep them on the disk. */
const sources = new Map<string, { name: string; blob: Blob }>();
const coreOf = (id: string): Core => (documents.get(id)?.[3]?.length ? 'cad' : 'mesh');
/** Written by the CAD kernel */
const CAD_FORMATS = ['step', 'igs', 'brep'];
const jobs = new Map<string, { job: Job; engine: Engine | null }>();
let measuring: { engine: Engine; loaded: Map<string, Promise<unknown>> } | null = null;
let counter = 0;

/** Starts the measuring worker, also after a crash, and passes it the documents it lacks. */
async function ask(op: string, body: unknown, docs: Iterable<string>): Promise<Uint8Array> {
  const ids = new Set(docs);
  const core: Core = [...documents.keys()].some((id) => coreOf(id) === 'cad') ? 'cad' : 'mesh';
  const module = await compile(core);
  if (measuring && core === 'cad' && measuring.engine.core === 'mesh') {
    // Finishes what it is doing; the documents move to the larger module.
    const old = measuring.engine;
    void old.run(['formats']).finally(() => old.stop());
    measuring = null;
  }
  if (!measuring || measuring.engine.dead) measuring = { engine: new Engine(module, core), loaded: new Map() };
  const { engine, loaded } = measuring;
  for (const id of ids) {
    const d = documents.get(id);
    if (!d) throw new ApiError(tr('The model is no longer available', 'Das Modell ist nicht mehr vorhanden'));
    if (!loaded.has(id)) loaded.set(id, engine.run(['add', id, ...d]));
    await loaded.get(id);
  }
  return (await engine.run([op, JSON.stringify(body)]))[0];
}
const json = async <T>(op: string, body: unknown, refs: { doc: string }[]): Promise<T> =>
  JSON.parse(text(await ask(op, body, refs.map((r) => r.doc))));

/** Files opened from a page without https, by name, size and date */
const unhashed: string[] = [];

async function identify(file: File, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!isSecureContext) {
    // Browsers offer checksums only over https.
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (!unhashed.includes(key)) unhashed.push(key);
    return unhashed.indexOf(key).toString(16).padStart(32, '0');
  }
  const name = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file.name));
  const content = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(name, 0, 4), ...new Uint8Array(content, 0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function importFile(entry: { job: Job; engine: Engine | null }, file: File) {
  const update = (patch: Partial<Job>) => { entry.job = { ...entry.job, ...patch }; };
  try {
    if (file.size > MAX_FILE) throw new ApiError(tr('The file is too large for the browser version (700 MB at most).', 'Die Datei ist für die Browser-Version zu groß (höchstens 700 MB).'));
    const kernel = (await api.info()).formats.find((f) => f.extensions.includes(extension(file)))?.kernel;
    const core: Core = kernel ? 'cad' : 'mesh';
    update({ stage: 'read' });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = await identify(file, bytes), blob = new Blob([bytes]);
    if (!documents.has(id)) {
      if (core === 'cad') update({ stage: 'kernel' });
      entry.engine = new Engine(await compile(core), core);
      if (!jobs.has(entry.job.id)) return entry.engine.stop();
      update({ stage: core === 'cad' ? 'transfer' : 'tessellate' });
      const result = await entry.engine.run(['import', file.name, bytes, tr('en', 'de')], (stage, progress) => update({ stage, progress }));
      entry.engine.stop();
      documents.set(id, result);
      sources.set(id, { name: file.name, blob });
    }
    update({ stage: 'done', progress: 1, document: id });
  } catch (e) {
    entry.engine?.stop();
    update({ stage: 'failed', error: e instanceof ApiError ? e.message : tr('The file cannot be read', 'Die Datei kann nicht gelesen werden') });
  }
}

const info: Backend['info'] = async () => {
  const e = new Engine(await compile('mesh'), 'mesh');
  try {
    return JSON.parse(text((await e.run(['formats']))[0]));
  } finally {
    e.stop();
  }
};
const extension = (f: File) => f.name.slice(f.name.lastIndexOf('.') + 1).toLowerCase();
let known: ReturnType<Backend['info']> | null = null;

export const api: Backend = {
  info: () => (known ??= info().catch((e) => { known = null; throw e; })),
  async import(files) {
    const extensions = new Set((await api.info()).formats.flatMap((f) => f.extensions));
    const [good, bad] = [files.filter((f) => extensions.has(extension(f))), files.filter((f) => !extensions.has(extension(f)))];
    const list = good.map((f) => {
      const job: Job = { id: String(++counter), name: f.name, stage: 'queued', progress: 0, document: null, error: null };
      const entry = { job, engine: null };
      jobs.set(job.id, entry);
      void importFile(entry, f);
      return job;
    });
    return { jobs: list, skipped: bad.map((f) => f.name) };
  },
  async job(id) {
    const e = jobs.get(id);
    if (!e) throw new ApiError(tr('Operation not found', 'Vorgang nicht gefunden'));
    if (e.job.stage === 'done' || e.job.stage === 'failed') jobs.delete(id);
    return e.job;
  },
  async cancel(id) {
    jobs.get(id)?.engine?.stop();
    jobs.delete(id);
  },
  async scene(doc) {
    const d = documents.get(doc);
    if (!d) throw new ApiError(tr('The model is no longer available', 'Das Modell ist nicht mehr vorhanden'));
    return JSON.parse(text(d[0])) as Scene;
  },
  mesh: async (doc) => parseContainer(documents.get(doc)![1].buffer as ArrayBuffer),
  async export(id, doc, options) {
    const d = documents.get(doc);
    if (!d) throw new ApiError(tr('The model is no longer available', 'Das Modell ist nicht mehr vorhanden'));
    // Exact models get a new, finer mesh from the CAD kernel.
    const core: Core = coreOf(doc) === 'cad' || CAD_FORMATS.includes(options.format) ? 'cad' : 'mesh';
    const entry: { job: Job; engine: Engine | null } = { job: { id, name: '', stage: 'write', progress: 0, document: null, error: null }, engine: null };
    jobs.set(id, entry);
    try {
      const module = await compile(core);
      if (!jobs.has(id)) throw new ApiError(tr('Saving was cancelled.', 'Das Speichern wurde abgebrochen.'));
      entry.engine = new Engine(module, core);
      return (await entry.engine.run(['export', d[0], d[1], d[2] ?? new Uint8Array(), d[3] ?? new Uint8Array(), JSON.stringify(options)]))[0];
    } finally {
      entry.engine?.stop();
      jobs.delete(id);
    }
  },
  async source(doc) {
    const s = sources.get(doc);
    if (!s) throw new ApiError(tr('The model is no longer available', 'Das Modell ist nicht mehr vorhanden'));
    return s;
  },
  place(doc, moves) {
    const d = documents.get(doc);
    if (!d) return;
    const home = homes.get(doc) ?? d[0], scene = JSON.parse(text(home)) as Scene;
    homes.set(doc, home);
    placed(scene.nodes, moves).forEach((t, i) => { scene.nodes[i].transform = t; });
    d[0] = new TextEncoder().encode(JSON.stringify(scene));
    if (measuring?.loaded.has(doc)) measuring.engine.run(['place', doc, d[0]]).catch(() => {});
  },
  close(doc) {
    documents.delete(doc);
    homes.delete(doc);
    sources.delete(doc);
    if (measuring?.loaded.delete(doc)) measuring.engine.run(['remove', doc]).catch(() => {});
    // WebAssembly memory only shrinks with its worker.
    if (!documents.size) {
      measuring?.engine.stop();
      measuring = null;
    }
  },
  entity: (p) => json('entity', p, [p]),
  pair: (a, b) => json('pair', { a, b }, [a, b]),
  points: (p) => json('points', p, p),
  properties: (nodes, frame) => json('properties', { nodes, frame }, nodes),
  section: async (normal, offset, nodes) =>
    parseContainer((await ask('section', { plane: { normal, offset }, nodes }, nodes.map((n) => n.doc))).buffer as ArrayBuffer),
};

export const host: Host = {
  accepts: ['STEP, STL, 3MF or Werkblick file', 'STEP-, STL-, 3MF- oder Werkblick-Datei'],
  privacy: ['Your files are not uploaded, they stay in this browser.', 'Deine Dateien werden nicht hochgeladen, sie bleiben in diesem Browser.'],
  systemTheme: ['Automatic', 'Automatisch'],
  extras: null,
  start({ canSave }) {
    canSave(true);
    return () => {};
  },
  async save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  },
};

export { default as BvhWorker } from '../viewer/bvh.worker?worker&inline';
