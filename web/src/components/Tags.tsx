import { Eye, EyeOff, Plus, Trash2, Type, X } from 'lucide-react';
import { useState } from 'react';
import { format } from '../format';
import * as s from '../state';
import { Colors } from './Colors';
import { tr } from '../i18n';

export function TagPanel() {
  const { tags, tag, marks, settings, tool } = s.useStore();
  const [coloring, setColoring] = useState<string | null>(null);
  return (
    <section>
      <h2>{tr('Marks', 'Markierungen')}<span className="actions">
        {marks.length > 0 && <button title={tr('Remove all marks, keep tags', 'Alle Markierungen entfernen, Tags behalten')} onClick={() => s.useStore.setState({ marks: [] })}><Trash2 /></button>}
        {tool === 'tag' && <button title={tr('Stop marking (Esc)', 'Markieren beenden (Esc)')} onClick={() => s.setTool('select')}><X /></button>}
      </span></h2>
      <ul className="tags">
        {tags.map((t) => {
          const mine = marks.filter((m) => m.tag === t.id), faces = new Map(mine.filter((m) => m.area !== null).map((m) => [`${m.pick.doc}:${m.pick.node}:${m.pick.index}`, m.area!])), area = [...faces.values()].reduce((a, v) => a + v, 0);
          return (
            <li key={t.id} className={t.id === tag && tool === 'tag' ? 'on' : ''}>
              <button className="swatch" style={{ background: t.color }} title={tr('Change colour', 'Farbe ändern')} aria-label={tr(`Colour of ${t.name}`, `Farbe von ${t.name}`)} aria-expanded={coloring === t.id} onClick={() => setColoring(coloring === t.id ? null : t.id)} />
              <input aria-label={tr('Name of the tag', 'Name des Tags')} value={t.name} maxLength={60} onFocus={() => { s.chooseTag(t.id); if (tool !== 'tag') s.setTool('tag'); }} onChange={(e) => s.patchTag(t.id, { name: e.target.value })} />
              <span className="actions">
                <button title={t.text ? tr('Hide text in the model', 'Text im Modell ausblenden') : tr('Show text in the model', 'Text im Modell zeigen')} aria-pressed={t.text} onClick={() => s.patchTag(t.id, { text: !t.text })}><Type /></button>
                <button title={t.hidden ? tr('Show', 'Einblenden') : tr('Hide', 'Ausblenden')} onClick={() => s.patchTag(t.id, { hidden: !t.hidden })}>{t.hidden ? <EyeOff /> : <Eye />}</button>
                <button title={mine.length ? tr('Delete tag and its marks', 'Tag und seine Markierungen löschen') : tr('Delete tag', 'Tag löschen')} onClick={() => s.removeTag(t.id)}><Trash2 /></button>
              </span>
              {coloring === t.id && <Colors value={t.color} onPick={(color) => s.patchTag(t.id, { color })} />}
              {mine.length > 0 && <small>{mine.length === 1 ? tr('1 mark', '1 Markierung') : tr(`${mine.length} marks`, `${mine.length} Markierungen`)}{faces.size > 0 && tr(`, area ${format(area, 'area', settings)}`, `, Fläche ${format(area, 'area', settings)}`)}</small>}
            </li>
          );
        })}
      </ul>
      <button className="wide" onClick={() => { s.addTag(); if (tool !== 'tag') s.setTool('tag'); }}><Plus />{tr('New tag', 'Neuer Tag')}</button>
      <p className="note">{tr('Choose a tag and click as many places as you like. Clicking the text in the model changes it, a right click deletes the mark.', 'Wähle einen Tag und klicke beliebig oft an beliebige Stellen. Ein Klick auf den Text im Modell ändert ihn, ein Rechtsklick löscht die Markierung.')}</p>
    </section>
  );
}
