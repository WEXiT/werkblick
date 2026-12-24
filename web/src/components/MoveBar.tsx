import { RotateCcw, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Vec3 } from '../api';
import { angleOf } from '../placed';
import * as s from '../state';

const INCH = 25.4;

/** One coordinate, taken over with Enter or on leaving the field */
function Field({ axis, value, set }: { axis: string; value: number; set(v: number): void }) {
  const inch = s.useStore((x) => x.settings.inch), shown = (inch ? value / INCH : value).toLocaleString('de-DE', { maximumFractionDigits: 3, useGrouping: false });
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const done = () => {
    const v = Number(text.trim().replace(',', '.'));
    if (text.trim() && Number.isFinite(v)) { if (text !== shown) set(inch ? v * INCH : v); } else setText(shown);
  };
  return (
    <label className={`axis ${axis.toLowerCase()}`} title={`Verschoben in Richtung ${axis}, gemessen vom ursprünglichen Platz`}>{axis}
      <input inputMode="decimal" value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done}
        onKeyDown={(e) => { if (e.key === 'Enter') done(); else if (e.key === 'Escape') { setText(shown); e.currentTarget.blur(); } }} />
    </label>
  );
}

/** Turns the selection by a typed angle, about one axis with each button. */
function Turn({ live }: { live: number | null }) {
  const selected = s.useStore((x) => x.selected), [text, setText] = useState('90');
  const angle = Number(text.trim().replace(',', '.')), good = text.trim() !== '' && Number.isFinite(angle) && angle % 360 !== 0;
  return (
    <div className="axes">
      <label title="Winkel in Grad. Mit Minus geht es andersherum.">Winkel
        <input inputMode="decimal" readOnly={live !== null} value={live !== null ? live.toLocaleString('de-DE', { maximumFractionDigits: 1 }) : text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur(); }} />
      </label><small>°</small>
      {'XYZ'.split('').map((a, i) => <button key={a} className={a.toLowerCase()} disabled={!good} title={`Um diesen Winkel um die ${a}-Achse drehen`} onClick={() => s.turnBy(selected, i, angle)}><RotateCw />{a}</button>)}
    </div>
  );
}

/** What belongs to the moving tool, in the bar above the model */
export function MoveBar() {
  const { docs, whole, turning, selected, moves, shift, settings } = s.useStore();
  const several = docs.some((d) => d.scene.nodes.filter((n) => n.part !== null).length > 1);
  const now = s.shiftOf(selected, moves), at = now.map((v, i) => v + (shift?.[i] ?? 0)) as Vec3;
  const set = (i: number) => (v: number) => s.moveBy(selected, at.map((_, k) => (k === i ? v - now[i] : 0)));
  const changed = selected.size ? [...selected].some((k) => moves.has(k)) : moves.size > 0;
  return <>
    {several && <div className="segments" role="radiogroup" aria-label={turning ? 'Was drehen' : 'Was verschieben'}>
      <button role="radio" aria-checked={!whole} title="Nur das angefasste Teil" onClick={() => s.setWhole(false)}>Teil</button>
      <button role="radio" aria-checked={whole} title="Alle Teile derselben Datei zusammen" onClick={() => s.setWhole(true)}>Datei</button>
    </div>}
    {selected.size > 0 && (turning ? <Turn live={shift && angleOf(shift)} /> : <div className="axes">{'XYZ'.split('').map((a, i) => <Field key={a} axis={a} value={at[i]} set={set(i)} />)}<small>{settings.inch ? 'in' : 'mm'}</small></div>)}
    {(changed || shift) && <button title={selected.size ? 'Ausgewählte Teile an ihren ursprünglichen Platz zurücksetzen' : 'Alle Teile an ihren ursprünglichen Platz zurücksetzen'} onClick={() => s.putBack(selected.size ? selected : moves.keys())}><RotateCcw />Zurücksetzen</button>}
  </>;
}
