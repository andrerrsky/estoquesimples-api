import { beforeAll, describe, expect, it, vi } from 'vitest';

import { MemoryStorage } from './fake-browser';

let forms: typeof import('../src/lib/form-errors');
let client: typeof import('../src/api/client');

beforeAll(async () => {
  vi.stubGlobal('window', { addEventListener: () => undefined, setTimeout, clearTimeout, location: { origin: 'http://localhost' } });
  vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.stubGlobal('sessionStorage', new MemoryStorage());
  client = await import('../src/api/client');
  forms = await import('../src/lib/form-errors');
});

const refused = (details: Array<{ field?: string; message: string }>) =>
  new client.ApiError(400, { error: { code: 'VALIDATION_FAILED', message: 'Confira os dados informados.', details } }, '');

describe('erro do servidor no campo certo', () => {
  it('põe cada recusa no seu campo e não repete no aviso geral', () => {
    const result = forms.splitServerError(refused([{ field: 'name', message: 'Nome repetido.' }]), ['name', 'email'] as const);
    expect(result).toEqual({ fields: { name: 'Nome repetido.' }, message: null });
  });

  it('o que a tela não conhece vira aviso, em vez de sumir', () => {
    const result = forms.splitServerError(refused([{ field: 'outro', message: 'Algo errado.' }]), ['name'] as const);
    expect(result).toEqual({ fields: {}, message: 'Algo errado.' });
  });

  it('traduz o nome do campo da API para o da tela', () => {
    const result = forms.splitServerError(refused([{ field: 'unitValue', message: 'Valor inválido.' }]), ['price'] as const, { unitValue: 'price' });
    expect(result.fields).toEqual({ price: 'Valor inválido.' });
  });

  it('confere o e-mail sem reclamar do campo vazio', () => {
    expect(forms.checkEmail('')).toBeUndefined();
    expect(forms.checkEmail(' ana@loja.com.br ')).toBeUndefined();
    expect(forms.checkEmail('ana@loja')).toBeDefined();
  });
});
