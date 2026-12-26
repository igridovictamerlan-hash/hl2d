/** Сохранение в localStorage браузера. */
export const SAVE = {
  key: 'city17.save',
  /** Автосохранение раз в … с (и при закрытии вкладки). */
  interval: 20,
  /** Сюда копируется сохранение, которое не удалось открыть: новая игра его не затирает. */
  brokenKey: 'city17.save.broken',
} as const;
