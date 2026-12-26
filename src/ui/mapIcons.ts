import { CITY_MAP, type PlaceKind } from '../config/cityMap';

/** Рисунки мест на карте: контуры в квадрате 16×16, цвет — тёмный по цветному кружку (config/cityMap.ts, kinds). */
const GLYPHS: Record<PlaceKind, string> = {
  home: 'M8 2.6 2.6 7.6h1.6v5.6h2.9V9.6h1.8v3.6h2.9V7.6h1.6z',
  camp: 'M8 3 2.4 13h4L8 9.4 9.6 13h4z',
  nexus: 'M8 2 3 3.8v4.1c0 3 2 5 5 6.3 3-1.3 5-3.3 5-6.3V3.8zM8 5l.9 1.9 2.1.2-1.6 1.4.5 2.1L8 9.5l-1.9 1.1.5-2.1L5 7.1l2.1-.2z',
  ration: 'M3 5.2 8 3l5 2.2-5 2.2zM3 6.4l4.4 2v4.8L3 11.2zM13 6.4l-4.4 2v4.8l4.4-2z',
  kpp: 'M2.6 4.4h1.8v8.8H2.6zM5 5.6h8.6v2.6H5zM11.8 9h1.6v4.2h-1.6zM6.4 5.6 5 8.2h1.6L8 5.6zM10 5.6 8.6 8.2h1.6l1.4-2.6z',
  entry: 'M2.6 4.4h1.8v8.8H2.6zM5 5.6h8.6v2.6H5zM11.8 9h1.6v4.2h-1.6zM6.4 5.6 5 8.2h1.6L8 5.6zM10 5.6 8.6 8.2h1.6l1.4-2.6z',
  hospital: 'M6.3 2.8h3.4v3.5h3.5v3.4H9.7v3.5H6.3V9.7H2.8V6.3h3.5z',
  cwu: 'M7 2.4h2l.3 1.5 1.2.5 1.3-.8 1.4 1.4-.8 1.3.5 1.2 1.5.3v2l-1.5.3-.5 1.2.8 1.3-1.4 1.4-1.3-.8-1.2.5L9 13.6H7l-.3-1.5-1.2-.5-1.3.8-1.4-1.4.8-1.3-.5-1.2-1.5-.3v-2l1.5-.3.5-1.2-.8-1.3 1.4-1.4 1.3.8 1.2-.5zM8 5.9a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2z',
  canteen: 'M2.6 7.6h10.8c0 2.6-1.4 4.2-3.2 5H5.8c-1.8-.8-3.2-2.4-3.2-5zM5.4 3.2h1.2v3.2H5.4zM7.6 2.6h1.2v3.8H7.6zM9.8 3.2H11v3.2H9.8z',
  bar: 'M3.6 3.4h6.8v1.8h1.4c1 0 1.6.6 1.6 1.6v2.6c0 1-.6 1.6-1.6 1.6h-1.4v2H3.6zM10.4 6.6v3h1.2V6.6zM5.2 5.4v5.8h1V5.4zM7.6 5.4v5.8h1V5.4z',
  prison: 'M2.8 2.8h10.4v1.6H2.8zM2.8 11.6h10.4v1.6H2.8zM3.4 4.4H5v7.2H3.4zM6 4.4h1.5v7.2H6zM8.6 4.4h1.5v7.2H8.6zM11.1 4.4h1.5v7.2h-1.5z',
  academy: 'M8 3.2 1.8 6.2 8 9.2l6.2-3zM4.2 8.4v2.8c1 1 2.3 1.5 3.8 1.5s2.8-.5 3.8-1.5V8.4L8 10.3zM13 7.2h.9v4H13z',
  arsenal: 'M4 6.2C4 4.4 4.6 3 5.2 2.4c.6.6 1.2 2 1.2 3.8v5H4zM9.6 6.2c0-1.8.6-3.2 1.2-3.8.6.6 1.2 2 1.2 3.8v5H9.6zM4 12h2.4v1.6H4zM9.6 12H12v1.6H9.6z',
  ges: 'M9.4 1.8 3.8 9h3.4l-1 5.2L12.2 6.8H8.6z',
  port: 'M8 2a1.8 1.8 0 0 1 .8 3.4v1.2h2.4V8H8.8v4c1.6-.3 2.7-1.2 3-2.6l-1.1.3 1.7-2.6 1.4 2.8-1-.3c-.4 2.6-2.3 4-4.8 4.2-2.5-.2-4.4-1.6-4.8-4.2l-1 .3 1.4-2.8 1.7 2.6-1.1-.3c.3 1.4 1.4 2.3 3 2.6V8H4.8V6.6h2.4V5.4A1.8 1.8 0 0 1 8 2z',
  shop: 'M5.2 5.6V5a2.8 2.8 0 0 1 5.6 0v.6h2l.6 7.8H2.6l.6-7.8zM6.5 5.6h3V5a1.5 1.5 0 0 0-3 0z',
  cafe: 'M3 5.4h8v1h1c1.200 0 1.900.7 1.900 1.700S13.200 9.900 12 9.900h-1.200C10.500 11.300 9.500 12 8.400 12H5.600C4 12 3 11 3 9.400zM11 7.500v1.300h.9c.4 0 .7-.2.700-.6s-.3-.7-.700-.7zM2.600 12.800h9v.9h-9zM5 2.600h1v2H5zM8 2.600h1v2H8z',
  dorm: 'M2.200 3.600h1.500v4.600h3V6h4.500c1.500 0 2.600 1 2.600 2.500v4h-1.500v-1.700H3.700v1.700H2.200zM5.200 5a1.200 1.200 0 1 1 0 2.400A1.200 1.200 0 0 1 5.200 5z',
  villa: 'M8 2.200 2.400 5.600v1.200h11.200V5.600zM3.400 7.600h1.700v4H3.400zM7.100 7.600h1.800v4H7.100zM10.900 7.600h1.700v4h-1.700zM2.400 12.200h11.200v1.400H2.400z',
  gang: 'M8 2.400c-3 0-5 2-5 4.600 0 1.700.8 2.900 2 3.600v2.600h6v-2.600c1.200-.7 2-1.900 2-3.600 0-2.600-2-4.600-5-4.600zM6 6.200a1.300 1.300 0 1 1 0 2.600 1.300 1.300 0 0 1 0-2.600zM10 6.200a1.300 1.300 0 1 1 0 2.600 1.300 1.300 0 0 1 0-2.600z',
  market: 'M8 2.600a5.400 5.400 0 1 0 0 10.800A5.400 5.400 0 0 0 8 2.600zM7.400 4.600h1.200v.8c1 .2 1.600.8 1.700 1.700H9c-.1-.4-.4-.6-1-.6s-1 .2-1 .6c0 1.100 3.400.4 3.400 2.500 0 1-.7 1.600-1.800 1.800v.8H7.400v-.8c-1.100-.2-1.700-.8-1.800-1.800h1.300c.1.500.5.700 1.100.7s1-.2 1-.6c0-1.200-3.300-.4-3.300-2.500 0-.9.600-1.600 1.700-1.800z',
  rebels: 'M3.800 2.400h1.400v11.400H3.800zM5.800 3h7.400l-2 2.800 2 2.800H5.800z',
  dugout: 'M2 9.600 8 4.200l6 5.400h-1.800v3.600H9.800V10H6.200v3.200H3.800V9.600z',
  hatch: 'M8 2.800a5.200 5.200 0 1 0 0 10.400A5.200 5.200 0 0 0 8 2.800zM4.800 6h6.400v1.200H4.800zM4.800 8.800h6.400V10H4.800z',
  board: 'M3.200 2.800h9.600v8H3.200zM4.800 4.600v1h6.400v-1zM4.800 6.600v1h6.400v-1zM4.800 8.600v.9h4v-.9zM7.300 10.800h1.400v2.800H7.300z',
};

const cache = new Map<string, HTMLCanvasElement>();
const urls = new Map<string, string>();

/** Значок места: цветной кружок с рисунком, радиус r CSS px; ratio — плотность экрана. Готовый холст — из кэша. */
export function placeBadge(kind: PlaceKind, r: number, ratio: number, color: string = CITY_MAP.kinds[kind].color): HTMLCanvasElement {
  const key = `${kind}|${color}|${r}|${ratio}`;
  let cv = cache.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  const S = Math.ceil((r + 2) * 2 * ratio);
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  ctx.translate(S / 2, S / 2);
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.arc(0, 0, r + 1.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(14, 11, 9, 0.92)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  const k = (r * 1.62) / 16;
  ctx.scale(k, k);
  ctx.translate(-8, -8);
  ctx.fillStyle = '#17110c';
  ctx.fill(new Path2D(GLYPHS[kind]), 'evenodd');
  cache.set(key, cv);
  return cv;
}

/** Тот же значок картинкой — для списка мест. */
export function badgeUrl(kind: PlaceKind, color?: string): string {
  const key = `${kind}|${color ?? ''}`;
  let u = urls.get(key);
  if (!u) urls.set(key, (u = placeBadge(kind, 11, 2, color).toDataURL()));
  return u;
}
