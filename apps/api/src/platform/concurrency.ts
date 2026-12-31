/**
 * Fila com teto de tarefas ao mesmo tempo. O painel divide o pool do banco com
 * os clientes: uma tela com dezenas de consultas não pode ocupar todas as
 * conexões.
 */
export function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await task();
    } finally {
      // A vaga passa direto para quem espera; só volta ao zero sem fila.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

/** `Promise.all` sobre uma lista, com teto. */
export function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const turn = limiter(limit);
  return Promise.all(items.map((item) => turn(() => fn(item))));
}
