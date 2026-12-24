// Collects the licence texts of everything that ends up in the program.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [root, web, out, program = 'werkblick', occt] = process.argv.slice(2);
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', ...(program === 'werkblick' ? [] : ['--features', 'werkblick-wasm/cad']), '--filter-platform', 'x86_64-pc-windows-msvc'], { cwd: root, maxBuffer: 1 << 28 }));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const used = new Set();
const visit = (id) => {
  if (used.has(id)) return;
  used.add(id);
  // Build and test dependencies are not part of the program.
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
};
visit(meta.packages.find((p) => p.name === program && !p.source).id);
const texts = (dir) => readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice|unlicense)/i.test(f)).flatMap((f) => {
  try { return [readFileSync(join(dir, f), 'utf8').trim()]; } catch { return []; }
});
const list = meta.packages.filter((p) => used.has(p.id) && p.source)
  .map((p) => ({ name: p.name, version: p.version, license: p.license ?? '', url: (p.repository ?? '').replace(/\.git$/, ''), texts: texts(dirname(p.manifest_path)) }));
const lock = JSON.parse(readFileSync(join(web, 'package-lock.json'), 'utf8'));
for (const [path, p] of Object.entries(lock.packages)) {
  const dir = join(web, path), name = path.replace(/^.*node_modules\//, '');
  // Type declarations vanish when the program is built.
  if (!path || p.dev || /^(@types\/|csstype$)/.test(name) || !existsSync(dir)) continue;
  const { repository: r } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  list.push({ name, version: p.version, license: p.license ?? '', url: (r?.url ?? r ?? '').replace(/^git\+/, '').replace(/\.git$/, ''), texts: texts(dir) });
}
list.sort((a, b) => a.name.localeCompare(b.name));

// What no package manager knows about: the CAD kernel with code of others in it, and the runtimes of the compilers
const notice = (f) => readFileSync(join(import.meta.dirname, 'notices', `${f}.txt`), 'utf8').trim();
const rust = execFileSync('rustc', ['--version'], { encoding: 'utf8' }).split(' ')[1];
const OCCT = 'https://github.com/Open-Cascade-SAS/OCCT';
if (occt) {
  const files = readdirSync(occt), text = (n) => readFileSync(join(occt, files.find((f) => f.startsWith(`${n} `))), 'utf8').trim();
  const llvm = 'https://github.com/llvm/llvm-project', emscripten = 'https://github.com/emscripten-core/emscripten';
  list.unshift(
    { name: 'Open CASCADE Technology', version: '8.0.2', license: 'LGPL-2.1 with exception', url: `${OCCT}/releases/tag/V8_0_2`, texts: [text(1), text(2)] },
    { name: 'dtoa (in Open CASCADE)', version: '', license: 'dtoa', url: 'https://www.netlib.org/fp/', texts: [notice('dtoa')] },
    { name: 'DELABELLA (in Open CASCADE)', version: '', license: 'MIT', url: 'https://github.com/msokalski/delabella', texts: [notice('delabella')] },
    { name: 'flex (in Open CASCADE)', version: '', license: 'BSD', url: 'https://github.com/westes/flex', texts: [notice('flex')] },
    { name: 'ConvertUTF (in Open CASCADE)', version: '', license: 'Unicode-3.0', url: 'https://www.unicode.org/', texts: [notice('unicode')] },
    { name: 'Emscripten', version: '7.0.5', license: 'MIT', url: emscripten, texts: [text(3)] },
    { name: 'musl (in Emscripten)', version: '', license: 'MIT', url: 'https://musl.libc.org/', texts: [text(4)] },
    { name: 'libc++, libc++abi, libunwind, compiler-rt (in Emscripten)', version: '', license: 'Apache-2.0 with LLVM exception', url: llvm, texts: [5, 6, 7, 8].map(text) },
  );
}
list.splice(occt ? 8 : 0, 0, { name: 'Rust standard library', version: rust, license: 'MIT OR Apache-2.0', url: 'https://github.com/rust-lang/rust', texts: [notice('rust')] });

const line = '='.repeat(78);
writeFileSync(out, `Werkblick uses the following free libraries.\r\nOpen CASCADE Technology 8.0.2 (LGPL-2.1 with exception) is ${occt ? 'contained unmodified in werkblick-cad.wasm' : 'included as replaceable DLLs'};\r\nSource code: ${OCCT}/releases/tag/V8_0_2\r\n\r\n`
  + list.map((p) => `${line}\r\n${`${p.name} ${p.version}`.trim()}  -  ${p.license}\r\n${p.url}\r\n\r\n${p.texts.join('\r\n\r\n')}\r\n`).join('\r\n'));
// The same for the info menu; texts that occur several times are kept once.
const kept = [];
const at = (t) => { const i = kept.indexOf(t); return i < 0 ? kept.push(t) - 1 : i; };
const table = list.map(({ texts, ...p }) => ({ ...p, texts: texts.map((t) => at(t.replaceAll('\r\n', '\n'))) }));
writeFileSync(out.replace(/\.txt$/, '.json'), JSON.stringify({ list: table, texts: kept }));
console.log(`${list.length} licences, without a text of their own: ${list.filter((p) => !p.texts.length).map((p) => `${p.name} (${p.license})`).join(', ') || '-'}`);
