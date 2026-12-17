import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { isSpaRoute } from '../../src/platform/http/web-app.js';

describe('rotas da SPA no servidor', () => {
  it('aceita toda rota declarada no roteador do cliente e recusa endereço inventado', () => {
    const app = readFileSync(new URL('../../../web/src/App.tsx', import.meta.url), 'utf8');
    // Só as rotas de nível superior (as filhas de /app valem pelo prefixo).
    const top = [...app.matchAll(/^\s{6}\{ path: '(\/[^']*)'/gm)].map((match) => match[1]!);
    expect(top.length).toBeGreaterThan(10);
    for (const route of top) {
      const sample = route.replace(':slug', 'minha-loja').replace(':token', 'abc123');
      if (route === '*' || route === '/') continue;
      expect(isSpaRoute(sample), route).toBe(true);
    }
    expect(isSpaRoute('/app/estoque')).toBe(true);
    for (const path of ['/zzz-inventada', '/en', '/es', '/planilha', '/criar-conta/x', '/a/b/entrar']) expect(isSpaRoute(path), path).toBe(false);
  });
});
