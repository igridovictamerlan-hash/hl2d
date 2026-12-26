/**
 * Ролик из холста — покадрово, с точным временем каждого кадра (WebCodecs, VP9), как бы долго кадр ни рисовался: тяжёлая сцена
 * пишется медленно, а играет ровно. MediaRecorder так не умеет — он пишет в реальном времени. Файл WebM собирается здесь
 * же: одна дорожка, в начале — длительность и оглавление. Только для записи реплеев меню (dev/replays.ts).
 */
interface Packet { ms: number; key: boolean; data: Uint8Array }

const cat = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
/** Целое в n байтах, старший вперёд. */
const int = (v: number, n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (8 * (n - 1 - i))) & 255);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const float = (v: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return b;
};
/** Элемент EBML: номер, длина (всегда 8 байт — размеры известны заранее), содержимое. */
const el = (id: number, ...body: Uint8Array[]): Uint8Array => {
  const data = cat(body);
  const idBytes = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  const size = int(data.length, 8);
  size[0] = 1;
  return cat([int(id, idBytes), size, data]);
};

/** Собрать файл: кадры — по порядку, первый — ключевой; каждый ключевой открывает свой кластер. */
export function muxWebm(frames: readonly Packet[], width: number, height: number, ms: number): Uint8Array {
  const clusters: { ms: number; data: Uint8Array }[] = [];
  let open: { ms: number; parts: Uint8Array[] } | null = null;
  const close = (): void => {
    if (open) clusters.push({ ms: open.ms, data: el(0x1f43b675, el(0xe7, int(open.ms, 4)), ...open.parts) });
  };
  for (const f of frames) {
    if (f.key || !open) {
      close();
      open = { ms: f.ms, parts: [] };
    }
    open.parts.push(el(0xa3, Uint8Array.of(0x81), int(f.ms - open.ms, 2), Uint8Array.of(f.key ? 0x80 : 0), f.data));
  }
  close();
  const info = el(0x1549a966, el(0x2ad7b1, int(1_000_000, 4)), el(0x4489, float(ms)), el(0x4d80, text('verhnerechye')), el(0x5741, text('verhnerechye')));
  const video = el(0xe0, el(0xb0, int(width, 2)), el(0xba, int(height, 2)));
  const tracks = el(0x1654ae6b, el(0xae, el(0xd7, int(1, 1)), el(0x73c5, int(1, 1)), el(0x9c, int(0, 1)), el(0x83, int(1, 1)), el(0x86, text('V_VP9')), video));
  // Оглавление — до кадров; его длина не зависит от чисел (все по 4 байта), поэтому места кластеров известны сразу.
  const cues = (base: number): Uint8Array => {
    let at = base;
    return el(0x1c53bb6b, ...clusters.map((c) => {
      const point = el(0xbb, el(0xb3, int(c.ms, 4)), el(0xb7, el(0xf7, int(1, 1)), el(0xf1, int(at, 4))));
      at += c.data.length;
      return point;
    }));
  };
  const head = info.length + tracks.length;
  const index = cues(head + cues(0).length);
  const ebml = el(0x1a45dfa3, el(0x4286, int(1, 1)), el(0x42f7, int(1, 1)), el(0x42f2, int(4, 1)), el(0x42f3, int(8, 1)), el(0x4282, text('webm')), el(0x4287, int(4, 1)), el(0x4285, int(2, 1)));
  return cat([ebml, el(0x18538067, info, tracks, index, ...clusters.map((c) => c.data))]);
}

/** Отдать управление странице: таймеры в скрытой вкладке ходят раз в секунду, сообщения — сразу. */
export const breathe = (): Promise<void> => new Promise((r) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => r();
  ch.port2.postMessage(0);
});

export interface FilmOptions { frames: number; fps: number; bitrate: number; /** Нарисовать кадр i. */ draw: (i: number) => void; progress?: (i: number) => void }

/** Снять холст: draw рисует кадр, кодировщик берёт его как есть. */
export async function filmCanvas(canvas: HTMLCanvasElement, o: FilmOptions): Promise<Blob> {
  const { width, height } = canvas;
  const packets: Packet[] = [];
  let failed: unknown = null;
  const enc = new VideoEncoder({
    output: (c) => {
      const data = new Uint8Array(c.byteLength);
      c.copyTo(data);
      packets.push({ ms: Math.round(c.timestamp / 1000), key: c.type === 'key', data });
    },
    error: (e) => { failed = e; },
  });
  enc.configure({ codec: 'vp09.00.40.08', width, height, bitrate: o.bitrate, framerate: o.fps, latencyMode: 'quality', bitrateMode: 'variable' });
  for (let i = 0; i < o.frames && !failed; i++) {
    o.draw(i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / o.fps), duration: Math.round(1e6 / o.fps) });
    enc.encode(frame, { keyFrame: i % (o.fps * 2) === 0 });
    frame.close();
    o.progress?.(i);
    // Кодировщик не успевает — подождать.
    if (enc.encodeQueueSize > 6) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }));
    else await breathe();
  }
  if (failed) throw failed;
  await enc.flush();
  enc.close();
  return new Blob([muxWebm(packets, width, height, (o.frames * 1000) / o.fps) as BlobPart], { type: 'video/webm' });
}
