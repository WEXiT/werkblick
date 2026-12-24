// Runs a WebAssembly module off the main thread. Knows nothing about its
// operations; see `crates/wasm/src/lib.rs`.

import create from '../../wasm/werkblick-cad.mjs';

interface Core {
  memory(): ArrayBufferLike;
  input(length: number): number;
  run(): number;
  output(index: number): number;
  output_len(index: number): number;
  clear(): void;
}

let core: Promise<Core> | null = null;
let current = 0;

async function start(module: WebAssembly.Module, cad: boolean): Promise<Core> {
  if (!cad) {
    const x = (await WebAssembly.instantiate(module, {})).exports as unknown as Omit<Core, 'memory'> & { memory: WebAssembly.Memory };
    return { memory: () => x.memory.buffer, input: x.input, run: x.run, output: x.output, output_len: x.output_len, clear: x.clear };
  }
  let last = 0;
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  const x = await Promise.race([failed, create({
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(module, imports).then((i) => done(i, module), fail);
      return {};
    },
    report(tessellating, fraction) {
      const now = performance.now();
      if (now - last > 100) postMessage({ id: current, progress: [tessellating ? 'tessellate' : 'transfer', fraction] });
      last = now - last > 100 ? now : last;
    },
  })]);
  return { memory: () => x.HEAPU8.buffer, input: x._input, run: x._run, output: x._output, output_len: x._output_len, clear: x._clear };
}
let fail: (e: unknown) => void = () => {};

onmessage = async ({ data }: MessageEvent) => {
  if (data.module) {
    core = start(data.module, data.cad);
    core.catch(() => {});
    return;
  }
  const { id, input } = data as { id: number; input: (string | Uint8Array)[] };
  try {
    const x = await core!;
    current = id;
    for (const v of input) {
      const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v;
      const at = x.input(bytes.length);
      // Memory may have moved while growing: create the view afterwards.
      new Uint8Array(x.memory(), at >>> 0, bytes.length).set(bytes);
    }
    const n = x.run();
    const output = Array.from({ length: Math.abs(n) }, (_, i) => new Uint8Array(x.memory(), x.output(i) >>> 0, x.output_len(i) >>> 0).slice());
    x.clear();
    if (n < 0) postMessage({ id, error: new TextDecoder().decode(output[0]) });
    else postMessage({ id, output }, { transfer: output.map((o) => o.buffer) });
  } catch {
    // The module aborted, usually for lack of memory. It cannot go on.
    postMessage({ id, crashed: true });
  }
};
