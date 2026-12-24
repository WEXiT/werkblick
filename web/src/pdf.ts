// A small PDF writer: text in the standard fonts every reader has, lines, areas and pictures.
// Positions are in millimetres from the upper left corner.

import { locale } from './i18n';

const MM = 72 / 25.4;
/** Characters of Windows-1252 above Latin-1 */
const EXTRA: Record<string, number> = { '€': 128, '‚': 130, '„': 132, '…': 133, '‰': 137, 'Š': 138, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153, 'š': 154, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
const code = (c: string) => { const n = c.codePointAt(0)!; return n < 127 && n > 31 || (n >= 160 && n < 256) ? n : EXTRA[c] ?? -1; };
const n = (v: number) => String(Math.round(v * 1000) / 1000);

export type Ink = [number, number, number];
export interface TextStyle { size?: number; bold?: boolean; ink?: Ink; align?: 'left' | 'center' | 'right'; /** Turned to read from bottom to top */ upright?: boolean }

const ruler = document.createElement('canvas').getContext('2d')!;
/** Width in mm; Arial and Helvetica have the same letter widths. */
export function textWidth(text: string, size: number, bold = false): number {
  ruler.font = `${bold ? 700 : 400} 100px Arial, Helvetica, "Liberation Sans", sans-serif`;
  return (ruler.measureText(text).width / 100) * size / MM;
}
export function clipText(text: string, size: number, width: number, bold = false): string {
  if (textWidth(text, size, bold) <= width) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join('')}…`, size, bold) > width) chars.pop();
  return `${chars.join('')}…`;
}
export function wrapText(text: string, size: number, width: number): string[] {
  return text.split('\n').flatMap((p) => {
    const lines = [''];
    for (const w of p.split(' ')) {
      const next = lines.at(-1) ? `${lines.at(-1)} ${w}` : w;
      if (textWidth(next, size) <= width || !lines.at(-1)) lines[lines.length - 1] = clipText(next, size, width); else lines.push(clipText(w, size, width));
    }
    return lines;
  });
}

export class Pdf {
  private readonly objects: (string | Uint8Array)[][] = [];
  private readonly pages: { id: number; content: string; images: Map<string, number> }[] = [];
  private readonly cache = new Map<HTMLCanvasElement, number>();

  constructor(private readonly width = 210, private readonly height = 297) {}

  private add(...parts: (string | Uint8Array)[]): number {
    this.objects.push(parts);
    return this.objects.length + 4; // 1 catalogue, 2 pages, 3 and 4 fonts
  }
  page() {
    this.pages.push({ id: 0, content: '', images: new Map() });
  }
  get count() {
    return this.pages.length;
  }
  private put(s: string, page = this.pages.length - 1) {
    this.pages[page].content += `${s}\n`;
  }
  private y(v: number) {
    return n((this.height - v) * MM);
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.2, ink: Ink = [0, 0, 0]) {
    this.put(`${ink.map(n).join(' ')} RG ${n(width * MM)} w ${n(x1 * MM)} ${this.y(y1)} m ${n(x2 * MM)} ${this.y(y2)} l S`);
  }
  shape(points: [number, number][], ink: Ink) {
    this.put(`${ink.map(n).join(' ')} rg ${points.map(([x, y], i) => `${n(x * MM)} ${this.y(y)} ${i ? 'l' : 'm'}`).join(' ')} f`);
  }

  /** `y` is the base line. */
  text(text: string, x: number, y: number, { size = 10, bold = false, ink = [0.09, 0.11, 0.13], align = 'left', upright = false }: TextStyle = {}, page?: number) {
    if (!text) return;
    const w = textWidth(text, size, bold), shift = align === 'left' ? 0 : align === 'right' ? w : w / 2;
    const codes = [...text].map(code);
    if (codes.includes(-1)) return this.drawn(text, x, y, w, shift, size, bold, ink, upright);
    const hex = codes.map((c) => c.toString(16).padStart(2, '0')).join('');
    const at = upright ? `0 1 -1 0 ${n(x * MM)} ${this.y(y + shift)}` : `1 0 0 1 ${n((x - shift) * MM)} ${this.y(y)}`;
    this.put(`BT ${ink.map(n).join(' ')} rg /${bold ? 'B' : 'R'} ${n(size)} Tf ${at} Tm <${hex}> Tj ET`, page);
  }

  /** Other scripts than the standard fonts offer become a picture. */
  private drawn(text: string, x: number, y: number, w: number, shift: number, size: number, bold: boolean, ink: Ink, upright: boolean) {
    const c = document.createElement('canvas'), k = 12, h = (size / MM) * 1.4, [a, b] = upright ? [h, w] : [w, h];
    c.width = Math.max(1, Math.ceil(a * k));
    c.height = Math.max(1, Math.ceil(b * k));
    const t = c.getContext('2d')!;
    t.fillStyle = '#fff';
    t.fillRect(0, 0, c.width, c.height);
    if (upright) { t.translate(0, c.height); t.rotate(-Math.PI / 2); }
    t.fillStyle = `rgb(${ink.map((v) => Math.round(v * 255)).join()})`;
    t.font = `${bold ? 700 : 400} ${(size / MM) * k}px Arial, Helvetica, sans-serif`;
    t.fillText(text, 0, (size / MM) * k);
    if (upright) this.image(c, x - size / MM, y + shift - w, a, b); else this.image(c, x - shift, y - size / MM, a, b);
  }

  image(c: HTMLCanvasElement, x: number, y: number, w: number, h: number) {
    let id = this.cache.get(c);
    if (id === undefined) {
      const jpeg = Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]), (q) => q.charCodeAt(0));
      id = this.add(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
      this.cache.set(c, id);
    }
    this.pages.at(-1)!.images.set(`I${id}`, id);
    this.put(`q ${n(w * MM)} 0 0 ${n(h * MM)} ${n(x * MM)} ${this.y(y + h)} cm /I${id} Do Q`);
  }

  finish(title: string): Blob {
    for (const p of this.pages) {
      const data = new TextEncoder().encode(p.content), content = this.add(`<< /Length ${data.length} >>\nstream\n`, data, 'endstream');
      p.id = this.add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.width * MM)} ${n(this.height * MM)}] /Contents ${content} 0 R /Resources << /Font << /R 3 0 R /B 4 0 R >> /XObject << ${[...p.images].map(([k, id]) => `/${k} ${id} 0 R`).join(' ')} >> >> >>`);
    }
    const utf16 = `<feff${[...title].flatMap((c) => (c.length > 1 ? [c.charCodeAt(0), c.charCodeAt(1)] : [c.charCodeAt(0)])).map((c) => c.toString(16).padStart(4, '0')).join('')}>`;
    const info = this.add(`<< /Title ${utf16} /Producer (Werkblick) >>`);
    const font = (name: string) => [`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`];
    const all = [[`<< /Type /Catalog /Pages 2 0 R /Lang (${locale()}) >>`], [`<< /Type /Pages /Kids [${this.pages.map((p) => `${p.id} 0 R`).join(' ')}] /Count ${this.pages.length} >>`], font('Helvetica'), font('Helvetica-Bold'), ...this.objects];
    const out: Uint8Array[] = [], offsets: number[] = [], encoder = new TextEncoder();
    let at = 0;
    const write = (s: string | Uint8Array) => { const b = typeof s === 'string' ? encoder.encode(s) : s; out.push(b); at += b.length; };
    write('%PDF-1.4\n');
    write(new Uint8Array([37, 226, 227, 207, 211, 10]));
    all.forEach((parts, i) => { offsets.push(at); write(`${i + 1} 0 obj\n`); parts.forEach(write); write('\nendobj\n'); });
    const start = at;
    write(`xref\n0 ${all.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${all.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(out as BlobPart[], { type: 'application/pdf' });
  }
}
