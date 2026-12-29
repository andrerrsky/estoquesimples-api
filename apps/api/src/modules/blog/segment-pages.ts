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
    about: 'como registrar quem retirou, empréstimo com data de devolução e assinatura na tela (plano Equipe); ficha de retirada grátis em PDF',
  },
  {
    path: '/controle-de-estoque-oficina-autopecas',
    title: 'Controle de estoque para oficina e autopeças',
    about: 'peças, óleo em litros e pneus por medida, com tabela de nomes prontos; sem ordem de serviço nem nota fiscal',
  },
  {
    path: '/controle-de-estoque-loja-de-roupas',
    title: 'Controle de estoque para loja de roupas e calçados',
    about: 'um item por cor e tamanho, com gerador de lista em CSV para importar; sem grade automática nem PDV',
  },
  {
    path: '/controle-de-estoque-salao-e-cosmeticos',
    title: 'Controle de estoque para salão de beleza e cosméticos',
    about: 'revenda separada do uso no atendimento, lote e validade nos dois planos; sem agenda nem comissão',
  },
];
