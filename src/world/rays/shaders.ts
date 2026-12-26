/** Описание системы — docs/rendering.md («Трассировка лучей»). Все карты — сверху вниз, как холст; координаты — px мира. */
import { RAYS } from '../../config/rays';
import { INTERIOR } from '../../config/interiorLook';
import { SURF } from './surface';

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const rgb = (c: readonly number[]): string => `vec3(${c.map((v) => f(+(v / 255).toFixed(4))).join(',')})`;

/** Поворот плоскости на угол, рад. */
const turn = (a: number): string => `mat2(${[Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a)].map((v) => f(+v.toFixed(5))).join(',')})`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** Виды поверхностей и карта города. */
const CITY = (tile: number): string => `
const float TS = ${f(tile)};
const float FLOOR_ = ${f(SURF.FLOOR)}, GROUND = ${f(SURF.GROUND)}, WATER = ${f(SURF.WATER)}, ROOF = ${f(SURF.ROOF)}, WALL = ${f(SURF.WALL)}, LOW = ${f(SURF.LOW)}, FACADE = ${f(SURF.FACADE)}, PAWN = ${f(SURF.PAWN)}, PROP = ${f(SURF.PROP)}, ROOM = ${f(SURF.ROOM)}, THIN = ${f(SURF.THIN)};
uniform sampler2D uTiles;
uniform ivec2 uMap;
bool is(float a, float b) { return abs(a - b) < 0.5; }
vec4 tileAt(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= uMap.x || c.y >= uMap.y) return vec4(0.0);
  return floor(texelFetch(uTiles, c, 0) * 255.0 + 0.5);
}
// Стена дома-макета нарисована тоньше клетки: край клетки у комнаты — её пол, а под северной стеной — лицо стены. Точка
// сдвигается на клетку комнаты: там её и свет, иначе лампа соседей просвечивала бы сквозь стену светлой каймой.
ivec2 roomSide(vec2 w) {
  ivec2 c = ivec2(floor(w / TS));
  if (!is(tileAt(c).a, THIN)) return ivec2(0);
  vec2 u = w - vec2(c) * TS;
  ivec2 d = ivec2(u.x < ${f(INTERIOR.inset.side)} ? -1 : u.x > TS - ${f(INTERIOR.inset.side)} ? 1 : 0, u.y < ${f(INTERIOR.inset.south)} ? -1 : u.y > TS - ${f(INTERIOR.face)} ? 1 : 0);
  if (d.x != 0 && is(tileAt(c + ivec2(d.x, 0)).a, ROOM)) return ivec2(d.x, 0);
  if (d.y != 0 && is(tileAt(c + ivec2(0, d.y)).a, ROOM)) return ivec2(0, d.y);
  if (d.x != 0 && d.y != 0 && is(tileAt(c + d).a, ROOM)) return d;
  return ivec2(0);
}
vec2 sideStep(vec2 w, ivec2 d) {
  vec2 c = floor(w / TS);
  return vec2(d.x == 0 ? w.x : d.x < 0 ? c.x * TS - 0.5 : (c.x + 1.0) * TS + 0.5, d.y == 0 ? w.y : d.y < 0 ? c.y * TS - 0.5 : (c.y + 1.0) * TS + 0.5);
}
// Сдвиг хранится в дробной части вида (is её не замечает): проход света не ищет его заново для каждой лампы.
float packSide(ivec2 d) { return float(d.x * 3 + d.y) * 0.04; }
ivec2 sideOf(float kind) {
  int k = int(floor((kind - floor(kind + 0.5)) / 0.04 + 0.5)) + 4;
  return ivec2(k / 3 - 1, k % 3 - 1);
}
// Поверхность в точке картинки w: x — высота над землёй, y — вид. Дом под крышей: снизу фасад, выше — крыша.
vec2 surfaceOf(vec2 w) {
  ivec2 c = ivec2(floor(w / TS));
  vec4 t = tileAt(c);
  if (!is(t.a, ROOF)) return vec2(0.0, is(t.a, THIN) ? WALL : t.a);
  float up = (float(c.y) + t.g + 1.0) * TS - w.y;
  if (t.b > 0.5 && up <= t.b) return vec2(up, FACADE);
  return vec2(t.r, ROOF);
}
// Точка пространства под точкой картинки: стена и человек стоят на земле южнее, чем нарисованы.
vec3 pointOf(vec2 w, vec2 s) {
  if (is(s.y, ROOF)) return vec3(w, s.x);
  return vec3(w.x, w.y + s.x + (is(s.y, FACADE) ? 0.7 : 0.0), s.x);
}
vec3 normalOf(float kind) {
  if (is(kind, FACADE)) return vec3(0.0, 1.0, 0.0);
  return vec3(0.0, 0.0, 1.0);
}
// Луч из a в b по сетке тайлов: 1 — дошёл. Из-под преграды (стена в разрезе, ларёк) — сперва выйти наружу.
float trace(vec3 a, vec3 b) {
  vec2 p = a.xy / TS, q = b.xy / TS, r = q - p;
  vec2 st = sign(r), inv = 1.0 / max(abs(r), vec2(1e-6));
  ivec2 c = ivec2(floor(p)), e = ivec2(floor(q)), si = ivec2(st);
  vec2 tm = (st * (vec2(c) - p) + max(st, 0.0)) * inv;
  bool inside = tileAt(c).r > a.z + 0.5;
  for (int i = 0; i < 48; i++) {
    if (c == e) break;
    float t;
    if (tm.x < tm.y) { t = tm.x; tm.x += inv.x; c.x += si.x; }
    else { t = tm.y; tm.y += inv.y; c.y += si.y; }
    if (t >= 1.0 || c == e) break;
    if (tileAt(c).r > mix(a.z, b.z, t)) { if (!inside) return 0.0; }
    else inside = false;
  }
  return 1.0;
}
// Ровный по экрану жребий, привязанный к миру: шум не ползёт за камерой.
float dither(vec2 cell) { return fract(52.9829189 * fract(dot(mod(cell, 1024.0), vec2(0.06711056, 0.00583715)))); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;

/** Зерно плёнки: сдвиг шума и сила (0 — нет). */
const GRAIN = `
uniform vec3 uGrain;
vec3 grain(vec3 c, vec2 px) { float n = hash(floor(px) + uGrain.xy) - 0.5; return mix(c, vec3(step(0.0, n)), abs(n) * 2.0 * uGrain.z); }
`;

const R = RAYS.rain;
/**
 * Дождь: струя — в клетке наклонного столбца, столбцы сдвинуты вразнобой; брызги — по пикселям мира: коронка, потом капли в
 * стороны. Номер ряда — по модулю 64: столько клеток слой пролетает, прежде чем его сдвиг начнётся сначала.
 */
const RAIN = `
uniform vec4 uRain;        // сила, фаза брызг, мокрота, время для воды
uniform vec3 uFall;        // сколько пролетел каждый слой, px мира
float streak(vec2 w, float fall, vec2 cell, float wind, float len, float thin, float fill, float seed) {
  vec2 q = vec2(w.x - w.y * wind, w.y - fall);
  float col = floor(q.x / cell.x);
  q.y += hash(vec2(col, seed)) * cell.y * 7.0;
  float row = floor(q.y / cell.y);
  vec2 id = vec2(col, mod(row, 64.0)) + seed;
  if (hash(id) > fill) return 0.0;
  float x = q.x - (col + 0.15 + 0.7 * hash(id.yx + 3.1)) * cell.x;
  float y = (q.y - row * cell.y) / len;
  return (1.0 - smoothstep(thin, thin + 0.7 / uView.z, abs(x))) * step(y, 1.0) * y;
}
float streaks(vec2 w) {
  float a = 0.0;
${R.layers.map((l, i) => `  a = max(a, streak(w, uFall[${i}], vec2(${f(l.cell[0])}, ${f(l.cell[1])}), ${f(l.wind)}, ${f(l.len)}, ${f(l.half)}, uRain.x * ${f(l.fill)}, ${f(i * 17 + 1)}) * ${f(l.alpha)});`).join('\n')}
  return a;
}
float splash(vec2 w) {
  vec2 p = floor(w), g = floor(p / ${f(R.splash.cell)});
  float k = uRain.y + hash(g + 3.7), n = floor(k), a = k - n;
  if (hash(g + n * 1.37) > uRain.x * ${f(R.splash.fill)}) return 0.0;
  vec2 d = p - floor(g * ${f(R.splash.cell)} + 4.0 + ${f(R.splash.cell - 8)} * vec2(hash(g + n * 0.71), hash(g.yx + n * 0.43)));
  float on = a < 0.45 ? (abs(d.x) + abs(d.y) < 0.5 || (abs(abs(d.x) - 2.0) < 0.5 && abs(d.y + 1.0) < 0.5) ? 1.0 : 0.0) : abs(abs(d.x) - floor(2.0 + 2.0 * a)) < 0.5 && abs(d.y) < 0.5 ? 1.0 : 0.0;
  return on * (1.0 - a) * ${f(R.splash.alpha)};
}
`;

const W = RAYS.water;
/**
 * Вода: рябь — два бегущих навстречу слоя шума, вытянутых по ветру, гребни блестят; под ней — крупная зыбь; у берега плещет пена. Время — по модулю
 * 1000 с: все скорости кратны, шва не видно.
 */
const SEA = `
vec3 sea(vec2 w, vec3 base, float sunny, float t, ivec2 cell) {
  vec2 c = floor(w) + 0.5;
  float a = textureLod(uClouds, ${turn(W.tilt[0])} * c / vec2(${f(W.size[0])}, ${f(W.size[1])}) + vec2(t * 0.021, t * 0.009), 0.0).g;
  float b = textureLod(uClouds, ${turn(W.tilt[1])} * c / vec2(${f(W.size[0] * 1.37)}, ${f(W.size[1] * 1.31)}) + vec2(0.37 - t * 0.017, 0.11 + t * 0.013), 0.0).g;
  float n = a + b - 1.0;
  // Крупная зыбь; где она выше — там и бликов больше.
  float s = textureLod(uClouds, c / vec2(${f(W.wide[0])}, ${f(W.wide[1])}) + vec2(t * 0.011, 0.2 + t * 0.006), 0.0).g - 0.5;
  float crest = smoothstep(${f(W.crest)}, ${f(W.crest + 0.05)}, n + s * 0.35);
  vec3 o = base * (1.0 + s * ${f(W.swell)} + n * 0.22) + crest * ${rgb(W.glint)} * (${f(W.shade)} + sunny);
  // Прибой: до ближнего берега — по восьми сторонам.
  float d = 99.0;
  for (int i = 0; i < 8; i++) {
    float g = float(i) * 0.785398;
    vec2 dir = vec2(cos(g), sin(g));
    for (float r = 1.0; r < 7.0; r += 1.5) if (r < d && !is(texelFetch(uSurf, cell + ivec2(round(dir * r)), 0).y, WATER)) d = r;
  }
  float reach = ${f(W.surf[0])} + ${f(W.surf[1])} * sin(t * 1.09956 + n * 16.0 + (w.x + w.y) * 0.05);
  float foam = (1.0 - smoothstep(0.4, 1.9, abs(d - reach))) * ${f(W.foam)} * smoothstep(0.4, 0.55, b);
  return mix(o, vec3(0.84, 0.9, 0.88), foam);
}
`;

/** Один треугольник на весь экран. */
export const FULL_VS = `${HEAD}
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

/** Барж в городе, не больше. */
export const DECKS = 4;

/** Поверхности кадра: высота, вид, номер стоящего (−1), солнце (1 — светло). */
export const SURFACE_FS = (tile: number): string => `${HEAD}${CITY(tile)}
uniform vec2 uOrigin, uOut;
uniform vec3 uSun; // сдвиг тени на этаж (x, y) и сила
uniform vec4 uView;
uniform sampler2D uScene;
uniform vec4 uDeck[${DECKS}]; // палубы барж: x0, y0, x1, y1
layout(location = 0) out vec4 oSurf;
bool seaTile(vec2 w) { return is(tileAt(ivec2(floor(w / TS))).a, WATER); }
// Берег рваный (softGround): есть ли тут вода — по самой картинке; кран и баржа над водой — не вода.
float shore(vec2 w, float kind) {
  if (!is(kind, WATER) && !(is(kind, GROUND) && (seaTile(w + vec2(8.0, 0.0)) || seaTile(w - vec2(8.0, 0.0)) || seaTile(w + vec2(0.0, 8.0)) || seaTile(w - vec2(0.0, 8.0))))) return kind;
  vec2 uv = (w - uView.xy) * uView.z / uOut;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return kind;
  for (int i = 0; i < ${DECKS}; i++) if (all(greaterThan(w, uDeck[i].xy)) && all(lessThan(w, uDeck[i].zw))) return LOW;
  vec3 c = textureLod(uScene, uv, 0.0).rgb;
  return min(c.g, c.b) - c.r > ${f(W.key)} ? WATER : GROUND;
}
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 w = uOrigin + (cell + 0.5) * ${f(RAYS.texel)};
  ivec2 side = roomSide(w);
  w = sideStep(w, side);
  vec2 s = surfaceOf(w);
  s.y = shore(w, s.y);
  float lit = 1.0;
  if (uSun.z > 0.0 && !is(s.y, WALL) && !is(s.y, ROOF) && !is(s.y, ROOM)) {
    vec3 p = pointOf(w, s);
    float rot = dither(cell + floor(uOrigin / ${f(RAYS.texel)}));
    vec2 across = vec2(-uSun.y, uSun.x);
    lit = 0.0;
    // Лучи к диску солнца: разброс вбок и по высоте — чем дальше стена, тем мягче край тени.
    for (int i = 0; i < ${RAYS.samples.sun}; i++) {
      float k = (float(i) + rot) / ${f(RAYS.samples.sun)} * 2.0 - 1.0;
      float hgt = ${f(RAYS.storey)} * (1.0 + ${f(RAYS.sun.soft)} * 2.0 * (fract(k * 2.618 + rot) - 0.5));
      vec2 back = -uSun.xy + across * k * ${f(RAYS.sun.soft)};
      lit += trace(p + vec3(0.0, 0.0, 0.5), vec3(p.xy + back * ${f(RAYS.sun.far)}, p.z + hgt * ${f(RAYS.sun.far)}));
    }
    lit /= ${f(RAYS.samples.sun)};
    if (is(s.y, FACADE)) lit = mix(1.0, lit, 0.55);
  }
  oSurf = vec4(s.x, s.y + packSide(side), -1.0, lit);
}`;

/** Люди, столбы, деревья — вертикальные плоскости поверх поверхностей. */
export const BOARD_VS = `${HEAD}
layout(location = 0) in vec3 aPos;  // x, низ, полуширина
layout(location = 1) in vec3 aKind; // высота, вид, номер
uniform vec2 uOrigin, uSize;
out vec2 vAt; flat out vec4 vInfo;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 w = vec2(aPos.x + (q.x * 2.0 - 1.0) * aPos.z, aPos.y - q.y * aKind.x);
  vAt = vec2(q.x * 2.0 - 1.0, w.y); vInfo = vec4(aPos.y, aKind);
  vec2 p = (w - uOrigin) / ${f(RAYS.texel)} / uSize;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
export const BOARD_FS = `${HEAD}
in vec2 vAt; flat in vec4 vInfo;
layout(location = 0) out vec4 oSurf;
void main() {
  float z = vInfo.x - vAt.y;
  float k = z / vInfo.y;
  // Силуэт: человек — к голове уже, дерево (номер −2) — крона сверху, ствол снизу.
  float half_ = vInfo.w < -1.5 ? (k > 0.2 ? sqrt(max(0.0, 1.0 - pow((k - 0.56) / 0.44, 2.0))) : 0.16) : k > 0.93 ? 0.55 : k > 0.5 ? 0.86 : k > 0.18 ? 1.0 : 0.72;
  if (abs(vAt.x) > half_) discard;
  oSurf = vec4(max(z, 0.0), vInfo.z, vInfo.w, 1.0);
}`;

/**
 * Тени людей, столбов и деревьев (RAYS.shade) — в плоскости земли: r — от солнца, g — у ног. Складываются наибольшим (gl.MAX):
 * перекрытия не темнее. Вид: 0 — человек, 1 — столб, 2 — дерево.
 */
export const SHADE_VS = `${HEAD}
layout(location = 0) in vec3 aPos;  // x, низ, полуширина
layout(location = 1) in vec3 aBody; // рост (0 — солнца на нём нет), у ног, вид
uniform vec2 uOrigin, uSize, uSun;  // сдвиг тени на px высоты
out vec2 vAt; out vec2 vOff; flat out vec4 vBody;
void main() {
  vec2 far = uSun * aBody.x;
  float len = length(far);
  vec2 d = len > 0.01 ? far / len : vec2(0.0, 1.0);
  float pad = max(aPos.z, ${f(RAYS.shade.contact[0] * 1.25)}) + 3.0;
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vAt = vec2(mix(-pad, len + pad, q.x), (q.y * 2.0 - 1.0) * pad);
  vOff = d * vAt.x + vec2(-d.y, d.x) * vAt.y;
  vBody = vec4(aPos.z, len, aBody.yz);
  gl_Position = vec4((aPos.xy + vOff - uOrigin) / ${f(RAYS.texel)} / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;
export const SHADE_FS = `${HEAD}
in vec2 vAt; in vec2 vOff; flat in vec4 vBody;
layout(location = 0) out vec4 oShade;
float rod(float a, float b, float r) { return length(vec2(vAt.x - clamp(vAt.x, a, b), vAt.y)) - r; }
void main() {
  float wide = vBody.x, len = vBody.y, sun = 0.0;
  if (len > 1.0) {
    float d;
    if (vBody.w < 0.5) {
      // Человек: ноги уже плеч, голова — кругом.
      float k = clamp(vAt.x / len, 0.0, 1.0);
      d = min(rod(0.0, len * 0.72, wide * mix(0.62, 0.92, smoothstep(0.1, 0.55, k))), rod(len * 0.9, len * 0.9, wide * 0.62));
    } else if (vBody.w < 1.5) d = min(rod(0.0, len, 0.9), rod(len - 1.5, len + 1.0, 2.0));
    else {
      // Дерево: ствол и крона с рваным краем.
      vec2 c = vec2(vAt.x - len * 0.68, vAt.y);
      float deep = max(len * 0.36, wide * 0.72), a = atan(c.y, c.x);
      d = min(rod(0.0, len * 0.5, 1.6), (length(c / vec2(deep, wide)) - 1.0) * min(deep, wide) + sin(a * 5.0 + wide) * 0.9 + sin(a * 11.0) * 0.6);
    }
    float soft = ${f(RAYS.shade.edge)} + ${f(RAYS.shade.spread)} * max(0.0, vAt.x);
    sun = 1.0 - smoothstep(-soft, soft, d);
  }
  vec2 foot = vBody.w > 1.5 ? vec2(${f(RAYS.shade.tree[0])}, ${f(RAYS.shade.tree[1])}) : vec2(${f(RAYS.shade.contact[0])}, ${f(RAYS.shade.contact[1])});
  oShade = vec4(sun, vBody.z * (1.0 - smoothstep(0.25, 1.2, length(vOff / foot))), 0.0, 0.0);
}`;

/** Источник света: прямоугольник его дальности. Строка в uLights: место и дальность; цвет и размер; направление, края луча; люди рядом. */
export const LIGHT_VS = `${HEAD}
uniform highp sampler2D uLights;
uniform vec2 uOrigin, uSize;
flat out vec4 vPos; flat out vec4 vCol; flat out vec4 vDir; flat out int vRow;
void main() {
  vRow = gl_InstanceID;
  vPos = texelFetch(uLights, ivec2(0, vRow), 0);
  vCol = texelFetch(uLights, ivec2(1, vRow), 0);
  vDir = texelFetch(uLights, ivec2(2, vRow), 0);
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  // Стены выше земли: к северу (вверх) свет достаёт дальше на высоту стены.
  vec2 w = vPos.xy + vec2((q.x * 2.0 - 1.0) * vPos.w, mix(-vPos.w * 1.6, vPos.w, q.y));
  gl_Position = vec4((w - uOrigin) / ${f(RAYS.texel)} / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;
export const LIGHT_FS = (tile: number): string => `${HEAD}${CITY(tile)}
uniform highp sampler2D uLights;
uniform sampler2D uSurf;
uniform vec2 uOrigin;
flat in vec4 vPos; flat in vec4 vCol; flat in vec4 vDir; flat in int vRow;
layout(location = 0) out vec4 oLight;
layout(location = 1) out vec4 oDir;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uSurf, at, 0);
  vec2 w = sideStep(uOrigin + (vec2(at) + 0.5) * ${f(RAYS.texel)}, sideOf(s.y));
  vec3 p = pointOf(w, s.xy);
  vec3 L = vPos.xyz;
  vec3 d = L - p;
  float len = length(d);
  float t = len / vPos.w;
  if (t >= 1.0) discard;
  vec3 dir = d / max(len, 0.01);
  float wide = 1.0 - t * t;
  float power = wide * wide / (1.0 + 2.6 * t * t);
  float facing = dot(normalOf(s.y), dir);
  // Земля и люди ловят свет и под острым углом (мягче, чем в жизни), стена — честно: сзади не светит.
  power *= is(s.y, FACADE) ? ${f(RAYS.wallShare)} * smoothstep(-0.02, 0.35, facing) : is(s.y, ROOF) ? clamp(facing * 1.5, 0.0, 1.0) : 0.5 + 0.5 * clamp(facing * 1.8, 0.0, 1.0);
  if (vDir.w > -1.5) power *= smoothstep(vDir.z, vDir.w, dot(normalize(-d.xy + 1e-4), vDir.xy)) * smoothstep(0.0, 6.0, length(d.xy));
  if (power <= 0.002) discard;
  // Стены: лучи к разным точкам источника — мягкий край тени.
  float size = vCol.w;
  vec2 side = normalize(vec2(-d.y, d.x) + 1e-4);
  float rot = dither(vec2(at) + floor(uOrigin / ${f(RAYS.texel)}));
  float seen = 0.0;
  for (int i = 0; i < ${RAYS.samples.light}; i++) {
    float k = (float(i) + rot) / ${f(RAYS.samples.light)} * 2.0 - 1.0;
    seen += trace(p, vec3(L.xy + side * k * size, L.z + (fract(float(i) * 0.618 + rot) - 0.5) * size));
  }
  seen /= ${f(RAYS.samples.light)};
  if (seen <= 0.0) discard;
  // Люди: столбик на пути луча. Край тени тем мягче, чем дальше от ног.
  int n = int(texelFetch(uLights, ivec2(3, vRow), 0).x + 0.5);
  vec2 u = L.xy - p.xy;
  float uu = max(dot(u, u), 0.01);
  for (int i = 0; i < n; i++) {
    vec4 m = texelFetch(uLights, ivec2(4 + i, vRow), 0); // x, y, полуширина, рост + номер × 64
    float id = floor(m.w / 64.0);
    if (is(id, s.z)) continue;
    float k = dot(m.xy - p.xy, u) / uu;
    if (k <= 0.0 || k >= 1.0) continue;
    float away = length(p.xy + u * k - m.xy);
    float soft = 0.7 + size * k * 1.4;
    float hgt = m.w - id * 64.0;
    seen *= 1.0 - 0.92 * (1.0 - smoothstep(m.z - soft, m.z + soft, away)) * (1.0 - smoothstep(hgt - 3.0, hgt + 3.0, mix(p.z, L.z, k)));
  }
  vec3 c = vCol.rgb * power * seen;
  float lum = dot(c, vec3(0.3, 0.59, 0.11));
  oLight = vec4(c, lum);
  oDir = vec4(dir.xy * lum, dir.z * lum, lum);
}`;

/** Сгладить жребий лучей: соседи той же поверхности и высоты. */
export const SMOOTH_FS = `${HEAD}
uniform sampler2D uLight, uDir, uSurf;
layout(location = 0) out vec4 oLight;
layout(location = 1) out vec4 oDir;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(uSurf, 0) - 1;
  vec4 s = texelFetch(uSurf, at, 0);
  vec3 c = vec3(0.0); vec4 d = vec4(0.0); float sun = 0.0, sum = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 q = clamp(at + ivec2(x, y), ivec2(0), top);
    vec4 o = texelFetch(uSurf, q, 0);
    if (abs(o.y - s.y) > 0.5 && !(o.y < 2.5 && s.y < 2.5)) continue;
    if (abs(o.x - s.x) > 4.0 || abs(o.z - s.z) > 0.5) continue;
    float k = 1.0 / (1.0 + float(x * x + y * y) * 0.4);
    c += texelFetch(uLight, q, 0).rgb * k; d += texelFetch(uDir, q, 0) * k; sun += o.w * k; sum += k;
  }
  oLight = vec4(c / sum, sun / sum); oDir = d / sum;
}`;

/** Небо и отражённый свет: лучи во все стороны; упёрся в стену — берёт свет у неё. Копится по кадрам. */
export const BOUNCE_FS = (tile: number): string => `${HEAD}${CITY(tile)}
uniform sampler2D uLight, uPast;
uniform vec2 uOrigin, uLightSize;
uniform ivec2 uShift, uPastSize;
uniform float uFrame, uKeep;
layout(location = 0) out vec4 oBounce;
vec3 lightAt(vec2 w) {
  vec2 uv = (w - uOrigin) / ${f(RAYS.texel)} / uLightSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return textureLod(uLight, uv * uLightSize / vec2(textureSize(uLight, 0)), 0.0).rgb;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 w = uOrigin + (vec2(at) + 0.5) * ${f(RAYS.bounceTexel)};
  w = sideStep(w, roomSide(w));
  vec2 s = surfaceOf(w);
  vec3 p = pointOf(w, s) + vec3(0.0, 0.0, 0.3);
  vec3 n = normalOf(s.y);
  vec3 got = vec3(0.0); float sky = 0.0;
  bool roof = is(s.y, ROOF);
  float seed = hash(vec2(at) + fract(uFrame * 0.754877) * 97.0);
  if (roof) sky = 1.0;
  else for (int i = 0; i < ${RAYS.samples.bounce}; i++) {
    float a = (float(i) + seed) * 2.399963;
    float r2 = fract((float(i) + 0.5) / ${f(RAYS.samples.bounce)} + seed * 0.618);
    float up = sqrt(1.0 - r2), flat_ = sqrt(r2);
    vec3 dir = vec3(cos(a) * flat_, sin(a) * flat_, up);
    // Стена смотрит на юг: небо и улица — перед ней.
    if (n.y > 0.5) dir = vec3(dir.x, abs(dir.y) + 0.15, dir.z * 0.9);
    vec2 dd = normalize(dir.xy + 1e-4);
    float slope = dir.z / max(length(dir.xy), 0.05);
    vec2 g = p.xy / TS, st = sign(dd), inv = 1.0 / max(abs(dd), vec2(1e-5));
    ivec2 c = ivec2(floor(g)), si = ivec2(st);
    vec2 tm = (st * (vec2(c) - g) + max(st, 0.0)) * inv;
    bool inside = tileAt(c).r > p.z + 0.5;
    float hit = -1.0;
    for (int k = 0; k < 16; k++) {
      float t; bool ew = tm.x < tm.y;
      if (ew) { t = tm.x; tm.x += inv.x; c.x += si.x; } else { t = tm.y; tm.y += inv.y; c.y += si.y; }
      t *= TS;
      float z = p.z + slope * t;
      if (t > ${f(RAYS.bounce.far)} || z > 130.0) break;
      if (tileAt(c).r > z) { if (!inside) { hit = t; break; } } else inside = false;
    }
    if (hit < 0.0) { sky += 1.0; continue; }
    vec3 q = vec3(p.xy + dd * max(hit - 1.5, 0.0), p.z + slope * hit);
    // Южную стену видно на картинке — берём свет с неё, у прочих — с земли под ними.
    vec3 c0 = lightAt(dd.y < -0.3 ? vec2(q.x, q.y - 1.6 - q.z) : q.xy);
    got += c0 * ${rgb(RAYS.bounce.albedo)};
  }
  float k = roof ? 1.0 : ${f(RAYS.samples.bounce)};
  vec4 now = vec4(got / k, sky / k);
  ivec2 was = at + uShift;
  if (uKeep > 0.0 && was.x >= 0 && was.y >= 0 && was.x < uPastSize.x && was.y < uPastSize.y) now = mix(now, texelFetch(uPast, was, 0), uKeep);
  oBounce = now;
}`;

/** Картинка со светом: сцена × (небо + отражённый + прямой с рельефом), дымка, цвет дня, виньетка. */
export const LIT_FS = (tile: number): string => `${HEAD}${CITY(tile)}
uniform sampler2D uScene, uLight, uDir, uBounce, uSurf, uClouds, uShade;
uniform vec4 uView;        // левый верх (px мира), масштаб, высота холста
uniform vec2 uSun;         // сдвиг тени на px высоты
uniform vec2 uOrigin, uLightSize, uBounceSize, uOut;
uniform vec3 uAmbient, uSunColor, uSkyDir;
uniform vec4 uCloud;       // сдвиг, размер тайла, сила
uniform vec3 uGrade;       // тёплый цвет
uniform vec4 uMood;        // сила цвета дня, обесцвечивание, виньетка, дымка
uniform float uSunPower, uFog;
out vec4 oColor;
${RAIN}${GRAIN}${SEA}
// Глаз привыкает: чем больше света, тем меньше прибавка (RAYS.full); цвет не меняется.
vec3 adapt(vec3 c) { float m = max(c.r, max(c.g, c.b)); return c * (${f(RAYS.full)} * (1.0 - exp(-m / ${f(RAYS.full)})) / max(m, 1e-3)); }
float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec4 smoothAt(sampler2D t, vec2 w, vec2 size, float texel) { return textureLod(t, (w - uOrigin) / texel / vec2(textureSize(t, 0)), 0.0); }
void main() {
  // Высота 0 — рисуем в текстуру (второму заходу), а не на холст: её строки и так сверху вниз.
  vec2 px = vec2(gl_FragCoord.x, abs(uView.w - gl_FragCoord.y));
  ivec2 ip = ivec2(px);
  vec2 w = uView.xy + px / uView.z;
  vec3 base = texelFetch(uScene, ip, 0).rgb;
  ivec2 cell = ivec2((w - uOrigin) / ${f(RAYS.texel)});
  vec4 s = texelFetch(uSurf, cell, 0);
  // Плавно — внутри одной поверхности, у края стены и человека — своя точка.
  vec4 L = smoothAt(uLight, w, uLightSize, ${f(RAYS.texel)});
  vec4 D = smoothAt(uDir, w, uLightSize, ${f(RAYS.texel)});
  vec4 e0 = texelFetch(uSurf, cell + ivec2(1, 0), 0), e1 = texelFetch(uSurf, cell - ivec2(1, 0), 0), e2 = texelFetch(uSurf, cell + ivec2(0, 1), 0), e3 = texelFetch(uSurf, cell - ivec2(0, 1), 0);
  vec4 edge = abs(e0 - s) + abs(e1 - s) + abs(e2 - s) + abs(e3 - s);
  if (edge.y > 0.5 || edge.z > 0.5) { L = texelFetch(uLight, cell, 0); D = texelFetch(uDir, cell, 0); }
  vec4 B = smoothAt(uBounce, w, uBounceSize, ${f(RAYS.bounceTexel)});
  if (is(s.y, ROOF)) B = vec4(0.0, 0.0, 0.0, 1.0);
  // Тени людей, столбов и деревьев: на земле — как легли, по стене — поднимаются; пятно у ног — и на самих ботинках.
  bool body = is(s.y, PAWN) || is(s.y, PROP), wall = is(s.y, FACADE);
  vec2 shade = smoothAt(uShade, wall ? vec2(w.x, w.y + s.x) + uSun * s.x : w, uLightSize, ${f(RAYS.texel)}).rg;
  float sunlit = L.a * (wall || is(s.y, GROUND) || is(s.y, LOW) ? 1.0 - shade.r : 1.0);
  if (!wall && !is(s.y, ROOF)) base *= 1.0 - ${f(RAYS.shade.power)} * shade.g * (body ? 1.0 - smoothstep(0.0, 5.0, s.x) : 1.0);
  if (is(s.y, WATER)) base = sea(w, base, uSunPower * L.a, uRain.w, cell);
  // Под дождём: крыши и стены темнее, на земле и крышах — брызги. В раскрытом доме сухо.
  bool dry = is(s.y, FLOOR_) || is(s.y, WALL) || is(s.y, ROOM);
  if (uRain.z > 0.01 && (is(s.y, ROOF) || is(s.y, FACADE))) base *= 1.0 - ${f(R.roof)} * uRain.z * (is(s.y, ROOF) ? 1.0 : 0.6);
  if (uRain.x > 0.02 && (is(s.y, ROOF) || is(s.y, GROUND) || is(s.y, LOW))) base = mix(base, ${rgb(R.color)}, splash(w));
  // Рельеф по самой картинке: тёмный шов — ниже, светлый камень — выше.
  float st = ${f(RAYS.relief.step)} * uView.z;
  vec2 grad = vec2(
    lum(textureLod(uScene, (px + vec2(st, 0.0)) / uOut, 0.0).rgb) - lum(textureLod(uScene, (px - vec2(st, 0.0)) / uOut, 0.0).rgb),
    lum(textureLod(uScene, (px + vec2(0.0, st)) / uOut, 0.0).rgb) - lum(textureLod(uScene, (px - vec2(0.0, st)) / uOut, 0.0).rgb));
  float rough = is(s.y, PAWN) || is(s.y, PROP) ? 0.25 : is(s.y, ROOM) || is(s.y, WALL) ? ${f(RAYS.relief.room)} : 1.0;
  float bump = clamp(-dot(grad, D.xy / max(D.w, 0.004)) * ${f(RAYS.relief.lamp)} * rough, -${f(RAYS.relief.max)}, ${f(RAYS.relief.max)});
  float skyBump = clamp(-dot(grad, uSkyDir.xy) * ${f(RAYS.relief.sky)} * uSkyDir.z * rough, -0.3, 0.3);
  // Облака затеняют небо, не лампы.
  float cloud = 1.0 - uCloud.w * textureLod(uClouds, (w + uCloud.xy) / uCloud.z, 0.0).r;
  float indoor = is(s.y, FLOOR_) || is(s.y, WALL) || is(s.y, ROOM) ? ${f(RAYS.bounce.indoor)} : ${f(RAYS.bounce.shade)};
  float open = mix(1.0 - indoor, 1.0, smoothstep(0.0, 0.85, B.a));
  if (uSunPower > 0.0 && !body) base *= mix(vec3(1.0), uSunColor, uSunPower * (1.0 - sunlit));
  // Сквозь туман лампы светят слабее (сам туман уже на картинке).
  vec3 direct = adapt(L.rgb + B.rgb * ${f(RAYS.bounce.gain)}) * (1.0 + bump) * (1.0 - ${f(RAYS.haze.dim)} * uFog);
  // Днём южная стена на солнце светлее, в тени соседа — нет.
  float sunny = wall ? uSunPower * sunlit * max(0.0, uSkyDir.y) * 0.16 : 0.0;
  vec3 light = uAmbient * cloud * open * (1.0 + skyBump + sunny) + direct;
  vec3 c = base * light;
  // Струи — в воздухе: их освещают небо и лампы рядом.
  if (uRain.x > 0.02 && !dry) c = mix(c, ${rgb(R.color)} * min(vec3(1.0), uAmbient * cloud + adapt(L.rgb) * ${f(R.lamp)}), streaks(w));
  // Дымка у света: светлит тёмное, но не выбеливает светлое.
  c += adapt(L.rgb) * uMood.w * vec3(0.85, 0.9, 1.0) * max(vec3(0.0), 1.0 - c);
  // Ярче единицы — плавно к белому.
  vec3 over = max(c - ${f(RAYS.shoulder)}, 0.0);
  c = min(c, ${f(RAYS.shoulder)}) + (1.0 - ${f(RAYS.shoulder)}) * (1.0 - exp(-over / (1.0 - ${f(RAYS.shoulder)})));
  c = mix(c, vec3(lum(c)), uMood.y);
  vec3 g = mix(2.0 * c * uGrade, 1.0 - 2.0 * (1.0 - c) * (1.0 - uGrade), step(0.5, c));
  c = mix(c, g, uMood.x);
  vec2 v = (px / uOut - 0.5) * 2.0;
  c *= mix(vec3(1.0), vec3(0.75, 0.69, 0.635), uMood.z * smoothstep(0.35, 1.0, length(v * vec2(uOut.x, uOut.y)) / length(uOut)));
  oColor = vec4(grain(c, px), 1.0);
}`;

/** Яркое — в мелкий холст. */
export const BRIGHT_FS = `${HEAD}
uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uCut;
out vec4 o;
vec3 pick(vec2 uv) { vec3 c = textureLod(uFrom, uv, 0.0).rgb; float m = max(c.r, max(c.g, c.b)); return c * smoothstep(uCut, uCut + 0.22, m); }
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec2 q = uTexel * 0.25;
  o = vec4((pick(uv + q * vec2(-1.0, -1.0)) + pick(uv + q * vec2(1.0, -1.0)) + pick(uv + q * vec2(-1.0, 1.0)) + pick(uv + q * vec2(1.0, 1.0))) * 0.25, 1.0);
}`;
export const BLUR_FS = `${HEAD}
uniform sampler2D uFrom; uniform vec2 uTexel, uStep;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c = textureLod(uFrom, uv, 0.0).rgb * 0.227;
  c += (textureLod(uFrom, uv + uStep * 1.385, 0.0).rgb + textureLod(uFrom, uv - uStep * 1.385, 0.0).rgb) * 0.316;
  c += (textureLod(uFrom, uv + uStep * 3.231, 0.0).rgb + textureLod(uFrom, uv - uStep * 3.231, 0.0).rgb) * 0.0705;
  o = vec4(c, 1.0);
}`;

/** Последний проход: отражения на мокром и на воде, свечение. */
export const MIRROR_FS = (tile: number): string => `${HEAD}${CITY(tile)}
uniform sampler2D uScene, uSurf, uClouds, uGlow0, uGlow1, uGlow2;
uniform vec4 uView;
uniform vec2 uOrigin, uOut;
uniform vec3 uSky;
uniform vec4 uWeather;     // мокрота, дождь, время, сила свечения
out vec4 oColor;
${GRAIN}
vec4 surf(vec2 w) { return texelFetch(uSurf, clamp(ivec2((w - uOrigin) / ${f(RAYS.texel)}), ivec2(0), textureSize(uSurf, 0) - 1), 0); }
vec3 sceneAt(vec2 w) { return textureLod(uScene, (w - uView.xy) * uView.z / uOut, 0.0).rgb; }
// Кольца от капель: наклон воды.
vec2 rings(vec2 w, float t) {
  vec2 sum = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    float cell = k == 0 ? 11.0 : 17.0;
    vec2 g = floor(w / cell);
    float h = hash(g + float(k) * 31.0);
    float age = fract(t * 1.1 + h);
    if (hash(g + floor(t * 1.1 + h) * 7.0) > uWeather.y) continue;
    vec2 c = (g + 0.3 + 0.4 * vec2(hash(g + 5.0), hash(g + 9.0))) * cell;
    vec2 d = w - c; float r = length(d);
    sum += d / max(r, 0.5) * sin((r - age * 6.0) * 2.4) * exp(-abs(r - age * 6.0) * 1.1) * (1.0 - age);
  }
  return sum;
}
// Лужи — пятна мягкого шума по пикселям мира: вода там, где он выше уровня (уровень падает с мокротой).
float pools(vec2 cell) { return textureLod(uClouds, cell / 260.0, 0.0).g * 0.7 + textureLod(uClouds, cell / 83.0 + 0.37, 0.0).g * 0.3; }
void main() {
  vec2 px = vec2(gl_FragCoord.x, uView.w - gl_FragCoord.y);
  vec2 w = uView.xy + px / uView.z;
  vec3 c = texelFetch(uScene, ivec2(px), 0).rgb;
  vec4 s = surf(w);
  bool water = is(s.y, WATER), ground = is(s.y, GROUND) && s.x < 0.5;
  float wet = uWeather.x;
  if (water || (ground && wet > 0.03)) {
    vec2 cell = floor(w) + 0.5;
    float n = pools(cell);
    float level = 1.0 - wet * ${f(RAYS.mirror.cover)};
    float pool = water ? 1.0 : smoothstep(level, level + 0.025, n);
    // Плёнка воды: дальний край ловит небо — рваной полоской, вокруг лужи камень сырой.
    float gloss = 0.0;
    if (!water && n > level - 0.05) {
      float far = clamp((n - pools(cell - vec2(0.0, 2.0))) * 60.0, 0.0, 1.0);
      gloss = pool * far * (1.0 - smoothstep(level + 0.016, level + 0.036, n)) * (0.4 + 0.6 * step(0.3, hash(floor(cell / vec2(9.0, 1.0)))));
      c *= 1.0 - ${f(RAYS.mirror.damp)} * smoothstep(level - 0.05, level, n) * (1.0 - pool);
    }
    float share = water ? ${f(RAYS.mirror.water)} : mix(${f(RAYS.mirror.wet)} * wet, ${f(RAYS.mirror.puddle)}, pool);
    float t = uWeather.z;
    vec2 wave = water ? vec2(sin(w.y * 0.55 + t * 1.7) + sin(w.x * 0.21 + w.y * 0.33 - t * 1.1), 0.0) * ${f(RAYS.mirror.wave)} : vec2(0.0);
    if (uWeather.y > 0.02 && pool > 0.4) wave += rings(w, t) * 2.2;
    float fuzz = dither(floor(px)) - 0.5;
    float spread = (1.0 - pool) * ${f(RAYS.mirror.rough)};
    // Луч от воды к северу и вверх: на картинке — вдвое быстрее. Встретил стену, столб или человека — их цвет.
    vec3 sky = water ? uSky : uSky * (1.0 + ${f(RAYS.mirror.clouds)} * textureLod(uClouds, vec2(w.x + t * 2.0, w.y * 0.7) / 230.0, 0.0).r);
    vec3 got = sky; float fade = 1.0, solid = 0.0;
    for (float k = 1.0 + fuzz; k < ${f(RAYS.mirror.far)}; k += ${f(RAYS.mirror.step)}) {
      vec2 q = vec2(w.x + wave.x * min(k * 0.12, 1.6), w.y - 2.0 * k + wave.y);
      vec4 o = surf(q);
      if (o.x >= k - 2.4 && !is(o.y, ROOF) && o.x > 0.5) {
        if (is(o.y, WALL) || is(o.y, LOW)) { if (o.x < k - 0.8) continue; }
        else {
          // Точное место отражения — зеркально от подножия стены; выше её верха отражать нечего.
          float foot = floor(q.y) + 0.5 + o.x;
          float up = w.y - foot;
          vec4 e = surf(vec2(q.x, foot - up));
          if (up < 0.0 || abs(e.x - up) > 1.6 || !is(e.y, o.y)) continue;
          q.y = foot - up + wave.y;
        }
        solid = 1.0;
        got = sceneAt(q + vec2(fuzz * spread * 0.5, 0.0));
        if (spread > 0.5) got = (got + sceneAt(q + vec2(0.0, spread * (0.6 + fuzz))) + sceneAt(q - vec2(0.0, spread * (1.0 + fuzz)))) / 3.0;
        // На мокром камне отражение короткое и рваное, в луже — чистое.
        fade = mix(exp(-k / 16.0), 1.0 - 0.45 * k / ${f(RAYS.mirror.far)}, pool);
        break;
      }
      if (is(o.y, ROOF) && k > 6.0) break;
    }
    // Лужа темнее сухого камня; отражение — сложением яркого и смешением тёмного.
    vec3 mir = got * fade + sky * (1.0 - fade) * 0.6;
    // Небо в луже прозрачнее отражённой стены: сквозь воду видно камень.
    share *= mix(${f(RAYS.mirror.sky)}, 1.0, solid);
    c = mix(c * (1.0 - 0.3 * pool * (water ? 0.0 : 1.0)), mir, share * (0.55 + 0.45 * smoothstep(0.0, 0.5, max(mir.r, max(mir.g, mir.b)))));
    c += uSky * gloss * ${f(RAYS.mirror.gloss)};
    // Блеск по гребням колец.
    if (uWeather.y > 0.02 && pool > 0.4) c += uSky * 0.5 * max(0.0, wave.y) * 0.5;
  }
  vec2 uv = px / uOut;
  // Свечение — тоже без пересвета: чем светлее место, тем меньше прибавка.
  vec3 halo = (textureLod(uGlow0, uv, 0.0).rgb * ${f(RAYS.bloom.levels[0])} + textureLod(uGlow1, uv, 0.0).rgb * ${f(RAYS.bloom.levels[1])} + textureLod(uGlow2, uv, 0.0).rgb * ${f(RAYS.bloom.levels[2])}) * uWeather.w;
  c += halo * max(vec3(0.0), 1.0 - c);
  oColor = vec4(grain(c, px), 1.0);
}`;

/** Пламя: язык огня по пикселям мира из бегущего вверх шума. */
export const FLAME_VS = `${HEAD}
layout(location = 0) in vec4 aBox;  // x, низ, ширина, высота
layout(location = 1) in vec2 aMore; // случайность, сила
uniform vec4 uView; uniform vec2 uOut;
out vec2 vAt; flat out vec2 vMore; flat out vec2 vSize;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vAt = q; vMore = aMore; vSize = aBox.zw;
  vec2 w = vec2(aBox.x + (q.x - 0.5) * aBox.z, aBox.y - q.y * aBox.w);
  vec2 p = (w - uView.xy) * uView.z / uOut;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
export const FLAME_FS = `${HEAD}
uniform float uTime; in vec2 vAt; flat in vec2 vMore; flat in vec2 vSize;
out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u); return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
void main() {
  vec2 at = (floor(vAt * vSize) + 0.5) / vSize;
  float t = uTime, h = at.y;
  vec2 p = vec2(at.x * vSize.x, h * vSize.y);
  float sway = (noise(vec2(h * 2.2 - t * 1.6, vMore.x)) - 0.5) * 0.5 * h;
  float x = (at.x - 0.5 + sway) * 2.0;
  float n = noise(vec2(p.x * 0.33 + vMore.x * 9.0, p.y * 0.21 - t * 5.2)) * 0.65 + noise(vec2(p.x * 0.7, p.y * 0.45 - t * 8.5 + vMore.x)) * 0.35;
  float body = 1.0 - abs(x) / mix(0.92, 0.2, pow(h, 0.8));
  float heat = body * 1.15 + (n - 0.5) * 1.35 - h * 0.85 + 0.12;
  heat *= smoothstep(0.0, 0.06, h) * 0.6 + 0.4;
  if (heat < 0.06) discard;
  vec3 c = heat > 0.78 ? vec3(1.0, 0.95, 0.72) : heat > 0.52 ? vec3(1.0, 0.78, 0.28) : heat > 0.28 ? vec3(1.0, 0.5, 0.12) : vec3(0.78, 0.2, 0.06);
  float a = (heat > 0.28 ? 0.95 : 0.7) * vMore.y;
  o = vec4(c * a, a * 0.8);
}`;

/** Искры, пылинки, листья: точка с мягким ореолом. */
export const SPARK_VS = `${HEAD}
layout(location = 0) in vec4 aAt;    // x, y, размер, ореол
layout(location = 1) in vec4 aColor; // цвет, сила; ореол 0 — лист (плотный)
uniform vec4 uView; uniform vec2 uOut;
out vec2 vAt; flat out vec4 vColor; flat out vec2 vSize;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float r = aAt.z + aAt.w;
  vAt = q * r; vColor = aColor; vSize = aAt.zw;
  vec2 p = (aAt.xy + q * r - uView.xy) * uView.z / uOut;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
export const SPARK_FS = `${HEAD}
in vec2 vAt; flat in vec4 vColor; flat in vec2 vSize;
out vec4 o;
void main() {
  float core = step(max(abs(vAt.x), abs(vAt.y)), vSize.x);
  if (vSize.y < 0.01) { if (core < 0.5) discard; o = vec4(vColor.rgb * vColor.a, vColor.a); return; }
  float halo = max(0.0, 1.0 - length(vAt) / (vSize.x + vSize.y));
  if (vColor.a < 0.0) { float s = -vColor.a * halo * halo * (3.0 - 2.0 * halo); o = vec4(vColor.rgb * s, s); return; }
  float a = max(core, halo * halo * 0.42) * vColor.a;
  o = vec4(mix(vColor.rgb, vec3(1.0), core * 0.45) * a, 0.0);
}`;
