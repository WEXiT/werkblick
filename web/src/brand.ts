// Logo in a corner and a line of text at the bottom, the same in videos and in the running presentation.

import type { Text } from './i18n';

export const CORNERS: ['tl' | 'tr' | 'bl' | 'br', Text][] = [['tl', ['Top left', 'Oben links']], ['tr', ['Top right', 'Oben rechts']], ['bl', ['Bottom left', 'Unten links']], ['br', ['Bottom right', 'Unten rechts']]];
export interface Brand { logo: string; corner: (typeof CORNERS)[number][0]; text: string }
export const NO_BRAND: Brand = { logo: '', corner: 'tl', text: '' };

export async function loadLogo({ logo }: Brand): Promise<HTMLImageElement | null> {
  if (!logo) return null;
  const i = new Image();
  i.src = logo;
  await i.decode();
  return i;
}

export function drawBrand(ctx: CanvasRenderingContext2D, brand: Brand, logo: HTMLImageElement | null) {
  const { width: w, height: h } = ctx.canvas, side = Math.min(w, h), gap = side * 0.045, size = side * 0.042;
  let box = { x: 0, y: h, w: 0 };
  const text = brand.text.trim();
  ctx.save();
  if (text) {
    ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = [''], most = w - 2 * gap - 2 * size;
    for (const word of text.split(/\s+/)) {
      const longer = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
      if (ctx.measureText(longer).width <= most || !lines.at(-1)) lines[lines.length - 1] = longer; else lines.push(word);
    }
    const bw = Math.min(w - 2 * gap, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 1.6 * size), bh = lines.length * size * 1.3 + size * 0.7;
    box = { x: (w - bw) / 2, y: h - gap - bh, w: bw };
    ctx.fillStyle = 'rgba(22, 26, 30, 0.74)';
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, bw, bh, size * 0.2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    lines.forEach((l, i) => ctx.fillText(l, w / 2, box.y + size * 0.35 + (i + 0.53) * size * 1.3, most));
  }
  if (logo) {
    const k = Math.min((side * 0.14) / logo.naturalHeight, (w * 0.3) / logo.naturalWidth), lw = logo.naturalWidth * k, lh = logo.naturalHeight * k;
    const x = brand.corner[1] === 'l' ? gap : w - gap - lw;
    // At the bottom beside the text or, where there is no space, above it
    const above = box.w > 0 && x < box.x + box.w + gap * 0.4 && x + lw > box.x - gap * 0.4;
    const y = brand.corner[0] === 't' ? gap : (above ? box.y - gap * 0.6 : h - gap) - lh;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(logo, x, y, lw, lh);
  }
  ctx.restore();
}
