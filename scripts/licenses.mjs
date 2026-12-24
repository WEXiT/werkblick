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
  .map((p) => ({ name: p.name, version: p.version, license: p.license ?? '', url: p.repository ?? '', texts: texts(dirname(p.manifest_path)) }));
const lock = JSON.parse(readFileSync(join(web, 'package-lock.json'), 'utf8'));
for (const [path, p] of Object.entries(lock.packages)) {
  const dir = join(web, path);
  if (!path || p.dev || !existsSync(dir)) continue;
  list.push({ name: path.replace(/^.*node_modules\//, ''), version: p.version, license: p.license ?? '', url: '', texts: texts(dir) });
}
list.sort((a, b) => a.name.localeCompare(b.name));
const line = '='.repeat(78);
writeFileSync(out, `Werkblick uses the following free libraries.\r\n${program === 'werkblick' ? 'Open CASCADE Technology 8.0.2 (LGPL-2.1 with exception) is included as replaceable DLLs;\r\nSource code: https://github.com/Open-Cascade-SAS/OCCT/releases/tag/V8_0_2\r\n' : ''}${occt ? `Open CASCADE Technology 8.0.2 (LGPL-2.1 with exception) is contained unmodified in werkblick-cad.wasm;\r\nSource code: https://github.com/Open-Cascade-SAS/OCCT/releases/tag/V8_0_2\r\nThe runtime of Emscripten 7.0.5 (MIT) with musl (MIT) and libc++ (Apache-2.0 with LLVM exception) is contained as well.\r\n${readdirSync(occt).sort().map((f) => `\r\n${line}\r\n${f.slice(2, -4)}\r\n\r\n${readFileSync(join(occt, f), 'utf8').trim()}\r\n`).join('')}` : ''}\r\n`
  + list.map((p) => `${line}\r\n${p.name} ${p.version}  -  ${p.license}\r\n${p.url}\r\n\r\n${p.texts.join('\r\n\r\n')}\r\n`).join('\r\n'));
console.log(`${list.length} licences, without a text of their own: ${list.filter((p) => !p.texts.length).map((p) => `${p.name} (${p.license})`).join(', ') || '-'}`);
