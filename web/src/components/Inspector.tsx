import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Copy, Download, Eye, EyeOff, FlipHorizontal2, Image, Plus, Ruler, Trash2, Weight, X } from 'lucide-react';
import { Fragment, useEffect, type ReactNode } from 'react';
import type { Vec3 } from '../api';
import { convert, format, formatPoint, MAX_DECIMALS, unitOf, type Quantity } from '../format';
import { DENSITIES } from '../materials';
import { deltas, mainText, sum, type Measurement } from '../measure';
import * as s from '../state';
import { StagePanel } from './Stage';
import { TagPanel } from './Tags';
import { ICONS, type Measuring } from './Toolbar';
import { saveImage } from './Viewport';

export function Inspector() {
  const { section, sumItems, selected, tool, docs, marks, views, memos, measurements, staging, brush } = s.useStore(), painting = tool === 'paint' && brush.kind === 'color';
  return (
    <aside className="panel inspector" aria-label="Messwerte">
      {staging && docs.length > 0 && <StagePanel />}
      {section.on && <SectionPanel />}
      {painting && <PaintPanel />}
      {(tool === 'tag' || marks.length > 0) && <TagPanel />}
      {memos.length > 0 && <MemoPanel />}
      {views.length > 0 && <ViewPanel />}
      {tool === 'sum' && sumItems.length > 0 && <SumPanel />}
      {selected.size > 0 && <PartPanel />}
      {docs.length > 0 && !measurements.length && !selected.size && !section.on && !staging && tool !== 'tag' && tool !== 'note' && tool !== 'paint' ? <Guide /> : (!staging || measurements.length > 0) && <MeasurementList />}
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
      <h2>Was möchtest du messen?</h2>
      {CHOICES.map(([t, title, text]) => <Fragment key={t}>{start(title, text, ICONS[t], tool === t, () => s.setTool(t))}</Fragment>)}
      {start('Größe oder Gewicht', 'Das Bauteil anklicken', <Weight />, false, s.showPart)}
      <p className="note">Wähle zuerst, was du messen möchtest, und klicke dann ins Modell. Mit „Maus“ oder Esc hörst du auf zu messen.</p>
    </section>
  );
}
const CHOICES: [Measuring, string, string][] = [
  ['element', 'Loch, Kante oder Fläche', 'Einmal anklicken'], ['distance', 'Abstand', 'Zwei Stellen anklicken'],
  ['angle', 'Winkel', 'Zwei Flächen oder Kanten anklicken'], ['wall', 'Wandstärke', 'Beide Seiten der Wand anklicken'],
];


function Rows({ rows }: { rows: { label: string; value: number; quantity: Quantity }[] }) {
  const units = s.useStore((x) => x.settings);
  return <dl>{rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{format(r.value, r.quantity, units)}</dd></div>)}</dl>;
}

const Exact = ({ on, mesh }: { on: boolean; mesh?: string }) =>
  <span className={`badge${on ? '' : ' approx'}`} title={on ? 'Aus der exakten CAD-Geometrie berechnet' : mesh ?? 'Aus dem Dreiecksnetz oder einem freien Punkt bestimmt'}>{on ? 'exakt' : 'Netz'}</span>;

function MeasurementList() {
  const { measurements, active, settings, docs, canSave, marks, memos } = s.useStore();
  return (
    <section className="grow">
      <h2>Messwerte{measurements.length + marks.length + memos.length > 0 && <span className="actions">
        {canSave && <>
          <button title="Messwerte als Tabelle (CSV) speichern" onClick={exportCsv}><Download /></button>
          <button title="Ansicht als Bild speichern" onClick={() => saveImage()}><Image /></button>
        </>}
        {measurements.length > 0 && <button title="Alle Messwerte löschen" onClick={s.clearMeasurements}><Trash2 /></button>}
      </span>}</h2>
      {!measurements.length && <p className="note">{docs.length ? 'Hier erscheinen deine Maße.' : 'Öffne eine Datei, um zu messen.'}</p>}
      {measurements.length > 0 && <ol className="list">
        {[...measurements].reverse().map((m) => (
          <li key={m.id} onContextMenu={(e) => { if (!(e.target as HTMLElement).closest('input')) { e.preventDefault(); s.openMenu({ x: e.clientX, y: e.clientY, measurement: m.id }); } }} className={`${m.id === active ? 'on' : ''}${m.hidden ? ' off' : ''}`}>
            <button className="head" aria-expanded={m.id === active} onClick={() => s.activate(m.id === active ? null : m.id)}>
              <span className="title">{m.title}{m.sub && <small>{m.sub.label} {format(m.sub.value, m.sub.quantity, settings)}</small>}</span>
              <span className="value">{m.text ? 'XYZ' : mainText(m, settings)}</span>
            </button>
            {m.id === active && <div className="body">
              <input className="rename" aria-label="Bezeichnung" value={m.title} onChange={(e) => s.patchMeasurement(m.id, { title: e.target.value })} />
              {m.variants.length > 1 && <div className="variants" role="radiogroup" aria-label="Messart">
                {m.variants.map((v, i) => <button key={v.name} role="radio" aria-checked={i === m.variant} onClick={() => s.setVariant(m.id, i)}><span>{v.name}</span><span>{format(v.value, m.main.quantity, settings)}</span></button>)}
              </div>}
              <Rows rows={[...deltas(m), ...m.rows]} />
              {m.tool === 'element' && <button className="wide" onClick={() => s.measureFrom(m.picks[0])}><Ruler />Abstand von hier messen</button>}
              <div className="foot">
                <Exact on={m.exact} />
                <span className="actions">
                  <button title={m.hidden ? 'Maß einblenden' : 'Maß ausblenden'} onClick={() => s.patchMeasurement(m.id, { hidden: !m.hidden })}>{m.hidden ? <EyeOff /> : <Eye />}</button>
                  <button title="Werte kopieren" onClick={() => copy(m)}><Copy /></button>
                  <button title="Messwert löschen (Entf)" onClick={() => s.removeMeasurement(m.id)}><X /></button>
                </span>
              </div>
            </div>}
          </li>
        ))}
        </ol>}
    </section>
  );
}

const allRows = (m: Measurement) => [
  ...m.variants.map((v) => ({ label: v.name, value: v.value, quantity: m.main.quantity })), ...deltas(m), ...m.rows,
];

function copy(m: Measurement) {
  const u = s.useStore.getState().settings;
  const text = [m.title, ...allRows(m).map((r) => `${r.label}\t${format(r.value, r.quantity, u)}`)].join('\n');
  // Without https there is no clipboard.
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => s.toast('Werte kopiert.'), () => s.toast('Kopieren wurde vom Browser verhindert.', 'error'));
}

function exportCsv() {
  const { measurements, marks, memos, tags, settings: u } = s.useStore.getState();
  // Quotes doubled; a leading apostrophe keeps names from being run as formulas.
  const cell = (t: string) => `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`;
  const lines = [['Nr.', 'Messung', 'Bauteile', 'Größe', 'Wert', 'Einheit', 'Genauigkeit'].map(cell).join(';')];
  measurements.forEach((m, i) => {
    const parts = [...new Set(m.picks.map(s.leafName))].join(', ');
    for (const r of allRows(m)) {
      const value = convert(r.value, r.quantity, u).toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: MAX_DECIMALS });
      lines.push([String(i + 1), cell(m.title), cell(parts), cell(r.label), value, cell(unitOf(r.quantity, u)), cell(m.exact ? 'exakt' : 'Netz')].join(';'));
    }
  });
  marks.forEach((m, i) => {
    const area = m.area === null ? '' : convert(m.area, 'area', u).toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: MAX_DECIMALS });
    lines.push([String(measurements.length + i + 1), cell(tags.find((t) => t.id === m.tag)?.name ?? ''), cell(s.leafName(m.pick)), cell('Markierte Fläche'), area, cell(unitOf('area', u)), cell(m.exact ? 'exakt' : 'Netz')].join(';'));
  });
  memos.filter((m) => m.text.trim()).forEach((m, i) => lines.push([String(measurements.length + marks.length + i + 1), cell(m.text), cell(s.leafName(m.pick)), cell('Notiz'), '', '""', '""'].join(';')));
  void s.save(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }), 'Messwerte.csv');
}

function PaintPanel() {
  const { paint, faces, areas } = s.useStore();
  return (
    <section>
      <h2>Farbe<span className="actions"><button title="Einfärben beenden (Esc)" onClick={() => s.setTool('select')}><X /></button></span></h2>
      <p className="note">Wähle über dem Modell eine Farbe und klicke dann auf eine Fläche oder ein Element. Mit dem Lasso umrandest du einen eigenen Bereich. Der Radiergummi bringt die ursprüngliche Farbe zurück.</p>
      <button className="wide" onClick={s.colourParts}>Jedes Bauteil in eigener Farbe</button>
      <button className="wide" disabled={!paint.size && !faces.size && !areas.size} onClick={() => s.colourAll(null)}>Alles auf Originalfarben</button>
      <button className="wide" onClick={() => { s.setTool('select'); s.setStaging(true); }}>Echte Materialien</button>
    </section>
  );
}

function MemoPanel() {
  const memos = s.useStore((x) => x.memos);
  return (
    <section>
      <h2>Notizen<span className="actions"><button title="Alle Notizen löschen" onClick={() => s.useStore.setState({ memos: [], editing: null })}><Trash2 /></button></span></h2>
      <ul className="names">
        {memos.map((m) => <li key={m.id}>
          <input aria-label="Notiz" value={m.text} maxLength={120} onChange={(e) => s.writeMemo(m.id, e.target.value)} onBlur={() => s.finishMemo(m.id)} />
          <button title="Notiz löschen" onClick={() => s.removeMemo(m.id)}><X /></button>
        </li>)}
      </ul>
    </section>
  );
}

function ViewPanel() {
  const views = s.useStore((x) => x.views);
  return (
    <section>
      <h2>Gespeicherte Ansichten<span className="actions"><button title="Aktuelle Ansicht speichern (V)" onClick={s.saveView}><Plus /></button></span></h2>
      <ul className="names">
        {views.map((v) => <li key={v.id}>
          <button title="Ansicht zeigen" aria-label={`${v.name} zeigen`} onClick={() => s.showView(v.id)}><Eye /></button>
          <input aria-label="Name der Ansicht" value={v.name} maxLength={60} onChange={(e) => s.renameView(v.id, e.target.value)} />
          <button title="Ansicht löschen" onClick={() => s.removeView(v.id)}><X /></button>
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
      <h2>{m.title}</h2>
      <p className="big">{format(m.main.value, m.main.quantity, units)}</p>
      <button className="wide" onClick={s.commitSum}>Messwert übernehmen</button>
    </section>
  );
}

function PartPanel() {
  const { selected, properties, settings, ghost, moves } = s.useStore();
  useEffect(() => {
    const t = setTimeout(() => void s.loadProperties(), 120);
    return () => clearTimeout(t);
  }, [selected, moves]);
  const p = properties?.data;
  const size = (v: Vec3) => v.map((x) => format(x, 'length', settings)).join(' × ');
  const name = selected.size === 1 ? s.leafName(s.parse([...selected][0]) as never) : `${selected.size} Bauteile`;
  let body: ReactNode = <p className="note">Wird berechnet …</p>;
  if (properties?.error) body = <p className="note">{properties.error}</p>;
  else if (p) body = <>
    <dl className="stack">
      <div><dt>Hüllmaß X × Y × Z</dt><dd>{size(p.box.size)}</dd></div>
      {p.minimalBox && <div><dt title="Aus dem Darstellungsnetz bestimmt">Kleinste gedrehte Hüllbox (Näherung)</dt><dd>≈ {size(p.minimalBox.size)}</dd></div>}
      <div><dt>Schwerpunkt</dt><dd>{formatPoint(p.centroid, settings)}</dd></div>
    </dl>
    <Rows rows={[...(p.volume !== null ? [{ label: 'Volumen', value: p.volume, quantity: 'volume' as Quantity }] : []), { label: 'Oberfläche', value: p.area, quantity: 'area' }]} />
    {p.volume === null
      ? <p className="note">Kein Volumen: Der Körper ist nicht geschlossen.</p>
      : <><label className="line">Material
          <select value={settings.density} onChange={(e) => s.setSettings({ density: Number(e.target.value) })}>
            <option value={0}>nicht gewählt</option>
            {DENSITIES.map(([n, d]) => <option key={n} value={d}>{n} ({d.toLocaleString('de-DE')} g/cm³)</option>)}
          </select></label>
        {settings.density > 0 && <Rows rows={[{ label: 'Masse', value: (p.volume / 1000) * settings.density, quantity: 'mass' }]} />}</>}
    <div className="foot"><Exact on={p.exact} mesh="Aus dem Dreiecksnetz berechnet" /></div>
  </>;
  return (
    <section>
      <h2><span className="ellipsis" title={name}>{name}</span></h2>
      <div className="buttons">
        <button onClick={() => { s.setHidden(selected, true); s.select([]); }}>Ausblenden</button>
        <button onClick={() => s.isolate(selected)}>Nur dies</button>
        <button aria-pressed={[...selected].every((k) => ghost.has(k))} onClick={() => s.toggleGhost(selected)}>Transparent</button>
      </div>
      {body}
    </section>
  );
}

const AXES: [string, Vec3][] = [['X', [1, 0, 0]], ['Y', [0, 1, 0]], ['Z', [0, 0, 1]]];

function SectionPanel() {
  const { section: c, settings, aim } = s.useStore();
  const [lo, hi] = s.sectionRange(c);
  const k = settings.inch ? 1 / 25.4 : 1;
  const step = (part: number, title: string, icon: ReactNode) => <button title={title} aria-label={title} onClick={() => s.setSection({ offset: Math.min(hi, Math.max(lo, c.offset + (hi - lo) * part)) })}>{icon}</button>;
  const tilt = (label: string, field: 'tiltA' | 'tiltB') => (
    <label className="slide">{label}
      <input type="range" min={-90} max={90} step={1} value={c[field]} onChange={(e) => s.setSection({ [field]: Number(e.target.value) })} />
      <output>{c[field]}°</output>
    </label>
  );
  return (
    <section>
      <h2>Schnitt<span className="actions"><button title="Schnitt beenden (S)" onClick={() => s.setSection({ on: false })}><X /></button></span></h2>
      <div className="buttons">
        {AXES.map(([n, a]) => <button key={n} aria-pressed={!c.tiltA && !c.tiltB && a.every((v, i) => v === c.base[i])} onClick={() => s.setSection({ base: a, tiltA: 0, tiltB: 0, flipped: false })}>{n}</button>)}
        <button title="Schnitt parallel zu einer Fläche" aria-pressed={aim === 'section-face'} onClick={() => s.setAim(aim === 'section-face' ? null : 'section-face')}>An Fläche</button>
        <button title="Schnitt senkrecht durch eine Kante" aria-pressed={aim === 'section-edge'} onClick={() => s.setAim(aim === 'section-edge' ? null : 'section-edge')}>Quer zu Kante</button>
        <button title="Andere Seite zeigen (oder Klick auf die Pfeilspitze)" onClick={() => s.setSection({ flipped: !c.flipped })}><FlipHorizontal2 />Seite</button>
        <button title="Gerade auf den Schnitt schauen" onClick={s.faceSection}>Draufsicht</button>
      </div>
      <label className="slide">Position
        <input type="range" min={lo} max={hi} step={(hi - lo) / 1000 || 1} value={c.offset} onChange={(e) => s.setSection({ offset: Number(e.target.value) })} />
        <input type="number" aria-label="Position in Zahlen" step="any" value={Number(((c.flipped ? -c.offset : c.offset) * k).toFixed(3))} onChange={(e) => { if (e.target.value !== '') s.setSection({ offset: (Number(e.target.value) / k) * (c.flipped ? -1 : 1) }); }} />
      </label>
      <div className="steps">{step(-0.05, 'Großer Schritt zurück', <ChevronsLeft />)}{step(-0.005, 'Kleiner Schritt zurück', <ChevronLeft />)}{step(0.005, 'Kleiner Schritt vor', <ChevronRight />)}{step(0.05, 'Großer Schritt vor', <ChevronsRight />)}</div>
      <details>
      <summary>Weitere Einstellungen</summary>
      {tilt('Neigung 1', 'tiltA')}
      {tilt('Neigung 2', 'tiltB')}
      <label className="check"><input type="checkbox" checked={c.walls} onChange={(e) => s.setSection({ walls: e.target.checked, offset: c.offset })} />Ziehbare Wände zeigen</label>
      <label className="check"><input type="checkbox" checked={c.only} onChange={(e) => s.setSection({ only: e.target.checked, offset: c.offset })} />Nur die Schnittfläche zeigen</label>
      </details>
      {c.walls && <p className="note">Ziehe den roten Pfeil, um den Schnitt zu verschieben. Ein Klick auf eine andere Wand wechselt die Richtung.</p>}
      {c.area !== null && <Rows rows={[{ label: 'Schnittfläche (Näherung)', value: c.area, quantity: 'area' }]} />}
    </section>
  );
}

