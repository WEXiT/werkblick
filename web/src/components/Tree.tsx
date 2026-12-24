import { Box, ChevronDown, ChevronRight, Component, Eye, EyeOff, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as s from '../state';

const ROW = 26;

interface Row { doc: string; node: number; depth: number; name: string; leaves: string[]; branch: boolean; root: boolean }

export function Tree({ onOpen }: { onOpen(): void }) {
  const { docs, selected, hidden } = s.useStore();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);
  const list = useRef<HTMLDivElement>(null);
  const anchor = useRef(-1);

  useEffect(() => {
    const o = new ResizeObserver(() => setHeight(list.current?.clientHeight ?? 600));
    if (list.current) o.observe(list.current);
    return () => o.disconnect();
  }, []);

  const all = useMemo(() => docs.map(({ id, scene }) => {
    const children: number[][] = scene.nodes.map(() => []);
    const roots: number[] = [];
    scene.nodes.forEach((n, i) => (n.parent === null ? roots : children[n.parent]).push(i));
    const leaves: string[][] = scene.nodes.map(() => []);
    // Parents precede their children, so one backward pass collects all leaves.
    for (let i = scene.nodes.length - 1; i >= 0; i--) {
      if (scene.nodes[i].part !== null) leaves[i] = [`${id}:${i}`];
      const p = scene.nodes[i].parent;
      if (p !== null) for (const l of leaves[i]) leaves[p].push(l);
    }
    leaves.forEach((l) => l.reverse());
    return { id, scene, children, roots, leaves };
  }), [docs]);

  const rows = useMemo(() => {
    const out: Row[] = [], q = query.trim().toLowerCase();
    for (const d of all) {
      out.push({ doc: d.id, node: -1, depth: 0, name: d.scene.name, leaves: d.roots.flatMap((r) => d.leaves[r]), branch: true, root: true });
      if (closed.has(`${d.id}:-1`) && !q) continue;
      const visit = (i: number, depth: number) => {
        const name = d.scene.nodes[i].name, branch = d.children[i].length > 0;
        if (q) { if (name.toLowerCase().includes(q)) out.push({ doc: d.id, node: i, depth: 1, name, leaves: d.leaves[i], branch: false, root: false }); }
        else out.push({ doc: d.id, node: i, depth, name, leaves: d.leaves[i], branch, root: false });
        if (q || !closed.has(`${d.id}:${i}`)) d.children[i].forEach((c) => visit(c, depth + 1));
      };
      d.roots.forEach((r) => visit(r, 1));
    }
    return out;
  }, [all, closed, query]);

  // Selecting in 3D reveals the part in the tree.
  useEffect(() => {
    if (selected.size !== 1 || !list.current) return;
    const key = [...selected][0], i = rows.findIndex((r) => `${r.doc}:${r.node}` === key), el = list.current;
    if (i >= 0 && (i * ROW < el.scrollTop || (i + 1) * ROW > el.scrollTop + el.clientHeight)) el.scrollTop = i * ROW - el.clientHeight / 2;
  }, [selected]);

  const toggle = (k: string) => setClosed((c) => { const n = new Set(c); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const first = Math.max(0, Math.floor(scroll / ROW) - 8), last = Math.min(rows.length, first + Math.ceil(height / ROW) + 16);

  return (
    <aside className="panel tree" aria-label="Modellbaum">
      <h2>Modell</h2>
      {docs.length > 0 && <input type="search" placeholder="Bauteil suchen" aria-label="Bauteil suchen" value={query} onChange={(e) => setQuery(e.target.value)} />}
      <div className="rows" ref={list} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} role="tree">
        <div style={{ height: rows.length * ROW }}>
          {rows.slice(first, last).map((r, k) => {
            const key = `${r.doc}:${r.node}`, i = first + k;
            const on = r.leaves.length > 0 && r.leaves.every((l) => selected.has(l));
            const off = r.leaves.length > 0 && r.leaves.every((l) => hidden.has(l));
            return (
              <div key={key} role="treeitem" aria-selected={on} aria-level={r.depth + 1} className={`row${on ? ' on' : ''}${off ? ' off' : ''}${r.root ? ' root' : ''}`} style={{ top: i * ROW, paddingLeft: 4 + r.depth * 14 }}
                onClick={(e) => {
                  if (e.shiftKey && anchor.current >= 0) {
                    const [a, b] = [anchor.current, i].sort((x, y) => x - y);
                    s.select(rows.slice(a, b + 1).filter((x) => !x.root).flatMap((x) => x.leaves));
                    return;
                  }
                  anchor.current = i;
                  s.select(r.leaves, e.ctrlKey || e.metaKey ? 'toggle' : 'replace');
                }}
                onDoubleClick={() => s.getViewer()?.fit(new Set(r.leaves))}
              >
                {r.branch
                  ? <button className="twist" aria-label={closed.has(key) ? 'Aufklappen' : 'Zuklappen'} onClick={(e) => { e.stopPropagation(); toggle(key); }}>{closed.has(key) ? <ChevronRight /> : <ChevronDown />}</button>
                  : <span className="twist" />}
                {r.root ? null : r.branch ? <Component /> : <Box />}
                <span className="name" title={r.name}>{r.name}</span>
                <button aria-label={off ? `${r.name} einblenden` : `${r.name} ausblenden`} title={off ? 'Einblenden' : 'Ausblenden'} className="eye" onClick={(e) => { e.stopPropagation(); s.setHidden(r.leaves, !off); }}>{off ? <EyeOff /> : <Eye />}</button>
                {r.root && <button className="eye" aria-label={`${r.name} schließen`} title="Datei schließen" onClick={(e) => { e.stopPropagation(); s.closeDoc(r.doc); }}><X /></button>}
              </div>
            );
          })}
        </div>
        {!docs.length && <p className="note">Noch keine Datei geöffnet. <button className="link" onClick={onOpen}>Datei wählen</button></p>}
        {docs.length > 0 && query && rows.length === docs.length && <p className="note">Kein Bauteil heißt so.</p>}
      </div>
    </aside>
  );
}
