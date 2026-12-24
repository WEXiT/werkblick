import { ArrowDownUp, Check, Undo2, X } from 'lucide-react';
import { buildSteps, KINDS, type How, type RefKind } from '../build';
import { say, tr, type Text } from '../i18n';
import * as s from '../state';

/** Combinations that are needed most */
const USUAL: [How, Text][] = [
  [['center', 'face'], ['Hole centre to wall', 'Kreismitte zu Wand']], [['center', 'center'], ['Centre to centre', 'Mitte zu Mitte']], [['edge', 'point'], ['Edge to point', 'Kante zu Punkt']],
  [['cross', 'face'], ['Intersection to wall', 'Schnittpunkt zu Wand']], [['cross', 'center'], ['Intersection to centre', 'Schnittpunkt zu Mitte']], [['middle', 'center'], ['Symmetry to centre', 'Symmetrie zu Mitte']],
];

/** Chooses what a dimension goes from and to, and leads through the clicks. */
export function BuildPanel() {
  const { how, picks, busy } = s.useStore(), steps = buildSteps(how);
  const end = (slot: 0 | 1, title: string) => <>
    <h3>{title}</h3>
    <div className="kinds" role="radiogroup" aria-label={title}>
      {KINDS.map((k) => <button key={k.id} role="radio" aria-checked={how[slot] === k.id} title={say(k.about)} onClick={() => s.setHow(slot, k.id)}>{say(k.name)}</button>)}
    </div>
  </>;
  return (
    <section>
      <h2>{tr('Build a dimension', 'Maß bauen')}<span className="actions"><button title={tr('End (Esc)', 'Beenden (Esc)')} onClick={() => s.setTool('select')}><X /></button></span></h2>
      <label className="line">{tr('Often used', 'Häufig gebraucht')}
        <select value={USUAL.findIndex(([h]) => h[0] === how[0] && h[1] === how[1])} onChange={(e) => { s.setHows(USUAL[Number(e.target.value)][0]); e.target.blur(); }}>
          <option value={-1} hidden>{tr('Own choice', 'Eigene Auswahl')}</option>
          {USUAL.map(([, name], i) => <option key={i} value={i}>{say(name)}</option>)}
        </select>
      </label>
      {end(0, tr('From', 'Von'))}
      {end(1, tr('To', 'Bis'))}
      <button className="wide swap" onClick={() => s.setHows([how[1], how[0]])}><ArrowDownUp />{tr('Swap', 'Tauschen')}</button>
      <ol className="todo">
        {steps.map((x, i) => <li key={i} className={i < picks.length ? 'done' : i === picks.length ? 'now' : ''}><i>{i < picks.length ? <Check /> : i + 1}</i><span><b>{x.slot ? tr('To: ', 'Bis: ') : tr('From: ', 'Von: ')}</b>{say(x.hint)}</span></li>)}
      </ol>
      {picks.length > 0 && <button className="wide" disabled={busy} onClick={s.buildBack}><Undo2 />{tr('One step back', 'Einen Schritt zurück')}</button>}
      <p className="note">{tr('The distance is always measured at right angles: from a point to the wall, to the edge or to the axis.', 'Gemessen wird immer senkrecht: vom Punkt zur Wand, zur Kante oder zur Achse.')}</p>
    </section>
  );
}

/** The same choice in short, for small screens */
export function BuildChoice() {
  const how = s.useStore((x) => x.how);
  const list = (slot: 0 | 1) => <select className="narrow" aria-label={slot ? tr('To', 'Bis') : tr('From', 'Von')} value={how[slot]} onChange={(e) => { s.setHow(slot, e.target.value as RefKind); e.target.blur(); }}>{KINDS.map((k) => <option key={k.id} value={k.id}>{say(k.name)}</option>)}</select>;
  return <>{list(0)}<span className="narrow">→</span>{list(1)}</>;
}
