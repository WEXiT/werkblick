// Search trees for picking. Those of large parts take a while to build and
// come from a web worker, so that the view never stands still.

import * as THREE from 'three';
import { MeshBVH, type SerializedBVH } from 'three-mesh-bvh';
import { BvhWorker } from '#backend';

const LARGE = 60_000; // triangles

/** `indirect` keeps the triangle order and thus face ids. */
export const build = (g: THREE.BufferGeometry) => new MeshBVH(g, { indirect: true } as never);

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, (r: SerializedBVH | null) => void>();
function giveUp() {
  worker?.terminate();
  worker = null;
  waiting.forEach((done) => done(null));
  waiting.clear();
}

/** Calls `ready` at once for small parts and later for large ones. */
export function prepare(g: THREE.BufferGeometry, ready: (b: MeshBVH) => void) {
  if (g.index!.count / 3 < LARGE) return ready(build(g));
  const done = (r: SerializedBVH | null) => ready(r ? MeshBVH.deserialize(r, g, { setIndex: false }) : build(g));
  try {
    if (!worker) {
      worker = new BvhWorker();
      worker.onmessage = ({ data }) => {
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        w?.(data.bvh);
        if (!waiting.size) giveUp(); // returns its memory
      };
      worker.onerror = giveUp;
    }
    const id = next++;
    waiting.set(id, done);
    const position = (g.attributes.position.array as Float32Array).slice(), index = (g.index!.array as Uint32Array).slice();
    worker.postMessage({ id, position, index }, [position.buffer, index.buffer]);
  } catch {
    giveUp();
  }
}
