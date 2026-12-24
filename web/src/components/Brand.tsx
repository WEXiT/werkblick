import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { CORNERS, drawBrand, loadLogo, type Brand } from '../brand';
import * as s from '../state';
import { say, tr } from '../i18n';

const fail = (e: unknown) => s.toast(e instanceof Error ? e.message : String(e), 'error');

export function PickImage({ title, limit, onPick, children }: { title: string; limit?: number; onPick(image: string, name: string): void; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <button title={title} onClick={() => input.current?.click()}>{children}</button>
    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={(e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) s.readImage(f, limit).then((image) => onPick(image, f.name), fail);
    }} />
  </>;
}

/** Logo and text for the video and the presentation */
export function BrandForm() {
  const brand = s.useStore((x) => x.settings.brand), set = (b: Partial<Brand>) => s.setSettings({ brand: { ...brand, ...b } });
  return (
    <div className="brandform">
      <div className="line2">
        {brand.logo && <img src={brand.logo} alt={tr('Your logo', 'Dein Logo')} />}
        <span className="buttons"><PickImage title={tr('Logo for video and presentation', 'Logo für Video und Vorführung')} limit={900} onPick={(logo) => set({ logo })}><ImagePlus />{brand.logo ? tr('Other logo', 'Anderes Logo') : tr('Choose logo', 'Logo wählen')}</PickImage></span>
        {brand.logo && <button title={tr('Remove logo', 'Logo entfernen')} onClick={() => set({ logo: '' })}><Trash2 /></button>}
      </div>
      {brand.logo && <label className="pair">{tr('Corner', 'Ecke')}<select value={brand.corner} onChange={(e) => set({ corner: e.target.value as Brand['corner'] })}>{CORNERS.map(([id, n]) => <option key={id} value={id}>{say(n)}</option>)}</select></label>}
      <label className="pair">{tr('Text below', 'Text unten')}<input value={brand.text} maxLength={160} placeholder={tr('no text', 'ohne Text')} onChange={(e) => set({ text: e.target.value })} /></label>
    </div>
  );
}

/** Lies over the running presentation. */
export function BrandLayer() {
  const brand = s.useStore((x) => x.settings.brand), canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let logo: HTMLImageElement | null = null, gone = false;
    const draw = () => {
      const c = canvas.current;
      if (!c) return;
      c.width = Math.round(innerWidth * devicePixelRatio);
      c.height = Math.round(innerHeight * devicePixelRatio);
      drawBrand(c.getContext('2d')!, brand, logo);
    };
    draw();
    loadLogo(brand).then((i) => { if (!gone) { logo = i; draw(); } }, fail);
    addEventListener('resize', draw);
    return () => { gone = true; removeEventListener('resize', draw); };
  }, [brand]);
  return <canvas ref={canvas} className="brandlayer" aria-label={brand.text || undefined} />;
}
