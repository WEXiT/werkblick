// Data sheet: one page with a large picture, three views with the overall size, data and measurements.

import { api, host } from '#backend';
import type { Properties, Vec3 } from './api';
import { format, type Quantity } from './format';
import { DENSITIES, lookName } from './materials';
import { mainText, nameOf } from './measure';
import { clipText, Pdf, textWidth, wrapText, type Ink } from './pdf';
import * as s from './state';
import type { StandardView } from './viewer/camera';
import { locale, say, tr } from './i18n';
import { FILE, inside, outside } from './frame';

export interface SheetText { title: string; number: string; remark: string }

const LEFT = 15, RIGHT = 195, WIDTH = RIGHT - LEFT, END = 282;
const SOFT: Ink = [0.36, 0.4, 0.44], RULE: Ink = [0.78, 0.81, 0.84], BLUE: Ink = [0.1, 0.33, 0.59], RED: Ink = [0.61, 0.12, 0.05];

async function toCanvas(url: string): Promise<HTMLCanvasElement | null> {
  const i = new Image();
  if (!await new Promise<boolean>((done) => { i.onload = () => done(true); i.onerror = () => done(false); i.src = url; })) return null;
  const c = document.createElement('canvas');
  c.width = i.width;
  c.height = i.height;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(i, 0, 0);
  return c;
}

export async function makeSheet({ title, number, remark }: SheetText) {
  const viewer = s.getViewer(), { settings: u, measurements, docs, materials, active, frame } = s.useStore.getState();
  if (!viewer) return;
  const nodes = viewer.visible();
  if (!nodes.length) throw new Error(tr('No part is visible.', 'Es ist kein Bauteil sichtbar.'));
  const p: Properties = await api.properties(nodes, frame === FILE ? undefined : frame), { sheet } = u;
  const logo = sheet.logo ? await toCanvas(sheet.logo) : null;
  const pdf = new Pdf(), len = (v: number) => format(v, 'length', u);
  const date = new Date().toLocaleDateString(locale(), tr('en', 'de') === 'de' ? { day: '2-digit', month: '2-digit', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' });
  pdf.page();

  // Head
  let right = RIGHT;
  if (logo) {
    const k = Math.min(48 / logo.width, 17 / logo.height);
    pdf.image(logo, RIGHT - logo.width * k, 13, logo.width * k, logo.height * k);
    right -= logo.width * k + 6;
  }
  pdf.text(clipText(title, 20, right - LEFT, true), LEFT, 21, { size: 20, bold: true });
  const line = [number && tr(`Item ${number}`, `Artikel ${number}`), sheet.company].filter(Boolean).join('  ·  ');
  pdf.text(clipText(line, 10, right - LEFT), LEFT, 28, { size: 10, ink: SOFT });
  pdf.line(LEFT, 33, RIGHT, 33, 0.5, BLUE);
  let y = 37;

  // Picture
  const tall = sheet.views ? 92 : 128, main = viewer.picture(1900, Math.round((1900 * tall) / WIDTH), { margin: 1.12 });
  if (main) pdf.image(main.canvas, LEFT, y, WIDTH, tall);
  y += tall + 4;

  // Views with overall size
  if (sheet.views) {
    const w = 56, h = 44, box = p.box;
    const views: [StandardView, string, number, number][] = [['front', tr('Front', 'Vorn'), 0, 2], ['right', tr('Right', 'Rechts'), 1, 2], ['top', tr('Top', 'Oben'), 0, 1]];
    views.forEach(([name, label, across, up], i) => {
      const x = LEFT + i * ((WIDTH - w) / 2), v = viewer.picture(900, Math.round((900 * (h - 9)) / (w - 9)), { rotation: viewer.facing(name), technical: true, margin: 1.06 });
      if (!v) return;
      const [pw, ph] = [w - 9, h - 9];
      pdf.image(v.canvas, x + 9, y, pw, ph);
      const place = (q: Vec3): [number, number] => { const [a, b] = v.at(q); return [x + 9 + (a / v.canvas.width) * pw, y + (b / v.canvas.height) * ph]; };
      const [a, b] = [place(outside(box.min, frame)), place(outside(box.max, frame))];
      const [x1, x2, y1, y2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
      dimension(pdf, [x1, y2 + 5], [x2, y2 + 5], len(box.size[across]), y2 + 1);
      dimension(pdf, [x1 - 5, y2], [x1 - 5, y1], len(box.size[up]), x1 - 1);
      pdf.text(label, x + 9 + pw / 2, y + h + 5, { size: 8, ink: SOFT, align: 'center' });
    });
    y += h + 11;
  }

  // Data on the left, measurements on the right
  const rows: [string, string][] = [[tr('Length × width × height', 'Länge × Breite × Höhe'), p.box.size.map((v) => format(v, 'length', u).replace(/ \D+$/, '')).join(' × ') + (u.inch ? ' in' : ' mm')]];
  if (p.volume !== null) {
    rows.push([tr('Volume', 'Volumen'), format(p.volume, 'volume', u)]);
    const d = DENSITIES.find(([, v]) => v === u.density);
    if (d) rows.push([tr('Material', 'Material'), say(d[0])], [tr('Weight', 'Gewicht'), format((p.volume / 1000) * d[1], 'mass' as Quantity, u)]);
  }
  rows.push([tr('Surface', 'Oberfläche'), format(p.area, 'area', u)]);
  const looks = [...new Set(nodes.map((n) => materials.get(`${n.doc}:${n.node}`)).filter((m) => m && m !== 'none'))].map(lookName);
  if (looks.length) rows.push([tr('Finish', 'Ausführung'), looks.join(', ')]);
  if (nodes.length > 1) rows.push([tr('Parts', 'Bauteile'), String(nodes.length)]);
  rows.push([tr('File', 'Datei'), docs.map((d) => d.scene.name).join(', ')]);
  const list = sheet.measures ? measurements.filter((m) => !m.hidden || m.id === active).map((m): [string, string] => [nameOf(m), m.text ? inside(m.anchor, frame).map(len).join(' / ') : mainText(m, u)]) : [];

  const half = (WIDTH - 8) / 2, STEP = 5.6;
  const table = (head: string, items: [string, string][], x: number, w: number, top: number) => {
    pdf.text(head, x, top + 4, { size: 10.5, bold: true, ink: BLUE });
    let at = top + 7;
    for (const [k, v] of items) {
      pdf.line(x, at, x + w, at, 0.15, RULE);
      const value = clipText(v, 9, w * 0.66), name = clipText(k, 9, w - textWidth(value, 9) - 3);
      pdf.text(name, x, at + 3.9, { size: 9, ink: SOFT });
      pdf.text(value, x + w, at + 3.9, { size: 9, align: 'right' });
      at += STEP;
    }
    return at;
  };
  const room = Math.max(1, Math.floor((END - y - 7) / STEP)), notes = remark.trim() ? wrapText(remark.trim(), 9, half) : [];
  let left = table(tr('Data', 'Daten'), rows.slice(0, room), LEFT, half, y);
  if (list.length) {
    let rest = list, x = LEFT + half + 8, top = y, fit = room;
    for (;;) {
      table(rest === list ? tr('Measurements', 'Maße') : tr('Measurements (continued)', 'Maße (Fortsetzung)'), rest.slice(0, fit), x, half, top);
      rest = rest.slice(fit);
      if (!rest.length) break;
      if (x > LEFT && pdf.count > 0) {
        // The remark still belongs on the first page.
        if (notes.length) { remarks(left); notes.length = 0; }
        pdf.page();
        x = LEFT;
        top = 18;
        fit = Math.floor((END - top - 7) / STEP);
      } else x = LEFT + half + 8;
    }
  }
  if (notes.length) remarks(left);

  function remarks(top: number) {
    if (top + 14 > END) { pdf.page(); top = 14; }
    pdf.text(tr('Remark', 'Bemerkung'), LEFT, top + 8, { size: 10.5, bold: true, ink: BLUE });
    notes.slice(0, Math.floor((END - top - 9) / 4.2)).forEach((l, i) => pdf.text(l, LEFT, top + 13 + i * 4.2, { size: 9 }));
    left = top;
  }

  for (let i = 0; i < pdf.count; i++) {
    pdf.text(tr(`Created with WERKBLICK on ${date}`, `Erstellt mit WERKBLICK am ${date}`), LEFT, 289, { size: 7.5, ink: SOFT }, i);
    if (pdf.count > 1) pdf.text(tr(`Page ${i + 1} of ${pdf.count}`, `Seite ${i + 1} von ${pdf.count}`), RIGHT, 289, { size: 7.5, ink: SOFT, align: 'right' }, i);
  }
  const name = `${(title || tr('Data sheet', 'Datenblatt')).replace(/[\\/:*?"<>|]/g, '_')}.pdf`;
  await host.save(pdf.finish(title), name);
  s.toast(tr(`“${name}” saved.`, `„${name}“ gespeichert.`));
}

/** Dimension line across or upwards; `edge` is where the thin lines to the part begin. */
function dimension(pdf: Pdf, a: [number, number], b: [number, number], text: string, edge: number) {
  const upright = a[0] === b[0], length = upright ? a[1] - b[1] : b[0] - a[0];
  pdf.line(...a, ...b, 0.18, RED);
  for (const [p, d] of [[a, 1], [b, -1]] as const) {
    if (upright) pdf.line(edge, p[1], p[0] - 1, p[1], 0.1, RED); else pdf.line(p[0], edge, p[0], p[1] + 1, 0.1, RED);
    const t = Math.min(1.8, length * 0.3);
    pdf.shape(upright ? [p, [p[0] - 0.4, p[1] - d * t], [p[0] + 0.4, p[1] - d * t]] : [p, [p[0] + d * t, p[1] - 0.4], [p[0] + d * t, p[1] + 0.4]], RED);
  }
  if (upright) pdf.text(text, a[0] - 0.9, (a[1] + b[1]) / 2, { size: 7.5, align: 'center', upright: true });
  else pdf.text(text, (a[0] + b[0]) / 2, a[1] + 3.2, { size: 7.5, align: 'center' });
}
