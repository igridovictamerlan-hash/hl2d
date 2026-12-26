import { hash2 } from '../../core/rng';
import type { Obj } from './furniture';
import { P, pick, shade } from './paint';

/** Мебель казённых зданий: казармы, посты, столовая, класс и тир, больница, склад, ГЭС. false — такой вещи здесь нет. */
export function drawPublic(o: Obj): boolean {
  const { g, i, a, d } = o;
  const { v, rot } = i;
  switch (i.kind) {
    case 'cot': {
      // Железная койка: дужки, матрас, заправленное одеяло конвертом.
      const c = pick(P.blanket, v, 3);
      if (rot === 0) o.block(0, 0, a, 1.6, 0, 8, P.metal, P.metalD);
      o.block(0.6, 0.8, a - 1.2, d - 1.6, 2.4, 3.4, P.metalD, shade(P.metalD, -0.2));
      o.block(1, 1.6, a - 2, d - 3, 3.4, 5, P.sheet, shade(P.sheet, -0.2), 0.8);
      o.block(2, 2.8, a - 4, 5.4, 5, 6, P.pillow, P.whiteS, 1.4);
      o.block(0.9, 10, a - 1.8, d - 11.6, 3.2, 5.8, c, shade(c, -0.26), 0.8);
      o.on(1.2, 10.4, a - 2.4, 2.6, P.sheet); o.on(a / 2 - 0.2, 14, 0.4, d - 17, P.shadow);
      if (rot !== 0) o.block(0, 0, a, 1.6, 0, 7, P.metal, P.metalD);
      o.block(0, d - 1.4, a, 1.4, 0, 6, P.metal, P.metalD);
      return true;
    }
    case 'locker': {
      const f = o.tall(shade(P.metal, 0.16), P.metal);
      if (!f) { o.on(a / 2 - 0.2, 0.6, 0.5, d - 1.2, P.metalD); return true; }
      g.fillStyle = P.metalD;
      const n = Math.max(1, Math.round(f[2] / 8));
      for (let k = 0; k < n; k++) {
        const u = f[0] + (k * f[2]) / n;
        const w = f[2] / n;
        if (k) g.fillRect(u - 0.2, f[1], 0.5, f[3]);
        for (let q = 0; q < 3; q++) g.fillRect(u + w * 0.25, f[1] + 1.6 + q * 1.1, w * 0.5, 0.45);
        g.fillRect(u + w - 1.9, f[1] + f[3] * 0.5, 0.8, 1.9);
      }
      return true;
    }
    case 'mess': {
      // Стол столовой: миски, ложки, хлеб и солонки вдоль обоих краёв (скамьи — отдельно, publicItems.ts).
      const wood = pick(P.wood, v);
      for (const u of [2, a - 4]) o.block(u, 2, 2, d - 4, 0, 6, P.woodD);
      o.block(0, 0, a, d, 6, 7.4, wood, shade(wood, -0.28), 0.8);
      o.on(0.6, d / 2 - 0.2, a - 1.2, 0.4, shade(wood, -0.3));
      for (let u = 8, k = 0; u < a - 4; u += 16, k++) {
        const w = hash2(k, v, 9);
        for (const t of [3.2, d - 3.2]) if (w >>> (t > 8 ? 1 : 0) & 1) { o.disc(u, t, 1.7, P.white); o.disc(u, t, 1.05, (w & 12) === 0 ? P.red : shade(P.lamp, -0.1), false); }
        if (w & 2) { o.disc(u + 6, d / 2, 1.1, P.steel); o.on(u + 9, d / 2 - 1, 2.6, 2, P.goods, 0.4); }
      }
      return true;
    }
    case 'messbar': {
      // Раздача: мармит с котлами, стопки тарелок, хлеб, полозья для подносов со стороны очереди.
      o.block(0, 0, a, d - 3, 0, 9, P.steel, shade(P.kitchen, -0.05));
      o.on(1, d - 6.6, a - 2, 0.6, P.metalD);
      for (let u = 14, k = 0; u < a - 12; u += 24, k++) {
        const w = k % 3;
        if (w < 2) { o.disc(u, 5.6, 4.6, P.metal); o.disc(u, 5.6, 3.6, w ? '#b5673a' : '#c7a24e', false); o.on(u + 2, 2.6, 5, 0.8, P.metalD); }
        else { o.on(u - 5, 2.2, 10, 7, P.wood[0], 0.6, true); for (let q = 0; q < 3; q++) o.on(u - 4 + q * 3, 3.2, 2.4, 5, P.goods, 1, true); }
        o.disc(u + 12, 4.4, 2, P.white); o.disc(u + 12, 3.6, 2, P.white);
      }
      for (const t of [d - 2.6, d - 1.2]) o.block(0, t, a, 0.7, 6.4, 7, P.steel, P.metalD);
      return true;
    }
    case 'post': {
      // Стойка дежурного: столешница, монитор и бумаги у него, стекло — к посетителям.
      const wood = pick(P.wood, v);
      o.block(0, 0, a, d, 0, 9, wood, shade(wood, -0.2));
      o.on(0.8, 0.8, a - 1.6, d - 4.4, shade(wood, 0.14));
      for (let u = Math.min(9, a / 2); u < a - 4; u += 30) {
        o.on(u - 4.4, 2, 5.4, 4, P.dark, 0.5, true); o.on(u - 3.8, 2.6, 4.2, 2.6, P.sky);
        o.on(u + 3, 2, 4, 5.6, P.paper, 0, true); o.on(u + 3.7, 3.2, 2.6, 0.4, P.dark); o.on(u + 3.7, 4.4, 2, 0.4, P.dark);
      }
      o.block(0.4, d - 2.4, a - 0.8, 1, 9, 13, P.glass, P.glass);
      return true;
    }
    case 'schoolrow': {
      // Ряд парт: крышка со стыками, тетрадь, перо и чернильница на каждом месте; t = 0 — к доске.
      const wood = pick(P.wood, 1);
      for (let u = 1; u < a; u += 15.6) o.block(u, 2, 1.4, d - 4, 0, 5.6, P.woodD);
      o.block(0, 0, a, d, 5.6, 7.2, shade(wood, 0.12), shade(wood, -0.24), 0.6);
      const n = Math.max(1, Math.round(a / 16));
      for (let k = 0; k < n; k++) {
        const u = (a * k) / n;
        const w = hash2(k, v, 3);
        if (k) o.on(u - 0.2, 0, 0.5, d, shade(wood, -0.4));
        o.on(u + a / n / 2 - 3, d - 7.4, 6, 4.6, P.paper, 0, true); o.on(u + a / n / 2 - 0.2, d - 7.4, 0.4, 4.6, P.shadow);
        if (w & 1) o.on(u + a / n / 2 + 4, d - 7, 0.6, 4.4, P.red);
        o.disc(u + a / n / 2 + 3.6, 2.2, 1, P.dark);
      }
      return true;
    }
    case 'lectern': {
      // Кафедра: наклонная крышка с раскрытым журналом, указка.
      const wood = pick(P.wood, 1);
      o.block(0.8, 0.8, a - 1.6, d - 1.6, 0, 9, shade(wood, -0.1), shade(wood, -0.34));
      o.block(0, 0, a, d, 9, 10.6, wood, shade(wood, -0.3), 0.6);
      o.on(a / 2 - 4.4, 1.6, 4.2, 5, P.paper, 0, true); o.on(a / 2 + 0.2, 1.6, 4.2, 5, P.paper, 0, true);
      for (let k = 0; k < 3; k++) { o.on(a / 2 - 3.8, 2.6 + k * 1.2, 3, 0.35, P.metalD); o.on(a / 2 + 0.8, 2.6 + k * 1.2, 3, 0.35, P.metalD); }
      return true;
    }
    case 'railing': {
      // Ограждение вахты: трубы на стойках.
      for (let u = 0.6; u < a; u += 15.4) o.block(u, d / 2 - 0.9, 1.8, 1.8, 0, 9, P.steel, P.metalD);
      o.block(0, d / 2 - 0.5, a, 1, 4.4, 5.2, P.metal, P.metalD);
      o.block(0, d / 2 - 0.9, a, 1.8, 8.4, 9.8, P.steel, P.metalD, 0.8);
      return true;
    }
    case 'turnstile': {
      // Турникет: тумба с огоньком и три планки.
      const [cx, cy] = [a / 2, d / 2];
      for (let k = 0; k < 3; k++) {
        const t = (k * Math.PI * 2) / 3 + 0.5;
        g.strokeStyle = P.metalD; g.lineWidth = 2; g.lineCap = 'round';
        const [x0, y0] = o.pt(cx, cy, 6);
        const [x1, y1] = o.pt(cx + Math.cos(t) * a * 0.48, cy + Math.sin(t) * d * 0.48, 6);
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        g.strokeStyle = P.steel; g.lineWidth = 0.9; g.stroke();
      }
      o.block(cx - 2, cy - 2, 4, 4, 0, 8, P.metal, P.metalD, 1);
      o.disc(cx, cy, 0.9, P.goods);
      return true;
    }
    case 'rangebar': {
      // Огневой рубеж: обшитая доской стойка с мешками под стволы.
      const wood = pick(P.wood, 0);
      o.block(0, 0, a, d, 0, 7, wood, shade(wood, -0.24));
      for (let u = 8; u < a; u += 8) o.on(u, 0, 0.35, d, shade(wood, -0.34));
      for (let u = 12; u < a - 6; u += 32) o.block(u - 5.5, 2.4, 11, d - 5, 7, 9.4, '#a89a72', '#857a58', 1.8);
      return true;
    }
    case 'workbench': {
      // Верстак оружейника: доска, тиски, напильники и шомпола; ствол в работе рисует ArsenalRenderer.
      const wood = P.wood[2];
      o.block(0.8, 0.6, a - 1.6, d - 1.2, 0, 5, P.metalD);
      o.block(0, 0, a, d, 5, 8, wood, shade(wood, -0.28));
      o.on(0, d - 1.2, a, 1.2, shade(wood, -0.16));
      o.block(3, 3, 5, 6, 8, 11, P.metal, P.metalD, 0.6); o.on(4.6, 1.4, 1.6, 9.4, P.metalD);
      for (let k = 0; k < 4; k++) { o.on(a - 13 + k * 2.6, 2, 0.8, 6.4, P.steel); o.on(a - 13.2 + k * 2.6, 8, 1.2, 2.4, [P.red, P.brass, P.woodD, P.red][k]); }
      return true;
    }
    case 'medcab': {
      // Белый шкаф с красным крестом и стеклом.
      const f = o.tall('#fbfcfb', '#eef2f0');
      if (!f) { o.on(a / 2 - 2.6, d / 2 - 0.8, 5.2, 1.6, '#c94b45'); o.on(a / 2 - 0.8, d / 2 - 2.6, 1.6, 5.2, '#c94b45'); return true; }
      g.fillStyle = P.glass; g.fillRect(f[0] + 1.4, f[1] + 1, f[2] - 2.8, f[3] * 0.46);
      for (let k = 0; k < 4; k++) { g.fillStyle = ['#c94b45', '#5f8fb0', '#e0c27a', '#7cc2a6'][(k + v) & 3]; g.fillRect(f[0] + 2.4 + k * 2.6, f[1] + 2 + (k & 1), 1.5, f[3] * 0.46 - 2 - (k & 1)); }
      const [cx, cy] = [f[0] + f[2] / 2, f[1] + f[3] * 0.74];
      g.fillStyle = '#c94b45'; g.fillRect(cx - 2.6, cy - 0.9, 5.2, 1.8); g.fillRect(cx - 0.9, cy - 2.6, 1.8, 5.2);
      g.beginPath(); g.rect(f[0] + 1.4, f[1] + 1, f[2] - 2.8, f[3] * 0.46); o.line(0.7);
      return true;
    }
    case 'stretcher': {
      // Каталка: рама на колёсах, зелёная клеёнка, подушка и свёрнутое одеяло.
      for (const [u, t] of [[0.6, 2], [a - 2.2, 2], [0.6, d - 4], [a - 2.2, d - 4]]) o.block(u, t, 1.6, 2, 0, 5, P.dark);
      o.block(0, 0, a, d, 5, 6.2, P.steel, P.metalD, 1.2);
      o.block(1, 1.2, a - 2, d - 2.4, 6.2, 7.6, '#8fb79f', '#6d957d', 1);
      o.block(2, 2, a - 4, 5, 7.6, 8.6, '#f4f7f4', P.whiteS, 1.2);
      o.block(1.6, d - 7.4, a - 3.2, 4.4, 7.6, 9.4, '#dfe7e2', '#b9c6bf', 1.4);
      return true;
    }
    case 'turbine': {
      // Генератор: станина, кожух с рёбрами и болтами, колпак вала, контрольная лампа.
      const [x, y, w, h] = [i.x, i.y, i.w, i.h];
      const [cx, cy, R] = [x + w / 2, y + h / 2, Math.min(w, h) / 2 - 0.6];
      o.block(0.6, 0.6, a - 1.2, d - 1.2, 0, 2, P.metalD, shade(P.metalD, -0.3), 1);
      const ring = (r: number, z: number, c: string) => { g.beginPath(); g.arc(cx, cy - z, r, 0, 7); g.fillStyle = c; g.fill(); o.line(0.9); };
      ring(R, 2, shade(P.metal, -0.4)); g.fillStyle = shade(P.metal, -0.28); g.fillRect(cx - R, cy - 9, R * 2, 7);
      g.lineWidth = P.lw; g.strokeStyle = P.line; g.beginPath(); g.moveTo(cx - R, cy - 2); g.lineTo(cx - R, cy - 9); g.moveTo(cx + R, cy - 2); g.lineTo(cx + R, cy - 9); g.stroke();
      ring(R, 9, P.metal); ring(R * 0.82, 9.4, shade(P.metal, 0.14));
      g.strokeStyle = shade(P.metal, -0.3); g.lineWidth = 0.7;
      for (let k = 0; k < 12; k++) { const t = (k * Math.PI) / 6; g.beginPath(); g.moveTo(cx + Math.cos(t) * R * 0.42, cy - 9.4 + Math.sin(t) * R * 0.42); g.lineTo(cx + Math.cos(t) * R * 0.76, cy - 9.4 + Math.sin(t) * R * 0.76); g.stroke(); }
      g.fillStyle = P.metalD; for (let k = 0; k < 16; k++) { const t = (k * Math.PI) / 8 + 0.2; g.beginPath(); g.arc(cx + Math.cos(t) * R * 0.91, cy - 9 + Math.sin(t) * R * 0.91, 0.55, 0, 7); g.fill(); }
      ring(R * 0.36, 11, P.metalD); ring(R * 0.24, 13, P.brass);
      g.fillStyle = '#e4543f'; g.beginPath(); g.arc(cx + R * 0.55, cy - 9.4 - R * 0.42, 1.1, 0, 7); g.fill(); o.line(0.7);
      return true;
    }
  }
  return false;
}
