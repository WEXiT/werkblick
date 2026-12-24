import {
  AlignCenterHorizontal, Axis3d, Box, Crosshair, Info, Camera, Move, MoveHorizontal, MoveVertical, Download, Ellipsis, BoxSelect, Circle, CircleDashed, Eye, FileUp, Focus, ListTree, MapPin, Moon, MousePointer2, Paintbrush, PanelRight, Presentation, RectangleHorizontal, Rotate3d, RotateCw,
  Ruler, Save, Scissors, Sparkles, Settings2, Sigma, Spline, Square, StickyNote, Sun, Tag, TriangleRight, Undo2, Waypoints, Weight,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, host } from '#backend';
import { TOOLS, type Tool } from '../measure';
import { videoSize, type VideoOptions } from '../record';
import * as s from '../state';
import type { StandardView } from '../viewer/camera';
import type { DisplayMode } from '../viewer/model';
import { BrandForm } from './Brand';
import { saveImage } from './Viewport';
import { FILE } from '../frame';
import { locale, say, tr, type Language, type Text } from '../i18n';
import { About, Flag, Logo } from './About';

export const ICONS: Record<Measuring, ReactNode> = {
  distance: <Ruler />, element: <Circle />, angle: <TriangleRight />, angle3: <Waypoints />, circle3: <CircleDashed />, wall: <RectangleHorizontal />, point: <MapPin />, sum: <Sigma />, center: <Crosshair />,
};
export type Measuring = Exclude<Tool, 'select' | 'tag' | 'note' | 'paint' | 'decal' | 'move' | 'frame'>;
const MAIN: Measuring[] = ['element', 'distance', 'angle', 'wall'];
const MORE: Measuring[] = ['angle3', 'circle3', 'sum'];
/** Tools around coordinates have a menu of their own. */
const PLACES: Measuring[] = ['center', 'point'];
/** What a tool does, in plain words. */
export const HELP: Record<Measuring, Text> = {
  element: ['Click once: diameter, length or area', 'Einmal anklicken: Durchmesser, Länge oder Fläche'],
  distance: ['Click two places: distance between them', 'Zwei Stellen anklicken: Abstand dazwischen'],
  angle: ['Click two faces or edges: angle between them', 'Zwei Flächen oder Kanten anklicken: Winkel dazwischen'],
  wall: ['Click two opposite faces: thickness of the wall', 'Zwei gegenüberliegende Flächen anklicken: Dicke der Wand'],
  angle3: ['Click three points: angle in the middle', 'Drei Punkte anklicken: Winkel in der Mitte'],
  circle3: ['Click three points: diameter of the circle', 'Drei Punkte anklicken: Durchmesser des Kreises'],
  point: ['Click a point: position in X, Y and Z', 'Einen Punkt anklicken: Lage in X, Y und Z'],
  center: ['Click a part: its centre, with coordinates', 'Bauteil anklicken: sein Mittelpunkt mit Koordinaten'],
  sum: ['Add up several edges or faces', 'Mehrere Kanten oder Flächen zusammenzählen'],
};
const VIEWS: [StandardView, Text][] = [['front', ['Front', 'Vorn']], ['back', ['Back', 'Hinten']], ['left', ['Left', 'Links']], ['right', ['Right', 'Rechts']], ['top', ['Top', 'Oben']], ['bottom', ['Bottom', 'Unten']], ['iso', ['Isometric', 'Isometrisch']]];
const AIMS: [s.Aim, Text, ReactNode][] = [['view-face', ['Align to a face', 'Nach Fläche ausrichten'], <Square />], ['view-x', ['Align to an edge, horizontal', 'Nach Kante waagrecht'], <MoveHorizontal />], ['view-y', ['Align to an edge, vertical', 'Nach Kante senkrecht'], <MoveVertical />]];
const MODES: [DisplayMode, Text, ReactNode][] = [
  ['edges', ['Shaded with edges', 'Schattiert mit Kanten'], <Box />], ['shaded', ['Shaded', 'Schattiert'], <Square />], ['wire', ['Wireframe', 'Drahtmodell'], <Spline />], ['xray', ['Transparent', 'Transparent'], <BoxSelect />], ['real', ['Realistic', 'Realistisch'], <Sparkles />],
];

export function Toolbar({ onOpen, panel, setPanel, version }: { onOpen(): void; panel: string | null; setPanel(p: 'tree' | 'inspector' | null): void; version: string }) {
  const { tool, settings, section, docs, views, canUndo, canSave, staging, brush, turning, home, frame } = s.useStore();
  const bar = useRef<HTMLElement>(null);
  // Labels differ in length between the languages, so the room is measured.
  useLayoutEffect(() => {
    const e = bar.current!;
    const fit = () => {
      let tight = innerWidth > 900 ? 0 : 4; // below, it takes several lines
      do e.dataset.tight = String(tight); while (e.scrollWidth > e.clientWidth && ++tight < 5);
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [settings.language, tool, turning, canSave]);
  const empty = !docs.length || home, { video } = settings, setVideo = (v: Partial<VideoOptions>) => s.setSettings({ video: { ...video, ...v } });
  const dark = document.documentElement.dataset.theme === 'dark';
  return (
    <header className="toolbar" ref={bar}>
      <button className="brand" title={tr('To the start page', 'Zur Startseite')} onClick={s.goHome}><Logo /></button>
      <button className="narrow" title={tr('Model tree', 'Modellbaum')} aria-pressed={panel === 'tree'} onClick={() => setPanel(panel === 'tree' ? null : 'tree')}><ListTree /></button>
      <button className="primary" onClick={onOpen} title={tr('Open file (Ctrl+O)', 'Datei öffnen (Strg+O)')}><FileUp /><span>{tr('Open', 'Öffnen')}</span></button>
      {canSave && api.export && <SaveMenu docs={docs} />}
      <button className="tool" aria-pressed={tool === 'select'} disabled={empty} title={tr('Mouse: only turn, zoom and select parts, measure nothing (M)', 'Maus: nur drehen, zoomen und Bauteile auswählen, nichts messen (M)')} onClick={() => s.setTool('select')}><MousePointer2 /><span>{tr('Mouse', 'Maus')}</span></button>
      {api.place && <Menu title={tr('Move or turn parts', 'Teile verschieben oder drehen')} icon={tool === 'move' && turning ? <RotateCw /> : <Move />} label={tool === 'move' && turning ? tr('Turn', 'Drehen') : tr('Move', 'Verschieben')} active={tool === 'move'} room={tr('Move', 'Verschieben')} disabled={empty} left>
        <button role="menuitemradio" aria-checked={tool === 'move' && !turning} title={tr('Take hold of parts and drag them to another place', 'Teile anfassen und im Raum an eine andere Stelle ziehen')} onClick={() => s.setMover(false)}><Move />{tr('Move', 'Verschieben')}<kbd>Y</kbd></button>
        <button role="menuitemradio" aria-checked={tool === 'move' && turning} title={tr('Turn parts about the X, Y or Z axis', 'Teile um die X-, Y- oder Z-Achse drehen')} onClick={() => s.setMover(true)}><RotateCw />{tr('Turn', 'Drehen')}<kbd>O</kbd></button>
      </Menu>}
      <Group name={tr('Measure', 'Messen')}>
        {MAIN.map((t) => (
          <button key={t} className="tool" aria-pressed={tool === t} disabled={empty} title={`${say(HELP[t])} (${TOOLS[t].key})`} onClick={() => s.setTool(tool === t ? 'select' : t)}>
            {ICONS[t]}<span>{say(TOOLS[t].name)}</span>
          </button>
        ))}
        <button className="tool" disabled={empty} title={tr('Size, volume and weight of a part (B)', 'Größe, Volumen und Gewicht eines Bauteils (B)')} onClick={s.showPart}><Weight /><span>{tr('Size', 'Größe')}</span></button>
        <Menu title={tr('More measuring tools', 'Weitere Messwerkzeuge')} icon={<Ellipsis />} label={MORE.includes(tool as Measuring) ? say(TOOLS[tool as Measuring].name) : tr('More', 'Mehr')} active={MORE.includes(tool as Measuring)} disabled={empty} left>
          {MORE.map((t) => <button key={t} role="menuitemradio" aria-checked={tool === t} title={say(HELP[t])} onClick={() => s.setTool(t)}>{ICONS[t]}{say(TOOLS[t].name)}<kbd>{TOOLS[t].key}</kbd></button>)}
        </Menu>
        <Menu title={tr('Coordinate system, centre finder and coordinates', 'Koordinatensystem, Mittelpunktfinder und Koordinaten')} icon={tool === 'center' ? <Crosshair /> : <Axis3d />} label={tool === 'center' ? tr('Centre', 'Mittelpunkt') : tr('Origin', 'Nullpunkt')} active={tool === 'frame' || PLACES.includes(tool as Measuring)} disabled={empty} left>
          <button role="menuitemradio" aria-checked={tool === 'frame'} title={tr('Define a new coordinate system from planes, lines and points', 'Neues Koordinatensystem aus Ebenen, Geraden und Punkten festlegen')} onClick={() => s.setTool('frame')}><Axis3d />{tr('New coordinate system', 'Neues Koordinatensystem')}<kbd>{TOOLS.frame.key}</kbd></button>
          {PLACES.map((t) => <button key={t} role="menuitemradio" aria-checked={tool === t} title={say(HELP[t])} onClick={() => s.setTool(t)}>{ICONS[t]}{say(TOOLS[t].name)}<kbd>{TOOLS[t].key}</kbd></button>)}
          <hr />
          <button role="menuitemcheckbox" aria-checked={settings.system} onClick={() => s.setSettings({ system: !settings.system })}>{tr('Show coordinate system in the part', 'Koordinatensystem im Bauteil zeigen')}<kbd>C</kbd></button>
          <button role="menuitem" disabled={frame === FILE} onClick={() => s.setFrame(FILE)}>{tr('Back to the one of the file', 'Zurück zu dem der Datei')}</button>
        </Menu>
        <button className="tool brief" disabled={!canUndo} title={tr('Undo the last step (Ctrl+Z)', 'Letzten Schritt rückgängig machen (Strg+Z)')} onClick={s.undo}><Undo2 /><span>{tr('Undo', 'Rückgängig')}</span></button>
      </Group>
      <Group name={tr('View', 'Ansicht')}>
        <button className="tool brief" disabled={empty} title={tr('Fit everything into the picture (F)', 'Alles ins Bild holen (F)')} onClick={() => s.getViewer()?.fit(s.useStore.getState().selected)}><Focus /><span>{tr('Fit', 'Einpassen')}</span></button>
        <Menu title={tr('Align the view: straight, to a face or to an edge', 'Ansicht ausrichten: gerade, nach einer Fläche oder nach einer Kante')} icon={<AlignCenterHorizontal />} label={tr('Align', 'Ausrichten')} disabled={empty} left>
          <button role="menuitem" onClick={() => s.getViewer()?.straighten()}><AlignCenterHorizontal />{tr('Straighten current view', 'Aktuelle Ansicht gerade')}<kbd>R</kbd></button>
          <hr />
          {AIMS.map(([a, n, i]) => <button key={a} role="menuitem" onClick={() => s.setAim(a)}>{i}{say(n)}</button>)}
        </Menu>
        <Menu title={tr('Views from all sides, turn and save', 'Ansichten von allen Seiten, drehen und speichern')} icon={<Rotate3d />} label={tr('View', 'Ansicht')} disabled={empty} left>
          {VIEWS.map(([v, n], i) => <button key={v} role="menuitem" onClick={() => s.getViewer()?.view(v)}>{say(n)}<kbd>{i + 1}</kbd></button>)}
          <hr />
          <button role="menuitem" onClick={() => s.getViewer()?.turn('z', 90)}>{tr('Turn 90° clockwise', '90° im Uhrzeigersinn drehen')}</button>
          <button role="menuitem" onClick={() => s.getViewer()?.turn('y', 180)}>{tr('Flip horizontally, 180°', 'Umdrehen, waagrecht 180°')}</button>
          <button role="menuitem" onClick={() => s.getViewer()?.turn('x', 180)}>{tr('Flip vertically, 180°', 'Umdrehen, senkrecht 180°')}</button>
          <hr />
          <button role="menuitem" onClick={s.saveView}>{tr('Save view', 'Ansicht speichern')}<kbd>V</kbd></button>
          {views.map((v) => <button key={v.id} role="menuitem" onClick={() => s.showView(v.id)}>{v.name || tr('Unnamed', 'Ohne Namen')}</button>)}
        </Menu>
        <button className="tool" aria-pressed={section.on} disabled={empty} title={tr('Cut the part open and look inside (S)', 'Bauteil aufschneiden und hineinsehen (S)')} onClick={() => s.setSection({ on: !section.on })}><Scissors /><span>{tr('Section', 'Schnitt')}</span></button>
        <Menu title={tr('Display', 'Darstellung')} icon={<Eye />} label={tr('Display', 'Anzeige')} disabled={empty} left>
          {MODES.map(([m, n, i]) => <button key={m} role="menuitemradio" aria-checked={settings.mode === m} onClick={() => s.chooseMode(m)}>{i}{say(n)}</button>)}
          <hr />
          <button role="menuitemcheckbox" aria-checked={settings.system} onClick={() => s.setSettings({ system: !settings.system })}>{tr('Coordinate system in the part', 'Koordinatensystem im Bauteil')}<kbd>C</kbd></button>
          <button role="menuitemcheckbox" aria-checked={settings.perspective} onClick={() => s.setSettings({ perspective: !settings.perspective })}>{tr('Perspective', 'Perspektive')}</button>
          <button role="menuitemcheckbox" aria-checked={settings.white} onClick={() => s.setSettings({ white: !settings.white })}>{tr('White background', 'Weißer Hintergrund')}</button>
          <button role="menuitem" onClick={s.showAll}>{tr('Show everything', 'Alles einblenden')}<kbd>A</kbd></button>
        </Menu>
        {canSave && <Menu title={tr('Save a photo of the view or a 360° video', 'Foto der Ansicht oder 360°-Video speichern')} icon={<Camera />} label={tr('Photo / video', 'Foto / Video')} brief disabled={empty} stay left>
          <h2>{tr('Photo of the current view', 'Foto der aktuellen Ansicht')}</h2>
          <label>{tr('Transparent background', 'Transparenter Hintergrund')}{settings.room !== 'none' && tr(' (without room)', ' (ohne Raum)')}<input type="checkbox" checked={settings.photoClear} onChange={(e) => s.setSettings({ photoClear: e.target.checked })} /></label>
          <label>{tr('Show measurements and texts', 'Maße und Texte zeigen')}<input type="checkbox" checked={settings.photoLabels} onChange={(e) => s.setSettings({ photoLabels: e.target.checked })} /></label>
          <button className="primary" data-close onClick={() => saveImage(settings.photoClear, settings.photoLabels)}>{tr('Save photo', 'Foto speichern')}</button>
          <hr />
          <h2>{tr('360° video', '360°-Video')}</h2>
          <label>{tr('Format', 'Format')}
            <select value={video.format} onChange={(e) => setVideo({ format: e.target.value as VideoOptions['format'] })}><option value="wide">{tr('Wide (16:9)', 'Quer (16:9)')}</option><option value="square">{tr('Square', 'Quadrat')}</option><option value="tall">{tr('Tall (9:16)', 'Hoch (9:16)')}</option></select>
          </label>
          <label>{tr('Quality', 'Qualität')}
            <select value={video.quality} onChange={(e) => setVideo({ quality: e.target.value as VideoOptions['quality'] })}><option value="small">{tr('Small (720p)', 'Klein (720p)')}</option><option value="normal">{tr('Normal (1080p)', 'Normal (1080p)')}</option><option value="high">{tr('High (1440p)', 'Hoch (1440p)')}</option></select>
          </label>
          <label>{tr('Length', 'Dauer')}
            <select value={video.seconds} onChange={(e) => setVideo({ seconds: Number(e.target.value) })}>{[5, 8, 12, 20].map((n) => <option key={n} value={n}>{n}{tr(' seconds', ' Sekunden')}</option>)}</select>
          </label>
          <label>{tr('Show measurements and texts', 'Maße und Texte zeigen')}<input type="checkbox" checked={!!video.notes} onChange={(e) => setVideo({ notes: e.target.checked })} /></label>
          <BrandForm />
          <p className="note">{tr('About ', 'Etwa ')}{[1, 2].map((k) => ((k * videoSize(video)) / 1e6).toLocaleString(locale(), { maximumFractionDigits: 1 })).join(tr(' to ', ' bis '))}{tr(' MB. The part turns once.', ' MB. Das Bauteil dreht sich einmal.')}</p>
          <button className="primary" data-close onClick={() => void s.recordVideo()}>{tr('Create video', 'Video erstellen')}</button>
        </Menu>}
      </Group>
      <Group name={tr('Annotate', 'Beschriften')}>
        <button className="tool" aria-pressed={tool === 'tag'} disabled={empty} title={tr('Mark any number of places with your own tags (G)', 'Beliebig viele Stellen mit eigenen Tags markieren (G)')} onClick={() => s.setTool(tool === 'tag' ? 'select' : 'tag')}><Tag /><span>{tr('Mark', 'Markieren')}</span></button>
        <button className="tool" aria-pressed={tool === 'note'} disabled={empty} title={tr('Pin a note to a place on the model (N)', 'Notiz an eine Stelle des Modells heften (N)')} onClick={() => s.setTool(tool === 'note' ? 'select' : 'note')}><StickyNote /><span>{tr('Note', 'Notiz')}</span></button>
        <button className="tool" aria-pressed={tool === 'paint' && brush.kind === 'color'} disabled={empty} title={tr('Colour faces or elements (L)', 'Flächen oder Elemente einfärben (L)')} onClick={() => s.toggleTool('paint')}><Paintbrush /><span>{tr('Colour', 'Farbe')}</span></button>
        <button className="tool" aria-pressed={staging} disabled={empty} title={tr('Materials, light, logo and text, presentation, data sheet', 'Materialien, Licht, Logo und Text, Vorführung, Datenblatt')} onClick={() => { s.setStaging(!staging); if (!staging) setPanel('inspector'); }}><Presentation /><span>{tr('Present', 'Präsentieren')}</span></button>
      </Group>
      <div className="spacer" />
      <Menu title={tr('Help, licences', 'Hilfe, Lizenzen')} icon={<Info />} stay>
        <div className="sides">
        <div className="help">
          <h2>{tr('Mouse', 'Maus')}</h2>
          <dl>
            <div><dt>{tr('Measure', 'Messen')}</dt><dd>{tr('choose a tool, click', 'Werkzeug wählen, klicken')}</dd></div>
            <div><dt>{tr('Turn', 'Drehen')}</dt><dd>{tr('drag left', 'links ziehen')}</dd></div>
            <div><dt>{tr('Move picture', 'Bild schieben')}</dt><dd>{tr('drag right', 'rechts ziehen')}</dd></div>
            <div><dt>{tr('Zoom', 'Zoomen')}</dt><dd>{tr('wheel', 'Mausrad')}</dd></div>
            <div><dt>{tr('Menu, delete', 'Menü, Löschen')}</dt><dd>{tr('right click', 'rechts klicken')}</dd></div>
          </dl>
          <h2>{tr('Fingers', 'Finger')}</h2>
          <dl>
            <div><dt>{tr('Turn', 'Drehen')}</dt><dd>{tr('one finger', 'ein Finger')}</dd></div>
            <div><dt>{tr('Zoom, move', 'Zoomen, Schieben')}</dt><dd>{tr('two fingers', 'zwei Finger')}</dd></div>
          </dl>
          <h2>{tr('Keys', 'Tasten')}</h2>
          <dl>
            {[...MAIN, ...MORE, ...PLACES, 'frame' as const].map((t) => <div key={t}><dt>{say(TOOLS[t].name)}</dt><dd>{TOOLS[t].key}</dd></div>)}
            <div><dt>{tr('Size / weight', 'Größe / Gewicht')}</dt><dd>B</dd></div>
            <div><dt>{tr('Mouse, colour', 'Maus, Farbe')}</dt><dd>M, L</dd></div>
            {api.place && <div><dt>{tr('Move, turn parts', 'Teile verschieben, drehen')}</dt><dd>Y, O</dd></div>}
            <div><dt>{tr('Save Werkblick file', 'Werkblick-Datei speichern')}</dt><dd>{tr('Ctrl+S', 'Strg+S')}</dd></div>
            <div><dt>{tr('Section', 'Schnitt')}</dt><dd>S</dd></div>
            <div><dt>{tr('Fit, align', 'Einpassen, Ausrichten')}</dt><dd>F, R</dd></div>
            <div><dt>{tr('Views', 'Ansichten')}</dt><dd>{tr('1 to 7', '1 bis 7')}</dd></div>
            <div><dt>{tr('Undo', 'Rückgängig')}</dt><dd>{tr('Ctrl+Z', 'Strg+Z')}</dd></div>
            <div><dt>{tr('Cancel', 'Abbrechen')}</dt><dd>Esc</dd></div>
          </dl>
        </div>
        <About version={version} />
        </div>
      </Menu>
      <Menu title={tr('Settings', 'Einstellungen')} icon={<Settings2 />} stay>
        <label>{tr('Unit', 'Einheit')}
          <select value={settings.inch ? 'in' : 'mm'} onChange={(e) => s.setSettings({ inch: e.target.value === 'in' })}><option value="mm">{tr('Millimetres', 'Millimeter')}</option><option value="in">{tr('Inches', 'Zoll')}</option></select>
        </label>
        <label>{tr('Rounds and holes as', 'Rundungen und Bohrungen als')}
          <select value={settings.radius ? 'r' : 'd'} onChange={(e) => s.setSettings({ radius: e.target.value === 'r' })}><option value="d">{tr('Diameter (Ø)', 'Durchmesser (Ø)')}</option><option value="r">{tr('Radius (R)', 'Radius (R)')}</option></select>
        </label>
        <label>{tr('Decimal places', 'Nachkommastellen')}
          <select value={settings.decimals} onChange={(e) => s.setSettings({ decimals: Number(e.target.value) })}>{[0, 1, 2, 3].map((d) => <option key={d}>{d}</option>)}</select>
        </label>
        <label>{tr('Colour scheme', 'Farbschema')}
          <select value={settings.theme} onChange={(e) => s.setSettings({ theme: e.target.value as s.Settings['theme'] })}><option value="system">{say(host.systemTheme)}</option><option value="light">{tr('Light', 'Hell')}</option><option value="dark">{tr('Dark', 'Dunkel')}</option></select>
        </label>
        <label>{tr('Language', 'Sprache')}
          <select value={settings.language} onChange={(e) => s.setSettings({ language: e.target.value as Language })}><option value="en">English</option><option value="de">Deutsch</option></select>
        </label>
        <p className="note">{say(host.privacy)}</p>
      </Menu>
      <button title={dark ? tr('Light colour scheme', 'Helles Farbschema') : tr('Dark colour scheme', 'Dunkles Farbschema')} onClick={() => s.setSettings({ theme: dark ? 'light' : 'dark' })}>{dark ? <Sun /> : <Moon />}</button>
      <button title={settings.language === 'en' ? 'Deutsch: Sprache umschalten' : 'English: switch language'} onClick={() => s.setSettings({ language: settings.language === 'en' ? 'de' : 'en' })}><Flag of={settings.language === 'en' ? 'de' : 'en'} /></button>
      <button className="narrow" title={tr('Measurements', 'Messwerte')} aria-pressed={panel === 'inspector'} onClick={() => setPanel(panel === 'inspector' ? null : 'inspector')}><PanelRight /></button>
      {host.extras}
    </header>
  );
}

/** Extension, name, what the file is good for */
const FILES: [Text, [string, string, Text][]][] = [
  [['For CAD', 'Für CAD'], [
    ['step', 'STEP', ['Exact faces with assembly, names and colours. The best choice for other CAD programs.', 'Exakte Flächen mit Baugruppe, Namen und Farben. Die beste Wahl für andere CAD-Programme.']],
    ['igs', 'IGES', ['Exact faces with colours, for older CAD programs.', 'Exakte Flächen mit Farben, für ältere CAD-Programme.']],
    ['brep', 'BREP', ['Exact faces for FreeCAD and Open CASCADE, without names and colours.', 'Exakte Flächen für FreeCAD und Open CASCADE, ohne Namen und Farben.']],
  ]],
  [['For 3D printing', 'Für 3D-Druck'], [
    ['stl', 'STL', ['Mesh of triangles in millimetres, without colours. Every slicer understands it.', 'Netz aus Dreiecken in Millimetern, ohne Farben. Versteht jeder Slicer.']],
    ['3mf', '3MF', ['Mesh with unit, names and colours.', 'Netz mit Einheit, Namen und Farben.']],
    ['amf', 'AMF', ['Mesh with unit, names and colours.', 'Netz mit Einheit, Namen und Farben.']],
  ]],
  [['For pictures, web and animation', 'Für Bilder, Web und Animation'], [
    ['obj', 'OBJ', ['Mesh with names. Colours are stored at the vertices, not every program reads that.', 'Netz mit Namen. Farben stehen an den Eckpunkten, das liest nicht jedes Programm.']],
    ['glb', 'glTF', ['Mesh with colours in one file (.glb), for web pages and Blender.', 'Netz mit Farben in einer Datei (.glb), für Webseiten und Blender.']],
    ['dae', 'COLLADA', ['Mesh with names and colours (.dae).', 'Netz mit Namen und Farben (.dae).']],
    ['3ds', '3DS', ['Mesh with colours. Large parts are divided, names shortened.', 'Netz mit Farben. Große Teile werden aufgeteilt, Namen gekürzt.']],
    ['wrl', 'VRML 2.0', ['Mesh with names and colours (.wrl).', 'Netz mit Namen und Farben (.wrl).']],
    ['ply', 'PLY', ['Everything as one mesh, with colours.', 'Alles als ein Netz, mit Farben.']],
    ['off', 'OFF', ['Everything as one mesh, with colours.', 'Alles als ein Netz, mit Farben.']],
  ]],
];

function SaveMenu({ docs }: { docs: s.DocEntry[] }) {
  const format = s.useStore((x) => x.settings.saveAs);
  const hidden = s.useStore((x) => x.hidden);
  const [chosen, setChosen] = useState('');
  const doc = docs.find((d) => d.id === chosen) ?? docs[0];
  const [, name, about] = FILES.flatMap((g) => g[1]).find((f) => f[0] === format) ?? ['', '', ''];
  const cad = FILES[0][1].some((f) => f[0] === format);
  return (
    <Menu title={tr('Save: with measurements and colours or in another format', 'Speichern: mit Maßen und Farben oder in einem anderen Format')} icon={<Download />} label={tr('Save', 'Speichern')} brief disabled={!doc} stay left>
      {api.source && <>
        <h2>{tr('With colours and measurements', 'Mit Farben und Maßen')}</h2>
        <p className="note">{tr('Werkblick format (.wkk): the model with measurements, colours, materials, logos, notes, marks and views. Just open it again to carry on working.', 'Werkblick-Format (.wkk): das Modell mit Maßen, Farben, Materialien, Logos, Notizen, Markierungen und Ansichten. Zum Weiterarbeiten einfach wieder öffnen.')}</p>
        <button className="primary" data-close title={tr('Ctrl+S', 'Strg+S')} onClick={() => void s.saveProject()}><Save />{tr('Save Werkblick file', 'Werkblick-Datei speichern')}</button>
        <hr />
      </>}
      <h2>{tr('Only the model, for other programs', 'Nur das Modell, für andere Programme')}</h2>
      {docs.length > 1 && <label>{tr('File', 'Datei')}
        <select value={doc.id} onChange={(e) => setChosen(e.target.value)}>{docs.map((d) => <option key={d.id} value={d.id}>{d.scene.name}</option>)}</select>
      </label>}
      <label>{tr('Format', 'Format')}
        <select value={format} onChange={(e) => s.setSettings({ saveAs: e.target.value })}>
          {FILES.map(([group, list]) => <optgroup key={say(group)} label={say(group)}>{list.map(([f, n]) => <option key={f} value={f}>{n}</option>)}</optgroup>)}
        </select>
      </label>
      <p className="note">{say(about)}</p>
      {cad && doc && !doc.scene.exact && <p className="note">{tr('This file only contains triangles. Flat faces are merged, rounds stay made up of small faces.', 'Diese Datei enthält nur Dreiecke. Ebene Flächen werden zusammengefasst, Rundungen bleiben aus kleinen Flächen zusammengesetzt.')}</p>}
      {doc && [...hidden].some((k) => k.startsWith(`${doc.id}:`)) && <p className="note">{tr('Hidden parts are not saved.', 'Ausgeblendete Bauteile werden nicht gespeichert.')}</p>}
      <button className="primary" data-close onClick={() => void s.saveAs(doc.id, format)}>{tr('Save as ', 'Als ')}{name}{tr('', ' speichern')}</button>
    </Menu>
  );
}

/** Named block of commands. */
const Group = ({ name, children }: { name: string; children: ReactNode }) =>
  <div className="group" role="group" aria-label={name}><div>{children}</div><small aria-hidden>{name}</small></div>;

function Menu({ title, icon, label, children, disabled, stay, left, active, room, brief }: { title: string; icon: ReactNode; label?: string; children: ReactNode; disabled?: boolean; stay?: boolean; left?: boolean; active?: boolean; /** Longest label, so that the others stay where they are */ room?: string; brief?: boolean }) {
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
      <button className={label ? `tool${brief ? ' brief' : ''}` : ''} aria-pressed={active} title={title} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>{icon}{label && <span data-room={room}>{label}</span>}</button>
      {open && <div className={`popup${left ? ' left' : ''}`} role="menu" onClick={(e) => { if (!stay || (e.target as HTMLElement).closest('[data-close]')) setOpen(false); }}>{children}</div>}
    </div>
  );
}
