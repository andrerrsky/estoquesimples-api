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
