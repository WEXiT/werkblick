// Just enough of the ZIP format for Werkblick files: anyone can open them with
// other programs and still get at the original model.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const pipe = async (b: Blob, t: GenericTransformStream) => new Uint8Array(await new Response(b.stream().pipeThrough(t as ReadableWritablePair)).arrayBuffer());

export async function zip(files: { name: string; data: Uint8Array<ArrayBuffer> }[]): Promise<Blob> {
  const out: BlobPart[] = [], directory: BlobPart[] = [], now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0, size = 0;
  for (const { name, data } of files) {
    const title = new TextEncoder().encode(name), sum = crc(data);
    const small = typeof CompressionStream === 'undefined' ? null : await pipe(new Blob([data]), new CompressionStream('deflate-raw')).catch(() => null);
    const packed = small && small.length < data.length ? small : data, method = packed === data ? 0 : 8;
    // The same fields in both headers: version, UTF-8 names, method, time, checksum, sizes
    const fields = (v: DataView, o: number) => {
      [20, 0x800, method, time, date].forEach((x, i) => v.setUint16(o + 2 * i, x, true));
      [sum, packed.length, data.length].forEach((x, i) => v.setUint32(o + 10 + 4 * i, x, true));
      v.setUint16(o + 22, title.length, true);
    };
    const local = new DataView(new ArrayBuffer(30)), central = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    fields(local, 4);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    fields(central, 6);
    central.setUint32(42, at, true);
    out.push(local.buffer, title, packed as Uint8Array<ArrayBuffer>);
    directory.push(central.buffer, title);
    at += 30 + title.length + packed.length;
    size += 46 + title.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return new Blob([...out, ...directory, end.buffer], { type: 'application/zip' });
}

/** Reads all files of an archive; throws if it is damaged. */
export async function unzip(blob: Blob): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const all = new Uint8Array(await blob.arrayBuffer()), v = new DataView(all.buffer), out = new Map<string, Uint8Array<ArrayBuffer>>();
  let end = all.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('kein Archiv');
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('beschädigt');
    const method = v.getUint16(at + 10, true), sum = v.getUint32(at + 16, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true), title = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(all.subarray(at + 46, at + 46 + title)), begin = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
    if (size > 1.5e9 || begin + packed > all.length || (method !== 0 && method !== 8)) throw new Error('beschädigt');
    const raw = all.slice(begin, begin + packed), data = method ? await pipe(new Blob([raw]), new DecompressionStream('deflate-raw')) : raw;
    if (data.length !== size || crc(data) !== sum) throw new Error('beschädigt');
    out.set(name, data);
    at += 46 + title + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
