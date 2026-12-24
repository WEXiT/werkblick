declare module '*/werkblick-cad.mjs' {
  export interface CadModule {
    HEAPU8: Uint8Array;
    _input(length: number): number;
    _run(): number;
    _output(index: number): number;
    _output_len(index: number): number;
    _clear(): void;
  }
  export default function create(options: {
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void): object;
    report(tessellating: number, fraction: number): void;
  }): Promise<CadModule>;
}
