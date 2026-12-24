// Windows program: imports and measurements run in the local server.

import { ApiError, parseContainer, type Backend, type Host } from '../api';
import { tr } from '../i18n';
import { told } from '../told';

async function request(path: string, init?: RequestInit): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(path, init);
  } catch {
    throw new ApiError(tr('Werkblick has been closed. Please restart the program.', 'Werkblick wurde beendet. Bitte das Programm neu starten.'));
  }
  if (r.ok) return r;
  const body = await r.json().catch(() => null) as { error?: string } | null;
  throw new ApiError((body?.error && told(body.error)) || tr(`Server error (${r.status})`, `Serverfehler (${r.status})`));
}

const get = async <T>(path: string): Promise<T> => (await request(path)).json();
const send = (path: string, body: unknown) =>
  request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = async <T>(path: string, body: unknown): Promise<T> => (await send(path, body)).json();

export const api: Backend = {
  info: () => get('/api/info'),
  job: (id) => get(`/api/jobs/${id}`),
  cancel: async (id) => { await request(`/api/jobs/${id}`, { method: 'DELETE' }); },
  scene: (doc) => get(`/api/documents/${doc}/scene`),
  mesh: async (doc) => parseContainer(await (await request(`/api/documents/${doc}/mesh`)).arrayBuffer()),
  // The server frees documents itself.
  close: () => {},
  entity: (p) => post('/api/measure/entity', p),
  pair: (a, b) => post('/api/measure/pair', { a, b }),
  points: (p) => post('/api/measure/points', p),
  properties: (nodes, frame) => post('/api/properties', { nodes, frame }),
  section: async (normal, offset, nodes) =>
    parseContainer(await (await send('/api/section', { plane: { normal, offset }, nodes })).arrayBuffer()),
  import: async (files) => {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    return (await request('/api/import', { method: 'POST', body: form })).json();
  },
};

export const host: Host = {
  accepts: ['STEP, STL or 3MF file', 'STEP-, STL- oder 3MF-Datei'],
  privacy: ['All files stay on this PC.', 'Alle Dateien bleiben auf diesem PC.'],
  systemTheme: ['Same as Windows', 'Wie Windows'],
  extras: null,
  start({ follow, offline, canSave }) {
    canSave(true);
    const jobs = new URLSearchParams(location.hash.slice(1)).get('jobs');
    if (jobs) {
      history.replaceState(null, '', '/');
      jobs.split(',').forEach(follow);
    }
    // Keeps the local server alive while this window is open.
    const beat = setInterval(() => void fetch('/api/ping', { method: 'POST' }).then((r) => offline(!r.ok), () => offline(true)), 20_000);
    return () => clearInterval(beat);
  },
  async save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  },
};

export { default as BvhWorker } from '../viewer/bvh.worker?worker';
