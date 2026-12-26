/**
 * «Игра остановлена»: кадры падают с ошибкой один за другим (core/GameLoop.ts, onGiveUp). Текст ошибки — чтобы его
 * можно было переслать, и перезапуск: игра откроется с последнего сохранения.
 */
export class FaultScreen {
  constructor(parent: HTMLElement, text: string) {
    const el = document.createElement('div');
    el.className = 'fault';
    el.innerHTML =
      '<div class="fault-box"><div class="fault-title">ИГРА ОСТАНОВЛЕНА</div>' +
      '<div class="fault-text">Ошибка повторяется каждый кадр. Прогресс цел: после перезапуска игра продолжится с последнего сохранения.</div>' +
      '<pre class="fault-log"></pre><button type="button" class="fault-btn">Перезапустить</button></div>';
    el.querySelector('.fault-log')!.textContent = text;
    el.querySelector('button')!.addEventListener('click', () => location.reload());
    parent.appendChild(el);
  }
}
