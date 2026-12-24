import { ChevronLeft, ChevronRight, FlipHorizontal2, X } from 'lucide-react';
import type { Vec3 } from '../api';
import { tr } from '../i18n';
import * as s from '../state';
import { dot } from '../vectors';

/** Which way the section runs, in plain words */
export const direction = (i: number) => [tr('from the side', 'von der Seite'), tr('from the front', 'von vorn'), tr('from above', 'von oben')][i];
export const along = (c: s.Section, axis: Vec3) => !c.tiltA && !c.tiltB && axis.every((v, i) => v === c.base[i]);

/** A handy amount for a single step: 1, 2 or 5 of a power of ten, about a hundredth of the way */
function handy(range: number): number {
  const p = 10 ** Math.floor(Math.log10(range / 100 || 1)), k = range / 100 / p;
  return (k < 1.5 ? 1 : k < 3.5 ? 2 : k < 7.5 ? 5 : 10) * p;
}

/** Lies below the model while it is cut: everything that is needed all the time. */
export function SectionBar() {
  const { section: c, settings, frame } = s.useStore();
  // Counted from the origin of the coordinate system
  const zero = dot(s.sectionNormal({ ...c, flipped: false }), frame.origin), side = c.flipped ? -1 : 1;
  const [lo, hi] = s.sectionRange(c), k = settings.inch ? 1 / 25.4 : 1, step = handy((hi - lo) * k) / k;
  // The slider always runs the same way, whichever side is shown.
  const [from, to] = side > 0 ? [lo, hi] : [-hi, -lo], at = side * c.offset;
  const put = (v: number) => s.setSection({ offset: Math.min(to, Math.max(from, v)) * side });
  const by = `${Number((step * k).toPrecision(3)).toLocaleString(tr('en', 'de'))} ${settings.inch ? 'in' : 'mm'}`;
  return (
    <div className="cutbar" role="group" aria-label={tr('Section', 'Schnitt')}>
      <div className="segments" role="radiogroup" aria-label={tr('Direction', 'Richtung')}>
        {frame.axes.map((a, i) => <button key={i} role="radio" aria-checked={along(c, a)} title={tr(`Cut ${direction(i)}`, `Schnitt ${direction(i)}`)} onClick={() => s.cutAcross(a)}>{'XYZ'[i]}</button>)}
      </div>
      <button title={tr(`Back by ${by}`, `${by} zurück`)} onClick={() => put(at - step)}><ChevronLeft /></button>
      <input type="range" aria-label={tr('Position', 'Position')} min={from} max={to} step={(to - from) / 1000 || 1} value={at} onChange={(e) => put(Number(e.target.value))} />
      <button title={tr(`Forward by ${by}`, `${by} vor`)} onClick={() => put(at + step)}><ChevronRight /></button>
      <label><input type="number" aria-label={tr('Position in numbers', 'Position in Zahlen')} step={Number((step * k).toPrecision(3))} value={Number(((at - zero) * k).toFixed(3))} onChange={(e) => { if (e.target.value !== '') s.setSection({ offset: (Number(e.target.value) / k + zero) * side }); }} />{settings.inch ? 'in' : 'mm'}</label>
      <button title={tr('Cut through the middle', 'Durch die Mitte schneiden')} onClick={() => put((from + to) / 2)}>{tr('Middle', 'Mitte')}</button>
      <button title={tr('Show the other side', 'Andere Seite zeigen')} aria-pressed={c.flipped} onClick={() => s.setSection({ flipped: !c.flipped })}><FlipHorizontal2 /><span>{tr('Side', 'Seite')}</span></button>
      <button title={tr('Look straight at the cut surface', 'Gerade auf die Schnittfläche schauen')} onClick={s.faceSection}>{tr('Straight view', 'Draufsicht')}</button>
      <button title={tr('End section (S)', 'Schnitt beenden (S)')} onClick={() => s.setSection({ on: false })}><X /></button>
    </div>
  );
}
