import type { View } from '../core/Camera';
import type { AirliftSystem, Bird, BirdView } from '../systems/Airlift';
import { AIRLIFT, HELI_LOOK as H } from '../config/airlift';

/**
 * Вертолёты десанта (systems/Airlift.ts) на экране: тень на земле (смещена с высотой) и пыль от винта у земли — до людей;
 * борт на площадке — после людей, до света суток и тумана (его не видно, если площадку не видно); в воздухе — поверх
 * тумана, как корабль склада (его видно и слышно издалека). Вид сверху: корпус с кабиной и красной полосой, хвостовая
 * балка с килем и рулевым винтом, лыжи, несущий винт — диск и лопасти. Без save/restore и сборки строк на кадр.
 */
export class HelicopterRenderer {
  /** Тени бортов в воздухе и пыль под винтом (на земле, до людей). */
  drawGround(ctx: CanvasRenderingContext2D, v: View, A: AirliftSystem | null): void {
    if (!A?.enabled || !A.birds.length) return;
    const s = v.scale;
    for (const b of A.birds) {
      const bv = A.view(b);
      if (!bv) continue;
      const gx = (bv.x - v.left) * s;
      const gy = (bv.y - v.top) * s;
      // Пыль: винт у земли (посадка, на площадке, взлёт) — круг пыли, у самой земли гуще.
      if (bv.alt < 0.7) {
        const D = H.dust;
        const R = D.radius * s * (1 + bv.alt * 0.5);
        if (gx > -R && gy > -R && gx < v.width + R && gy < v.height + R) {
          const a = D.alpha * (1 - bv.alt / 0.7) * (bv.landed ? 0.45 : 1);
          const g = ctx.createRadialGradient(gx, gy, R * 0.25, gx, gy, R);
          g.addColorStop(0, `rgba(${D.color}, ${a.toFixed(3)})`);
          g.addColorStop(1, `rgba(${D.color}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(gx, gy, R, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (bv.landed) continue;
      // Тень: смещена вниз-вправо на высоту, бледнее с высотой.
      const lift = bv.alt * AIRLIFT.flight.height * H.shadowOffset;
      const x = (bv.x + lift - v.left) * s;
      const y = (bv.y + lift - v.top) * s;
      const R = (H.length + H.tail) * s;
      if (x < -R || y < -R || x > v.width + R || y > v.height + R) continue;
      const c = Math.cos(bv.heading);
      const n = Math.sin(bv.heading);
      ctx.setTransform(c * s, n * s, -n * s, c * s, x, y);
      ctx.globalAlpha = 1 - bv.alt * 0.45;
      ctx.fillStyle = H.shadow;
      ctx.beginPath();
      ctx.ellipse(H.length * 0.08, 0, H.length * 0.42, H.width * 0.5, 0, 0, Math.PI * 2);
      ctx.rect(-H.length * 0.3 - H.tail, -2, H.tail, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(H.length * 0.06, 0, H.rotor, 0, Math.PI * 2);
      ctx.globalAlpha *= 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  /** Борта на площадках (после людей, до света и тумана). */
  drawLanded(ctx: CanvasRenderingContext2D, v: View, A: AirliftSystem | null, now: number): void {
    if (!A?.enabled || !A.birds.length) return;
    for (const b of A.birds) {
      const bv = A.view(b);
      if (bv && bv.alt <= 0.02) this.bird(ctx, v, b, bv, now);
    }
  }

  /** Борта в воздухе (поверх тумана). */
  drawAir(ctx: CanvasRenderingContext2D, v: View, A: AirliftSystem | null, now: number): void {
    if (!A?.enabled || !A.birds.length) return;
    for (const b of A.birds) {
      const bv = A.view(b);
      if (bv && bv.alt > 0.02) this.bird(ctx, v, b, bv, now);
    }
  }

  /** Вертолёт: корпус, хвост, лыжи, дверь (открыта на площадке), огни, несущий и рулевой винты. */
  private bird(ctx: CanvasRenderingContext2D, v: View, b: Bird, bv: BirdView, now: number): void {
    const k = 1 + bv.alt * 0.25;
    const s = v.scale * k;
    const x = (bv.x - v.left) * v.scale;
    const y = (bv.y - v.top) * v.scale;
    const R = (H.length + H.tail) * s;
    if (x < -R || y < -R || x > v.width + R || y > v.height + R) return;
    const c = Math.cos(bv.heading);
    const n = Math.sin(bv.heading);
    ctx.setTransform(c * s, n * s, -n * s, c * s, x, y);
    const L = H.length;
    const W = H.width / 2;
    const nose = L * 0.5;
    const back = -L * 0.3;
    // Лыжи (под корпусом) — видны по бокам.
    ctx.strokeStyle = H.skid;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const side of [-1, 1]) {
      ctx.moveTo(back + 6, side * (W + 3));
      ctx.lineTo(nose - 12, side * (W + 3));
      ctx.moveTo(back + 12, side * (W - 1));
      ctx.lineTo(back + 12, side * (W + 3));
      ctx.moveTo(nose - 20, side * (W - 1));
      ctx.lineTo(nose - 20, side * (W + 3));
    }
    ctx.stroke();
    // Хвостовая балка, киль и стабилизатор.
    const tail = back - H.tail;
    ctx.fillStyle = H.hull;
    ctx.strokeStyle = H.outline;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(back + 2, -3.2);
    ctx.lineTo(tail, -1.8);
    ctx.lineTo(tail, 1.8);
    ctx.lineTo(back + 2, 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.rect(tail + 6, -8, 4, 16);
    ctx.fill();
    ctx.stroke();
    // Корпус: округлая кабина и десантный отсек.
    ctx.fillStyle = H.hull;
    ctx.beginPath();
    ctx.moveTo(back, -W * 0.8);
    ctx.lineTo(nose - 14, -W);
    ctx.quadraticCurveTo(nose + 2, -W, nose, 0);
    ctx.quadraticCurveTo(nose + 2, W, nose - 14, W);
    ctx.lineTo(back, W * 0.8);
    ctx.quadraticCurveTo(back - 6, 0, back, -W * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Спина светлее, полоса Протектората поперёк.
    ctx.fillStyle = H.hullLight;
    ctx.fillRect(back + 4, -W * 0.35, nose - back - 22, W * 0.7);
    ctx.fillStyle = H.stripe;
    ctx.fillRect(back + 10, -W * 0.82, 5, W * 1.64);
    // Кабина пилотов — остеклённый нос.
    ctx.fillStyle = H.glass;
    ctx.beginPath();
    ctx.moveTo(nose - 16, -W * 0.72);
    ctx.quadraticCurveTo(nose - 1, -W * 0.7, nose - 1, 0);
    ctx.quadraticCurveTo(nose - 1, W * 0.7, nose - 16, W * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = H.glassDark;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(nose - 12, -W * 0.7);
    ctx.lineTo(nose - 12, W * 0.7);
    ctx.moveTo(nose - 16, 0);
    ctx.lineTo(nose - 1, 0);
    ctx.stroke();
    // Дверь отсека — на стороне выхода; на площадке открыта (тёмный проём).
    if (bv.landed) {
      const dx = b.door.x - b.pad.x;
      const dy = b.door.y - b.pad.y;
      const side = -Math.sin(bv.heading) * dx + Math.cos(bv.heading) * dy >= 0 ? 1 : -1;
      ctx.fillStyle = H.belly;
      ctx.fillRect(back + 18, side > 0 ? W * 0.45 : -W, 16, W * 0.55);
    }
    // Огни: проблесковый красный на спине, синие на законцовках.
    const blink = Math.floor(now * 1.6) % 2 === 0;
    if (blink) {
      ctx.fillStyle = H.beacon;
      ctx.beginPath();
      ctx.arc(back + 3, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = H.light;
    ctx.beginPath();
    ctx.arc(tail + 2, 0, 1.6, 0, Math.PI * 2);
    ctx.fill();
    // Рулевой винт — сбоку киля, размытый круг.
    ctx.fillStyle = H.disc;
    ctx.beginPath();
    ctx.arc(tail + 8, -10, 6, 0, Math.PI * 2);
    ctx.fill();
    // Несущий винт: диск и лопасти; быстрее — лопасти бледнее (размыты).
    const hub = L * 0.06;
    const spinRate = bv.spin >= 1 ? H.spin : H.idle;
    const a0 = now * spinRate;
    ctx.fillStyle = H.disc;
    ctx.beginPath();
    ctx.arc(hub, 0, H.rotor, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = H.blade;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = bv.spin >= 1 ? 0.35 : 0.7;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = a0 + (i * Math.PI) / 2;
      ctx.moveTo(hub, 0);
      ctx.lineTo(hub + Math.cos(a) * H.rotor, Math.sin(a) * H.rotor);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = H.outline;
    ctx.beginPath();
    ctx.arc(hub, 0, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Ближайший к точке борт в воздухе или на площадке (для гула винтов), null — нет. */
  static nearest(A: AirliftSystem | null, x: number, y: number): { x: number; y: number } | null {
    if (!A?.enabled) return null;
    let best: { x: number; y: number } | null = null;
    let bd = Infinity;
    for (const b of A.birds) {
      const bv = A.view(b);
      if (!bv) continue;
      const d = Math.hypot(bv.x - x, bv.y - y);
      if (d < bd) {
        bd = d;
        best = { x: bv.x, y: bv.y };
      }
    }
    return best;
  }
}
