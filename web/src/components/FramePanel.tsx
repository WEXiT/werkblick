import { Axis3d, Check, RotateCcw, RotateCw, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import type { Vec3 } from '../api';
import { formatPoint } from '../format';
import { FILE, METHODS, shifted, turned } from '../frame';
import { say, tr } from '../i18n';
import * as s from '../state';

const read = (t: string) => Number(t.trim().replace(',', '.'));

/** Defines a coordinate system step by step, and corrects the present one. */
export function FramePanel() {
  const { frame, frameBy, frameExact, picks, settings, busy } = s.useStore();
  const method = METHODS.find((m) => m.id === frameBy)!, own = frame !== FILE;
  const [angle, setAngle] = useState('90'), [by, setBy] = useState(['0', '0', '0']);
  const good = angle.trim() !== '' && Number.isFinite(read(angle)) && read(angle) % 360 !== 0;
  const shift = by.map((t) => (t.trim() ? read(t) : 0)) as Vec3, moves = shift.every(Number.isFinite) && shift.some((v) => v !== 0);
  const move = () => { if (moves) { s.setFrame(shifted(frame, shift.map((v) => (settings.inch ? v * 25.4 : v)) as Vec3)); setBy(['0', '0', '0']); } };
  return (
    <section className="frame">
      <h2>{tr('Coordinate system', 'Koordinatensystem')}<span className="actions"><button title={tr('Done (Esc)', 'Fertig (Esc)')} onClick={() => s.setTool('select')}><X /></button></span></h2>
      <label className="line">{tr('Define from', 'Festlegen aus')}
        <select value={frameBy} onChange={(e) => s.setMethod(e.target.value as typeof frameBy)}>{METHODS.map((m) => <option key={m.id} value={m.id}>{say(m.name)}</option>)}</select>
      </label>
      <p className="note">{say(method.about)}</p>
      <ol className="todo">
        {method.steps.map((x, i) => <li key={i} className={i < picks.length ? 'done' : i === picks.length ? 'now' : ''}><i>{i < picks.length ? <Check /> : i + 1}</i>{say(x.hint)}</li>)}
      </ol>
      {picks.length > 0 && <button className="wide" disabled={busy} onClick={s.stepBack}><Undo2 />{tr('One step back', 'Einen Schritt zurück')}</button>}
      {['plp', 'planePoints'].includes(frameBy) && <label className="check"><input type="checkbox" checked={frameExact} onChange={(e) => s.useStore.setState({ frameExact: e.target.checked })} />{tr('Origin exactly at the clicked point', 'Nullpunkt genau auf den geklickten Punkt')}</label>}

      <h3>{tr('Present coordinate system', 'Aktuelles Koordinatensystem')}</h3>
      {own ? <dl className="stack"><div><dt>{tr('Origin, seen from the file', 'Nullpunkt, von der Datei aus gesehen')}</dt><dd>{formatPoint(frame.origin, settings)}</dd></div></dl> : <p className="note">{tr('That of the file', 'Das der Datei')}</p>}
      <div className="correct">
        <label>{tr('Turn by', 'Drehen um')}<input inputMode="decimal" aria-label={tr('Angle in degrees', 'Winkel in Grad')} value={angle} onFocus={(e) => e.target.select()} onChange={(e) => setAngle(e.target.value)} />°</label>
        <span className="buttons">{'XYZ'.split('').map((a, i) => <button key={a} disabled={!good} title={tr(`Turn about the ${a} axis`, `Um die ${a}-Achse drehen`)} onClick={() => s.setFrame(turned(frame, i, read(angle)))}><RotateCw />{a}</button>)}</span>
      </div>
      <div className="correct">
        {by.map((v, i) => <label key={i}>{'XYZ'[i]}<input inputMode="decimal" aria-label={tr(`Move the origin along ${'XYZ'[i]}`, `Nullpunkt in ${'XYZ'[i]} versetzen`)} value={v} onFocus={(e) => e.target.select()} onChange={(e) => setBy(by.map((w, k) => (k === i ? e.target.value : w)))} onKeyDown={(e) => { if (e.key === 'Enter') move(); }} /></label>)}
        <span className="buttons"><button disabled={!moves} onClick={move}>{tr('Move origin', 'Nullpunkt versetzen')}</button></span>
      </div>
      <div className="buttons">
        <button onClick={() => s.getViewer()?.view('iso')}><Axis3d />{tr('View along the axes', 'Ansicht nach den Achsen')}</button>
        <button disabled={!own} onClick={() => s.setFrame(FILE)}><RotateCcw />{tr('Back to that of the file', 'Zurück zu dem der Datei')}</button>
      </div>
    </section>
  );
}
