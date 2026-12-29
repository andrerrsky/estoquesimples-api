import type { IconName } from '../../components/Icon';

/**
 * Conteúdo das páginas por tipo de negócio (HTML estático, ver
 * `SegmentoPage.tsx` e `scripts/prerender.mjs`).
 *
 * Os quatro ramos saíram dos que mais cadastram e movimentam produto na base
 * (dez/2026), cruzados com a busca medida (docs/pautas-blog-2026-11.md).
 *
 * Regras destas páginas:
 * - só recurso que existe hoje; o que é do plano Equipe diz que é, ao lado;
 * - a página vende: fala do que o app faz e do ganho para aquele ramo. O que
 *   ele não faz não entra (decisão do dono, dez/2026), mas também nunca se
 *   insinua: nada de OS, nota, PDV, agenda ou "assinatura digital";
 * - frase curta e direta, que se entende na primeira leitura, no meio do
 *   serviço: palavra de balcão, sem trocadilho nem termo técnico;
 * - as cenas são exemplos escritos por nós, nunca depoimento; nenhum número
 *   da base sai daqui;
 * - cada página tem uma ferramenta própria (ficha, tabela, gerador). Sem
 *   isso seriam quatro cópias da mesma página com outra palavra.
 */

export interface LinhaTela {
  nome: string;
  meta: string;
  valor: string;
  tom?: 'ok' | 'alerta' | 'perigo';
}

export interface LinhaModelo {
  /** Como a pessoa chama o item. */
  item: string;
  /** Nome pronto, no padrão sugerido. */
  nome: string;
  unidade: string;
  categoria: string;
  local?: string;
  /** Coluna própria do ramo (o que registrar, como dar saída...). */
  dica: string;
}

export interface Segmento {
  slug: string;
  /** `utm_medium` do link da Play e nome das imagens. */
  chave: 'almoxarifado' | 'oficina' | 'roupas' | 'salao';
  titulo: string;
  descricao: string;
  /** Rótulo curto da trilha, do rodapé e do llms.txt. */
  nome: string;
  selo: string;
  /** O H1 tem duas partes: o termo buscado e a dor. */
  h1: { termo: string; dor: string };
  lead: string;
  cta: string;
  /** Frase curta colada ao botão. Com `precoNoTopo`, a página completa com o preço vigente. */
  risco: string;
  /** Mostra o preço do plano Equipe junto do primeiro botão. */
  precoNoTopo?: boolean;
  atalho: { href: string; label: string };
  foto: { alt: string };
  tela: { titulo: string; linhas: LinhaTela[]; assinatura?: boolean };
  resposta: { pergunta: string; texto: string[] };
  cenas: { titulo: string; lista: { dor: string; solucao: string }[] };
  passos: { titulo: string; sub: string; lista: { icon: IconName; titulo: string; texto: string }[] };
  ferramenta: { titulo: string; texto: string; colunaDica: string; modelo: LinhaModelo[]; nota: string };
  guia: { titulo: string; texto: string }[];
  /** Três recursos reais, com o ganho para o ramo. */
  vantagens: { titulo: string; lista: { icon: IconName; titulo: string; texto: string }[] };
  equipe: string[];
  duvidas: { p: string; r: string }[];
  leitura: { href: string; label: string }[];
  final: { titulo: string; texto: string };
}

/** Data do conteúdo; a mesma do sitemap (apps/api/src/modules/blog/segment-pages.ts). */
export const SEGMENTOS_ATUALIZADOS = '2026-12-28';

const almoxarifado: Segmento = {
  slug: 'controle-de-almoxarifado-e-ferramentas',
  chave: 'almoxarifado',
  titulo: 'Controle de almoxarifado e ferramentas com assinatura',
  descricao: 'Saiba quem retirou cada material e qual ferramenta falta voltar. Nome, data e assinatura na tela, no plano Equipe. Baixe grátis a ficha de retirada.',
  nome: 'Almoxarifado e ferramentas',
  selo: 'Para obra, manutenção e almoxarifado',
  h1: { termo: 'Controle de almoxarifado e ferramentas:', dor: 'saiba quem levou e o que falta voltar.' },
  lead: 'Registre a saída com o nome de quem retirou, a data combinada e a assinatura na tela. No fim do dia, veja o que falta devolver.',
  cta: 'Criar conta grátis',
  risco: 'Empréstimo e assinatura são funcionalidades exclusivas do plano Equipe, por apenas',
  precoNoTopo: true,
  atalho: { href: '#modelo', label: 'Baixar a ficha de retirada' },
  foto: { alt: 'Responsável pelo almoxarifado recebe uma furadeira no balcão, com o celular na mão, diante de prateleiras organizadas' },
  tela: {
    titulo: 'Empréstimos',
    linhas: [
      { nome: 'Furadeira de impacto', meta: 'Com João · devolver hoje', valor: '1 un', tom: 'alerta' },
      { nome: 'Escada 6 m', meta: 'Com Marta · 2 dias de atraso', valor: '1 un', tom: 'perigo' },
      { nome: 'Extensão 20 m', meta: 'Com Rui · voltou 1 de 3', valor: '2 un', tom: 'ok' },
    ],
    assinatura: true,
  },
  resposta: {
    pergunta: 'Como saber quem pegou cada ferramenta?',
    texto: [
      'Anote na hora da entrega: o item, a quantidade e o nome de quem levou. Se for ferramenta, combine o dia de devolver.',
      'No Estoque Simples, a pessoa assina na tela. O estoque baixa na hora. A ferramenta fica na lista de Empréstimos até voltar.',
    ],
  },
  cenas: {
    titulo: 'Saiba onde está cada ferramenta',
    lista: [
      { dor: 'A furadeira saiu de manhã. Às cinco da tarde, ninguém sabe com quem está.', solucao: 'A lista de Empréstimos mostra o item, com quem está e desde quando.' },
      { dor: 'A ferramenta voltou e ninguém anotou.', solucao: 'Toque em Devolver e o estoque se atualiza. Voltou só uma parte? O resto continua na lista.' },
      { dor: 'O disco de corte acabou e o serviço parou.', solucao: 'Veja o que está acabando e compre antes de faltar.' },
    ],
  },
  passos: {
    titulo: 'Sistema de estoque com empréstimo e assinatura de quem retira',
    sub: 'Quatro passos, direto no celular ou no computador.',
    lista: [
      { icon: 'search', titulo: 'Ache o item', texto: 'Pelo nome, pelo código ou pela câmera do celular.' },
      { icon: 'user', titulo: 'Diga quem leva', texto: 'Marque “Vai ser devolvido”. Se quiser, escolha a data.' },
      { icon: 'edit', titulo: 'Peça a assinatura', texto: 'A pessoa assina na tela, com o dedo ou o mouse.' },
      { icon: 'undo', titulo: 'Anote a devolução', texto: 'Voltou tudo ou só uma parte? Toque em Devolver.' },
    ],
  },
  ferramenta: {
    titulo: 'Ficha de retirada e cautela de ferramentas para imprimir',
    texto: 'Baixe a ficha em PDF, imprima e preencha à mão. Baixe também a lista de materiais. Abra no Excel, troque pelos seus itens e envie para o app.',
    colunaDica: 'Precisa devolver?',
    modelo: [
      { item: 'Furadeira, parafusadeira', nome: 'Furadeira de impacto 750 W nº 01', unidade: 'un', categoria: 'Ferramentas elétricas', local: 'Armário 1', dica: 'Sim. Dê um número para cada uma.' },
      { item: 'Escada, andaime', nome: 'Escada alumínio 6 m', unidade: 'un', categoria: 'Acesso', local: 'Parede A', dica: 'Sim. Combine o dia de devolver.' },
      { item: 'Chaves e alicates', nome: 'Jogo de chaves combinadas 8 a 19 mm', unidade: 'kit', categoria: 'Ferramentas manuais', local: 'Armário 1', dica: 'Sim. Cadastre o jogo como um kit.' },
      { item: 'Disco de corte', nome: 'Disco de corte 4 1/2 pol. inox', unidade: 'un', categoria: 'Material de uso', local: 'Gaveta 3', dica: 'Não. Veja quando está acabando e compre.' },
      { item: 'Luva, óculos', nome: 'Luva de vaqueta tamanho G', unidade: 'par', categoria: 'Proteção', local: 'Prateleira B1', dica: 'Não. Anote o nome de quem recebeu.' },
      { item: 'Cabo, mangueira', nome: 'Cabo flexível 2,5 mm² azul', unidade: 'm', categoria: 'Elétrica', local: 'Prateleira C2', dica: 'Não. Anote os metros usados, como 12,5 m.' },
    ],
    nota: 'Ficha para uso interno da sua empresa. No plano Equipe, o app mostra na hora o que está atrasado.',
  },
  guia: [
    { titulo: 'Separe ferramenta de material', texto: 'Ferramenta e escada precisam voltar. Combine o dia de devolver. Parafuso, luva e disco acabam. Veja quando comprar mais.' },
    { titulo: 'Quem anota as saídas?', texto: 'Escolha uma ou duas pessoas por turno. No plano Equipe, cada uma tem a própria conta. O app mostra quem anotou cada saída.' },
    { titulo: 'Quando conferir o estoque?', texto: 'Todo dia, veja o que falta devolver. Toda semana, conte os materiais que mais saem. Depois, conte um corredor por vez.' },
  ],
  vantagens: {
    titulo: 'Controle tudo o que sai do almoxarifado',
    lista: [
      { icon: 'history', titulo: 'Tudo o que cada pessoa retirou', texto: 'Digite o nome da pessoa. Veja o que ela levou, quando levou e a assinatura. No plano Equipe.' },
      { icon: 'download', titulo: 'Relatório pronto para o chefe', texto: 'Escolha as datas no site e baixe a planilha. Ela mostra quem retirou cada item. No plano Equipe.' },
      { icon: 'barcode', titulo: 'Conte o estoque pelo celular', texto: 'Aponte a câmera e digite quanto tem. O app Android mostra o que falta, em reais. Três conferências por mês grátis. Ilimitadas no Equipe.' },
    ],
  },
  equipe: ['Produtos ilimitados na nuvem', 'Empréstimo e devolução, com data combinada', 'Nome e assinatura de quem retira', 'Pessoas ilimitadas, pelo mesmo preço', 'Limite de peso por caminhão, para quem faz entrega'],
  duvidas: [
    { p: 'Como controlar ferramentas emprestadas?', r: 'Toque em Saída, marque “Vai ser devolvido” e escreva o nome. A tela Empréstimos mostra com quem está cada item e o que está atrasado. Faz parte do plano Equipe.' },
    { p: 'O que fica registrado na assinatura?', r: 'O desenho feito na tela, o nome de quem retirou, o item, a quantidade e a data. Tudo fica no Histórico, para você consultar quando precisar.' },
    { p: 'Posso pedir assinatura só em alguns itens?', r: 'Sim. Você escolhe em cada saída. Peça a assinatura só nos itens mais caros, por exemplo.' },
    { p: 'Funciona sem sinal na obra?', r: 'Sim, no app Android. Anote as entradas e saídas sem internet. Quando o sinal voltar, o app envia tudo. A assinatura funciona no site e no app a partir da versão 59.' },
    { p: 'Serve para parafuso, disco e cabo?', r: 'Sim. Anote cada saída e veja o que está acabando. No plano Equipe, guarde também o nome de quem levou.' },
    { p: 'E se a ferramenta quebrar ou se perder?', r: 'Toque em Devolver. Depois, registre uma saída e escreva o motivo, como “quebrou”. Tudo fica no Histórico.' },
    { p: 'Quantas pessoas podem usar?', r: 'No plano Equipe, quantas você quiser, pelo mesmo preço. Você escolhe quem pode anotar e quem pode só olhar.' },
    { p: 'O que é cautela de ferramentas?', r: 'É anotar quem pegou a ferramenta e quando vai devolver. No app, você põe o nome e a pessoa assina na tela. Faz parte do plano Equipe.' },
  ],
  leitura: [
    { href: '/blog/controle-de-estoque-com-funcionarios-como-dividir-tarefas', label: 'Controle de estoque com funcionários: como dividir tarefas' },
    { href: '/blog/estoque-minimo-como-definir-para-nunca-faltar-produto', label: 'Estoque mínimo: como definir para nunca faltar produto' },
    { href: '/blog/historico-de-estoque-por-que-registrar-entradas-e-saidas', label: 'Histórico de estoque: por que registrar entradas e saídas' },
  ],
  final: { titulo: 'Comece hoje por uma ferramenta.', texto: 'Cadastre a que mais sai. Na próxima retirada, peça nome e assinatura.' },
};

const oficina: Segmento = {
  slug: 'controle-de-estoque-oficina-autopecas',
  chave: 'oficina',
  titulo: 'Controle de estoque para oficina mecânica e autopeças',
  descricao: 'Ache a peça pelo nome, medida ou código e veja o que comprar antes de faltar. Para oficina, motopeças e borracharia. Comece grátis, sem cartão.',
  nome: 'Oficina e autopeças',
  selo: 'Para oficina, autopeças, motopeças e borracharia',
  h1: { termo: 'Controle de estoque para oficina e autopeças:', dor: 'saiba se tem a peça antes de desmontar o carro.' },
  lead: 'Peças, óleo, filtros e pneus no celular, com o lugar de cada um. Veja o que está acabando.',
  cta: 'Cadastrar minhas primeiras peças',
  risco: 'Comece grátis, com até 30 produtos na nuvem. Sem cartão.',
  atalho: { href: '#modelo', label: 'Ver nomes prontos de peças' },
  foto: { alt: 'Mecânica consulta o celular ao lado da prateleira de peças, com um carro de capô aberto ao fundo' },
  tela: {
    titulo: 'Estoque',
    linhas: [
      { nome: 'Filtro de óleo 1.0', meta: 'Prateleira B2 · mínimo 4', valor: '2 un', tom: 'alerta' },
      { nome: 'Pneu 175/70 R13', meta: 'Galpão · fileira 1', valor: '6 un', tom: 'ok' },
      { nome: 'Óleo 5W30 sintético', meta: 'Tambor · mínimo 20 L', valor: '48,5 L', tom: 'ok' },
      { nome: 'Pastilha de freio diant.', meta: 'Prateleira A1 · mínimo 2', valor: '0 kit', tom: 'perigo' },
    ],
  },
  resposta: {
    pergunta: 'Como fazer o controle de estoque de peças da oficina?',
    texto: [
      'Comece pelas peças que mais saem. Anote o nome, a medida, o lugar e a quantidade. Usou ou vendeu uma peça? Toque em Saída.',
      'Faça isso na hora, pelo celular. Assim você sempre sabe quanto tem e o que comprar.',
    ],
  },
  cenas: {
    titulo: 'Tenha a peça certa na hora do serviço',
    lista: [
      { dor: 'O carro já está no elevador e a peça não está na prateleira.', solucao: 'Veja no celular se tem a peça e onde ela está.' },
      { dor: 'Você achou uma peça parecida, mas ela não serve.', solucao: 'Ponha a medida no nome e ache a peça certa na busca.' },
      { dor: 'O último filtro acabou e ninguém avisou.', solucao: 'Diga quantos quer ter sempre. O app mostra quando está acabando.' },
    ],
  },
  passos: {
    titulo: 'Controle suas peças em poucos toques',
    sub: 'Anote o que entra e o que sai. O app faz a conta.',
    lista: [
      { icon: 'plus', titulo: 'Cadastre o que mais sai', texto: 'Filtros, óleos, pastilhas e câmaras. Depois, cadastre o resto.' },
      { icon: 'barcode', titulo: 'Use o código da caixa', texto: 'Leia com a câmera e ache a peça na hora.' },
      { icon: 'transfer', titulo: 'Dê saída ao usar', texto: 'Na observação, anote o carro ou a placa.' },
      { icon: 'bell', titulo: 'Veja o que comprar', texto: 'O app mostra as peças que estão acabando.' },
    ],
  },
  ferramenta: {
    titulo: 'Nomes de peças prontos para copiar',
    texto: 'Escreva o nome da peça, a medida e a marca, sempre nessa ordem. Baixe a tabela, abra no Excel e troque pelas suas peças. Depois, envie para o app.',
    colunaDica: 'O que pôr no nome',
    modelo: [
      { item: 'Filtro', nome: 'Filtro de óleo motor 1.0 marca X', unidade: 'un', categoria: 'Filtros', local: 'Prateleira B2', dica: 'Tipo do filtro e motor. Anote também o código da caixa.' },
      { item: 'Óleo a granel', nome: 'Óleo motor 5W30 sintético', unidade: 'L', categoria: 'Lubrificantes', local: 'Tambor 1', dica: 'O tipo do óleo, como 5W30. Conte em litros, como 3,5 L.' },
      { item: 'Pneu', nome: 'Pneu 175/70 R13 marca X', unidade: 'un', categoria: 'Pneus', local: 'Galpão, fileira 1', dica: 'A medida completa, sempre no mesmo formato.' },
      { item: 'Câmara de ar', nome: 'Câmara de ar moto aro 18', unidade: 'un', categoria: 'Borracharia', local: 'Gaveta 4', dica: 'Aro e, se houver, o tipo de bico.' },
      { item: 'Pastilha, lona', nome: 'Pastilha de freio dianteira modelo Y', unidade: 'kit', categoria: 'Freios', local: 'Prateleira A1', dica: 'Dianteira ou traseira. Um jogo conta como um kit.' },
      { item: 'Retentor, rolamento', nome: 'Rolamento 6203', unidade: 'un', categoria: 'Rolamentos', local: 'Gaveta 2', dica: 'O número gravado na peça.' },
      { item: 'Kit relação', nome: 'Kit relação moto 150 marca X', unidade: 'kit', categoria: 'Motopeças', local: 'Prateleira C1', dica: 'Cilindrada ou modelo da moto.' },
    ],
    nota: 'Troque os exemplos pelas suas peças. Confira no catálogo do fabricante em qual carro cada uma serve.',
  },
  guia: [
    { titulo: 'A mesma peça em duas marcas', texto: 'Cadastre uma para cada marca e comece o nome igual. Busque “filtro de óleo 1.0” e veja as duas, com quantidade e custo.' },
    { titulo: 'Peça usada ou peça vendida', texto: 'Toque em Saída nos dois casos. Na observação, escreva “serviço” ou “balcão”. Se quiser, escolha também o cliente.' },
    { titulo: 'Quantas peças ter na prateleira', texto: 'Você usa dois filtros por semana? A entrega leva uma semana? Tenha sempre três: dois para usar e um de reserva.' },
  ],
  vantagens: {
    titulo: 'Veja suas peças, clientes e valores no app',
    lista: [
      { icon: 'chart', titulo: 'Saiba quanto vale seu estoque', texto: 'Veja o valor total das peças. Veja também em quais há mais dinheiro parado.' },
      { icon: 'users', titulo: 'O que cada cliente levou', texto: 'Escolha o cliente na saída. Depois, veja as peças, as datas e os valores. Até 5 clientes grátis. Ilimitados no Equipe.' },
      { icon: 'tool', titulo: 'Saiba quem pegou a ferramenta', texto: 'Anote o nome e o dia de devolver. O app mostra o que falta voltar. No plano Equipe.' },
    ],
  },
  equipe: ['Peças ilimitadas na nuvem', 'Toda a equipe no mesmo estoque, pelo mesmo preço', 'Ferramentas emprestadas, com nome e assinatura', 'Veja o que sai mais e quando deve acabar'],
  duvidas: [
    { p: 'Consigo anotar em qual carro a peça foi usada?', r: 'Sim. Na saída, escreva o carro ou a placa na observação. Tudo fica no Histórico, com a data.' },
    { p: 'Como a equipe anota as saídas?', r: 'Pelo celular, em poucos toques. No plano Equipe, cada mecânico tem a própria conta. Se preferir, uma pessoa anota tudo no fim do dia.' },
    { p: 'Dá para controlar óleo em litros?', r: 'Sim. Escolha a unidade L e digite quanto usou, como 3,5. Vende o frasco fechado? Cadastre como outro produto.' },
    { p: 'Funciona sem internet?', r: 'Sim, no app Android. Use normalmente. Quando a internet voltar, o app envia tudo. No computador, use com internet.' },
    { p: 'Posso importar a planilha que já uso?', r: 'Sim. No Excel, salve a planilha como CSV. Depois, envie pelo site. Você confere tudo antes de salvar.' },
    { p: 'Como controlar o estoque de pneus?', r: 'Cadastre cada medida separada, como “Pneu 175/70 R13”. Depois, busque “175/70” e veja quantos você tem e onde estão.' },
  ],
  leitura: [
    { href: '/controle-de-almoxarifado-e-ferramentas', label: 'Como controlar as ferramentas emprestadas da oficina' },
    { href: '/blog/reposicao-de-estoque-quando-e-quanto-comprar-com-simplicidade', label: 'Reposição de estoque: quando e quanto comprar' },
    { href: '/blog/como-usar-codigo-de-barras-no-estoque-com-a-camera', label: 'Como usar código de barras no estoque com a câmera' },
  ],
  final: { titulo: 'Comece pelas dez peças que mais saem.', texto: 'Em poucos minutos, você sabe o que tem e o que comprar.' },
};

const roupas: Segmento = {
  slug: 'controle-de-estoque-loja-de-roupas',
  chave: 'roupas',
  titulo: 'Controle de estoque para loja de roupas por cor e tamanho',
  descricao: 'Tem no 38? Responda na hora. Veja quantas peças você tem de cada cor e tamanho. Comece grátis, sem cartão.',
  nome: 'Loja de roupas e calçados',
  selo: 'Para loja de roupas, calçados e acessórios',
  h1: { termo: 'Controle de estoque para loja de roupas e calçados:', dor: 'tem no 38? Responda sem revirar o estoque.' },
  lead: 'Digite o modelo e veja quantas peças tem de cada cor e tamanho.',
  cta: 'Montar meu estoque grátis',
  risco: 'Comece grátis, com até 30 produtos na nuvem. Sem cartão.',
  atalho: { href: '#modelo', label: 'Criar minha lista de tamanhos' },
  foto: { alt: 'Dona de loja de roupas segura o celular e uma calça jeans dobrada, com araras e caixas de sapato ao fundo' },
  tela: {
    titulo: 'Busca: 2041',
    linhas: [
      { nome: 'Calça 2041 preta 36', meta: 'Arara 2', valor: '3 un', tom: 'ok' },
      { nome: 'Calça 2041 preta 38', meta: 'Arara 2 · mínimo 2', valor: '1 un', tom: 'alerta' },
      { nome: 'Calça 2041 preta 40', meta: 'Arara 2', valor: '4 un', tom: 'ok' },
      { nome: 'Calça 2041 preta 42', meta: 'Arara 2 · mínimo 2', valor: '0 un', tom: 'perigo' },
    ],
  },
  resposta: {
    pergunta: 'Como controlar o estoque de roupas por cor e tamanho?',
    texto: [
      'Cadastre cada cor e tamanho como um produto. Por exemplo: “Calça 2041 preta 38” e “Calça 2041 preta 40”. Escreva sempre na mesma ordem: peça, modelo, cor e tamanho.',
      'Depois, busque “2041 preta”. Você vê todos os tamanhos e quantos tem de cada um.',
    ],
  },
  cenas: {
    titulo: 'Ache o tamanho certo na hora',
    lista: [
      { dor: 'A cliente pediu o 38 e ficou esperando você procurar.', solucao: 'Digite o modelo e veja na hora se tem o 38.' },
      { dor: 'O M acabou rápido e sobrou muito GG.', solucao: 'Veja quais tamanhos saem mais e compre melhor.' },
      { dor: 'Você vendeu no WhatsApp uma peça que já tinha acabado.', solucao: 'Anote cada venda na hora. Antes de responder, veja se ainda tem.' },
    ],
  },
  passos: {
    titulo: 'Coloque sua loja no celular',
    sub: 'Cadastre as peças uma vez. Depois, anote o que entra e sai.',
    lista: [
      { icon: 'layers', titulo: 'Crie a lista', texto: 'Digite o modelo, as cores e os tamanhos.' },
      { icon: 'upload', titulo: 'Envie para o app', texto: 'Mande o arquivo pelo site e confira os produtos.' },
      { icon: 'camera', titulo: 'Coloque uma foto', texto: 'Fica fácil achar o modelo certo.' },
      { icon: 'transfer', titulo: 'Anote vendas e trocas', texto: 'Vendeu? Toque em Saída. Voltou? Toque em Entrada.' },
    ],
  },
  ferramenta: {
    titulo: 'Crie sua lista de roupas por cor e tamanho',
    texto: 'Digite o modelo, as cores e os tamanhos. A lista fica pronta na hora. Baixe e envie para o app.',
    colunaDica: 'Como contar',
    modelo: [
      { item: 'Calça', nome: 'Calça 2041 preta 38', unidade: 'un', categoria: 'Calças', local: 'Arara 2', dica: 'Conte cada número separado.' },
      { item: 'Camiseta', nome: 'Camiseta 1010 branca M', unidade: 'un', categoria: 'Camisetas', local: 'Prateleira A', dica: 'Conte cada cor e tamanho separado.' },
      { item: 'Vestido', nome: 'Vestido 3305 floral P', unidade: 'un', categoria: 'Vestidos', local: 'Arara 1', dica: 'Escreva a estampa no lugar da cor.' },
      { item: 'Tênis', nome: 'Tênis 550 branco 38', unidade: 'par', categoria: 'Calçados', local: 'Estante 3', dica: 'Conte por par.' },
      { item: 'Cinto, bolsa', nome: 'Cinto 88 couro marrom', unidade: 'un', categoria: 'Acessórios', local: 'Vitrine', dica: 'Tamanho único. Cadastre uma vez.' },
    ],
    nota: 'Um modelo com 4 cores e 5 tamanhos vira 20 produtos. O Gratuito guarda até 30 na nuvem. No Equipe, são ilimitados.',
  },
  guia: [
    { titulo: 'Como registrar uma troca', texto: 'Toque em Entrada para a peça que voltou. Toque em Saída para a peça que a cliente levou. Escreva “troca” na observação.' },
    { titulo: 'Venda as peças paradas', texto: 'Veja quais peças estão há muito tempo na loja. Faça uma promoção com elas antes de comprar a coleção nova.' },
    { titulo: 'Venda na loja e no WhatsApp', texto: 'Anote cada venda na hora. Assim, quem responde no WhatsApp vê quantas peças ainda tem.' },
  ],
  vantagens: {
    titulo: 'Conheça melhor suas clientes e suas vendas',
    lista: [
      { icon: 'heart', titulo: 'Suas melhores clientes', texto: 'Veja quem compra mais e quem faz tempo que não volta. Até 5 clientes grátis. Ilimitados no Equipe.' },
      { icon: 'trend', titulo: 'O que vende mais', texto: 'Veja quais peças vendem rápido e quando devem acabar. No plano Equipe.' },
      { icon: 'palette', titulo: 'Sua marca no app', texto: 'Coloque o logotipo e as cores da sua loja. No plano Equipe.' },
    ],
  },
  equipe: ['Produtos ilimitados, para todas as cores e tamanhos', 'Toda a equipe no mesmo estoque, pelo mesmo preço', 'Clientes ilimitados, com o que cada um comprou', 'Veja o que vende mais e o que está parado'],
  duvidas: [
    { p: 'Como vejo todos os tamanhos de um modelo?', r: 'Busque o modelo e a cor, como “2041 preta”. Os tamanhos aparecem juntos, com a quantidade de cada um.' },
    { p: 'Quantos produtos posso cadastrar?', r: 'No Gratuito, até 30 na nuvem, ideal para começar pelos modelos que mais vendem. No Equipe, produtos ilimitados para a loja inteira.' },
    { p: 'Como registro uma troca?', r: 'Toque em Entrada para a peça que voltou. Toque em Saída para a que a cliente levou.' },
    { p: 'Posso importar minha planilha?', r: 'Sim. No Excel, salve a planilha como CSV. Depois, envie pelo site. Você confere tudo antes de salvar.' },
    { p: 'Consigo saber quem comprou cada peça?', r: 'Sim. Escolha a cliente na hora da saída. Depois, veja tudo o que ela comprou e quanto gastou.' },
    { p: 'Funciona no iPhone?', r: 'Sim. Abra o site no iPhone e coloque o atalho na tela inicial. No Android, baixe o app na Google Play.' },
    { p: 'Como contar o estoque da loja?', r: 'Conte uma parte por dia. No app Android, escolha uma categoria, leia os códigos e veja o que está diferente. São três conferências por mês grátis.' },
  ],
  leitura: [
    { href: '/blog/vender-pelo-whatsapp-sem-vender-o-que-nao-tem', label: 'Vender pelo WhatsApp sem vender o que não tem' },
    { href: '/blog/como-vender-produto-encalhado-com-promocoes-inteligentes', label: 'Como vender produto encalhado com promoções' },
    { href: '/blog/como-importar-estoque-de-planilha-para-o-aplicativo-rapidamente', label: 'Como importar o estoque de uma planilha' },
  ],
  final: { titulo: 'Comece pelo modelo que mais vende.', texto: 'Cadastre os tamanhos e responda à próxima cliente na hora.' },
};

const salao: Segmento = {
  slug: 'controle-de-estoque-salao-e-cosmeticos',
  chave: 'salao',
  titulo: 'Controle de estoque para salão de beleza e cosméticos',
  descricao: 'Saiba o que comprar e o que vai vencer. Separe os produtos de venda e os de uso no salão. No celular e no computador. Comece grátis.',
  nome: 'Salão de beleza e cosméticos',
  selo: 'Para salão, estética, esmalteria e loja de cosméticos',
  h1: { termo: 'Controle de estoque para salão de beleza e cosméticos:', dor: 'veja o que vai vencer e o que vai acabar.' },
  lead: 'Separe o que você vende do que usa no salão. Anote a validade e saiba o que comprar.',
  cta: 'Criar conta grátis',
  risco: 'Lote e validade já no plano grátis, com até 30 produtos na nuvem. Sem cartão.',
  atalho: { href: '#modelo', label: 'Ver como cadastrar cada item' },
  foto: { alt: 'Dona de salão de beleza, de avental azul, segura um tubo de produto e o celular ao lado da prateleira' },
  tela: {
    titulo: 'Validades',
    linhas: [
      { nome: 'Coloração 7.0 louro médio', meta: 'Lote A12 · vence em 6 dias', valor: '4 un', tom: 'alerta' },
      { nome: 'Máscara de hidratação 1 kg', meta: 'Lote 2207 · vence em 45 dias', valor: '2 un', tom: 'ok' },
      { nome: 'Esmalte vermelho 8 ml', meta: 'Lote B03 · venceu ontem', valor: '3 un', tom: 'perigo' },
    ],
  },
  resposta: {
    pergunta: 'Como controlar o estoque de um salão de beleza?',
    texto: [
      'Separe os produtos em dois grupos. Revenda é o que a cliente compra. Bancada é o que você usa no atendimento, como tinta, oxidante e luva.',
      'Vendeu um produto? Toque em Saída. Abriu um produto para usar? Toque em Saída também.',
    ],
  },
  cenas: {
    titulo: 'Tenha o produto certo para cada cliente',
    lista: [
      { dor: 'A cliente chegou e a cor dela acabou.', solucao: 'Veja quantos tubos tem de cada cor e compre antes de faltar.' },
      { dor: 'Um produto venceu no fundo do armário.', solucao: 'A tela Validades mostra primeiro o que vai vencer antes.' },
      { dor: 'O xampu de usar no salão foi vendido por engano.', solucao: 'Separe os produtos de venda e os de uso no salão.' },
    ],
  },
  passos: {
    titulo: 'Separe o que vende do que usa',
    sub: 'Organize os dois tipos de produto no mesmo app.',
    lista: [
      { icon: 'tag', titulo: 'Crie duas categorias', texto: '“Revenda” para vender. “Bancada” para usar no salão.' },
      { icon: 'calendar', titulo: 'Anote lote e validade', texto: 'Faça isso quando o produto chegar.' },
      { icon: 'transfer', titulo: 'Anote o que usou', texto: 'Abriu um produto? Toque em Saída.' },
      { icon: 'bell', titulo: 'Veja o que comprar', texto: 'O app mostra os produtos que estão acabando.' },
    ],
  },
  ferramenta: {
    titulo: 'Como cadastrar cada item do salão',
    texto: 'Veja como contar cada tipo de produto. Baixe a tabela, abra no Excel e troque pelos seus. Depois, envie para o app.',
    colunaDica: 'Quando anotar a saída',
    modelo: [
      { item: 'Coloração', nome: 'Coloração 7.0 louro médio 60 g', unidade: 'un', categoria: 'Bancada', local: 'Armário 1', dica: 'Ao abrir o tubo. Cadastre cada cor separada e anote o lote.' },
      { item: 'Oxidante', nome: 'Oxidante 20 volumes', unidade: 'ml', categoria: 'Bancada', local: 'Armário 1', dica: 'Após usar. Digite quantos ml usou e anote o lote na entrada.' },
      { item: 'Máscara, creme grande', nome: 'Máscara de hidratação profissional', unidade: 'g', categoria: 'Bancada', local: 'Lavatório', dica: 'Após cada atendimento. Digite quantos gramas usou.' },
      { item: 'Xampu de revenda', nome: 'Xampu hidratante 300 ml', unidade: 'un', categoria: 'Revenda', local: 'Vitrine', dica: 'A cada venda. Anote o lote na entrada.' },
      { item: 'Esmalte', nome: 'Esmalte vermelho 8 ml', unidade: 'un', categoria: 'Bancada', local: 'Expositor', dica: 'Quando o frasco acabar. Cadastre cada cor separada.' },
      { item: 'Maquiagem', nome: 'Batom matte rosa 04', unidade: 'un', categoria: 'Revenda', local: 'Vitrine', dica: 'A cada venda. Escreva a cor no nome.' },
      { item: 'Descartáveis', nome: 'Luva de vinil M', unidade: 'caixa', categoria: 'Bancada', local: 'Armário 2', dica: 'Ao abrir a caixa.' },
    ],
    nota: 'Anote a validade que está na embalagem. Depois de abrir, siga o prazo do rótulo.',
  },
  guia: [
    { titulo: 'Você vende e usa o mesmo produto?', texto: 'Cadastre duas vezes: “Xampu para venda” e “Xampu para uso”. Assim você sabe quanto tem de cada um.' },
    { titulo: 'Contar por tubo ou em gramas?', texto: 'Quer saber quando comprar? Conte por tubo. Quer saber quanto gasta em cada cliente? Anote em gramas.' },
    { titulo: 'Confira uma vez por semana', texto: 'Veja o que vai vencer e use primeiro. Depois, veja o que está acabando e faça a lista de compras.' },
  ],
  vantagens: {
    titulo: 'Controle seus produtos e conheça suas clientes',
    lista: [
      { icon: 'heart', titulo: 'O que cada cliente leva', texto: 'Veja o que ela já comprou e o que mais leva. Até 5 clientes grátis. Ilimitados no Equipe.' },
      { icon: 'chart', titulo: 'Quanto vale seu estoque', texto: 'Veja o valor dos produtos de venda e dos produtos de uso no salão.' },
      { icon: 'barcode', titulo: 'Conte um armário por vez', texto: 'Aponte a câmera e digite quanto tem. O app Android mostra o que falta, em reais. Três conferências por mês grátis. Ilimitadas no Equipe.' },
    ],
  },
  equipe: ['Produtos ilimitados, de todas as cores', 'Cada profissional com a própria conta, pelo mesmo preço', 'Você escolhe quem pode anotar e quem pode só olhar', 'Clientes ilimitados, com o que cada uma levou'],
  duvidas: [
    { p: 'Controla a validade por lote?', r: 'Sim. Ligue em Opções › Lote e validade. Anote a validade quando o produto chegar. A tela Validades mostra o que vence primeiro. Está nos dois planos.' },
    { p: 'Como o app sabe qual lote sai primeiro?', r: 'O app conta primeiro o que vence antes. Deixe esses produtos na frente da prateleira e use primeiro.' },
    { p: 'Como registro meio tubo de coloração?', r: 'Cadastre a coloração em gramas. Usou meio tubo de 60 g? Registre uma saída de 30 g.' },
    { p: 'Como separo o que vendo do que uso?', r: 'Crie duas categorias: “Revenda” e “Bancada”. Vende e usa o mesmo produto? Cadastre um em cada categoria.' },
    { p: 'Consigo ver o que cada cliente comprou?', r: 'Sim. Escolha a cliente na hora da saída. Depois, veja tudo o que ela comprou e quanto gastou.' },
    { p: 'Minha equipe pode usar?', r: 'Sim. No plano Equipe, use com quantas pessoas quiser, pelo mesmo preço. Você escolhe quem pode anotar e quem pode só olhar.' },
    { p: 'Como saber quanto produto o salão gasta?', r: 'Toque em Saída sempre que abrir um produto. No fim do mês, o relatório mostra tudo o que saiu.' },
  ],
  leitura: [
    { href: '/blog/controle-de-validade-como-gerenciar-produtos-que-vencem', label: 'Controle de validade: como gerenciar produtos que vencem' },
    { href: '/blog/como-precificar-produtos-de-revenda-com-custo-e-margem-adequados', label: 'Como precificar produtos de revenda' },
    { href: '/blog/como-fazer-contagem-de-estoque-sem-fechar-a-loja', label: 'Como fazer a contagem sem fechar as portas' },
  ],
  final: { titulo: 'Comece pelo que vence primeiro.', texto: 'Cadastre os produtos e saiba o que usar e o que comprar.' },
};

export const SEGMENTOS: readonly Segmento[] = [almoxarifado, oficina, roupas, salao];
