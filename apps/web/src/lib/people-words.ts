/**
 * Como a empresa chama quem leva o produto.
 *
 * Para o almoxarifado, a pessoa da saída é um funcionário e o que ela leva é
 * retirada, não compra (solicitação #1025). Muda só o texto: o cadastro, a
 * rota (`/app/clientes`) e os totais são os mesmos, então ligar ou desligar
 * "Uso interno" em Opções não perde nem converte nada.
 */
const SALES = {
  one: 'cliente',
  many: 'clientes',
  One: 'Cliente',
  Many: 'Clientes',
  exit: 'compra',
  exits: 'compras',
  Exit: 'Compra',
  Exits: 'Compras',
  /** A saída vista do lado de quem entrega, com ou sem pessoa escolhida. */
  sale: 'venda',
  sales: 'vendas',
  Sales: 'Vendas',
  subtitle: 'Quem compra o quê e quanto.',
  emptyTitle: 'Saiba quem compra o quê',
  emptyText: 'Escolha o cliente na saída e veja o que cada um comprou, quanto gastou e quem compra mais.',
  notYet: 'Ainda não comprou',
  sortMost: 'Quem mais compra',
  sortRecent: 'Compra mais recente',
  valueLabel: 'Valor comprado',
  average: 'Ticket médio',
  topProducts: 'O que mais compra',
  document: 'CPF ou CNPJ',
  noteHint: 'Endereço, preferências, combinados…',
  exitNote: 'Ex.: venda no balcão',
  loanHint: 'Empréstimo: não conta como venda',
  reportEmptyTitle: 'Veja quem compra mais',
  reportEmptyText: 'Escolha o cliente na saída e veja aqui quem compra mais, quem compra menos e quem sumiu.',
  reportValue: 'Valor vendido',
  reportPeople: 'Compraram',
  most: 'Quem mais compra',
  mostSub: 'Os 10 que mais gastaram',
  least: 'Quem menos compra',
  leastSub: 'Compraram pouco',
  leastEmpty: 'Aparece com 3 ou mais clientes comprando.',
  gone: 'Sumiram',
  goneSub: 'Compraram antes, mas não neste período',
  goneEmpty: 'Ninguém sumiu.',
};

export type PeopleWords = typeof SALES;

const INTERNAL: PeopleWords = {
  one: 'funcionário',
  many: 'funcionários',
  One: 'Funcionário',
  Many: 'Funcionários',
  exit: 'retirada',
  exits: 'retiradas',
  Exit: 'Retirada',
  Exits: 'Retiradas',
  sale: 'retirada',
  sales: 'retiradas',
  Sales: 'Retiradas',
  subtitle: 'Quem retira o quê e quanto.',
  emptyTitle: 'Saiba quem retira o quê',
  emptyText: 'Escolha o funcionário na saída e veja o que cada um retirou, quando e quanto.',
  notYet: 'Ainda não retirou',
  sortMost: 'Quem mais retira',
  sortRecent: 'Retirada mais recente',
  valueLabel: 'Valor retirado',
  average: 'Valor médio',
  topProducts: 'O que mais retira',
  document: 'CPF',
  noteHint: 'Função, setor, turno…',
  exitNote: 'Ex.: manutenção do portão',
  loanHint: 'Empréstimo: não conta como retirada',
  reportEmptyTitle: 'Veja quem retira mais',
  reportEmptyText: 'Escolha o funcionário na saída e veja aqui quem retira mais e quem retira menos.',
  reportValue: 'Valor retirado',
  reportPeople: 'Retiraram',
  most: 'Quem mais retira',
  mostSub: 'Os 10 que mais retiraram',
  least: 'Quem menos retira',
  leastSub: 'Retiraram pouco',
  leastEmpty: 'Aparece com 3 ou mais funcionários retirando.',
  gone: 'Sem retiradas',
  goneSub: 'Retiraram antes, mas não neste período',
  goneEmpty: 'Ninguém nesta lista.',
};

export const peopleWords = (internalUse: boolean): PeopleWords => (internalUse ? INTERNAL : SALES);
