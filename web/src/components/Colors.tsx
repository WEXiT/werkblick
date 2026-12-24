import { PALETTE } from '../tags';
import { tr } from '../i18n';

/** Colour fields plus a free choice. */
export function Colors({ value, onPick }: { value?: string | null; onPick(color: string): void }) {
  return (
    <div className="colors" role="group" aria-label={tr('Colour', 'Farbe')}>
      {PALETTE.map((c) => <button key={c} className="swatch" style={{ background: c }} title={c} aria-label={tr(`Colour ${c}`, `Farbe ${c}`)} aria-pressed={c === value} onClick={() => onPick(c)} />)}
      <input type="color" title={tr('Choose your own colour', 'Eigene Farbe wählen')} aria-label={tr('Own colour', 'Eigene Farbe')} value={value ?? '#3d86e0'} onClick={(e) => e.stopPropagation()} onChange={(e) => onPick(e.target.value)} />
    </div>
  );
}
