import { describe, expect, it } from 'vitest';

import { dropRepeatedName, nameAlreadyUsed, REPLY_RULES, revealsAutomation } from '../../src/modules/support/reply-rules.js';

describe('regras de resposta ao cliente', () => {
  it('reconhece texto que denuncia resposta automática', () => {
    expect(revealsAutomation('Esta é uma mensagem automática.')).toBe(true);
    expect(revealsAutomation('Sou um assistente virtual do Estoque Simples.')).toBe(true);
    expect(revealsAutomation('Respondido por inteligência artificial.')).toBe(true);
    expect(revealsAutomation('No Histórico, clique em Saídas.')).toBe(false);
    // "Saída automática" de estoque não é falar de si como robô.
    expect(revealsAutomation('O backup automático fica ligado.')).toBe(false);
  });

  it('sabe se o nome já foi usado, sem ligar para acento e maiúscula', () => {
    expect(nameAlreadyUsed('Luciana', ['Bom dia, Luciana. No relatório…'])).toBe(true);
    expect(nameAlreadyUsed('Luciana', ['bom dia, LUCIANA!'])).toBe(true);
    expect(nameAlreadyUsed('Ana', ['A banana acabou.'])).toBe(false);
    expect(nameAlreadyUsed('Júlia', ['Oi, Julia.'])).toBe(true);
    expect(nameAlreadyUsed(null, ['Oi'])).toBe(false);
  });

  it('tira o nome repetido só do começo da resposta', () => {
    expect(dropRepeatedName('Bom dia, Luciana. No relatório dá para filtrar.', 'Luciana')).toBe('Bom dia. No relatório dá para filtrar.');
    expect(dropRepeatedName('Olá, Luciana! Dá sim.', 'Luciana')).toBe('Olá! Dá sim.');
    expect(dropRepeatedName('Luciana, dá para filtrar.', 'Luciana')).toBe('Dá para filtrar.');
    expect(dropRepeatedName('Dá para filtrar pela Luciana.', 'Luciana')).toBe('Dá para filtrar pela Luciana.');
  });

  it('o documento das regras repete as regras do código', async () => {
    const { readFile } = await import('node:fs/promises');
    const doc = await readFile(new URL('../../../../docs/regras-de-resposta.md', import.meta.url), 'utf8');
    for (const rule of REPLY_RULES) expect(doc).toContain(rule);
  });
});
