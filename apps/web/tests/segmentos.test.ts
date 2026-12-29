import { describe, expect, it } from 'vitest';

import { parseCsv, sheetToRows } from '../src/lib/csv';
import { isValidUnit } from '../src/lib/units';
import { gerarVariacoes, listaEmCsv, MAXIMO_VARIACOES, separarValores } from '../src/lib/variations';
import { SEGMENTOS } from '../src/pages/segmentos/conteudo';

const calca = { modelo: 'Calça 2041', cores: 'preta, azul', tamanhos: '36, 38,40', categoria: 'Calças', unidade: 'un' };

describe('gerador de variações', () => {
  it('monta um item por combinação, na ordem peça, cor e tamanho', () => {
    const itens = gerarVariacoes(calca);
    expect(itens).toHaveLength(6);
    expect(itens[0]?.nome).toBe('Calça 2041 preta 36');
    expect(itens[5]?.nome).toBe('Calça 2041 azul 40');
  });

  it('aceita só cor ou só tamanho, ignora repetidos e exige a peça', () => {
    expect(separarValores(' P; m ,M,,G ')).toEqual(['P', 'm', 'G']);
    expect(gerarVariacoes({ ...calca, cores: '' }).map((item) => item.nome)).toEqual(['Calça 2041 36', 'Calça 2041 38', 'Calça 2041 40']);
    expect(gerarVariacoes({ ...calca, cores: '', tamanhos: '' })).toHaveLength(1);
    expect(gerarVariacoes({ ...calca, modelo: '  ' })).toEqual([]);
  });

  it('para no teto', () => {
    const muitos = Array.from({ length: 60 }, (_, i) => String(i)).join(',');
    expect(gerarVariacoes({ ...calca, cores: muitos, tamanhos: muitos })).toHaveLength(MAXIMO_VARIACOES);
  });

  it('o arquivo volta inteiro pela importação do app, com acentos e sem quantidade', () => {
    const lido = sheetToRows(parseCsv(listaEmCsv([...gerarVariacoes(calca), { nome: 'Cinto "88"; couro', categoria: '=1+1', unidade: 'un' }])));
    expect(lido.hasHeader).toBe(true);
    expect(lido.columns).toEqual(['name', 'category', 'unit', 'location']);
    expect(lido.rows).toHaveLength(7);
    expect(lido.rows[0]).toEqual({ name: 'Calça 2041 preta 36', category: 'Calças', unit: 'un' });
    expect(lido.rows[6]).toMatchObject({ name: 'Cinto "88"; couro', category: "'=1+1" });
  });
});

describe('conteúdo das páginas por tipo de negócio', () => {
  it.each(SEGMENTOS.map((segmento) => [segmento.slug, segmento] as const))('%s', (_slug, segmento) => {
    expect(segmento.titulo.length).toBeLessThanOrEqual(60);
    expect(segmento.descricao.length).toBeLessThanOrEqual(160);
    expect(segmento.vantagens.lista).toHaveLength(3);
    // Quem promete "grátis" diz o limite ao lado do botão; quem abre com
    // recurso pago diz o plano (o preço vem do componente).
    expect(segmento.risco).toMatch(segmento.precoNoTopo ? /plano Equipe/ : /30 produtos/);
    // A página fala do que o app faz: nada de "não temos" (decisão do dono).
    const texto = JSON.stringify([segmento.descricao, segmento.lead, segmento.vantagens, segmento.duvidas, segmento.equipe, segmento.ferramenta.nota]);
    expect(texto).not.toMatch(/não (faz|tem|temos|emit|somos|substitui|existe|há)|"r":"Não/i);
    // Todo modelo oferecido precisa passar na importação.
    const lido = sheetToRows(parseCsv(listaEmCsv(segmento.ferramenta.modelo)));
    expect(lido.rows).toHaveLength(segmento.ferramenta.modelo.length);
    for (const linha of segmento.ferramenta.modelo) expect(isValidUnit(linha.unidade), linha.nome).toBe(true);
  });
});
