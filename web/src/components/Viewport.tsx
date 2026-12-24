import { Eraser, FileUp, MousePointer2, Ruler, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, host } from '#backend';
import type { Info, Vec3 } from '../api';
import type { Ref } from '../build';
import { ARROW, isShown, layout, notes, paintNotes, show, type Note } from '../callouts';
import { formatPoint } from '../format';
import { PALETTE, type Mark, type Tag } from '../tags';
import { offsets, placeOf, places } from '../labels';
import { BuildChoice } from './BuildPanel';
import { Colors } from './Colors';
import { coordsText } from './Inspector';
import { SectionBar } from './SectionBar';
import { Lasso } from './Lasso';
import { MoveBar } from './MoveBar';
import { KEEP, lookName } from '../materials';
import { buildSteps } from '../build';
import { clicks, detail, drawing, endOf, nameOf, preview, shownText, TOOLS, type Measurement } from '../measure';
import { figure, middle, placeAt } from '../placing';
import * as s from '../state';
import { arcPoints } from '../viewer/dimension';
import { keyOf } from '../viewer/model';
import type { Hit, PickFilter } from '../viewer/picking';
import { Viewer, type Theme } from '../viewer/viewer';
import { FILE, inside, METHODS, type MethodId } from '../frame';
import { locale, say, tr, type Text } from '../i18n';
import { Logo } from './About';

const FILTERS: Record<PickFilter, Text> = { auto: ['Automatic', 'Automatisch'], face: ['Faces', 'Flächen'], edge: ['Edges', 'Kanten'], point: ['Points', 'Punkte'] };
const STAGES: Record<string, Text> = {
  queued: ['Waiting', 'Wartet'], kernel: ['Loading CAD core (first time only)', 'CAD-Kern wird geladen (nur beim ersten Mal)'], read: ['Reading file', 'Datei wird gelesen'], transfer: ['Taking over geometry', 'Geometrie wird übernommen'], tessellate: ['Calculating display', 'Darstellung wird berechnet'], write: ['Saving', 'Wird gespeichert'], done: ['Loading', 'Wird geladen'],
};

function theme(): Theme {
  const c = getComputedStyle(document.documentElement), v = (n: string) => c.getPropertyValue(n).trim();
  return { top: v('--view-top'), bottom: v('--view-bottom'), edge: v('--view-edge'), accent: v('--accent'), pick: v('--pick'), measure: v('--measure'), cap: v('--view-cap'), radial: v('--view-shape') === 'radial' };
}

/** Where labels currently are, after avoiding each other. */
const spots = new Map<string, [number, number]>();
/** Middle of the texts on dimension lines */
const texts = new Map<string, { x: number; y: number }>();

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
      if (m.what) texts.set(m.id, { x, y });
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
        arrange: () => { const v = s.getViewer(); if (v) layout(v, s.live(s.useStore.getState())); },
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
    const x = s.live(s.useStore.getState()), v = s.getViewer();
    // A video shows one after another by itself.
    if (!v || x.recording !== null) return;
    show(v, x, x.active, x.built ? [{ id: 'built', active: true, lines: x.built.guides, points: x.built.points }] : []);
    const current = x.measurements.find((m) => m.id === x.active);
    s.getViewer()?.showPicks(x.picks.length ? x.picks : current?.picks ?? [], x.picks.length > 0);
  };
  // Longer or shorter texts may need other places.
  useEffect(redraw, [measurements, active, picks, st.built, st.recording === null, docs, settings.radius, settings.inch, settings.decimals, settings.language, st.frame, marks, tags, hidden, st.moves, st.shift, st.outdated]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.context')) s.openMenu(null); };
    addEventListener('pointerdown', close, true);
    addEventListener('keydown', close);
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('keydown', close); };
  }, [menu]);

  const steps = tool === 'select' || aim ? 1 : tool === 'frame' ? METHODS.find((m) => m.id === st.frameBy)!.steps.length : tool === 'build' ? clicks(tool, st.how) : TOOLS[tool].hint.length;
  const building = () => { const x = buildSteps(st.how)[Math.min(picks.length, steps - 1)]; return `${x.slot ? tr('To: ', 'Bis: ') : tr('From: ', 'Von: ')}${say(x.hint)}`; };
  const coat = st.brush.kind === 'material', glass = coat && s.clearBrush();
  const finish = st.brush.material === null ? tr('Remove material', 'Material entfernen') : st.brush.material !== KEEP ? lookName(`${st.brush.material}/${st.brush.texture}`) : st.brush.texture ? lookName(`none/${st.brush.texture}`) : tr('Surface as material', 'Struktur wie Material');
  const coating = `${finish}: ${glass ? tr('click a part', 'Bauteil anklicken') : st.brush.what === 'face' ? tr('click a face', 'Fläche anklicken') : tr('click an element', 'Element anklicken')}`;
  const hint = !docs.length ? null : st.home ? null : aim ? say(s.AIMS[aim].hint) : tool === 'select' ? null : tool === 'paint' ? (coat ? coating : st.brush.what === 'area' ? (st.lasso.length ? tr('Click corners, double-click closes', 'Ecken klicken, Doppelklick schließt') : tr('Outline the area corner by corner', 'Bereich Ecke für Ecke umranden')) : st.brush.what === 'face' ? tr('Click a face', 'Fläche anklicken') : tr('Click an element', 'Element anklicken')) : tool === 'decal' ? (st.decals.find((d) => d.id === st.decal)?.pick ? tr('Drag or click to move it', 'Ziehen oder klicken, um es zu versetzen') : tr('Click a place on the part', 'Stelle am Bauteil anklicken')) : tool === 'tag' ? (tags.length ? tr(`Click places: “${tags.find((t) => t.id === st.tag)?.name ?? ''}”`, `Stellen anklicken: „${tags.find((t) => t.id === st.tag)?.name ?? ''}“`) : tr('First create a tag on the right', 'Lege rechts zuerst einen Tag an')) : tool === 'move' && st.turning ? (st.selected.size ? tr('Drag a ring or choose an angle', 'An einem Ring ziehen oder Winkel wählen') : tr('Click the part you want to turn', 'Teil anklicken, das du drehen willst')) : tool === 'frame' ? say(s.nextStep(st).hint) : tool === 'build' ? building() : say(TOOLS[tool].hint[Math.min(picks.length, TOOLS[tool].hint.length - 1)]);
  const shown = notes(seen);
  const working = jobs.length > 0 || uploading > 0;
  const extensions = useMemo(() => formats.map((f) => f.name).join(', '), [formats]);

  return (
    <main className={`viewport${tool !== 'select' || aim ? ' measuring' : ''}`}>
      <div className={`stage${st.recording !== null ? ' recording' : ''}`}>
      <canvas ref={canvas} aria-label={tr('3D view', '3D-Ansicht')} />
      <svg className="leaders" aria-hidden>{shown.map((m) => <g key={m.id} className={m.kind} style={m.color ? { stroke: m.color, fill: m.color } : undefined} ref={(e) => { e ? leaders.current.set(m.id, e) : leaders.current.delete(m.id); }}>{m.side && <line className="halo" />}<line />{m.side && <path d={`M0 0L${ARROW[0]} ${-ARROW[1]}V${ARROW[1]}Z`} />}</g>)}</svg>
      <div className="labels">
        {shown.map((m) => {
          const attach = (e: HTMLElement | null) => { e ? labels.current.set(m.id, e) : labels.current.delete(m.id); };
          return m.id === editing ? <Editor key={m.id} m={m} place={place} attach={attach} /> : <Label key={m.id} m={m} active={m.id === active} place={place} attach={attach} />;
        })}
      </div>
      {tool !== 'select' && !aim && <Preview />}
      <Lasso />
      </div>

      {hint && <div className="hint">
        {steps > 1 && <span className="step">{tr('Step ', 'Schritt ')}{Math.min(picks.length, steps - 1) + 1}{tr(' of ', ' von ')}{steps}</span>}
        <strong>{hint}</strong>
        {tool === 'tag' && !aim && tags.length > 1 && <select aria-label="Tag" value={st.tag} onChange={(e) => { s.chooseTag(e.target.value); e.target.blur(); }}>{tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        {tool === 'frame' && !aim && <select className="narrow" aria-label={tr('Method', 'Verfahren')} value={st.frameBy} onChange={(e) => { s.setMethod(e.target.value as MethodId); e.target.blur(); }}>{METHODS.map((m) => <option key={m.id} value={m.id}>{say(m.name)}</option>)}</select>}
        {tool === 'build' && !aim && <BuildChoice />}
        {tool === 'center' && !aim && docs.some((d) => d.scene.nodes.filter((n) => n.part !== null).length > 1) && <div className="segments" role="radiogroup" aria-label={tr('Centre of what', 'Mittelpunkt wovon')}>
          <button role="radio" aria-checked={!st.whole} title={tr('Only the clicked part', 'Nur das angeklickte Teil')} onClick={() => s.setWhole(false)}>{tr('Part', 'Teil')}</button>
          <button role="radio" aria-checked={st.whole} title={tr('All parts of the same file together', 'Alle Teile derselben Datei zusammen')} onClick={() => s.setWhole(true)}>{tr('File', 'Datei')}</button>
        </div>}
        {tool !== 'select' && !aim && TOOLS[tool].filters.length > 1 && !(tool === 'frame' && s.nextStep(st).want === 'part') && <div className="segments" role="radiogroup" aria-label={tr('What to pick', 'Was wählen')}>
          {TOOLS[tool].filters.map((f) => <button key={f} role="radio" aria-checked={filter === f} onClick={() => s.setFilter(f)}>{say(FILTERS[f])}</button>)}
        </div>}
        {tool === 'move' && !aim && <MoveBar />}
        {tool === 'paint' && !aim && <>
          {!glass && <div className="segments" role="radiogroup" aria-label={tr('What to colour', 'Was einfärben')}>
            <button role="radio" aria-checked={st.brush.what === 'face'} title={tr('Only the clicked face', 'Nur die angeklickte Fläche')} onClick={() => s.setBrush({ what: 'face' })}>{tr('Face', 'Fläche')}</button>
            <button role="radio" aria-checked={st.brush.what === 'body'} title={tr('The whole connected body', 'Der ganze zusammenhängende Körper')} onClick={() => s.setBrush({ what: 'body' })}>{tr('Element', 'Element')}</button>
            {!coat && <button role="radio" aria-checked={st.brush.what === 'area'} title={tr('Polygon lasso: outline and colour an area', 'Polygon-Lasso: einen Bereich umranden und einfärben')} onClick={() => s.setBrush({ what: 'area' })}>Lasso</button>}
          </div>}
          {coat ? <button title={tr('Apply to the whole model', 'Auf das ganze Modell anwenden')} onClick={() => s.setMaterial(false)}>{tr('Everything', 'Alles')}</button> : <>
          <Colors value={st.brush.color} onPick={(color) => s.setBrush({ color })} />
          <button aria-pressed={st.brush.color === null} title={tr('Eraser: bring back the original colour', 'Radiergummi: ursprüngliche Farbe zurückholen')} onClick={() => s.setBrush({ color: st.brush.color === null ? PALETTE[0] : null })}><Eraser /></button>
          {st.brush.what === 'area' ? <>
            <button aria-pressed={st.brush.through} title={tr('Also colour what is hidden from here', 'Auch einfärben, was von hier aus verdeckt ist')} onClick={() => s.setBrush({ through: !st.brush.through })}>{tr('Hidden parts too', 'Auch Verdecktes')}</button>
            {st.lasso.length > 0 && <button disabled={st.lasso.length < 3 || busy} title={tr('Close lasso (Enter)', 'Lasso schließen (Eingabetaste)')} onClick={() => void s.closeLasso()}>{tr('Done', 'Fertig')}</button>}
          </> : <button title={tr('Colour the whole model with this colour', 'Das ganze Modell mit dieser Farbe einfärben')} onClick={() => s.colourAll(st.brush.color)}>{tr('Everything', 'Alles')}</button>}
          </>}
        </>}
        <button title={tr('End (Esc)', 'Beenden (Esc)')} onClick={() => (aim ? s.setAim(null) : s.setTool('select'))}><X /></button>
      </div>}

      {docs.length > 0 && st.section.on && !st.home && !st.showing && st.recording === null && !working && <SectionBar />}

      {docs.length > 0 && st.home && !working && <div className="empty over">
        <h1><Logo /></h1>
        <p>{tr('Measure CAD and 3D files in the browser. Your model is still open.', 'CAD- und 3D-Dateien im Browser messen. Dein Modell ist noch geöffnet.')}</p>
        <p className="note ellipsis">{docs.map((d) => d.scene.name).join(', ')}</p>
        <button className="primary" autoFocus onClick={() => s.useStore.setState({ home: false })}>{tr('Back to the model', 'Zurück zum Modell')}</button>
        <div className="buttons"><button onClick={onOpen}>{tr('Open another file as well', 'Weitere Datei dazu öffnen')}</button>{api.source && <button onClick={() => { void s.openDemo(); }}>{tr('Open demo model', 'Demo-Modell öffnen')}</button>}<button onClick={s.closeAll}>{tr('Close all files', 'Alle Dateien schließen')}</button></div>
      </div>}

      {!docs.length && !working && !error && <div className="empty">
        <div className="mark"><Logo /></div>
        <h1>{tr('Open a part and measure it', 'Bauteil öffnen und messen')}</h1>
        <p>{say(host.accepts)}{tr(': drop it here or choose it.', ' hierher ziehen oder auswählen.')}</p>
        <div className="buttons"><button className="primary" onClick={onOpen}>{tr('Choose file', 'Datei auswählen')}</button>{api.source && <button title={tr('A finished example with measurements, colours and materials', 'Ein fertiges Beispiel mit Maßen, Farben und Materialien')} onClick={() => void s.openDemo()}>{tr('Open demo model', 'Demo-Modell öffnen')}</button>}</div>
        <ol className="start">
          <li><FileUp /><b>{tr('Open', 'Öffnen')}</b>{tr('Choose a file', 'Datei auswählen')}</li>
          <li><Ruler /><b>{tr('Choose a tool', 'Werkzeug wählen')}</b>{tr('For example Distance', 'Zum Beispiel Abstand')}</li>
          <li><MousePointer2 /><b>{tr('Click', 'Klicken')}</b>{tr('The measurement stays', 'Das Maß bleibt stehen')}</li>
        </ol>
        {extensions && <p className="note">{tr('Supported: ', 'Unterstützt: ')}{extensions}</p>}
      </div>}
      {error && <div className="empty"><h1>{tr('No 3D display possible', 'Keine 3D-Darstellung möglich')}</h1><p>{tr('The browser does not provide WebGL 2. Update the graphics driver or switch on hardware acceleration in the browser.', 'Der Browser stellt kein WebGL 2 bereit. Aktualisiere den Grafiktreiber oder schalte die Hardwarebeschleunigung im Browser ein.')}</p></div>}

      {working && <div className="jobs">
        {uploading > 0 && <div className="job"><span>{tr('Taking over file', 'Datei wird übernommen')}</span><progress /></div>}
        {jobs.map((j) => <div className="job" key={j.id}>
          <span className="ellipsis">{j.name}</span><small>{say(STAGES[j.stage] ?? j.stage)}</small>
          {j.progress > 0 && j.stage !== 'done' ? <progress value={j.progress} /> : <progress />}
          <button onClick={() => s.cancelJob(j.id)}>{tr('Cancel', 'Abbrechen')}</button>
        </div>)}
      </div>}

      {st.recording !== null && <div className="shield"><div className="jobs"><div className="job" role="status">
        <span>{st.filming === 'tour' ? tr('Creating measuring video', 'Messvideo wird erstellt') : tr('Creating 360° video', '360°-Video wird erstellt')}</span><small>{Math.round(st.recording * 100)} %</small>
        <progress value={st.recording} />
        <button autoFocus onClick={s.stopVideo}>{tr('Cancel', 'Abbrechen')}</button>
      </div></div></div>}

      <footer className="statusbar">
        <Pointed idle={busy ? tool === 'paint' ? tr('Colouring …', 'Wird eingefärbt …') : tr('Measuring …', 'Wird gemessen …') : docs.length ? tool === 'move' ? st.turning ? tr('Drag a ring: turn about this axis, drag a part: turn about the vertical axis, drag beside it: turn the view', 'Ring ziehen: um diese Achse drehen, Teil ziehen: um die Hochachse drehen, daneben ziehen: Ansicht drehen') : tr('Drag a part: move it, drag beside it: turn the view, drag an arrow: only in one direction', 'Teil ziehen: verschieben, daneben ziehen: Ansicht drehen, Pfeil ziehen: nur in eine Richtung') : tr('Drag left: turn, drag right: move, wheel: zoom', 'Links ziehen: drehen, rechts ziehen: schieben, Mausrad: zoomen') : tr('Ready', 'Bereit')} busy={busy} />
        {docs.length > 0 && <span className="num optional">{docs.reduce((a, d) => a + d.scene.nodes.filter((n) => n.part !== null).length, 0).toLocaleString(locale())} {docs.length === 1 && docs[0].scene.nodes.filter((n) => n.part !== null).length === 1 ? tr('part', 'Teil') : tr('parts', 'Teile')}</span>}
        {st.frame !== FILE && <button className="num link" title={tr('Coordinates refer to your own coordinate system. Click to change it.', 'Koordinaten beziehen sich auf dein eigenes Koordinatensystem. Klicken zum Ändern.')} onClick={() => s.setTool('frame')}>{tr('Own origin', 'Eigener Nullpunkt')}</button>}
        <span className="num">{settings.inch ? 'in' : 'mm'}</span>
        <span className="num">{settings.radius ? 'R' : 'Ø'}</span>
      </footer>

      {menu && (menu.measurement ? <MeasureMenu id={menu.measurement} x={menu.x} y={menu.y} /> : menu.mark ? <MarkMenu id={menu.mark} x={menu.x} y={menu.y} /> : menu.memo ? <MemoMenu id={menu.memo} x={menu.x} y={menu.y} /> : <Context hit={menu.hit ?? null} x={menu.x} y={menu.y} close={() => s.openMenu(null)} />)}
    </main>
  );
}

/** Shows what a click would measure, beside the element under the mouse. */
function Preview() {
  const hit = s.useHover((x) => x.hit), { settings, frame, tool, picks, how } = s.useStore();
  const [found, setFound] = useState<{ tool: string; picks: typeof picks; how: typeof how; m: Measurement | null; end: Ref | null } | null>(null);
  const wanted = useRef<Hit | null>(null), running = useRef(false);
  useEffect(() => {
    wanted.current = hit;
    if (running.current) return;
    running.current = true;
    void (async () => {
      // One question at a time, and always the latest: the mouse is faster than some answers.
      for (let h = wanted.current; h; h = wanted.current === h ? null : wanted.current) {
        const x = s.useStore.getState();
        const all = [...x.picks, h.pick], m = x.busy ? null : await preview(x.tool, all, x.frame, x.how).catch(() => null);
        // The end a click would complete, such as an intersection
        const end = x.busy || m || x.tool !== 'build' || x.built ? null : await endOf(x.how, 0, all).catch(() => null);
        setFound(m || end ? { tool: x.tool, picks: x.picks, how: x.how, m, end } : null);
      }
      running.current = false;
    })();
  }, [hit, tool, picks, frame, how]);
  const v = s.getViewer(), now = hit && found?.tool === tool && found.picks === picks && found.how === how ? found : null, m = now?.m ?? null, end = now?.end ?? null;
  useEffect(() => {
    if (!m) return v?.showTrial(end?.guides ?? [], end?.points ?? []);
    const { what, lines, guides = [], arc, points } = drawing(m, settings);
    v?.showTrial([...lines, ...guides, ...(what?.kind === 'line' ? [[what.a, what.b]] : []), ...(arc ? [arcPoints(arc)] : [])], what?.kind === 'round' ? [what.center] : m.tool === 'element' ? [] : points.filter((p) => picks.every((q) => q.point.some((c, i) => Math.abs(c - p[i]) > 1e-4))));
  }, [m, end, settings.radius]);
  useEffect(() => () => s.getViewer()?.showTrial([], []), []);
  if (!v || !hit || !now) return null;
  const p = v.project(hit.pick.point);
  return <div className="preview" style={{ transform: `translate(${p.x + 16}px, ${p.y + 18}px)` }}>{m ? <>{say(m.variants[m.variant]?.name ?? m.title)}<b>{shownText(m, settings, frame)}</b></> : say(end!.name)}</div>;
}

function Pointed({ idle, busy }: { idle: string; busy: boolean }) {
  const hit = s.useHover((x) => x.hit), settings = s.useStore((x) => x.settings), tool = s.useStore((x) => x.tool), frame = s.useStore((x) => x.frame);
  return <>
    <span className="what ellipsis">{hit && !busy ? <>{tool !== 'select' && <b>{say(hit.label)}</b>}{s.leafName(hit.leaf)}</> : idle}</span>
    {hit && <span className="num optional">{formatPoint(inside(hit.pick.point, frame), settings)}</span>}
  </>;
}

/** Entry field in place of a note's label. */
function Editor({ m, attach, place }: { m: Note; attach(e: HTMLElement | null): void; place(): void }) {
  useEffect(place);
  return (
    <input ref={attach} className="label memo" aria-label={m.kind === 'mark' ? tr('Text of the mark', 'Text der Markierung') : tr('Note', 'Notiz')} placeholder={m.empty ?? tr('Enter note', 'Notiz eingeben')} style={m.color ? { borderColor: m.color } : undefined} maxLength={120} autoFocus value={m.text}
      onChange={(e) => s.writeMemo(m.id, e.target.value)} onBlur={() => s.finishMemo(m.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
  );
}

function Label({ m, active, attach, place }: { m: Note; active: boolean; attach(e: HTMLElement | null): void; place(): void }) {
  const drag = useRef<{ x: number; y: number; o: [number, number]; at?: { x: number; y: number }; moved: boolean } | null>(null);
  useEffect(place);
  const open = () => { if (m.kind === 'measurement') s.activate(m.id); else s.editMemo(m.id); };
  return (
    <button ref={attach} className={`label${active ? ' on' : ''}${m.kind === 'mark' ? ' tag' : m.kind === 'memo' ? ' memo' : ''}`} style={m.color ? { borderColor: m.color } : undefined}
      onContextMenu={(e) => { e.preventDefault(); s.openMenu({ x: e.clientX, y: e.clientY, [m.kind]: m.id }); }}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, o: spots.get(m.id) ?? [0, -20], at: m.what && texts.get(m.id), moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.moved ||= Math.hypot(dx, dy) > 3;
        if (!d.moved) return;
        const v = s.getViewer();
        if (m.what && d.at && v) {
          // The dimension line comes along.
          const to = placeAt(m.what, v, d.at.x + dx, d.at.y + dy);
          if (to) places.set(m.id, to);
          v.touch();
        } else offsets.set(m.id, [d.o[0] + dx, d.o[1] + dy]);
        place();
      }}
      onPointerUp={() => { if (drag.current && !drag.current.moved) open(); drag.current = null; }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } }}
    >{m.text}{m.more && <small>{m.more}</small>}</button>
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
    const { lines: straight, points, arc, what } = drawing(m, settings), at = what && placeOf(m.id);
    const lines: Vec3[][] = [...straight, ...(arc ? [arcPoints(arc)] : []), ...(what && at ? figure(what, at, v.pixelAt(middle(what))).lines : [])];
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
  const { measurements, settings, active, frame } = s.useStore();
  const m = measurements.find((q) => q.id === id), [naming, setNaming] = useState(false);
  if (!m) return null;
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { run(); s.openMenu(null); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      <p className="note ellipsis">{nameOf(m)}: {shownText(m, settings, frame)}</p>
      {naming
        ? <input className="rename" autoFocus aria-label={tr('Name', 'Name')} placeholder={tr('Enter a name', 'Namen eingeben')} maxLength={60} value={m.name ? say(m.name) : ''} onChange={(e) => s.patchMeasurement(id, { name: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') s.openMenu(null); }} />
        : <button role="menuitem" onClick={() => setNaming(true)}>{m.name ? tr('Rename', 'Umbenennen') : tr('Give it a name', 'Namen geben')}</button>}
      {item(tr('Delete', 'Löschen'), () => s.removeMeasurement(id))}
      {item(isShown(m, active) ? tr('Hide', 'Ausblenden') : tr('Show', 'Einblenden'), () => s.patchMeasurement(id, { hidden: isShown(m, active) }))}
      {!!detail(m, settings, frame) && <button role="menuitemcheckbox" aria-checked={!!m.coords} onClick={() => { s.patchMeasurement(id, { coords: !m.coords }); s.openMenu(null); }}>{coordsText(m)}</button>}
      {m.tool === 'element' && item(tr('Measure distance from here', 'Abstand von hier messen'), () => s.measureFrom(m.picks[0]))}
      {['point', 'center', 'circle3'].includes(m.tool) && item(tr('Set origin here', 'Nullpunkt hierher setzen'), () => s.setFrame({ ...frame, origin: m.anchor }))}
      <hr />
      {item(tr('Delete all measurements', 'Alle Maße löschen'), s.clearMeasurements)}
    </Popup>
  );
}

function TagItems({ current, pick }: { current?: string; pick(tag: string): void }) {
  const tags = s.useStore((v) => v.tags);
  return <>{tags.map((t) => <button key={t.id} role="menuitemradio" aria-checked={t.id === current} onClick={() => pick(t.id)}><i className="dot" style={{ background: t.color }} />{t.name || tr('Unnamed', 'Ohne Namen')}</button>)}</>;
}

function MarkMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const m = s.useStore((v) => v.marks.find((q: Mark) => q.id === id)), t = s.useStore((v) => v.tags.find((q: Tag) => q.id === m?.tag));
  if (!m || !t) return null;
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { run(); s.openMenu(null); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      <p className="note ellipsis">{tr('Mark: ', 'Markierung: ')}{t.name}</p>
      {item(tr('Change text', 'Text ändern'), () => s.editMemo(id))}
      {item(tr('Delete mark', 'Markierung löschen'), () => s.unmark(id))}
      {item(tr(`Hide texts of “${t.name}”`, `Texte von „${t.name}“ ausblenden`), () => s.patchTag(t.id, { text: false }))}
      <hr />
      <p className="note">{tr('Other tag', 'Anderer Tag')}</p>
      <TagItems current={m.tag} pick={(tag) => { s.retag(id, tag); s.openMenu(null); }} />
    </Popup>
  );
}

function MemoMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const item = (text: string, run: () => void) => <button role="menuitem" onClick={() => { s.openMenu(null); run(); }}>{text}</button>;
  return (
    <Popup x={x} y={y}>
      {item(tr('Edit note', 'Notiz bearbeiten'), () => s.editMemo(id))}
      {item(tr('Delete note', 'Notiz löschen'), () => s.removeMemo(id))}
      {item(tr('Delete all notes', 'Alle Notizen löschen'), () => s.useStore.setState({ memos: [], editing: null }))}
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
        <p className="note ellipsis">{keys.size > 1 ? tr(`${keys.size} parts`, `${keys.size} Bauteile`) : s.leafName(leaf)}</p>
        {item(tr('Size and weight', 'Größe und Gewicht'), () => { s.setTool('select'); s.select([...keys]); })}
        {item(tr('Hide', 'Ausblenden'), () => s.setHidden(keys, true))}
        {item(tr('Show only this', 'Nur dies zeigen'), () => s.isolate(keys))}
        {item(tr('Transparent on/off', 'Transparent ein/aus'), () => s.toggleGhost(keys))}
        {section.on && item([...keys].every((k) => uncut.has(k)) ? tr('Cut again', 'Wieder schneiden') : tr('Leave out of the section', 'Vom Schnitt ausnehmen'), () => s.toggleUncut(keys))}
        {api.place && item(tr('Move', 'Verschieben'), () => { s.setMover(false); s.select([...keys]); })}
        {api.place && item(tr('Turn', 'Drehen'), () => { s.setMover(true); s.select([...keys]); })}
        {[...keys].some((k) => moves.has(k)) && item(tr('Back to original place', 'An ursprünglichen Platz zurück'), () => s.putBack(keys))}
        {item(tr('Fit', 'Einpassen'), () => s.getViewer()?.fit(keys))}
        {item(tr('Pin a note here', 'Notiz hier anheften'), () => s.addMemo(hit!.pick))}
        <hr />
        {face && <>
          <p className="note">{tr('Mark here', 'Hier markieren')}</p>
          <TagItems pick={(tag) => { void s.mark(face, tag); close(); }} />
          {marked && item(tr('Delete mark of this face', 'Markierung dieser Fläche löschen'), () => s.unmark(marked.id))}
          <hr />
          {item(tr('Look straight at this face', 'Gerade auf diese Fläche schauen'), () => s.getViewer()?.face(face.normal!))}
          {section.on && item(tr('Section parallel to this face', 'Schnitt parallel zu dieser Fläche'), () => s.alignSection(face))}
          <hr />
        </>}
        {face && <>
          <p className="note">{tr('Colour face', 'Fläche einfärben')}</p>
          <Colors value={faces.get(key!)?.get(face.index)} onPick={(color) => s.paintAt(face, { color, what: 'face' })} />
        </>}
        <p className="note">{tr('Colour part', 'Bauteil einfärben')}</p>
        <Colors value={paint.get(key!)} onPick={(c) => s.colour(c, keys)} />
        {[...keys].some((k) => paint.has(k) || faces.has(k)) && item(tr('Original colour', 'Originalfarbe'), () => s.colour(null, keys))}
        <hr />
      </>}
      {item(tr('Show everything', 'Alles einblenden'), s.showAll)}
      {item(tr('Fit everything', 'Alles einpassen'), () => s.getViewer()?.fit())}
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
