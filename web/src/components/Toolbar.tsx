import {
  AlignCenterHorizontal, Box, Camera, CircleHelp, Move, MoveHorizontal, MoveVertical, Download, Ellipsis, BoxSelect, Circle, CircleDashed, Eye, FileUp, Focus, ListTree, MapPin, Moon, MousePointer2, Paintbrush, PanelRight, Presentation, RectangleHorizontal, Rotate3d, RotateCw,
  Ruler, Save, Scissors, Sparkles, Settings2, Sigma, Spline, Square, StickyNote, Sun, Tag, TriangleRight, Undo2, Waypoints, Weight,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, host } from '#backend';
import { TOOLS, type Tool } from '../measure';
import { videoSize, type VideoOptions } from '../record';
import * as s from '../state';
import type { StandardView } from '../viewer/camera';
import type { DisplayMode } from '../viewer/model';
import { BrandForm } from './Brand';
import { saveImage } from './Viewport';

export const ICONS: Record<Measuring, ReactNode> = {
  distance: <Ruler />, element: <Circle />, angle: <TriangleRight />, angle3: <Waypoints />, circle3: <CircleDashed />, wall: <RectangleHorizontal />, point: <MapPin />, sum: <Sigma />,
};
export type Measuring = Exclude<Tool, 'select' | 'tag' | 'note' | 'paint' | 'decal' | 'move'>;
const MAIN: Measuring[] = ['element', 'distance', 'angle', 'wall'];
const MORE: Measuring[] = ['angle3', 'circle3', 'point', 'sum'];
/** What a tool does, in plain words. */
export const HELP: Record<Measuring, string> = {
  element: 'Einmal anklicken: Durchmesser, Länge oder Fläche',
  distance: 'Zwei Stellen anklicken: Abstand dazwischen',
  angle: 'Zwei Flächen oder Kanten anklicken: Winkel dazwischen',
  wall: 'Zwei gegenüberliegende Flächen anklicken: Dicke der Wand',
  angle3: 'Drei Punkte anklicken: Winkel in der Mitte',
  circle3: 'Drei Punkte anklicken: Durchmesser des Kreises',
  point: 'Einen Punkt anklicken: Lage in X, Y und Z',
  sum: 'Mehrere Kanten oder Flächen zusammenzählen',
};
const VIEWS: [StandardView, string][] = [['front', 'Vorn'], ['back', 'Hinten'], ['left', 'Links'], ['right', 'Rechts'], ['top', 'Oben'], ['bottom', 'Unten'], ['iso', 'Isometrisch']];
const AIMS: [s.Aim, string, ReactNode][] = [['view-face', 'Nach Fläche ausrichten', <Square />], ['view-x', 'Nach Kante waagrecht', <MoveHorizontal />], ['view-y', 'Nach Kante senkrecht', <MoveVertical />]];
const MODES: [DisplayMode, string, ReactNode][] = [
  ['edges', 'Schattiert mit Kanten', <Box />], ['shaded', 'Schattiert', <Square />], ['wire', 'Drahtmodell', <Spline />], ['xray', 'Transparent', <BoxSelect />], ['real', 'Realistisch', <Sparkles />],
];

export function Toolbar({ onOpen, panel, setPanel, version }: { onOpen(): void; panel: string | null; setPanel(p: 'tree' | 'inspector' | null): void; version: string }) {
  const { tool, settings, section, docs, views, canUndo, canSave, staging, brush, turning } = s.useStore();
  const empty = !docs.length, { video } = settings, setVideo = (v: Partial<VideoOptions>) => s.setSettings({ video: { ...video, ...v } });
  const dark = document.documentElement.dataset.theme === 'dark';
  return (
    <header className="toolbar">
      <div className="brand">WERKBLICK</div>
      <button className="narrow" title="Modellbaum" aria-pressed={panel === 'tree'} onClick={() => setPanel(panel === 'tree' ? null : 'tree')}><ListTree /></button>
      <button className="primary" onClick={onOpen} title="Datei öffnen (Strg+O)"><FileUp /><span>Öffnen</span></button>
      {canSave && api.export && <SaveMenu docs={docs} />}
      <button className="tool" aria-pressed={tool === 'select'} disabled={empty} title="Maus: nur drehen, zoomen und Bauteile auswählen, nichts messen (M)" onClick={() => s.setTool('select')}><MousePointer2 /><span>Maus</span></button>
      {api.place && <Menu title="Teile verschieben oder drehen" icon={tool === 'move' && turning ? <RotateCw /> : <Move />} label={tool === 'move' && turning ? 'Drehen' : 'Verschieben'} active={tool === 'move'} room="Verschieben" disabled={empty} left>
        <button role="menuitemradio" aria-checked={tool === 'move' && !turning} title="Teile anfassen und im Raum an eine andere Stelle ziehen" onClick={() => s.setMover(false)}><Move />Verschieben<kbd>Y</kbd></button>
        <button role="menuitemradio" aria-checked={tool === 'move' && turning} title="Teile um die X-, Y- oder Z-Achse drehen" onClick={() => s.setMover(true)}><RotateCw />Drehen<kbd>O</kbd></button>
      </Menu>}
      <Group name="Messen">
        {MAIN.map((t) => (
          <button key={t} className="tool" aria-pressed={tool === t} disabled={empty} title={`${HELP[t]} (${TOOLS[t].key})`} onClick={() => s.setTool(tool === t ? 'select' : t)}>
            {ICONS[t]}<span>{TOOLS[t].name}</span>
          </button>
        ))}
        <button className="tool" disabled={empty} title="Größe, Volumen und Gewicht eines Bauteils (B)" onClick={s.showPart}><Weight /><span>Größe</span></button>
        <Menu title="Weitere Messwerkzeuge" icon={<Ellipsis />} label={MORE.includes(tool as Measuring) ? TOOLS[tool as Measuring].name : 'Mehr'} active={MORE.includes(tool as Measuring)} disabled={empty} left>
          {MORE.map((t) => <button key={t} role="menuitemradio" aria-checked={tool === t} title={HELP[t]} onClick={() => s.setTool(t)}>{ICONS[t]}{TOOLS[t].name}<kbd>{TOOLS[t].key}</kbd></button>)}
        </Menu>
        <button className="tool brief" disabled={!canUndo} title="Letzten Schritt rückgängig machen (Strg+Z)" onClick={s.undo}><Undo2 /><span>Rückgängig</span></button>
      </Group>
      <Group name="Ansicht">
        <button className="tool" disabled={empty} title="Alles ins Bild holen (F)" onClick={() => s.getViewer()?.fit(s.useStore.getState().selected)}><Focus /><span>Einpassen</span></button>
        <Menu title="Ansicht ausrichten: gerade, nach einer Fläche oder nach einer Kante" icon={<AlignCenterHorizontal />} label="Ausrichten" disabled={empty} left>
          <button role="menuitem" onClick={() => s.getViewer()?.straighten()}><AlignCenterHorizontal />Aktuelle Ansicht gerade<kbd>R</kbd></button>
          <hr />
          {AIMS.map(([a, n, i]) => <button key={a} role="menuitem" onClick={() => s.setAim(a)}>{i}{n}</button>)}
        </Menu>
        <Menu title="Ansichten von allen Seiten, drehen und speichern" icon={<Rotate3d />} label="Ansicht" disabled={empty} left>
          {VIEWS.map(([v, n], i) => <button key={v} role="menuitem" onClick={() => s.getViewer()?.view(v)}>{n}<kbd>{i + 1}</kbd></button>)}
          <hr />
          <button role="menuitem" onClick={() => s.getViewer()?.turn('z', 90)}>90° im Uhrzeigersinn drehen</button>
          <button role="menuitem" onClick={() => s.getViewer()?.turn('y', 180)}>Umdrehen, waagrecht 180°</button>
          <button role="menuitem" onClick={() => s.getViewer()?.turn('x', 180)}>Umdrehen, senkrecht 180°</button>
          <hr />
          <button role="menuitem" onClick={s.saveView}>Ansicht speichern<kbd>V</kbd></button>
          {views.map((v) => <button key={v.id} role="menuitem" onClick={() => s.showView(v.id)}>{v.name || 'Ohne Namen'}</button>)}
        </Menu>
        <button className="tool" aria-pressed={section.on} disabled={empty} title="Bauteil aufschneiden und hineinsehen (S)" onClick={() => s.setSection({ on: !section.on })}><Scissors /><span>Schnitt</span></button>
        <Menu title="Darstellung" icon={<Eye />} label="Darstellung" disabled={empty} left>
          {MODES.map(([m, n, i]) => <button key={m} role="menuitemradio" aria-checked={settings.mode === m} onClick={() => s.chooseMode(m)}>{i}{n}</button>)}
          <hr />
          <button role="menuitemcheckbox" aria-checked={settings.system} onClick={() => s.setSettings({ system: !settings.system })}>Koordinatensystem im Bauteil<kbd>C</kbd></button>
          <button role="menuitemcheckbox" aria-checked={settings.perspective} onClick={() => s.setSettings({ perspective: !settings.perspective })}>Perspektive</button>
          <button role="menuitemcheckbox" aria-checked={settings.white} onClick={() => s.setSettings({ white: !settings.white })}>Weißer Hintergrund</button>
          <button role="menuitem" onClick={s.showAll}>Alles einblenden<kbd>A</kbd></button>
        </Menu>
        {canSave && <Menu title="Foto der Ansicht oder 360°-Video speichern" icon={<Camera />} label="Foto / Video" disabled={empty} stay left>
          <h2>Foto der aktuellen Ansicht</h2>
          <label>Transparenter Hintergrund{settings.room !== 'none' && ' (ohne Raum)'}<input type="checkbox" checked={settings.photoClear} onChange={(e) => s.setSettings({ photoClear: e.target.checked })} /></label>
          <label>Maße und Texte zeigen<input type="checkbox" checked={settings.photoLabels} onChange={(e) => s.setSettings({ photoLabels: e.target.checked })} /></label>
          <button className="primary" data-close onClick={() => saveImage(settings.photoClear, settings.photoLabels)}>Foto speichern</button>
          <hr />
          <h2>360°-Video</h2>
          <label>Format
            <select value={video.format} onChange={(e) => setVideo({ format: e.target.value as VideoOptions['format'] })}><option value="wide">Quer (16:9)</option><option value="square">Quadrat</option><option value="tall">Hoch (9:16)</option></select>
          </label>
          <label>Qualität
            <select value={video.quality} onChange={(e) => setVideo({ quality: e.target.value as VideoOptions['quality'] })}><option value="small">Klein (720p)</option><option value="normal">Normal (1080p)</option><option value="high">Hoch (1440p)</option></select>
          </label>
          <label>Dauer
            <select value={video.seconds} onChange={(e) => setVideo({ seconds: Number(e.target.value) })}>{[5, 8, 12, 20].map((n) => <option key={n} value={n}>{n} Sekunden</option>)}</select>
          </label>
          <label>Maße und Texte zeigen<input type="checkbox" checked={!!video.notes} onChange={(e) => setVideo({ notes: e.target.checked })} /></label>
          <BrandForm />
          <p className="note">Etwa {[1, 2].map((k) => ((k * videoSize(video)) / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })).join(' bis ')} MB. Das Bauteil dreht sich einmal.</p>
          <button className="primary" data-close onClick={() => void s.recordVideo()}>Video erstellen</button>
        </Menu>}
      </Group>
      <Group name="Beschriften">
        <button className="tool" aria-pressed={tool === 'tag'} disabled={empty} title="Beliebig viele Stellen mit eigenen Tags markieren (G)" onClick={() => s.setTool(tool === 'tag' ? 'select' : 'tag')}><Tag /><span>Markieren</span></button>
        <button className="tool" aria-pressed={tool === 'note'} disabled={empty} title="Notiz an eine Stelle des Modells heften (N)" onClick={() => s.setTool(tool === 'note' ? 'select' : 'note')}><StickyNote /><span>Notiz</span></button>
        <button className="tool" aria-pressed={tool === 'paint' && brush.kind === 'color'} disabled={empty} title="Flächen oder Elemente einfärben (L)" onClick={() => s.toggleTool('paint')}><Paintbrush /><span>Farbe</span></button>
        <button className="tool" aria-pressed={staging} disabled={empty} title="Materialien, Licht, Logo und Text, Vorführung, Datenblatt" onClick={() => { s.setStaging(!staging); if (!staging) setPanel('inspector'); }}><Presentation /><span>Präsentieren</span></button>
      </Group>
      <div className="spacer" />
      <Menu title="Hilfe" icon={<CircleHelp />} stay>
        <div className="help">
          <h2>Maus</h2>
          <dl>
            <div><dt>Messen</dt><dd>Werkzeug wählen, klicken</dd></div>
            <div><dt>Drehen</dt><dd>links ziehen</dd></div>
            <div><dt>Bild schieben</dt><dd>rechts ziehen</dd></div>
            <div><dt>Zoomen</dt><dd>Mausrad</dd></div>
            <div><dt>Menü, Löschen</dt><dd>rechts klicken</dd></div>
          </dl>
          <h2>Finger</h2>
          <dl>
            <div><dt>Drehen</dt><dd>ein Finger</dd></div>
            <div><dt>Zoomen, Schieben</dt><dd>zwei Finger</dd></div>
          </dl>
          <h2>Tasten</h2>
          <dl>
            {[...MAIN, ...MORE].map((t) => <div key={t}><dt>{TOOLS[t].name}</dt><dd>{TOOLS[t].key}</dd></div>)}
            <div><dt>Größe / Gewicht</dt><dd>B</dd></div>
            <div><dt>Maus, Farbe</dt><dd>M, L</dd></div>
            {api.place && <div><dt>Teile verschieben, drehen</dt><dd>Y, O</dd></div>}
            <div><dt>Werkblick-Datei speichern</dt><dd>Strg+S</dd></div>
            <div><dt>Schnitt</dt><dd>S</dd></div>
            <div><dt>Einpassen, Ausrichten</dt><dd>F, R</dd></div>
            <div><dt>Ansichten</dt><dd>1 bis 7</dd></div>
            <div><dt>Rückgängig</dt><dd>Strg+Z</dd></div>
            <div><dt>Abbrechen</dt><dd>Esc</dd></div>
          </dl>
        </div>
      </Menu>
      <Menu title="Einstellungen" icon={<Settings2 />} stay>
        <label>Einheit
          <select value={settings.inch ? 'in' : 'mm'} onChange={(e) => s.setSettings({ inch: e.target.value === 'in' })}><option value="mm">Millimeter</option><option value="in">Zoll</option></select>
        </label>
        <label>Rundungen und Bohrungen als
          <select value={settings.radius ? 'r' : 'd'} onChange={(e) => s.setSettings({ radius: e.target.value === 'r' })}><option value="d">Durchmesser (Ø)</option><option value="r">Radius (R)</option></select>
        </label>
        <label>Nachkommastellen
          <select value={settings.decimals} onChange={(e) => s.setSettings({ decimals: Number(e.target.value) })}>{[0, 1, 2, 3].map((d) => <option key={d}>{d}</option>)}</select>
        </label>
        <label>Farbschema
          <select value={settings.theme} onChange={(e) => s.setSettings({ theme: e.target.value as s.Settings['theme'] })}><option value="system">{host.systemTheme}</option><option value="light">Hell</option><option value="dark">Dunkel</option></select>
        </label>
        <p className="note">Werkblick {version}. {host.privacy}</p>
      </Menu>
      <button title={dark ? 'Helles Farbschema' : 'Dunkles Farbschema'} onClick={() => s.setSettings({ theme: dark ? 'light' : 'dark' })}>{dark ? <Sun /> : <Moon />}</button>
      <button className="narrow" title="Messwerte" aria-pressed={panel === 'inspector'} onClick={() => setPanel(panel === 'inspector' ? null : 'inspector')}><PanelRight /></button>
      {host.extras}
    </header>
  );
}

/** Extension, name, what the file is good for */
const FILES: [string, [string, string, string][]][] = [
  ['Für CAD', [
    ['step', 'STEP', 'Exakte Flächen mit Baugruppe, Namen und Farben. Die beste Wahl für andere CAD-Programme.'],
    ['igs', 'IGES', 'Exakte Flächen mit Farben, für ältere CAD-Programme.'],
    ['brep', 'BREP', 'Exakte Flächen für FreeCAD und Open CASCADE, ohne Namen und Farben.'],
  ]],
  ['Für 3D-Druck', [
    ['stl', 'STL', 'Netz aus Dreiecken in Millimetern, ohne Farben. Versteht jeder Slicer.'],
    ['3mf', '3MF', 'Netz mit Einheit, Namen und Farben.'],
    ['amf', 'AMF', 'Netz mit Einheit, Namen und Farben.'],
  ]],
  ['Für Bilder, Web und Animation', [
    ['obj', 'OBJ', 'Netz mit Namen. Farben stehen an den Eckpunkten, das liest nicht jedes Programm.'],
    ['glb', 'glTF', 'Netz mit Farben in einer Datei (.glb), für Webseiten und Blender.'],
    ['dae', 'COLLADA', 'Netz mit Namen und Farben (.dae).'],
    ['3ds', '3DS', 'Netz mit Farben. Große Teile werden aufgeteilt, Namen gekürzt.'],
    ['wrl', 'VRML 2.0', 'Netz mit Namen und Farben (.wrl).'],
    ['ply', 'PLY', 'Alles als ein Netz, mit Farben.'],
    ['off', 'OFF', 'Alles als ein Netz, mit Farben.'],
  ]],
];

function SaveMenu({ docs }: { docs: s.DocEntry[] }) {
  const format = s.useStore((x) => x.settings.saveAs);
  const hidden = s.useStore((x) => x.hidden);
  const [chosen, setChosen] = useState('');
  const doc = docs.find((d) => d.id === chosen) ?? docs[0];
  const [name, about] = FILES.flatMap((g) => g[1]).find((f) => f[0] === format)?.slice(1) ?? [];
  const cad = FILES[0][1].some((f) => f[0] === format);
  return (
    <Menu title="Speichern: mit Maßen und Farben oder in einem anderen Format" icon={<Download />} label="Speichern" disabled={!doc} stay left>
      {api.source && <>
        <h2>Mit Farben und Maßen</h2>
        <p className="note">Werkblick-Format (.wkk): das Modell mit Maßen, Farben, Materialien, Logos, Notizen, Markierungen und Ansichten. Zum Weiterarbeiten einfach wieder öffnen.</p>
        <button className="primary" data-close title="Strg+S" onClick={() => void s.saveProject()}><Save />Werkblick-Datei speichern</button>
        <hr />
      </>}
      <h2>Nur das Modell, für andere Programme</h2>
      {docs.length > 1 && <label>Datei
        <select value={doc.id} onChange={(e) => setChosen(e.target.value)}>{docs.map((d) => <option key={d.id} value={d.id}>{d.scene.name}</option>)}</select>
      </label>}
      <label>Format
        <select value={format} onChange={(e) => s.setSettings({ saveAs: e.target.value })}>
          {FILES.map(([group, list]) => <optgroup key={group} label={group}>{list.map(([f, n]) => <option key={f} value={f}>{n}</option>)}</optgroup>)}
        </select>
      </label>
      <p className="note">{about}</p>
      {cad && doc && !doc.scene.exact && <p className="note">Diese Datei enthält nur Dreiecke. Ebene Flächen werden zusammengefasst, Rundungen bleiben aus kleinen Flächen zusammengesetzt.</p>}
      {doc && [...hidden].some((k) => k.startsWith(`${doc.id}:`)) && <p className="note">Ausgeblendete Bauteile werden nicht gespeichert.</p>}
      <button className="primary" data-close onClick={() => void s.saveAs(doc.id, format)}>Als {name} speichern</button>
    </Menu>
  );
}

/** Named block of commands. */
const Group = ({ name, children }: { name: string; children: ReactNode }) =>
  <div className="group" role="group" aria-label={name}><div>{children}</div><small aria-hidden>{name}</small></div>;

function Menu({ title, icon, label, children, disabled, stay, left, active, room }: { title: string; icon: ReactNode; label?: string; children: ReactNode; disabled?: boolean; stay?: boolean; left?: boolean; active?: boolean; /** Longest label, so that the others stay where they are */ room?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as globalThis.Node)) setOpen(false);
    };
    addEventListener('pointerdown', close, true);
    addEventListener('keydown', close);
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('keydown', close); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={label ? 'tool' : ''} aria-pressed={active} title={title} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>{icon}{label && <span data-room={room}>{label}</span>}</button>
      {open && <div className={`popup${left ? ' left' : ''}`} role="menu" onClick={(e) => { if (!stay || (e.target as HTMLElement).closest('[data-close]')) setOpen(false); }}>{children}</div>}
    </div>
  );
}
