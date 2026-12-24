import { Axis3d, Copy, Crosshair, Download, Eye, EyeOff, Image, Plus, RotateCcw, Ruler, Slash, Square, Trash2, Weight, X } from 'lucide-react';
import { Fragment, useEffect, type ReactNode } from 'react';
import type { Vec3 } from '../api';
import { convert, format, formatPoint, MAX_DECIMALS, unitOf, type Quantity } from '../format';
import { DENSITIES } from '../materials';
import { deltas, detail, mainText, nameOf, sum, type Measurement } from '../measure';
import * as s from '../state';
import { StagePanel } from './Stage';
import { TagPanel } from './Tags';
import { ICONS, type Measuring } from './Toolbar';
import { saveImage } from './Viewport';
import { blend, locale, say, tr, type Text } from '../i18n';
import { inside } from '../frame';
import { FramePanel } from './FramePanel';
import { BuildPanel } from './BuildPanel';
import { along, direction } from './SectionBar';

export function Inspector() {
  const { section, sumItems, selected, tool, docs, marks, views, memos, measurements, staging, brush } = s.useStore(), painting = tool === 'paint' && brush.kind === 'color';
  return (
    <aside className="panel inspector" aria-label={tr('Measurements', 'Messwerte')}>
      {staging && docs.length > 0 && <StagePanel />}
      {section.on && <SectionPanel />}
      {painting && <PaintPanel />}
      {tool === 'frame' && <FramePanel />}
      {tool === 'build' && <BuildPanel />}
      {(tool === 'tag' || marks.length > 0) && <TagPanel />}
      {memos.length > 0 && <MemoPanel />}
      {views.length > 0 && <ViewPanel />}
      {tool === 'sum' && sumItems.length > 0 && <SumPanel />}
      {selected.size > 0 && <PartPanel />}
      {docs.length > 0 && !measurements.length && !selected.size && !section.on && !staging && tool !== 'tag' && tool !== 'note' && tool !== 'paint' && tool !== 'frame' && tool !== 'build' ? <Guide /> : (!staging || measurements.length > 0) && <MeasurementList />}
    </aside>
  );
}

/** First steps, until something has been measured. */
function Guide() {
  const start = (title: string, text: string, icon: ReactNode, on: boolean, run: () => void) =>
    <button aria-pressed={on} onClick={run}>{icon}<span><b>{title}</b>{text}</span></button>;
  const tool = s.useStore((x) => x.tool);
  return (
    <section className="guide">
      <h2>{tr('What would you like to measure?', 'Was möchtest du messen?')}</h2>
      {CHOICES.map(([t, title, text]) => <Fragment key={t}>{start(say(title), say(text), ICONS[t], tool === t, () => s.setTool(t))}</Fragment>)}
      {start(tr('Size or weight', 'Größe oder Gewicht'), tr('Click the part', 'Das Bauteil anklicken'), <Weight />, false, s.showPart)}
      <p className="note">{tr('First choose what you want to measure, then click the model. “Mouse” or Esc stops measuring.', 'Wähle zuerst, was du messen möchtest, und klicke dann ins Modell. Mit „Maus“ oder Esc hörst du auf zu messen.')}</p>
    </section>
  );
}
const CHOICES: [Measuring, Text, Text][] = [
  ['element', ['Hole, edge or face', 'Loch, Kante oder Fläche'], ['Click once', 'Einmal anklicken']], ['distance', ['Distance', 'Abstand'], ['Click two places', 'Zwei Stellen anklicken']],
  ['build', ['Build a dimension', 'Maß bauen'], ['Hole centre to wall, intersection, symmetry', 'Kreismitte zu Wand, Schnittpunkt, Symmetrie']], ['angle', ['Angle', 'Winkel'], ['Click two faces or edges', 'Zwei Flächen oder Kanten anklicken']], ['wall', ['Wall thickness', 'Wandstärke'], ['Click both sides of the wall', 'Beide Seiten der Wand anklicken']],
  ['center', ['Centre of the part', 'Mittelpunkt des Bauteils'], ['Click the part', 'Das Bauteil anklicken']],
];


function Rows({ rows }: { rows: { label: Text; value: number; quantity: Quantity }[] }) {
  const units = s.useStore((x) => x.settings);
  return <dl>{rows.map((r) => <div key={say(r.label)}><dt>{say(r.label)}</dt><dd>{format(r.value, r.quantity, units)}</dd></div>)}</dl>;
}

const Exact = ({ on, mesh }: { on: boolean; mesh?: string }) =>
  <span className={`badge${on ? '' : ' approx'}`} title={on ? tr('Calculated from the exact CAD geometry', 'Aus der exakten CAD-Geometrie berechnet') : mesh ?? tr('Determined from the triangle mesh or a free point', 'Aus dem Dreiecksnetz oder einem freien Punkt bestimmt')}>{on ? tr('exact', 'exakt') : tr('Mesh', 'Netz')}</span>;

function MeasurementList() {
  const { measurements, active, settings, docs, canSave, marks, memos, frame } = s.useStore();
  return (
    <section className="grow">
      <h2>{tr('Measurements', 'Messwerte')}{measurements.length + marks.length + memos.length > 0 && <span className="actions">
        {canSave && <>
          <button title={tr('Save measurements as a table (CSV)', 'Messwerte als Tabelle (CSV) speichern')} onClick={exportCsv}><Download /></button>
          <button title={tr('Save view as picture', 'Ansicht als Bild speichern')} onClick={() => saveImage()}><Image /></button>
        </>}
        {measurements.length > 0 && <button title={tr('Delete all measurements', 'Alle Messwerte löschen')} onClick={s.clearMeasurements}><Trash2 /></button>}
      </span>}</h2>
      {!measurements.length && <p className="note">{docs.length ? tr('Your measurements appear here.', 'Hier erscheinen deine Maße.') : tr('Open a file to measure.', 'Öffne eine Datei, um zu messen.')}</p>}
      {measurements.length > 0 && <ol className="list">
        {[...measurements].reverse().map((m) => (
          <li key={m.id} onContextMenu={(e) => { if (!(e.target as HTMLElement).closest('input')) { e.preventDefault(); s.openMenu({ x: e.clientX, y: e.clientY, measurement: m.id }); } }} className={`${m.id === active ? 'on' : ''}${m.hidden ? ' off' : ''}`}>
            <button className="head" aria-expanded={m.id === active} onClick={() => s.activate(m.id === active ? null : m.id)}>
              <span className="title">{nameOf(m)}{m.sub && <small>{say(m.sub.label)} {format(m.sub.value, m.sub.quantity, settings)}</small>}</span>
              <span className="value">{m.text ? 'XYZ' : mainText(m, settings)}</span>
            </button>
            {m.id === active && <div className="body">
              <input className="rename" aria-label={tr('Name', 'Name')} title={tr('The name is also shown in the model', 'Der Name steht auch im Modell')} placeholder={tr('Enter a name', 'Namen eingeben')} maxLength={60} value={m.name ? say(m.name) : ''} onChange={(e) => s.patchMeasurement(m.id, { name: e.target.value })} />
              {m.variants.length > 1 && <div className="variants" role="radiogroup" aria-label={tr('Way of measuring', 'Messart')}>
                {m.variants.map((v, i) => <button key={say(v.name)} role="radio" aria-checked={i === m.variant} onClick={() => s.setVariant(m.id, i)}><span>{say(v.name)}</span>{!m.text && <span>{format(v.value, m.main.quantity, settings)}</span>}</button>)}
              </div>}
              <Rows rows={[...deltas(m, frame), ...m.rows]} />
              {!!detail(m, settings, frame) && <label className="check"><input type="checkbox" checked={!!m.coords} onChange={(e) => s.patchMeasurement(m.id, { coords: e.target.checked })} />{coordsText(m)}</label>}
              {['point', 'center', 'circle3'].includes(m.tool) && <button className="wide" onClick={() => s.setFrame({ ...frame, origin: m.anchor })}><Axis3d />{tr('Set origin here', 'Nullpunkt hierher setzen')}</button>}
              {m.tool === 'element' && <button className="wide" onClick={() => s.measureFrom(m.picks[0])}><Ruler />{tr('Measure distance from here', 'Abstand von hier messen')}</button>}
              <div className="foot">
                <Exact on={m.exact} />
                <span className="actions">
                  <button title={m.hidden ? tr('Show measurement', 'Maß einblenden') : tr('Hide measurement', 'Maß ausblenden')} onClick={() => s.patchMeasurement(m.id, { hidden: !m.hidden })}>{m.hidden ? <EyeOff /> : <Eye />}</button>
                  <button title={tr('Copy values', 'Werte kopieren')} onClick={() => copy(m)}><Copy /></button>
                  <button title={tr('Delete measurement (Del)', 'Messwert löschen (Entf)')} onClick={() => s.removeMeasurement(m.id)}><X /></button>
                </span>
              </div>
            </div>}
          </li>
        ))}
        </ol>}
    </section>
  );
}

/** What can be shown below the value in the model */
export const coordsText = (m: Measurement) => (m.round ? tr('Show coordinates of the centre in the model', 'Koordinaten der Mitte im Modell zeigen') : tr('Show parts in X, Y and Z in the model', 'Anteile in X, Y und Z im Modell zeigen'));

const allRows = (m: Measurement, f = s.useStore.getState().frame) => (m.text
  // Every centre with its own coordinates
  ? m.variants.length ? m.variants.flatMap((v) => (v.rows ?? []).map((r) => ({ ...r, label: blend(v.name, ', ', r.label) }))) : m.rows
  : [...m.variants.map((v) => ({ label: v.name, value: v.value, quantity: m.main.quantity })), ...deltas(m, f), ...m.rows]);

function copy(m: Measurement) {
  const u = s.useStore.getState().settings;
  const text = [nameOf(m), ...allRows(m).map((r) => `${say(r.label)}\t${format(r.value, r.quantity, u)}`)].join('\n');
  // Without https there is no clipboard.
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => s.toast(tr('Values copied.', 'Werte kopiert.')), () => s.toast(tr('The browser prevented copying.', 'Kopieren wurde vom Browser verhindert.'), 'error'));
}

function exportCsv() {
  const { measurements, marks, memos, tags, settings: u } = s.useStore.getState();
  // Quotes doubled; a leading apostrophe keeps names from being run as formulas.
  const cell = (t: string) => `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`;
  // What spreadsheets expect in each language
  const split = tr(',', ';');
  const lines = [[tr('No.', 'Nr.'), tr('Measurement', 'Messung'), tr('Parts', 'Bauteile'), tr('Quantity', 'Größe'), tr('Value', 'Wert'), tr('Unit', 'Einheit'), tr('Accuracy', 'Genauigkeit')].map(cell).join(split)];
  measurements.forEach((m, i) => {
    const parts = [...new Set(m.picks.map(s.leafName))].join(', ');
    for (const r of allRows(m)) {
      const value = (Math.round(convert(r.value, r.quantity, u) * 1e6) / 1e6 || 0).toLocaleString(locale(), { useGrouping: false, maximumFractionDigits: MAX_DECIMALS });
      lines.push([String(i + 1), cell(nameOf(m)), cell(parts), cell(say(r.label)), value, cell(unitOf(r.quantity, u)), cell(m.exact ? tr('exact', 'exakt') : tr('Mesh', 'Netz'))].join(split));
    }
  });
  marks.forEach((m, i) => {
    const area = m.area === null ? '' : convert(m.area, 'area', u).toLocaleString(locale(), { useGrouping: false, maximumFractionDigits: MAX_DECIMALS });
    lines.push([String(measurements.length + i + 1), cell(tags.find((t) => t.id === m.tag)?.name ?? ''), cell(s.leafName(m.pick)), cell(tr('Marked face', 'Markierte Fläche')), area, cell(unitOf('area', u)), cell(m.exact ? tr('exact', 'exakt') : tr('Mesh', 'Netz'))].join(split));
  });
  memos.filter((m) => m.text.trim()).forEach((m, i) => lines.push([String(measurements.length + marks.length + i + 1), cell(m.text), cell(s.leafName(m.pick)), cell(tr('Note', 'Notiz')), '', '""', '""'].join(split)));
  void s.save(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }), tr('Measurements.csv', 'Messwerte.csv'));
}

function PaintPanel() {
  const { paint, faces, areas } = s.useStore();
  return (
    <section>
      <h2>{tr('Colour', 'Farbe')}<span className="actions"><button title={tr('Stop colouring (Esc)', 'Einfärben beenden (Esc)')} onClick={() => s.setTool('select')}><X /></button></span></h2>
      <p className="note">{tr('Choose a colour above the model, then click a face or an element. With the lasso you outline an area of your own. The eraser brings back the original colour.', 'Wähle über dem Modell eine Farbe und klicke dann auf eine Fläche oder ein Element. Mit dem Lasso umrandest du einen eigenen Bereich. Der Radiergummi bringt die ursprüngliche Farbe zurück.')}</p>
      <button className="wide" onClick={s.colourParts}>{tr('A colour of its own for every part', 'Jedes Bauteil in eigener Farbe')}</button>
      <button className="wide" disabled={!paint.size && !faces.size && !areas.size} onClick={() => s.colourAll(null)}>{tr('Everything back to original colours', 'Alles auf Originalfarben')}</button>
      <button className="wide" onClick={() => { s.setTool('select'); s.setStaging(true); }}>{tr('Real materials', 'Echte Materialien')}</button>
    </section>
  );
}

function MemoPanel() {
  const memos = s.useStore((x) => x.memos);
  return (
    <section>
      <h2>{tr('Notes', 'Notizen')}<span className="actions"><button title={tr('Delete all notes', 'Alle Notizen löschen')} onClick={() => s.useStore.setState({ memos: [], editing: null })}><Trash2 /></button></span></h2>
      <ul className="names">
        {memos.map((m) => <li key={m.id}>
          <input aria-label={tr('Note', 'Notiz')} value={m.text} maxLength={120} onChange={(e) => s.writeMemo(m.id, e.target.value)} onBlur={() => s.finishMemo(m.id)} />
          <button title={tr('Delete note', 'Notiz löschen')} onClick={() => s.removeMemo(m.id)}><X /></button>
        </li>)}
      </ul>
    </section>
  );
}

function ViewPanel() {
  const views = s.useStore((x) => x.views);
  return (
    <section>
      <h2>{tr('Saved views', 'Gespeicherte Ansichten')}<span className="actions"><button title={tr('Save current view (V)', 'Aktuelle Ansicht speichern (V)')} onClick={s.saveView}><Plus /></button></span></h2>
      <ul className="names">
        {views.map((v) => <li key={v.id}>
          <button title={tr('Show view', 'Ansicht zeigen')} aria-label={tr(`Show ${v.name}`, `${v.name} zeigen`)} onClick={() => s.showView(v.id)}><Eye /></button>
          <input aria-label={tr('Name of the view', 'Name der Ansicht')} value={v.name} maxLength={60} onChange={(e) => s.renameView(v.id, e.target.value)} />
          <button title={tr('Delete view', 'Ansicht löschen')} onClick={() => s.removeView(v.id)}><X /></button>
        </li>)}
      </ul>
    </section>
  );
}

function SumPanel() {
  const items = s.useStore((x) => x.sumItems), units = s.useStore((x) => x.settings);
  const m = sum(items);
  return (
    <section>
      <h2>{say(m.title)}</h2>
      <p className="big">{format(m.main.value, m.main.quantity, units)}</p>
      <button className="wide" onClick={s.commitSum}>{tr('Use this value', 'Messwert übernehmen')}</button>
    </section>
  );
}

function PartPanel() {
  const { selected, properties, settings, ghost, moves, frame } = s.useStore();
  useEffect(() => {
    const t = setTimeout(() => void s.loadProperties(), 120);
    return () => clearTimeout(t);
  }, [selected, moves, frame]);
  const p = properties?.data;
  const size = (v: Vec3) => v.map((x) => format(x, 'length', settings)).join(' × ');
  const name = selected.size === 1 ? s.leafName(s.parse([...selected][0]) as never) : tr(`${selected.size} parts`, `${selected.size} Bauteile`);
  let body: ReactNode = <p className="note">{tr('Calculating …', 'Wird berechnet …')}</p>;
  if (properties?.error) body = <p className="note">{properties.error}</p>;
  else if (p) body = <>
    <dl className="stack">
      <div><dt>{tr('Overall size X × Y × Z', 'Hüllmaß X × Y × Z')}</dt><dd>{size(p.box.size)}</dd></div>
      {p.minimalBox && <div><dt title={tr('Determined from the display mesh', 'Aus dem Darstellungsnetz bestimmt')}>{tr('Smallest rotated box (approximate)', 'Kleinste gedrehte Hüllbox (Näherung)')}</dt><dd>≈ {size(p.minimalBox.size)}</dd></div>}
      <div><dt>{tr('Centre of mass', 'Schwerpunkt')}</dt><dd>{formatPoint(inside(p.centroid, frame), settings)}</dd></div>
    </dl>
    <Rows rows={[...(p.volume !== null ? [{ label: tr('Volume', 'Volumen'), value: p.volume, quantity: 'volume' as Quantity }] : []), { label: tr('Surface', 'Oberfläche'), value: p.area, quantity: 'area' }]} />
    {p.volume === null
      ? <p className="note">{tr('No volume: the body is not closed.', 'Kein Volumen: Der Körper ist nicht geschlossen.')}</p>
      : <><label className="line">{tr('Material', 'Material')}
          <select value={settings.density} onChange={(e) => s.setSettings({ density: Number(e.target.value) })}>
            <option value={0}>{tr('not chosen', 'nicht gewählt')}</option>
            {DENSITIES.map(([n, d]) => <option key={say(n)} value={d}>{say(n)} ({d.toLocaleString(locale())} g/cm³)</option>)}
          </select></label>
        {settings.density > 0 && <Rows rows={[{ label: tr('Mass', 'Masse'), value: (p.volume / 1000) * settings.density, quantity: 'mass' }]} />}</>}
    <div className="foot"><Exact on={p.exact} mesh={tr('Calculated from the triangle mesh', 'Aus dem Dreiecksnetz berechnet')} /></div>
  </>;
  return (
    <section>
      <h2><span className="ellipsis" title={name}>{name}</span></h2>
      <div className="buttons">
        <button onClick={() => { s.setHidden(selected, true); s.select([]); }}>{tr('Hide', 'Ausblenden')}</button>
        <button onClick={() => s.isolate(selected)}>{tr('Only this', 'Nur dies')}</button>
        <button aria-pressed={[...selected].every((k) => ghost.has(k))} onClick={() => s.toggleGhost(selected)}>{tr('Transparent', 'Transparent')}</button>
      </div>
      {body}
    </section>
  );
}

function SectionPanel() {
  const { section: c, aim, frame } = s.useStore();
  const tilt = (label: string, field: 'tiltA' | 'tiltB') => (
    <label className="slide">{label}
      <input type="range" min={-90} max={90} step={1} value={c[field]} onChange={(e) => s.setSection({ [field]: Number(e.target.value) })} />
      <output>{c[field]}°</output>
    </label>
  );
  const pick = (to: s.Aim, name: string, title: string, icon: ReactNode) => <button title={title} aria-pressed={aim === to} onClick={() => s.setAim(aim === to ? null : to)}>{icon}{name}</button>;
  const check = (name: string, on: boolean, set: (on: boolean) => Partial<s.Section>) => <label className="check"><input type="checkbox" checked={on} onChange={(e) => s.setSection({ ...set(e.target.checked), offset: c.offset })} />{name}</label>;
  return (
    <section className="cut">
      <h2>{tr('Section', 'Schnitt')}<span className="actions"><button title={tr('Start again: through the middle, everything as at first', 'Neu beginnen: durch die Mitte, alles wie am Anfang')} onClick={s.resetSection}><RotateCcw /></button><button title={tr('End section (S)', 'Schnitt beenden (S)')} onClick={() => s.setSection({ on: false })}><X /></button></span></h2>
      <h3>{tr('Which way?', 'Welche Richtung?')}</h3>
      <div className="ways" role="radiogroup" aria-label={tr('Direction', 'Richtung')}>
        {frame.axes.map((a, i) => <button key={i} role="radio" aria-checked={along(c, a)} onClick={() => s.cutAcross(a)}><b className={'xyz'[i]}>{'XYZ'[i]}</b>{direction(i)}</button>)}
      </div>
      <h3>{tr('Where exactly?', 'Wo genau?')}</h3>
      <div className="kinds">
        {pick('section-point', tr('Through hole, point', 'Durch Loch, Punkt'), tr('Click a hole or a place: the section goes right through it', 'Loch oder Stelle anklicken: Der Schnitt geht genau hindurch'), <Crosshair />)}
        {pick('section-face', tr('Along a face', 'Entlang Fläche'), tr('Section parallel to a face', 'Schnitt parallel zu einer Fläche'), <Square />)}
        {pick('section-edge', tr('Across an edge', 'Quer zu Kante'), tr('Section at right angles through an edge', 'Schnitt senkrecht durch eine Kante'), <Slash />)}
        <button title={tr('Measure on the cut surface as anywhere else', 'Auf der Schnittfläche messen wie überall')} onClick={() => s.setTool('distance')}><Ruler />{tr('Measure in it', 'Darin messen')}</button>
      </div>
      <p className="note">{tr('Below the model you move the section with the slider or a number. In the model you can drag the red arrow.', 'Unter dem Modell verschiebst du den Schnitt mit dem Regler oder einer Zahl. Im Modell kannst du am roten Pfeil ziehen.')}</p>
      <h3>{tr('Display', 'Anzeige')}</h3>
      {check(tr('Show what is cut away like glass', 'Abgeschnittenes gläsern zeigen'), !!c.rest, (rest) => ({ rest, ...(rest && { only: false }) }))}
      {check(tr('Hatch the cut surface', 'Schnittfläche schraffieren'), c.hatch !== false, (hatch) => ({ hatch }))}
      {check(tr('Show only the cut surface', 'Nur die Schnittfläche zeigen'), c.only, (only) => ({ only, ...(only && { rest: false }) }))}
      {check(tr('Show walls to drag', 'Ziehbare Wände zeigen'), c.walls, (walls) => ({ walls }))}
      <details open={!!(c.tiltA || c.tiltB) || undefined}>
        <summary>{tr('Cut at an angle', 'Schräg schneiden')}</summary>
        {tilt(tr('Tilt 1', 'Neigung 1'), 'tiltA')}
        {tilt(tr('Tilt 2', 'Neigung 2'), 'tiltB')}
      </details>
      {c.area !== null && <Rows rows={[{ label: tr('Cut surface (approximate)', 'Schnittfläche (Näherung)'), value: c.area, quantity: 'area' }]} />}
    </section>
  );
}
