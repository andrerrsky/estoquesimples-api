import { describe, expect, it } from 'vitest';
import { BlogAiWriter } from '../../src/modules/blog/blog-ai.js';

describe('BlogAiWriter.isMetadataProblem', () => {
  it('reconhece medida de título, seoTitle e resumo', () => {
    expect(BlogAiWriter.isMetadataProblem('O resumo (excerpt) tem 106 caracteres; precisa ter entre 110 e 165 (ideal 120 a 160).')).toBe(true);
    expect(BlogAiWriter.isMetadataProblem('O título tem 70 caracteres; precisa ter entre 35 e 65.')).toBe(true);
    expect(BlogAiWriter.isMetadataProblem('O seoTitle tem 64 caracteres; no máximo 60 (ideal até 55).')).toBe(true);
    expect(BlogAiWriter.isMetadataProblem('A palavra-chave "estoque parado" precisa aparecer no resumo (excerpt).')).toBe(true);
  });

  it('não confunde problemas do texto com metadados', () => {
    expect(BlogAiWriter.isMetadataProblem('O texto tem 900 palavras; escreva por volta de 1400 (no mínimo 1100).')).toBe(false);
    expect(BlogAiWriter.isMetadataProblem('A palavra-chave "x" precisa aparecer no primeiro parágrafo.')).toBe(false);
    expect(BlogAiWriter.isMetadataProblem('Remova os links externos.')).toBe(false);
  });
});

describe('ajustes automáticos do post (tarefa de 15/12/2026)', () => {
  it('reconhece a palavra-chave longa em qualquer ordem e sem acento', () => {
    const keyword = 'controle de estoque no computador e celular';
    expect(BlogAiWriter.hasKeyword('Controle de estoque no celular e no computador', keyword)).toBe(true);
    expect(BlogAiWriter.hasKeyword('Sincronização entre celular e computador', keyword)).toBe(false);
  });

  it('tira os links externos e deixa o texto; links internos ficam', () => {
    const { md, removed } = BlogAiWriter.stripExternalLinks(
      'Veja a [ajuda da Apple](https://support.apple.com/pt-br/HT1) e [crie sua conta](/criar-conta). Também [aqui](//exemplo.com).',
    );
    expect(removed).toBe(2);
    expect(md).toBe('Veja a ajuda da Apple e [crie sua conta](/criar-conta). Também aqui.');
  });
});
