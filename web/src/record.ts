// Turntable video: every frame is drawn at full size and encoded in the browser.

import { drawBrand, loadLogo, type Brand } from './brand';
import type { Viewer } from './viewer/viewer';
import { tr } from './i18n';

export type VideoFormat = 'wide' | 'square' | 'tall';
export type VideoQuality = 'small' | 'normal' | 'high';
export interface VideoOptions { format: VideoFormat; quality: VideoQuality; seconds: number; /** Measurements, marks and notes are to be seen */ notes?: boolean }

const FPS = 30;
/** Shorter side in pixels; bits per pixel are ample for plain CAD surfaces. */
const QUALITY: Record<VideoQuality, { side: number; bits: number }> = { small: { side: 720, bits: 0.026 }, normal: { side: 1080, bits: 0.022 }, high: { side: 1440, bits: 0.028 } };

function plan({ format, quality, seconds }: VideoOptions) {
  const { side, bits } = QUALITY[quality], long = (side * 16) / 9;
  const [width, height] = format === 'wide' ? [long, side] : format === 'tall' ? [side, long] : [side, side];
  return { width, height, side, frames: Math.round(seconds * FPS), bitrate: Math.round(width * height * FPS * bits) };
}
/** Bytes at the wanted rate; graphics cards may take up to twice as much. */
export const videoSize = (o: VideoOptions) => (plan(o).bitrate * o.seconds) / 8;

/** Lets the page breathe; unlike timers this also runs at full speed in the background. */
const pause = () => new Promise<void>((done) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); done(); };
  c.port2.postMessage(0);
});

export async function makeVideo(viewer: Viewer, options: VideoOptions, brand: Brand, notes: (ctx: CanvasRenderingContext2D, scale: number) => void, progress: (part: number) => void, signal: AbortSignal): Promise<{ blob: Blob; name: string }> {
  if (typeof VideoEncoder === 'undefined')
    throw new Error(isSecureContext ? tr('This browser cannot create videos. Please use a current browser such as Chrome, Edge or Firefox.', 'Dieser Browser kann keine Videos erstellen. Bitte einen aktuellen Browser wie Chrome, Edge oder Firefox verwenden.') : tr('Videos only work if the address starts with https://.', 'Videos gehen nur, wenn die Adresse mit https:// beginnt.'));
  const { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, WebMOutputFormat } = await import('mediabunny');
  const { width, height, side, frames, bitrate } = plan(options);
  // H.264 in MP4 plays everywhere; the others are for browsers without it.
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'vp8'], { width, height, bitrate });
  if (!codec) throw new Error(tr('This browser cannot create a video in this size. Please choose a lower quality.', 'Dieser Browser kann in dieser Größe kein Video erstellen. Bitte eine kleinere Qualität wählen.'));
  const mp4 = codec === 'avc';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const target = new BufferTarget();
  const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
  const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 4, latencyMode: 'quality' });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  const logo = await loadLogo(brand);
  const table = viewer.turntable(width, height, side / 720, options.notes);
  try {
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      table.frame(i / frames, ctx);
      if (options.notes) notes(ctx, side / 720);
      drawBrand(ctx, brand, logo);
      await source.add(i / FPS, 1 / FPS);
      progress((i + 1) / frames);
      await pause();
    }
    signal.throwIfAborted();
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    table.end();
  }
  return { blob: new Blob([target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' }), name: mp4 ? tr('360-degrees.mp4', '360-Grad.mp4') : tr('360-degrees.webm', '360-Grad.webm') };
}
