/** Зерно внешности из строки (имя тела) или числа (id персонажа). */
export function lookSeed(v: string | number): number {
  if (typeof v === 'number') return Math.imul(v ^ 0x9e3779b9, 2654435761) >>> 0;
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return h >>> 0;
}
