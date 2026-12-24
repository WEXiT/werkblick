import { Camera } from 'lucide-react';
import { useState } from 'react';
import { locale, say, tr, type Text } from '../i18n';
import { videoSize, type VideoOptions } from '../record';
import * as s from '../state';
import { stops, sways, tourLength, tourRate, zooms, type TourOptions } from '../tour';
import { BrandForm } from './Brand';
import { Menu } from './Toolbar';
import { saveImage } from './Viewport';

type Tab = 'photo' | 'turn' | 'tour';
const TABS: [Tab, Text][] = [['photo', ['Photo', 'Foto']], ['turn', ['360° video', '360°-Video']], ['tour', ['Measuring video', 'Messvideo']]];

/** Photo, turning video, and the video that shows the measurements one after another */
export function CaptureMenu({ disabled }: { disabled: boolean }) {
  const [tab, setTab] = useState<Tab>('photo');
  return (
    <Menu title={tr('Save a photo, a 360° video or a video of the measurements', 'Foto, 360°-Video oder Messvideo speichern')} icon={<Camera />} label={tr('Photo / video', 'Foto / Video')} brief disabled={disabled} stay left>
      <div className="segments even tabs" role="tablist" aria-label={tr('What to save', 'Was speichern')}>
        {TABS.map(([id, name]) => <button key={id} role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{say(name)}</button>)}
      </div>
      {tab === 'photo' ? <Photo /> : tab === 'turn' ? <Turn /> : <Tour />}
    </Menu>
  );
}

const Check = ({ name, on, set, disabled }: { name: string; on: boolean; set(on: boolean): void; disabled?: boolean }) => <label className={disabled ? 'none' : undefined}>{name}<input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} /></label>;

function Photo() {
  const { photoClear, photoLabels, room } = s.useStore((x) => x.settings);
  return <>
    <p className="note">{tr('Saves the current view as a picture.', 'Speichert die aktuelle Ansicht als Bild.')}</p>
    <Check name={tr('Transparent background', 'Transparenter Hintergrund') + (room !== 'none' ? tr(' (without room)', ' (ohne Raum)') : '')} on={photoClear} set={(v) => s.setSettings({ photoClear: v })} />
    <Check name={tr('Show measurements and texts', 'Maße und Texte zeigen')} on={photoLabels} set={(v) => s.setSettings({ photoLabels: v })} />
    <button className="primary" data-close onClick={() => saveImage(photoClear, photoLabels)}>{tr('Save photo', 'Foto speichern')}</button>
  </>;
}

const patch = (v: Partial<VideoOptions>) => s.setSettings({ video: { ...s.useStore.getState().settings.video, ...v } });

function Shape({ video }: { video: VideoOptions }) {
  return <>
    <label>{tr('Format', 'Format')}
      <select value={video.format} onChange={(e) => patch({ format: e.target.value as VideoOptions['format'] })}><option value="wide">{tr('Wide (16:9)', 'Quer (16:9)')}</option><option value="square">{tr('Square', 'Quadrat')}</option><option value="tall">{tr('Tall (9:16)', 'Hoch (9:16)')}</option></select>
    </label>
    <label>{tr('Quality', 'Qualität')}
      <select value={video.quality} onChange={(e) => patch({ quality: e.target.value as VideoOptions['quality'] })}><option value="small">{tr('Small (720p)', 'Klein (720p)')}</option><option value="normal">{tr('Normal (1080p)', 'Normal (1080p)')}</option><option value="high">{tr('High (1440p)', 'Hoch (1440p)')}</option></select>
    </label>
  </>;
}
const size = (video: VideoOptions, seconds: number, rate = 1) => `${tr('About ', 'Etwa ')}${[1, 2].map((k) => ((k * videoSize(video, seconds, rate)) / 1e6).toLocaleString(locale(), { maximumFractionDigits: 1 })).join(tr(' to ', ' bis '))} MB. `;

function Turn() {
  const video = s.useStore((x) => x.settings.video), whole = video.start === 'whole';
  return <>
    <label>{tr('Begin with', 'Beginnen mit')}
      <select value={whole ? 'whole' : 'view'} onChange={(e) => patch({ start: e.target.value as 'view' | 'whole' })}><option value="view">{tr('Current view', 'Aktueller Ansicht')}</option><option value="whole">{tr('Whole part in the picture', 'Ganzem Teil im Bild')}</option></select>
    </label>
    <Shape video={video} />
    <label>{tr('Length', 'Dauer')}
      <select value={video.seconds} onChange={(e) => patch({ seconds: Number(e.target.value) })}>{[5, 8, 12, 20].map((n) => <option key={n} value={n}>{n}{tr(' seconds', ' Sekunden')}</option>)}</select>
    </label>
    <Check name={tr('Show measurements and texts', 'Maße und Texte zeigen')} on={!!video.notes} set={(notes) => patch({ notes })} />
    <BrandForm />
    <p className="note">{size(video, video.seconds)}{whole ? tr('The part turns once and always fits into the picture.', 'Das Bauteil dreht sich einmal und passt immer ganz ins Bild.') : tr('The part turns once, beginning with the view and zoom as they are now.', 'Das Bauteil dreht sich einmal, angefangen mit Blick und Zoom wie jetzt.')}</p>
    <button className="primary" data-close onClick={() => void s.recordVideo()}>{tr('Create video', 'Video erstellen')}</button>
  </>;
}

function Tour() {
  const state = s.useStore(), { video, tour } = state.settings, set = (v: Partial<TourOptions>) => s.setSettings({ tour: { ...tour, ...v } });
  const count = (k: 'measurements' | 'marks' | 'memos') => stops(state, { ...tour, measurements: false, marks: false, memos: false, [k]: true }).length;
  const kinds: ['measurements' | 'marks' | 'memos', string][] = [['measurements', tr('Measurements', 'Maße')], ['marks', tr('Marks', 'Markierungen')], ['memos', tr('Notes', 'Notizen')]];
  const all = stops(state, tour).length, seconds = tourLength(all, tour);
  return <>
    <p className="note">{tr('Goes to one after another:', 'Fährt nacheinander zu:')}</p>
    {kinds.map(([k, name]) => { const n = count(k); return <Check key={k} name={`${name} (${n})`} on={tour[k] && n > 0} disabled={!n} set={(on) => set({ [k]: on })} />; })}
    <hr />
    <label>{tr('Time for each', 'Zeit für jedes')}
      <select value={tour.each} onChange={(e) => set({ each: Number(e.target.value) })}>{[1, 1.5, 2, 3, 5].map((n) => <option key={n} value={n}>{n.toLocaleString(locale())}{n === 1 ? tr(' second', ' Sekunde') : tr(' seconds', ' Sekunden')}</option>)}</select>
    </label>
    <label>{tr('Show', 'Zeigen')}
      <select value={tour.show ?? 'all'} onChange={(e) => set({ show: e.target.value as TourOptions['show'] })}><option value="all">{tr('All from the beginning', 'Alle von Anfang an')}</option><option value="grow">{tr('One after another', 'Nach und nach dazu')}</option><option value="single">{tr('Only one at a time', 'Immer nur eins')}</option></select>
    </label>
    <label>{tr('View', 'Blick')}
      <select value={tour.camera} onChange={(e) => set({ camera: e.target.value as TourOptions['camera'] })}><option value="still">{tr('From the current direction', 'Aus aktueller Richtung')}</option><option value="follow">{tr('Turns to each place', 'Dreht zu jeder Stelle')}</option><option value="turn">{tr('Turns once all around', 'Dreht sich einmal rundum')}</option></select>
    </label>
    <Check name={tr('Zoom in on each one', 'An jede Stelle heranzoomen')} on={zooms(tour)} disabled={tour.camera === 'turn'} set={(zoom) => set({ zoom })} />
    <Check name={tr('Part keeps moving a little', 'Teil leicht bewegen')} on={sways(tour)} disabled={tour.camera === 'turn'} set={(sway) => set({ sway })} />
    <Shape video={video} />
    <BrandForm />
    <p className="note">{all ? <>{tr(`${seconds.toFixed(0)} seconds. `, `${seconds.toFixed(0)} Sekunden. `)}{size(video, seconds, tourRate(tour))}{tr('At the end everything is shown together.', 'Am Ende ist alles zusammen zu sehen.')}</> : tr('There is nothing to show yet: first measure, mark something or pin a note.', 'Es gibt noch nichts zu zeigen: Miss zuerst etwas, markiere eine Stelle oder hefte eine Notiz an.')}</p>
    <button className="primary" data-close disabled={!all} onClick={() => void s.recordTour()}>{tr('Create measuring video', 'Messvideo erstellen')}</button>
  </>;
}
