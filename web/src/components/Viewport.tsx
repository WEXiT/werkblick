import { Eraser, FileUp, MousePointer2, Ruler, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, host } from '#backend';
import type { Info } from '../api';
import { ARROW, isShown, labelText, layout, notes, paintNotes, type Note } from '../callouts';
import { formatPoint } from '../format';
import { PALETTE, type Mark, type Tag } from '../tags';
import { offsets } from '../labels';
import { Colors } from './Colors';
import { Lasso } from './Lasso';
import { MoveBar } from './MoveBar';
import { KEEP, lookName, STRUCTURES } from '../materials';
import { drawing, preview, TOOLS, type Measurement } from '../measure';
import * as s from '../state';
import { arcPoints } from '../viewer/dimension';
import { keyOf } from '../viewer/model';
import type { Hit, PickFilter } from '../viewer/picking';
import { Viewer, type Theme } from '../viewer/viewer';

const FILTERS: Record<PickFilter, string> = { auto: 'Automatisch', face: 'Flächen', edge: 'Kanten', point: 'Punkte' };
const STAGES: Record<string, string> = {
  queued: 'Wartet', kernel: 'CAD-Kern wird geladen (nur beim ersten Mal)', read: 'Datei wird gelesen', transfer: 'Geometrie wird übernommen', tessellate: 'Darstellung wird berechnet', write: 'Wird gespeichert', done: 'Wird geladen',
};

function theme(): Theme {
  const c = getComputedStyle(document.documentElement), v = (n: string) => c.getPropertyValue(n).trim();
  return { top: v('--view-top'), bottom: v('--view-bottom'), edge: v('--view-edge'), accent: v('--accent'), pick: v('--pick'), measure: v('--measure'), cap: v('--view-cap'), radial: v('--view-shape') === 'radial' };
}

/** Where labels currently are, after avoiding each other. */
const spots = new Map<string, [number, number]>();

export function Viewport({ onOpen, formats }: { onOpen(): void; formats: Info['formats'] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const leaders = useRef(new Map<string, SVGGElement>());
  const st = s.useStore();
  const seen = s.live(st);
  const { measurements, active, settings, tool, picks, filter, docs, jobs, uploading, busy, menu, aim, marks, tags, hidden, editing } = st;
  const [error, setError] = useState(false);

  const place = () => {
    const v = s.getViewer();
    if (!v) return;
    for (const { note: m, x, y, dx, dy, off, back } of layout(v, s.live(s.useStore.getState()))) {
      const el = labels.current.get(m.id), leader = leaders.current.get(m.id);
      if (!el || !leader) continue;
      spots.set(m.id, [dx, dy]);
      el.style.transform = `translate(${x + dx}px, ${y + dy}px) translate(-50%, -50%)`;
      el.style.visibility = leader.style.visibility = off ? 'hidden' : 'visible';
      el.classList.toggle('back', back);
      leader.classList.toggle('back', back);
      leader.setAttribute('transform', `translate(${x} ${y}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`);
      for (const l of leader.querySelectorAll('line')) l.setAttribute('x2', String(Math.hypot(dx, dy)));
    }
  };

  useEffect(() => {
    let v: Viewer;
    try {
      v = new Viewer(canvas.current!, {
        hover: (hit) => s.useHover.setState({ hit }),
        click: (hit, e) => { s.openMenu(null); void s.click(hit, e); },
        menu: (hit, x, y) => s.openMenu({ hit, x, y, measurement: lineAt(x, y) }),
        wall: s.wallEvent,
        decal: s.placeDecal,
        grab: s.grab,
        move: s.drag,
        drop: s.drop,
        pictures: () => s.useStore.setState((x) => ({ decals: [...x.decals] })),
        frame: place,
      });
    } catch {
      setError(true);
      return;
    }
    v.setTheme(theme());
    s.attachViewer(v);
    const o = new MutationObserver(() => { v.setTheme(theme()); void s.refreshSection(); redraw(); });
    o.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-view'] });
    return () => { o.disconnect(); s.attachViewer(null); v.dispose(); };
  }, []);

  const redraw = () => {
    const x = s.live(s.useStore.getState()), once = new Map(x.marks.map((m) => [`${m.pick.doc}:${m.pick.node}:${m.pick.kind}:${m.pick.kind === 'point' ? m.id : m.pick.index}`, m]));
    s.getViewer()?.draw(x.measurements.filter((m) => isShown(m, x.active)).map((m) => ({ ...drawing(m, x.settings), id: m.id, active: m.id === x.active })));
    const colors = new Map(x.tags.filter((t) => !t.hidden).map((t) => [t.id, t.color]));
    s.getViewer()?.showMarks([...once.values()].flatMap((m) => (colors.has(m.tag) ? [{ pick: m.pick, color: colors.get(m.tag)! }] : [])));
    const current = x.measurements.find((m) => m.id === x.active);
    s.getViewer()?.showPicks(x.picks.length ? x.picks : current?.picks ?? [], x.picks.length > 0);
  };
  useEffect(redraw, [measurements, active, picks, docs, settings.radius, marks, tags, hidden, st.moves, st.shift, st.outdated]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.context')) s.openMenu(null); };
    addEventListener('pointerdown', close, true);
    addEventListener('keydown', close);
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('keydown', close); };
  }, [menu]);

  const steps = tool === 'select' || aim ? 1 : TOOLS[tool].hint.length;
  const coat = st.brush.kind === 'material', glass = coat && s.clearBrush();
  const hint = !docs.length ? null : aim ? s.AIMS[aim].hint : tool === 'select' ? null : tool === 'paint' ? (coat ? `${st.brush.material === null ? 'Material entfernen' : st.brush.material !== KEEP ? lookName(`${st.brush.material}/${st.brush.texture}`) : st.brush.texture ? lookName(`none/${st.brush.texture}`) : `Struktur ${STRUCTURES[0].name}`}: ${glass ? 'Bauteil' : st.brush.what === 'face' ? 'Fläche' : 'Element'} anklicken` : st.brush.what === 'area' ? (st.lasso.length ? 'Ecken klicken, Doppelklick schließt' : 'Bereich Ecke für Ecke umranden') : st.brush.what === 'face' ? 'Fläche anklicken' : 'Element anklicken') : tool === 'decal' ? (st.decals.find((d) => d.id === st.decal)?.pick ? 'Ziehen oder klicken, um es zu versetzen' : 'Stelle am Bauteil anklicken') : tool === 'tag' ? (tags.length ? `Stellen anklicken: „${tags.find((t) => t.id === st.tag)?.name ?? ''}“` : 'Lege rechts zuerst einen Tag an') : tool === 'move' && st.turning ? (st.selected.size ? 'An einem Ring ziehen oder Winkel wählen' : 'Teil anklicken, das du drehen willst') : TOOLS[tool].hint[Math.min(picks.length, TOOLS[tool].hint.length - 1)];
  const shown = notes(seen);
  const working = jobs.length > 0 || uploading > 0;
  const extensions = useMemo(() => formats.map((f) => f.name).join(', '), [formats]);

  return (
    <main className={`viewport${tool !== 'select' || aim ? ' measuring' : ''}`}>
      <div className={`stage${st.recording !== null ? ' recording' : ''}`}>
      <canvas ref={canvas} aria-label="3D-Ansicht" />
      <svg className="leaders" aria-hidden>{shown.map((m) => <g key={m.id} className={m.kind} style={m.color ? { stroke: m.color, fill: m.color } : undefined} ref={(e) => { e ? leaders.current.set(m.id, e) : leaders.current.delete(m.id); }}>{m.side && <line className="halo" />}<line />{m.side && <path d={`M0 0L${ARROW[0]} ${-ARROW[1]}V${ARROW[1]}Z`} />}</g>)}</svg>
      <div className="labels">
        {shown.map((m) => {
          const attach = (e: HTMLElement | null) => { e ? labels.current.set(m.id, e) : labels.current.delete(m.id); };
          return m.id === editing ? <Editor key={m.id} m={m} place={place} attach={attach} /> : <Label key={m.id} m={m} active={m.id === active} place={place} attach={attach} />;
        })}
      </div>
      {tool === 'element' && !aim && <Preview />}
      <Lasso />
      </div>

      {hint && <div className="hint">
        {steps > 1 && <span className="step">Schritt {Math.min(picks.length, steps - 1) + 1} von {steps}</span>}
        <strong>{hint}</strong>
        {tool === 'tag' && !aim && tags.length > 1 && <select aria-label="Tag" value={st.tag} onChange={(e) => { s.chooseTag(e.target.value); e.target.blur(); }}>{tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        {tool !== 'select' && !aim && TOOLS[tool].filters.length > 1 && <div className="segments" role="radiogroup" aria-label="Was wählen">
          {TOOLS[tool].filters.map((f) => <button key={f} role="radio" aria-checked={filter === f} onClick={() => s.setFilter(f)}>{FILTERS[f]}</button>)}
        </div>}
        {tool === 'move' && !aim && <MoveBar />}
        {tool === 'paint' && !aim && <>
          {!glass && <div className="segments" role="radiogroup" aria-label="Was einfärben">
            <button role="radio" aria-checked={st.brush.what === 'face'} title="Nur die angeklickte Fläche" onClick={() => s.setBrush({ what: 'face' })}>Fläche</button>
            <button role="radio" aria-checked={st.brush.what === 'body'} title="Der ganze zusammenhängende Körper" onClick={() => s.setBrush({ what: 'body' })}>Element</button>
            {!coat && <button role="radio" aria-checked={st.brush.what === 'area'} title="Polygon-Lasso: einen Bereich umranden und einfärben" onClick={() => s.setBrush({ what: 'area' })}>Lasso</button>}
          </div>}
          {coat ? <button title="Auf das ganze Modell anwenden" onClick={() => s.setMaterial(false)}>Alles</button> : <>
          <Colors value={st.brush.color} onPick={(color) => s.setBrush({ color })} />
          <button aria-pressed={st.brush.color === null} title="Radiergummi: ursprüngliche Farbe zurückholen" onClick={() => s.setBrush({ color: st.brush.color === null ? PALETTE[0] : null })}><Eraser /></button>
          {st.brush.what === 'area' ? <>
            <button aria-pressed={st.brush.through} title="Auch einfärben, was von hier aus verdeckt ist" onClick={() => s.setBrush({ through: !st.brush.through })}>Auch Verdecktes</button>
            {st.lasso.length > 0 && <button disabled={st.lasso.length < 3 || busy} title="Lasso schließen (Eingabetaste)" onClick={() => void s.closeLasso()}>Fertig</button>}
          </> : <button title="Das ganze Modell mit dieser Farbe einfärben" onClick={() => s.colourAll(st.brush.color)}>Alles</button>}
          </>}
        </>}
        <button title="Beenden (Esc)" onClick={() => (aim ? s.setAim(null) : s.setTool('select'))}><X /></button>
      </div>}

      {!docs.length && !working && !error && <div className="empty">
        <h1>Bauteil öffnen und messen</h1>
        <p>{host.accepts} hierher ziehen oder auswählen.</p>
        <button className="primary" onClick={onOpen}>Datei auswählen</button>
        <ol className="start">
          <li><FileUp /><b>Öffnen</b>Datei auswählen</li>
          <li><Ruler /><b>Werkzeug wählen</b>Zum Beispiel Abstand</li>
          <li><MousePointer2 /><b>Klicken</b>Das Maß bleibt stehen</li>
        </ol>
        {extensions && <p className="note">Unterstützt: {extensions}</p>}
      </div>}
      {error && <div className="empty"><h1>Keine 3D-Darstellung möglich</h1><p>Der Browser stellt kein WebGL 2 bereit. Aktualisiere den Grafiktreiber oder schalte die Hardwarebeschleunigung im Browser ein.</p></div>}

      {working && <div className="jobs">
        {uploading > 0 && <div className="job"><span>Datei wird übernommen</span><progress /></div>}
        {jobs.map((j) => <div className="job" key={j.id}>
          <span className="ellipsis">{j.name}</span><small>{STAGES[j.stage] ?? j.stage}</small>
          {j.progress > 0 && j.stage !== 'done' ? <progress value={j.progress} /> : <progress />}
          <button onClick={() => s.cancelJob(j.id)}>Abbrechen</button>
        </div>)}
      </div>}

      {st.recording !== null && <div className="shield"><div className="jobs"><div className="job" role="status">
        <span>360°-Video wird erstellt</span><small>{Math.round(st.recording * 100)} %</small>
        <progress value={st.recording} />
        <button autoFocus onClick={s.stopVideo}>Abbrechen</button>
      </div></div></div>}

      <footer className="statusbar">
        <Pointed idle={busy ? tool === 'paint' ? 'Wird eingefärbt …' : 'Wird gemessen …' : docs.length ? tool === 'move' ? st.turning ? 'Ring ziehen: um diese Achse drehen, Teil ziehen: um die Hochachse drehen, daneben ziehen: Ansicht drehen' : 'Teil ziehen: verschieben, daneben ziehen: Ansicht drehen, Pfeil ziehen: nur in eine Richtung' : 'Links ziehen: drehen, rechts ziehen: schieben, Mausrad: zoomen' : 'Bereit'} busy={busy} />
        {docs.length > 0 && <span className="num optional">{docs.reduce((a, d) => a + d.scene.nodes.filter((n) => n.part !== null).length, 0).toLocaleString('de-DE')} {docs.length === 1 && docs[0].scene.nodes.filter((n) => n.part !== null).length === 1 ? 'Teil' : 'Teile'}</span>}
        <span className="num">{settings.inch ? 'in' : 'mm'}</span>
        <span className="num">{settings.radius ? 'R' : 'Ø'}</span>
      </footer>

      {menu && (menu.measurement ? <MeasureMenu id={menu.measurement} x={menu.x} y={menu.y} /> : menu.mark ? <MarkMenu id={menu.mark} x={menu.x} y={menu.y} /> : menu.memo ? <MemoMenu id={menu.memo} x={menu.x} y={menu.y} /> : <Context hit={menu.hit ?? null} x={menu.x} y={menu.y} close={() => s.openMenu(null)} />)}
    </main>
  );
}

/** Shows what a click would measure, beside the element under the mouse. */
function Preview() {
  const hit = s.useHover((x) => x.hit), settings = s.useStore((x) => x.settings);
  const [found, setFound] = useState<{ hit: Hit; m: Measurement } | null>(null);
  useEffect(() => {
    if (!hit || (hit.pick.kind !== 'face' && hit.pick.kind !== 'edge')) return;
    let current = true;
    // Only where the mouse comes to rest
    const t = setTimeout(() => preview(hit.pick).then((m) => { if (current) setFound({ hit, m }); }, () => {}), 60);
    return () => { current = false; clearTimeout(t); };
  }, [hit]);
  const v = s.getViewer();
  if (!v || !hit || found?.hit !== hit) return null;
  const p = v.project(hit.pick.point);
  return <div className="preview" style={{ transform: `translate(${p.x + 16}px, ${p.y + 18}px)` }}>{found.m.title}<b>{labelText(found.m, settings)}</b></div>;
}

function Pointed({ idle, busy }: { idle: string; busy: boolean }) {
  const hit = s.useHover((x) => x.hit), settings = s.useStore((x) => x.settings), tool = s.useStore((x) => x.tool);
  return <>
    <span className="what ellipsis">{hit && !busy ? <>{tool !== 'select' && <b>{hit.label}</b>}{s.leafName(hit.leaf)}</> : idle}</span>
    {hit && <span className="num optional">{formatPoint(hit.pick.point, settings)}</span>}
  </>;
}

/** Entry field in place of a note's label. */
function Editor({ m, attach, place }: { m: Note; attach(e: HTMLElement | null): void; place(): void }) {
  useEffect(place);
  return (
    <input ref={attach} className="label memo" aria-label={m.kind === 'mark' ? 'Text der Markierung' : 'Notiz'} placeholder={m.empty ?? 'Notiz eingeben'} style={m.color ? { borderColor: m.color } : undefined} maxLength={120} autoFocus value={m.text}
      onChange={(e) => s.writeMemo(m.id, e.target.value)} onBlur={() => s.finishMemo(m.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
  );
}

function Label({ m, active, attach, place }: { m: Note; active: boolean; attach(e: HTMLElement | null): void; place(): void }) {
  const drag = useRef<{ x: number; y: number; o: [number, number]; moved: boolean } | null>(null);
  useEffect(place);
  const open = () => { if (m.kind === 'measurement') s.activate(m.id); else s.editMemo(m.id); };
  return (
    <button ref={attach} className={`label${active ? ' on' : ''}${m.kind === 'mark' ? ' tag' : m.kind === 'memo' ? ' memo' : ''}`} style={m.color ? { borderColor: m.color } : undefined}
      onContextMenu={(e) => { e.preventDefault(); s.openMenu({ x: e.clientX, y: e.clientY, [m.kind]: m.id }); }}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, o: spots.get(m.id) ?? [0, -20], moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.moved ||= Math.hypot(dx, dy) > 3;
        if (d.moved) { offsets.set(m.id, [d.o[0] + dx, d.o[1] + dy]); place(); }
      }}
      onPointerUp={() => { if (drag.current && !drag.current.moved) open(); drag.current = null; }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } }}
    >{m.text}</button>
  );
}

/** Dimension line under the mouse, if any. */
function lineAt(clientX: number, clientY: number): string | undefined {
  const v = s.getViewer(), box = document.querySelector('.stage')?.getBoundingClientRect();
  if (!v || !box) return undefined;
  const { measurements, active, settings } = s.useStore.getState(), x = clientX - box.left, y = clientY - box.top;
  let best: string | undefined, distance = 7;
  for (const m of measurements) {
    if (!isShown(m, active)) continue;
    const { lines: straight, points, arc } = drawing(m, settings), lines = arc ? [...straight, arcPoints(arc)] : straight;
    for (const line of lines.length ? lines : points.map((p) => [p, p])) {
      const p = line.map((q) => v.project(q));
      for (let i = 0; i + 1 < p.length; i++) {
        const [a, b] = [p[i], p[i + 1]], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
        const t = l > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0;
        const d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
        if (d < distance) { distance = d; best = m.id; }
      }
    }
  }
  return best;
}

function MeasureMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const { measurements, settings, active } = s.useStore();
  const m = measurements.find((q) => q.id === id);
  if (!m) return null;
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { run(); s.openMenu(null); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      <p className="note ellipsis">{m.title}: {labelText(m, settings)}</p>
      {item('Löschen', () => s.removeMeasurement(id))}
      {item(isShown(m, active) ? 'Ausblenden' : 'Einblenden', () => s.patchMeasurement(id, { hidden: isShown(m, active) }))}
      {m.tool === 'element' && item('Abstand von hier messen', () => s.measureFrom(m.picks[0]))}
      <hr />
      {item('Alle Maße löschen', s.clearMeasurements)}
    </Popup>
  );
}

function TagItems({ current, pick }: { current?: string; pick(tag: string): void }) {
  const tags = s.useStore((v) => v.tags);
  return <>{tags.map((t) => <button key={t.id} role="menuitemradio" aria-checked={t.id === current} onClick={() => pick(t.id)}><i className="dot" style={{ background: t.color }} />{t.name || 'Ohne Namen'}</button>)}</>;
}

function MarkMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const m = s.useStore((v) => v.marks.find((q: Mark) => q.id === id)), t = s.useStore((v) => v.tags.find((q: Tag) => q.id === m?.tag));
  if (!m || !t) return null;
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { run(); s.openMenu(null); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      <p className="note ellipsis">Markierung: {t.name}</p>
      {item('Text ändern', () => s.editMemo(id))}
      {item('Markierung löschen', () => s.unmark(id))}
      {item(`Texte von „${t.name}“ ausblenden`, () => s.patchTag(t.id, { text: false }))}
      <hr />
      <p className="note">Anderer Tag</p>
      <TagItems current={m.tag} pick={(tag) => { s.retag(id, tag); s.openMenu(null); }} />
    </Popup>
  );
}

function MemoMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { s.openMenu(null); run(); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      {item('Notiz bearbeiten', () => s.editMemo(id))}
      {item('Notiz löschen', () => s.removeMemo(id))}
      {item('Alle Notizen löschen', () => s.useStore.setState({ memos: [], editing: null }))}
    </Popup>
  );
}

/** Context menu that stays inside the window, whatever its height. */
function Popup({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = ref.current!;
    e.style.left = `${Math.max(4, Math.min(x, innerWidth - e.offsetWidth - 4))}px`;
    e.style.top = `${Math.max(4, Math.min(y, innerHeight - e.offsetHeight - 4))}px`;
  }); // every time: entries may come and go
  return <div ref={ref} className="popup context" role="menu">{children}</div>;
}

function Context({ hit, x, y, close }: { hit: Hit | null; x: number; y: number; close(): void }) {
  const { selected, paint, faces, marks, section, uncut, moves } = s.useStore(), leaf = hit?.leaf ?? null, face = hit?.pick.kind === 'face' ? hit.pick : null;
  const marked = face && marks.find((m) => m.pick.doc === face.doc && m.pick.node === face.node && m.pick.index === face.index);
  const key = leaf && keyOf(leaf);
  // Acts on the whole selection if the clicked part belongs to it.
  const keys: ReadonlySet<string> = key ? (selected.has(key) ? selected : new Set([key])) : new Set();
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { run(); close(); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      {leaf && <>
        <p className="note ellipsis">{keys.size > 1 ? `${keys.size} Bauteile` : s.leafName(leaf)}</p>
        {item('Größe und Gewicht', () => { s.setTool('select'); s.select([...keys]); })}
        {item('Ausblenden', () => s.setHidden(keys, true))}
        {item('Nur dies zeigen', () => s.isolate(keys))}
        {item('Transparent ein/aus', () => s.toggleGhost(keys))}
        {section.on && item([...keys].every((k) => uncut.has(k)) ? 'Wieder schneiden' : 'Vom Schnitt ausnehmen', () => s.toggleUncut(keys))}
        {api.place && item('Verschieben', () => { s.setMover(false); s.select([...keys]); })}
        {api.place && item('Drehen', () => { s.setMover(true); s.select([...keys]); })}
        {[...keys].some((k) => moves.has(k)) && item('An ursprünglichen Platz zurück', () => s.putBack(keys))}
        {item('Einpassen', () => s.getViewer()?.fit(keys))}
        {item('Notiz hier anheften', () => s.addMemo(hit!.pick))}
        <hr />
        {face && <>
          <p className="note">Hier markieren</p>
          <TagItems pick={(tag) => { void s.mark(face, tag); close(); }} />
          {marked && item('Markierung dieser Fläche löschen', () => s.unmark(marked.id))}
          <hr />
          {item('Gerade auf diese Fläche schauen', () => s.getViewer()?.face(face.normal!))}
          {section.on && item('Schnitt parallel zu dieser Fläche', () => s.alignSection(face))}
          <hr />
        </>}
        {face && <>
          <p className="note">Fläche einfärben</p>
          <Colors value={faces.get(key!)?.get(face.index)} onPick={(color) => s.paintAt(face, { color, what: 'face' })} />
        </>}
        <p className="note">Bauteil einfärben</p>
        <Colors value={paint.get(key!)} onPick={(c) => s.colour(c, keys)} />
        {[...keys].some((k) => paint.has(k) || faces.has(k)) && item('Originalfarbe', () => s.colour(null, keys))}
        <hr />
      </>}
      {item('Alles einblenden', s.showAll)}
      {item('Alles einpassen', () => s.getViewer()?.fit())}
    </Popup>
  );
}

export function saveImage(clear = false, labels = true) {
  const v = s.getViewer();
  if (!v) return;
  v.photo(clear, labels, (ctx, k) => {
    paintNotes(ctx, k, v, s.live(s.useStore.getState()));
  }).toBlob((b) => { if (b) void s.save(b, 'Werkblick.png'); }, 'image/png');
}
