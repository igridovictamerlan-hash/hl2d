import type { WarSystem } from '../systems/WarSystem';
import { WAR } from '../config/war';

/** Табло боёв на КПП: за какой двор бой и сколько в нём людей с каждой стороны; какие дворы у повстанцев. Без часов и счёта. */
export class CaptureBar {
  private readonly el: HTMLElement;
  private last = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'capture-bar panel';
    this.el.hidden = true;
    parent.appendChild(this.el);
  }

  update(war: WarSystem): void {
    const rows: string[] = [];
    for (const f of war.fronts) {
      const name = f.name.replace('Пограничный ', '');
      const c = f.capture;
      if (c) {
        rows.push(
          `<div class="cap-row"><b>БОЙ ЗА ДВОР ${f.points[c.point]?.name ?? ''} · ${name}</b> · <span class="cap-rebel">повстанцев ${c.inside}</span> : <span class="cap-cp">${c.guards} ВС</span></div>`,
        );
      } else if (f.held > 0) {
        const pts = f.points.map((p, k) => `<span class="${k < f.held ? 'cap-rebel' : 'cap-cp'}">${p.name}</span>`).join(' – ');
        rows.push(`<div class="cap-row"><b>${name}</b> ${pts} · ${f.owner === 'rebels' ? '<span class="cap-rebel">КПП прорван</span>' : f.held >= f.points.length ? 'дворы у повстанцев, рвутся к выходам' : 'двор у повстанцев'}</div>`);
      }
    }
    const n = war.nexus;
    if (n.fallen) {
      const admin = war.adminAlive();
      rows.push(`<div class="cap-row"><b class="cap-rebel">УПРАВА ЗАХВАЧЕН</b> · ${admin ? 'Комендант жив' : '<span class="cap-rebel">Комендант мёртв</span>'} · повстанцев ${n.rebels} · защитников ${n.defenders}</div>`);
    } else if (n.progress > 0 || n.rebels > 0) {
      rows.push(`<div class="cap-row"><b>ШТУРМ УПРАВАА</b> · захват ${Math.floor((100 * n.progress) / WAR.nexus.captureTime)}% · <span class="cap-rebel">повстанцев ${n.rebels}</span> : <span class="cap-cp">${n.defenders} защитников</span></div>`);
    }
    if (war.cityPush) {
      const text = WAR.cityPushOn === 'all' ? 'Повстанцы пробились через КПП — они в городе' : 'КПП прорван — повстанцы рвутся в город · заслон у проходной';
      rows.push(`<div class="cap-row"><span class="cap-rebel">${text}</span></div>`);
    }
    const html = rows.join('');
    if (html === this.last) return;
    this.last = html;
    this.el.innerHTML = html;
    this.el.hidden = rows.length === 0;
  }

  reset(): void {
    this.last = '';
    this.el.hidden = true;
  }
}
