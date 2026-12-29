import { describe, expect, it } from 'vitest';

import { mergeNames } from '../src/lib/loans';
import { peopleWords } from '../src/lib/people-words';

describe('palavras de quem leva o produto', () => {
  it('uso interno não fala em cliente, compra nem venda', () => {
    for (const text of Object.values(peopleWords(true))) {
      expect(text).not.toMatch(/client|compr|vend|gast/i);
    }
  });

  it('desligado, os textos são os de sempre', () => {
    const words = peopleWords(false);
    expect(words.Many).toBe('Clientes');
    expect(words.Exits).toBe('Compras');
  });

  it('sugestões de nome não repetem a mesma pessoa', () => {
    expect(mergeNames(['João', 'Carla'], ['joao', 'Pedro', 'PEDRO '])).toEqual(['João', 'Carla', 'Pedro']);
  });
});
