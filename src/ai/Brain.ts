import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';

/** «Мозг» NPC: решает, что делать; движением занимается Mover. */
export interface Brain {
  readonly mover: Mover;
  /** Имя текущего состояния (для отладки). */
  readonly stateName: string;
  /** Сидит в укрытии на позиции (присев, даже пока не стреляет): боец линии фронта между очередями. */
  readonly sits?: boolean;
  /** Стоит там, откуда не сходят (часовой на вышке): от гранаты и с линии огня не отскакивает. */
  readonly stays?: boolean;
  /** Временный мозг, умеющий драться на кулаках (ai/Fists): с ним можно завести драку (Brawls), как с жителем. */
  readonly brawler?: boolean;
  /** Служит по договору из бара (наёмник, участник дела): банда и подполье на свои дела его не берут. */
  readonly contract?: boolean;
  /** Наружка: следователь прячет буквы на плаще и жетон (KitLook.covert). */
  readonly covert?: boolean;
  update(self: Character, ctx: AiContext, dt: number): void;
}
