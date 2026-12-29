/**
 * Listas de produtos em CSV para as páginas por tipo de negócio: os modelos
 * prontos (gravados no build) e o gerador de referência × cor × tamanho da
 * página de roupas. As colunas são as que a importação reconhece
 * (`lib/csv.ts`). A quantidade não entra: importar um número por engano
 * viraria ajuste no histórico de quem já tem o produto.
 */
export interface ItemLista {
  nome: string;
  categoria: string;
  unidade: string;
  local?: string;
}

/** Produtos na nuvem do plano Gratuito (contas novas). */
export const LIMITE_GRATIS = 30;
/** Teto do gerador: acima disso é quase sempre engano de digitação. */
export const MAXIMO_VARIACOES = 500;

/** "preta, azul; branca" → três valores, sem vazios nem repetidos. */
export function separarValores(texto: string): string[] {
  const vistos = new Set<string>();
  return texto
    .split(/[,;\n]/)
    .map((valor) => valor.trim().replace(/\s+/g, ' '))
    .filter((valor) => {
      const chave = valor.toLocaleLowerCase('pt-BR');
      if (valor === '' || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
}

/** Um item por combinação, na ordem peça, cor, tamanho. Sem cor ou sem tamanho, usa só o que houver. */
export function gerarVariacoes(entrada: { modelo: string; cores: string; tamanhos: string; categoria: string; unidade: string }): ItemLista[] {
  const modelo = entrada.modelo.trim().replace(/\s+/g, ' ');
  if (modelo === '') return [];
  const cores = separarValores(entrada.cores);
  const tamanhos = separarValores(entrada.tamanhos);
  const itens: ItemLista[] = [];
  for (const cor of cores.length > 0 ? cores : ['']) {
    for (const tamanho of tamanhos.length > 0 ? tamanhos : ['']) {
      if (itens.length >= MAXIMO_VARIACOES) return itens;
      itens.push({ nome: [modelo, cor, tamanho].filter(Boolean).join(' ').slice(0, 200), categoria: entrada.categoria.trim(), unidade: entrada.unidade });
    }
  }
  return itens;
}

/** Célula de CSV. Um começo como `=` seria lido como fórmula pelo Excel: ganha um apóstrofo. */
function celula(valor: string): string {
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
  return /[";\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

/** Ponto e vírgula e BOM: o Excel em português abre direto, com acentos. */
export function listaEmCsv(itens: readonly ItemLista[]): string {
  const linhas = [['nome', 'categoria', 'unidade', 'localizacao'], ...itens.map((item) => [item.nome, item.categoria, item.unidade, item.local ?? ''])];
  return `\uFEFF${linhas.map((linha) => linha.map(celula).join(';')).join('\r\n')}\r\n`;
}
