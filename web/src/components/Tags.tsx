import { Eye, EyeOff, Plus, Trash2, Type, X } from 'lucide-react';
import { useState } from 'react';
import { format } from '../format';
import * as s from '../state';
import { Colors } from './Colors';

export function TagPanel() {
  const { tags, tag, marks, settings, tool } = s.useStore();
  const [coloring, setColoring] = useState<string | null>(null);
  return (
    <section>
      <h2>Markierungen<span className="actions">
        {marks.length > 0 && <button title="Alle Markierungen entfernen, Tags behalten" onClick={() => s.useStore.setState({ marks: [] })}><Trash2 /></button>}
        {tool === 'tag' && <button title="Markieren beenden (Esc)" onClick={() => s.setTool('select')}><X /></button>}
      </span></h2>
      <ul className="tags">
        {tags.map((t) => {
          const mine = marks.filter((m) => m.tag === t.id), faces = new Map(mine.filter((m) => m.area !== null).map((m) => [`${m.pick.doc}:${m.pick.node}:${m.pick.index}`, m.area!])), area = [...faces.values()].reduce((a, v) => a + v, 0);
          return (
            <li key={t.id} className={t.id === tag && tool === 'tag' ? 'on' : ''}>
              <button className="swatch" style={{ background: t.color }} title="Farbe ändern" aria-label={`Farbe von ${t.name}`} aria-expanded={coloring === t.id} onClick={() => setColoring(coloring === t.id ? null : t.id)} />
              <input aria-label="Name des Tags" value={t.name} maxLength={60} onFocus={() => { s.chooseTag(t.id); if (tool !== 'tag') s.setTool('tag'); }} onChange={(e) => s.patchTag(t.id, { name: e.target.value })} />
              <span className="actions">
                <button title={t.text ? 'Text im Modell ausblenden' : 'Text im Modell zeigen'} aria-pressed={t.text} onClick={() => s.patchTag(t.id, { text: !t.text })}><Type /></button>
                <button title={t.hidden ? 'Einblenden' : 'Ausblenden'} onClick={() => s.patchTag(t.id, { hidden: !t.hidden })}>{t.hidden ? <EyeOff /> : <Eye />}</button>
                <button title={mine.length ? 'Tag und seine Markierungen löschen' : 'Tag löschen'} onClick={() => s.removeTag(t.id)}><Trash2 /></button>
              </span>
              {coloring === t.id && <Colors value={t.color} onPick={(color) => s.patchTag(t.id, { color })} />}
              {mine.length > 0 && <small>{mine.length === 1 ? '1 Markierung' : `${mine.length} Markierungen`}{faces.size > 0 && `, Fläche ${format(area, 'area', settings)}`}</small>}
            </li>
          );
        })}
      </ul>
      <button className="wide" onClick={() => { s.addTag(); if (tool !== 'tag') s.setTool('tag'); }}><Plus />Neuer Tag</button>
      <p className="note">Wähle einen Tag und klicke beliebig oft an beliebige Stellen. Ein Klick auf den Text im Modell ändert ihn, ein Rechtsklick löscht die Markierung.</p>
    </section>
  );
}
