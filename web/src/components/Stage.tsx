import { FileText, ImagePlus, Pause, Play, Presentation, RotateCcw, Trash2, TypeOutline, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BASES, DENSITIES, GROUPS, KEEP, LIGHTS, LOOKS, ROOMS, STRUCTURES, type Group, type LightId } from '../materials';
import * as s from '../state';
import { FONTS, type Decal } from '../viewer/decals';
import { BrandForm, BrandLayer, PickImage } from './Brand';
import { Colors } from './Colors';

const number = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 1 });
const fail = (e: unknown) => s.toast(e instanceof Error ? e.message : String(e), 'error');

/** Everything for showing the part at its best. */
export function StagePanel() {
  const { settings, brush, tool, materials, faceMaterials, decals } = s.useStore();
  const [samples, setSamples] = useState<Record<string, string>>({}), [group, setGroup] = useState<Group>('metal');
  useEffect(() => { setSamples(s.getViewer()?.samples('#4b86c6') ?? {}); }, []);
  const real = settings.mode === 'real', on = tool === 'paint' && brush.kind === 'material';
  return (
    <section className="staging">
      <h2>Präsentieren<span className="actions"><button title="Schließen" onClick={() => s.setStaging(false)}><X /></button></span></h2>
      <button className="wide" title="Material, Oberfläche, Raum, Licht, Logo und Text wieder entfernen" onClick={s.resetStage}><RotateCcw />Alles ausschalten</button>
      <div className="segments even" role="radiogroup" aria-label="Darstellung">
        <button role="radio" aria-checked={!real} onClick={() => s.chooseMode('edges')}>Technisch</button>
        <button role="radio" aria-checked={real} onClick={() => s.chooseMode('real')}>Realistisch</button>
      </div>

      <h3>Material</h3>
      <div className="segments even" role="tablist" aria-label="Materialgruppe">
        {GROUPS.map(([id, name]) => <button key={id} role="tab" aria-selected={group === id} aria-pressed={group === id} onClick={() => setGroup(id)}>{name}</button>)}
      </div>
      <div className="looks" role="group" aria-label="Material">
        {LOOKS.filter((l) => l.id === 'none' || l.group === group).map((l) => {
          const id = l.id === 'none' ? null : l.id;
          return <button key={l.id} aria-pressed={on && brush.material === id} title={id ? `${l.name} auftragen` : 'Material wieder entfernen'} onClick={() => (on && brush.material === id ? s.setTool('select') : s.takeMaterial(id))}>
            {samples[l.id] ? <img src={samples[l.id]} alt="" /> : <i />}{l.name}
          </button>;
        })}
      </div>
      <p className="note">{group === 'plastic' ? 'PA, PP, ABS und die anderen kommen in ihrer Naturfarbe; „Matt“, „glänzend“, „farbig“ und „3D-Druck“ behalten die Farbe des Teils.' : 'Material wählen, dann das Bauteil anklicken.'} Mit „Farbe“ kannst du jedes Material danach einfärben, „Ohne“ holt die Farbe davor zurück.</p>
      {!real && <p className="note">Oberfläche und Licht wirken nur in „Realistisch“.</p>}

      <h3>Oberfläche</h3>
      <div className="looks" role="group" aria-label="Oberfläche">
        {STRUCTURES.map((t) => <button key={t.id} disabled={!real} aria-pressed={on && brush.material !== null && brush.texture === t.id} title={t.id ? `${t.name.replace('\u00ad', '')} auftragen` : 'Struktur wieder entfernen'}
          onClick={() => s.takeMaterial(on && brush.material !== null ? brush.material : KEEP, t.id)}>
          {samples[`/${t.id}`] ? <img src={samples[`/${t.id}`]} alt="" /> : <i />}{t.name}
        </button>)}
      </div>
      <label className="slide">Größe
        <input type="range" disabled={!real} min={-2} max={2} step={0.25} value={Math.log2(settings.grain)} onChange={(e) => s.setSettings({ grain: 2 ** Number(e.target.value) })} />
        <output>{Math.round(settings.grain * 100)} %</output>
      </label>
      <p className="note">Passt zu jedem Material. Ohne gewähltes Material ändert ein Klick nur die Oberfläche.</p>
      {(materials.size > 0 || faceMaterials.size > 0) && <button className="wide" onClick={() => s.setMaterial(true)}>Alle Materialien entfernen</button>}

      <h3>Raum</h3>
      <div className="buttons">
        {ROOMS.map(([id, name]) => <button key={id} aria-pressed={settings.room === id} onClick={() => s.setRoom({ room: id })}>{name}</button>)}
      </div>
      {settings.room !== 'none' && <label className="pair">Steht auf<select value={settings.base} onChange={(e) => s.setRoom({ base: Number(e.target.value) })}>{BASES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>}

      <h3>Licht</h3>
      <div className="buttons">
        {LIGHTS.map(([id, name]: [LightId, string]) => <button key={id} disabled={!real} aria-pressed={real && settings.light === id} onClick={() => s.setSettings({ light: id })}>{name}</button>)}
      </div>
      <label className="slide">Drehen
        <input type="range" disabled={!real} min={-180} max={180} step={5} value={settings.turn} onChange={(e) => s.setSettings({ turn: Number(e.target.value) })} />
        <output>{settings.turn}°</output>
      </label>
      <label className="check"><input type="checkbox" checked={settings.white} onChange={(e) => s.setSettings({ white: e.target.checked })} />Weißer Hintergrund</label>
      <label className="check"><input type="checkbox" checked={settings.perspective} onChange={(e) => s.setSettings({ perspective: e.target.checked })} />Perspektive</label>

      <h3>Logo und Text auf dem Bauteil</h3>
      <div className="buttons">
        <button onClick={() => s.addDecal({ kind: 'text' })}><TypeOutline />Text</button>
        <PickImage title="Logo oder Bild wählen" onPick={(image, name) => s.addDecal({ kind: 'image', image, name })}><ImagePlus />Logo oder Bild</PickImage>
      </div>
      {decals.length > 0 && <ul className="decals">{decals.map((d) => <DecalEntry key={d.id} d={d} />)}</ul>}

      <h3>Vorführen</h3>
      <BrandForm />
      <button className="wide" onClick={s.startShow}><Presentation />Vorführung starten</button>
      <p className="note">Das Teil dreht sich im Vollbild, ohne Menüs und Maße. Esc beendet. Logo und Text erscheinen auch im 360°-Video.</p>

      <SheetForm />
    </section>
  );
}

function DecalEntry({ d }: { d: Decal }) {
  const active = s.useStore((x) => x.decal === d.id), patch = (p: Partial<Decal>) => s.patchDecal(d.id, p);
  const aspect = s.getViewer()?.decalAspect(d) ?? 1, most = Math.max(10, (s.getViewer()?.extentOf(d) ?? 100) * 1.2);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) row.current?.scrollIntoView({ block: 'nearest' }); }, [active, !d.pick]);
  return (
    <li ref={row} className={active ? 'on' : ''}>
      <div className="line2">
        <button className="ellipsis" aria-expanded={active} title="Bearbeiten" onClick={() => s.editDecal(active ? null : d.id)}>{d.kind === 'text' ? <TypeOutline /> : <ImagePlus />}<span className="ellipsis">{d.kind === 'text' ? d.text || 'Text' : d.name}</span></button>
        <button title="Entfernen" onClick={() => s.removeDecal(d.id)}><Trash2 /></button>
      </div>
      {active && <div className="body">
        {d.kind === 'text' && <>
          <textarea aria-label="Text" rows={Math.min(4, d.text.split('\n').length)} maxLength={200} value={d.text} onFocus={(e) => { if (d.text === 'Text') e.target.select(); }} onChange={(e) => patch({ text: e.target.value })} />
          <label className="pair">Schrift<select value={d.font} onChange={(e) => patch({ font: e.target.value })}>{FONTS.map(([f, n]) => <option key={n} value={f}>{n}</option>)}</select></label>
          <label className="check"><input type="checkbox" checked={d.bold} onChange={(e) => patch({ bold: e.target.checked })} />Fett</label>
        </>}
        {d.kind === 'image' && <label className="check"><input type="checkbox" checked={d.cut} onChange={(e) => patch({ cut: e.target.checked })} />Weißen Hintergrund entfernen</label>}
        <div className="segments even" role="radiogroup" aria-label="Art">
          <button role="radio" aria-checked={!d.engraved} onClick={() => patch({ engraved: false })}>Aufdruck</button>
          <button role="radio" aria-checked={d.engraved} onClick={() => patch({ engraved: true })}>Gravur</button>
        </div>
        {d.kind === 'text' && !d.engraved && <Colors value={d.color} onPick={(color) => patch({ color })} />}
        {d.pick ? <>
          <label className="slide">Breite
            <input type="range" min={0} max={1} step={0.001} value={Math.sqrt(Math.min(1, d.width / most))} onChange={(e) => patch({ width: Math.max(0.5, Number((Number(e.target.value) ** 2 * most).toPrecision(3))) })} />
            <input type="number" aria-label="Breite in Millimetern" min={0.1} step="any" value={d.width} onChange={(e) => { if (Number(e.target.value) > 0) patch({ width: Number(e.target.value) }); }} />
          </label>
          <label className="slide">Drehen
            <input type="range" min={-180} max={180} step={1} value={d.angle} onChange={(e) => patch({ angle: Number(e.target.value) })} />
            <output>{d.angle}°</output>
          </label>
          <p className="note">{number(d.width)} × {number(d.width / aspect)} mm. Zum Verschieben im Modell ziehen oder an eine andere Stelle klicken.</p>
        </> : <p className="note">Klicke jetzt auf die Stelle am Bauteil.</p>}
      </div>}
    </li>
  );
}

function SheetForm() {
  const { docs, settings } = s.useStore(), { sheet } = settings, set = (p: Partial<s.Sheet>) => s.setSettings({ sheet: { ...sheet, ...p } });
  const file = docs[0]?.scene.name.replace(/\.[^.]*$/, '') ?? '';
  const [title, setTitle] = useState<string | null>(null), [number, setNumber] = useState(''), [remark, setRemark] = useState(''), [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      await (await import('../sheet')).makeSheet({ title: (title ?? file).trim() || file, number: number.trim(), remark });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="sheet">
      <summary><h3>Datenblatt als PDF</h3></summary>
      <label className="pair">Titel<input value={title ?? file} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="pair">Artikel-Nr.<input value={number} maxLength={40} onChange={(e) => setNumber(e.target.value)} /></label>
      <label className="pair">Firma<input value={sheet.company} maxLength={80} onChange={(e) => set({ company: e.target.value })} /></label>
      <label className="pair">Material<select value={settings.density} onChange={(e) => s.setSettings({ density: Number(e.target.value) })}><option value={0}>ohne Gewicht</option>{DENSITIES.map(([n, d]) => <option key={n} value={d}>{n}</option>)}</select></label>
      <label className="pair">Bemerkung<textarea rows={2} maxLength={600} value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
      <div className="line2">
        {sheet.logo && <img src={sheet.logo} alt="Dein Logo" />}
        <span className="buttons"><PickImage title="Logo für den Kopf des Datenblatts" onPick={(logo) => set({ logo })}><ImagePlus />{sheet.logo ? 'Anderes Logo' : 'Logo wählen'}</PickImage></span>
        {sheet.logo && <button title="Logo entfernen" onClick={() => set({ logo: '' })}><Trash2 /></button>}
      </div>
      <label className="check"><input type="checkbox" checked={sheet.views} onChange={(e) => set({ views: e.target.checked })} />Drei Ansichten mit Hauptmaßen</label>
      <label className="check"><input type="checkbox" checked={sheet.measures} onChange={(e) => set({ measures: e.target.checked })} />Meine gemessenen Maße</label>
      <button className="primary" disabled={busy} onClick={() => void make()}><FileText />{busy ? 'Wird erstellt …' : 'PDF speichern'}</button>
      <p className="note">Das große Bild zeigt die aktuelle Blickrichtung und Darstellung.</p>
    </details>
  );
}

/** Controls of the running presentation; they fade while the mouse rests. */
export function ShowBar() {
  const { settings } = s.useStore(), [awake, setAwake] = useState(true), [paused, setPaused] = useState(false);
  useEffect(() => {
    let t = 0;
    const wake = () => { setAwake(true); clearTimeout(t); t = window.setTimeout(() => setAwake(false), 2600); };
    const left = () => { if (!document.fullscreenElement) s.endShow(); };
    wake();
    for (const e of ['pointermove', 'pointerdown', 'keydown']) addEventListener(e, wake);
    document.addEventListener('fullscreenchange', left);
    return () => { clearTimeout(t); for (const e of ['pointermove', 'pointerdown', 'keydown']) removeEventListener(e, wake); document.removeEventListener('fullscreenchange', left); };
  }, []);
  const pause = (p: boolean) => { setPaused(p); s.getViewer()?.present({ speed: p ? 0 : settings.speed }); };
  return <>
    <BrandLayer />
    <div className={`showbar${awake ? '' : ' asleep'}${settings.brand.text.trim() ? ' high' : ''}`}>
      <button title={paused ? 'Weiterdrehen' : 'Anhalten'} onClick={() => pause(!paused)}>{paused ? <Play /> : <Pause />}</button>
      <label>Tempo<input type="range" min={6} max={90} step={2} value={settings.speed} onChange={(e) => { setPaused(false); s.setSettings({ speed: Number(e.target.value) }); }} /></label>
      {settings.mode === 'real' && <label>Licht<select value={settings.light} onChange={(e) => s.setSettings({ light: e.target.value as LightId })}>{LIGHTS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>}
      <button title="Vorführung beenden (Esc)" onClick={s.endShow}><X />Beenden</button>
    </div>
  </>;
}
