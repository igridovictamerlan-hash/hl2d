import { Noise } from '../audio/dsp';
import { GunEcho, type EchoPlace } from '../audio/GunEcho';
import { SOUNDS } from '../audio/sounds';
import { AUDIO } from '../config/audio';

/** Лист звуков: послушать каждый по отдельности, с эхом места и на расстоянии (npm run dev → /sheets/sounds.html). */

const GROUPS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['Выстрелы', [['usp', 'USP Match'], ['rebel_pistol', 'Самодельный пистолет'], ['revolver', 'Револьвер .357'], ['mp7', 'MP7'], ['m4a4', 'M4A4'], ['ak74', 'АК-74'], ['ar2', 'ИВЛ'], ['spas12', 'SPAS-12'], ['sniper', 'Снайперская'], ['crossbow', 'Арбалет'], ['rpg', 'РПГ']]],
  ['Взрывы', [['blast', 'Граната'], ['flash', 'Светошумовая'], ['fireburst', 'Зажигательная'], ['smokepop', 'Дымовая']]],
  ['Пули', [['crack', 'Мимо уха, сверхзвук'], ['whizz', 'Мимо уха, дозвук'], ['ricochet', 'Рикошет'], ['hit_stone', 'В камень'], ['hit_metal', 'В железо'], ['hit_wood', 'В дерево'], ['hit_dirt', 'В землю'], ['hit_flesh', 'В тело'], ['hit_armor', 'В броню Легиона']]],
  ['Оружие в руках', [['magout', 'Магазин из ствола'], ['magin', 'Магазин на место'], ['slide', 'Затвор пистолета'], ['boltrelease', 'Затвор автомата'], ['pump', 'Цевьё дробовика'], ['boltaction', 'Затвор снайперской'], ['shellin', 'Патрон в дробовик'], ['cylclose', 'Барабан'], ['cellin', 'Энергоячейка'], ['rocketin', 'Ракета'], ['dry', 'Вхолостую'], ['casing', 'Гильза'], ['hull', 'Гильза дробовика']]],
  ['Шаги', [['step_stone', 'Камень'], ['step_wood', 'Доски'], ['step_dirt', 'Земля'], ['step_gravel', 'Галька'], ['step_grass', 'Трава'], ['step_water', 'Вода'], ['step_wet', 'Мокрая подошва'], ['gear', 'Снаряжение'], ['gear_heavy', 'Броня Легиона']]],
  ['Двери и рукопашная', [['door_open', 'Дверь открылась'], ['door_close', 'Дверь закрылась'], ['gate_open', 'Железная открылась'], ['gate_close', 'Железная закрылась'], ['punch', 'Кулак'], ['punch_head', 'Кулак в голову'], ['baton', 'Дубинка'], ['slash', 'Нож'], ['clang', 'Блок'], ['bodyfall', 'Упал'], ['squelch', 'Рация'], ['shutter', 'Фотоаппарат']]],
  ['Бар «Перекат»', [['bar_waltz', 'Пианино: вальс'], ['bar_polka', 'Пианино: полька'], ['bar_chatter', 'Гомон'], ['bar_cheer', 'Зал взревел'], ['bar_clink', 'Кружки'], ['bar_glass', 'Бутылка вдребезги'], ['bar_crash', 'Стул на пол'], ['bar_bang', 'Бита по стойке'], ['bar_pour', 'Наливают'], ['bar_coins', 'Монеты']]],
  ['Фон', [['wind', 'Ветер'], ['city', 'Город'], ['rain', 'Дождь'], ['rain_roof', 'Дождь по крыше'], ['water', 'Вода'], ['sewer', 'Коллектор'], ['fire', 'Огонь'], ['heli', 'Вертолёт'], ['ship', 'Грузовой борт'], ['crickets', 'Сверчки'], ['sparrow', 'Воробей'], ['titmouse', 'Синица'], ['crow', 'Ворона'], ['drip', 'Капля'], ['thunder_near', 'Близкий гром'], ['thunder_far', 'Далёкий гром']]],
];

/** Отзвук для каждого места: до фасадов и склонов, px (в игре — по карте, audio/acoustics.surveyEcho). */
const NONE: EchoPlace = { walls: [0, 0, 0, 0], hills: [0, 0] };
const ECHO: Record<string, EchoPlace> = {
  street: { walls: [900, 420, 0, 0], hills: [1700, 3000] },
  open: { walls: [0, 0, 0, 0], hills: [1500, 2700] },
  tunnel: { walls: [600, 1200, 0, 0], hills: [0, 0] },
};

const RATE: Record<string, number> = { mp7: 91, m4a4: 91, ak74: 100, ar2: 125 };

const root = document.getElementById('sheet')!;
root.innerHTML = `<h1>Звуки Верхнеречья</h1><p>Нажмите — прозвучит. Петли фона выключаются вторым нажатием. Автоматы с зажатым Shift стреляют очередью.</p>
<p><label>Место <select id="room"><option value="street">улица</option><option value="open">простор</option><option value="room">комната</option><option value="tunnel">коллектор</option><option value="">без эха</option></select></label>
<label>До стрелка <input id="dist" type="range" min="0" max="4000" step="50" value="0"> <span id="distText">рядом</span></label></p>`;
const room = document.getElementById('room') as HTMLSelectElement;
const dist = document.getElementById('dist') as HTMLInputElement;
dist.oninput = () => (document.getElementById('distText')!.textContent = +dist.value ? `${Math.round(+dist.value / 16)} м` : 'рядом');

let ctx: AudioContext | null = null;
let echo: GunEcho | null = null;
/** Отзвук, настроенный под выбранное место. */
function echoOf(c: AudioContext): GunEcho {
  if (!echo) {
    echo = new GunEcho(c, c.destination);
    echo.impulse = sound(c, 'ir_smear', 0);
  }
  return echo;
}
room.onchange = () => ctx && echoOf(ctx).tune(ECHO[room.value] ?? NONE, 1);
const cache = new Map<string, AudioBuffer>();
const turns = new Map<string, number>();
const loops = new Map<string, AudioBufferSourceNode>();

function sound(c: AudioContext, name: string, variant: number): AudioBuffer {
  const key = `${name}/${variant}`;
  let b = cache.get(key);
  if (!b) {
    const d = SOUNDS[name];
    const rate = name.startsWith('ir_') ? c.sampleRate : Math.min(48000, d.sr ?? 48000);
    const ch = d.render(rate, new Noise(variant * 97 + name.length * 13 + 5), variant);
    b = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate: rate });
    ch.forEach((x, k) => b!.copyToChannel(x, k));
    cache.set(key, b);
  }
  return b;
}

function play(c: AudioContext, name: string, gain: number, wet: number, cut: number, at = 0, back = 0): AudioBufferSourceNode {
  const d = SOUNDS[name];
  const turn = ((turns.get(name) ?? -1) + 1) % d.variants;
  turns.set(name, turn);
  const src = c.createBufferSource();
  src.buffer = sound(c, name, turn);
  src.loop = !!d.loop;
  const lp = c.createBiquadFilter();
  lp.frequency.value = cut;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(lp).connect(g).connect(c.destination);
  if (room.value && wet > 0) {
    const conv = c.createConvolver();
    conv.buffer = sound(c, `ir_${room.value}`, 0);
    const send = c.createGain();
    send.gain.value = wet * AUDIO.reverb.gain[room.value as 'street'];
    g.connect(conv).connect(send).connect(c.destination);
  }
  if (back > 0) {
    const send = c.createGain();
    send.gain.value = back;
    g.connect(send).connect(echoOf(c).input);
  }
  src.start(c.currentTime + 0.02 + at);
  return src;
}

for (const [title, list] of GROUPS) {
  const h = document.createElement('h2');
  h.textContent = title;
  const row = document.createElement('div');
  row.className = 'row';
  for (const [id, label] of list) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = (e) => {
      const first = !ctx;
      const c = (ctx ??= new AudioContext());
      if (first) echoOf(c).tune(ECHO[room.value] ?? NONE, 1);
      void c.resume();
      const gun = SOUNDS[`gun_${id}`] ? `gun_${id}` : id;
      if (SOUNDS[gun].loop) {
        const on = loops.get(id);
        if (on) on.stop();
        if (on) loops.delete(id);
        else loops.set(id, play(c, id, 0.5, 0, 20000));
        b.classList.toggle('on', !on);
        return;
      }
      const far = SOUNDS[`far_${id}`] ? `far_${id}` : null;
      const d = far ? +dist.value : 0;
      const law = AUDIO.ref / (AUDIO.ref + d);
      const cut = AUDIO.cutoffNear * Math.pow(AUDIO.cutoffFar / AUDIO.cutoffNear, Math.sqrt(d / AUDIO.maxDistance));
      // Первый раз отзвуку нужен миг, чтобы настроиться.
      const wait = first ? 0.25 : 0;
      const shots = e.shiftKey && RATE[id] ? 10 : 1;
      for (let k = 0; k < shots; k++) {
        const at = (k * (RATE[id] ?? 0)) / 1000;
        play(c, gun, 0.7 * law * Math.exp(-d / AUDIO.near), far ? 0.4 * AUDIO.reverb.gun : 0.4, cut, at + wait, far ? 1 : 0);
        if (far) play(c, far, 0.7 * AUDIO.far.gain * law * (AUDIO.far.base + (1 - AUDIO.far.base) * Math.min(1, d / AUDIO.far.reach)), 0.2 * AUDIO.reverb.gun, Math.max(cut, AUDIO.cutoffFar), at + wait, AUDIO.echo.far);
      }
    };
    row.append(b);
  }
  root.append(h, row);
}
