import { Character } from './Character';
import { SpatialHash } from '../world/SpatialHash';

/** Список персонажей + пространственный хэш для запросов «кто рядом». */
export class EntityManager {
  readonly list: Character[] = [];
  private readonly byIdMap = new Map<number, Character>();
  private readonly hash = new SpatialHash<Character>(64);
  private nextId = 1;
  /** Появился и убран из мира (systems/Ledger: его токены пришли в город и ушли из него). */
  onAdd: ((c: Character) => void) | null = null;
  onRemove: ((c: Character) => void) | null = null;
  /** Тело по рисунку (часть мира footprint, CHARACTER.footprint): круг и сдвиг для стен — каждому появившемуся. */
  body: { readonly radius: number; readonly wallDy: number } | null = null;

  allocId(): number {
    return this.nextId++;
  }

  add(c: Character): Character {
    if (this.body) {
      c.bodyRadius = this.body.radius;
      c.wallDy = this.body.wallDy;
    }
    this.list.push(c);
    this.byIdMap.set(c.id, c);
    // Сразу в хэш: иначе появившегося (подкрепление, новый отряд) до следующего шага физики не видно.
    if (c.alive) this.hash.insert(c);
    this.onAdd?.(c);
    return c;
  }

  remove(c: Character): void {
    const i = this.list.indexOf(c);
    if (i >= 0) {
      this.list.splice(i, 1);
      this.onRemove?.(c);
    }
    this.byIdMap.delete(c.id);
  }

  clear(): void {
    // Новая карта — нумерация с единицы: одна и та же карта даёт тех же людей с теми же номерами (сохранение знакомств).
    this.nextId = 1;
    this.list.length = 0;
    this.byIdMap.clear();
    this.hash.clear();
  }

  byId(id: number): Character | undefined {
    return this.byIdMap.get(id);
  }

  /** Кто сейчас в хэше (кого может вернуть near): живые на последней перестройке и добавленные после. */
  get hashed(): readonly Character[] {
    return this.hash.items;
  }

  rebuildHash(): void {
    const hash = this.hash;
    hash.reset();
    const list = this.list;
    for (let i = 0; i < list.length; i++) if (list[i].alive) hash.insert(list[i]);
    hash.seal();
  }

  /** Персонажи в радиусе r от точки (точная проверка расстояния до центра). */
  near(x: number, y: number, r: number, out: Character[] = []): Character[] {
    return this.hash.within(x, y, r, out);
  }
}
