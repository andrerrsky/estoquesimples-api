/**
 * Páginas por tipo de negócio, do lado da API: endereço, resumo e data. O
 * texto delas mora em `apps/web/src/pages/segmentos/conteudo.ts` e sai pronto
 * do build; aqui fica o que o servidor, o sitemap e o llms.txt precisam. O
 * teste `tests/web/segment-pages.test.ts` confere as duas listas.
 */
export const SEGMENT_PAGES_UPDATED = '2026-12-28';

export const SEGMENT_PAGES: ReadonlyArray<{ path: string; title: string; about: string }> = [
  {
    path: '/controle-de-almoxarifado-e-ferramentas',
    title: 'Controle de almoxarifado e ferramentas',
    about: 'nome de quem retirou, ferramentas emprestadas, devolução e assinatura na tela, no plano Equipe; ficha de retirada grátis em PDF',
  },
  {
    path: '/controle-de-estoque-oficina-autopecas',
    title: 'Controle de estoque para oficina mecânica e autopeças',
    about: 'peças, óleo em litros e pneus por medida, com local, código de barras e aviso de estoque baixo; tabela de nomes prontos',
  },
  {
    path: '/controle-de-estoque-loja-de-roupas',
    title: 'Controle de estoque para loja de roupas e calçados',
    about: 'saldo por cor e tamanho; gerador grátis que monta a lista de variações em CSV para importar',
  },
  {
    path: '/controle-de-estoque-salao-e-cosmeticos',
    title: 'Controle de estoque para salão de beleza e cosméticos',
    about: 'produtos de revenda e de bancada, com lote, validade e consumo em gramas ou mililitros; lote e validade nos dois planos',
  },
];
