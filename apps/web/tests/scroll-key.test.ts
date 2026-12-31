import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryStorage } from './fake-browser';

let scrollKey: typeof import('../src/lib/scroll-key').scrollKey;

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('sessionStorage', new MemoryStorage());
  scrollKey = (await import('../src/lib/scroll-key')).scrollKey;
});

describe('posição da rolagem', () => {
  it('visita nova abre no topo e Voltar devolve a posição de antes', () => {
    const first = scrollKey({ key: 'a', pathname: '/app/estoque' });
    const history = scrollKey({ key: 'b', pathname: '/app/historico' });
    const again = scrollKey({ key: 'c', pathname: '/app/estoque' });
    expect(new Set([first, history, again]).size).toBe(3);
    expect(scrollKey({ key: 'b', pathname: '/app/historico' })).toBe(history);
    expect(scrollKey({ key: 'a', pathname: '/app/estoque' })).toBe(first);
  });

  it('mudar o filtro na mesma tela não mexe na rolagem', () => {
    const before = scrollKey({ key: 'a', pathname: '/app/estoque' });
    expect(scrollKey({ key: 'b', pathname: '/app/estoque' })).toBe(before);
  });

  it('a posição sobrevive ao recarregar a página', async () => {
    scrollKey({ key: 'a', pathname: '/app/estoque' });
    const filtered = scrollKey({ key: 'b', pathname: '/app/estoque' });
    vi.resetModules();
    const reloaded = (await import('../src/lib/scroll-key')).scrollKey;
    expect(reloaded({ key: 'b', pathname: '/app/estoque' })).toBe(filtered);
  });
});
