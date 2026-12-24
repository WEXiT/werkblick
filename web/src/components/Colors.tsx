import { PALETTE } from '../tags';

/** Colour fields plus a free choice. */
export function Colors({ value, onPick }: { value?: string | null; onPick(color: string): void }) {
  return (
    <div className="colors" role="group" aria-label="Farbe">
      {PALETTE.map((c) => <button key={c} className="swatch" style={{ background: c }} title={c} aria-label={`Farbe ${c}`} aria-pressed={c === value} onClick={() => onPick(c)} />)}
      <input type="color" title="Eigene Farbe wählen" aria-label="Eigene Farbe" value={value ?? '#3d86e0'} onClick={(e) => e.stopPropagation()} onChange={(e) => onPick(e.target.value)} />
    </div>
  );
}
