import { rmSync } from 'node:fs';
import type { TestProject } from 'vitest/node';

/**
 * Уборка после прогона (vite.config.ts → test.globalSetup). Рабочие процессы vitest читают модули из копий на диске: папка в Temp на каждый
 * запуск, 10–25 МБ. Vitest 5.0.1 при выходе стирает не её, а пустую соседнюю (`TestProject.clearTmpDir`), и за неделю набралось 37 ГБ.
 */
export default function cleanTmp(project: TestProject): () => void {
  return () => {
    const dir = (project.vitest as unknown as { _tmpDir?: string })._tmpDir;
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  };
}
