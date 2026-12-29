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
 * - "o que não fazemos" vem antes dos planos: quem busca "sistema para
 *   oficina" costuma querer ordem de serviço e nota, e isso não temos;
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
  /** Redução de risco, sempre colada ao botão e com o limite dito. */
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
  naoFaz: { titulo: string; texto: string }[];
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
  descricao: 'Saiba quem retirou cada material, qual ferramenta está emprestada e o que passou da data. Com assinatura na tela, no plano Equipe. Ficha grátis para imprimir.',
  nome: 'Almoxarifado e ferramentas',
  selo: 'Para obra, manutenção e almoxarifado',
  h1: { termo: 'Controle de almoxarifado e ferramentas:', dor: 'saiba quem levou e o que falta voltar.' },
  lead: 'Registre a saída com o nome de quem retirou, a data combinada e a assinatura na tela. No fim do dia, a lista mostra o que ainda está na rua.',
  cta: 'Criar conta grátis',
  risco: 'Sem cartão. O estoque básico é grátis para uma pessoa, com até 30 produtos na nuvem. Empréstimo e assinatura são do plano Equipe.',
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
      'Registre a saída na hora da entrega, com quatro informações: o item, a quantidade, o nome de quem levou e se ele volta. Se volta, combine uma data. Se é consumo, como luva ou disco de corte, basta o nome.',
      'No Estoque Simples, isso é uma saída só. A pessoa assina na tela, o saldo baixa e o item que vai voltar entra na lista de Empréstimos até ser devolvido.',
    ],
  },
  cenas: {
    titulo: 'O que some não some de uma vez.',
    lista: [
      { dor: 'A furadeira saiu de manhã. Às cinco da tarde, ninguém sabe com quem está.', solucao: 'A lista de Empréstimos mostra o item, com quem está e desde quando.' },
      { dor: 'A devolução ficou para anotar amanhã. Amanhã ninguém lembra.', solucao: 'Um toque em Devolver e a quantidade volta ao estoque. Voltou só uma parte? O resto continua na lista.' },
      { dor: 'O disco de corte acabou e o serviço parou.', solucao: 'Defina o estoque mínimo de cada material e veja o que repor antes de faltar.' },
    ],
  },
  passos: {
    titulo: 'Sistema de estoque com empréstimo e assinatura de quem retira',
    sub: 'Do pedido no balcão à devolução, sem caderno.',
    lista: [
      { icon: 'search', titulo: 'Ache o item', texto: 'Pelo nome, pelo código ou pela câmera do celular.' },
      { icon: 'user', titulo: 'Diga quem leva', texto: 'Marque “Vai ser devolvido” e, se quiser, a data combinada.' },
      { icon: 'edit', titulo: 'Colha a assinatura', texto: 'A pessoa assina no quadro, com o dedo ou o mouse.' },
      { icon: 'undo', titulo: 'Registre a volta', texto: 'Tudo ou só uma parte. O histórico guarda quem levou e quando.' },
    ],
  },
  ferramenta: {
    titulo: 'Ficha de retirada e cautela de ferramentas para imprimir',
    texto: 'Baixe sem cadastro. O PDF tem a ficha para preencher à mão. O CSV traz uma lista inicial de almoxarifado: abra no Excel, troque pelos seus itens e importe no app.',
    colunaDica: 'Consumo ou empréstimo?',
    modelo: [
      { item: 'Furadeira, parafusadeira', nome: 'Furadeira de impacto 750 W nº 01', unidade: 'un', categoria: 'Ferramentas elétricas', local: 'Armário 1', dica: 'Empréstimo. Numere cada uma para saber qual saiu.' },
      { item: 'Escada, andaime', nome: 'Escada alumínio 6 m', unidade: 'un', categoria: 'Acesso', local: 'Parede A', dica: 'Empréstimo, com data combinada.' },
      { item: 'Chaves e alicates', nome: 'Jogo de chaves combinadas 8 a 19 mm', unidade: 'kit', categoria: 'Ferramentas manuais', local: 'Armário 1', dica: 'Empréstimo. Cadastre o jogo como um kit.' },
      { item: 'Disco de corte', nome: 'Disco de corte 4 1/2 pol. inox', unidade: 'un', categoria: 'Consumíveis', local: 'Gaveta 3', dica: 'Consumo. Não volta: use estoque mínimo.' },
      { item: 'Luva, óculos', nome: 'Luva de vaqueta tamanho G', unidade: 'par', categoria: 'Proteção', local: 'Prateleira B1', dica: 'Consumo, com o nome de quem recebeu.' },
      { item: 'Cabo, mangueira', nome: 'Cabo flexível 2,5 mm² azul', unidade: 'm', categoria: 'Elétrica', local: 'Prateleira C2', dica: 'Consumo por metro. Aceita fração, como 12,5 m.' },
    ],
    nota: 'A ficha é um controle interno. Não é ficha de EPI nem modelo jurídico. No papel, saber o que está atrasado exige reler todas as folhas; no plano Equipe, a lista já mostra.',
  },
  guia: [
    { titulo: 'Consumo ou empréstimo?', texto: 'Consumo é o que não volta: parafuso, luva, disco. Empréstimo é o que precisa voltar: ferramenta, escada, equipamento. Separar os dois é o primeiro passo, porque um pede reposição e o outro pede cobrança.' },
    { titulo: 'Quem pode dar saída?', texto: 'Escolha uma ou duas pessoas por turno. No plano Equipe, cada uma entra com a própria conta, e o histórico mostra quem lançou. Quem só precisa olhar o saldo pode ter acesso só de consulta.' },
    { titulo: 'De quanto em quanto tempo conferir?', texto: 'Olhe a lista de emprestados no fim do dia. Conte os consumíveis que mais saem uma vez por semana e o resto por partes, um corredor de cada vez.' },
  ],
  naoFaz: [
    { titulo: 'Ficha de EPI', texto: 'Registramos quem retirou, mas não prometemos atender à NR-6 nem substituir a ficha da sua empresa.' },
    { titulo: 'Assinatura com certificado digital', texto: 'Guardamos o desenho da assinatura. Não é biometria nem certificado.' },
    { titulo: 'Vários depósitos separados', texto: 'Há um estoque por empresa. Você pode indicar o local de cada item, mas não um saldo por almoxarifado.' },
  ],
  equipe: ['Produtos sem limite na nuvem', 'Empréstimo e devolução, com data combinada', 'Nome e assinatura de quem retira', 'Pessoas sem limite, sem custo por pessoa', 'Limite de peso por caminhão, para quem faz entrega'],
  duvidas: [
    { p: 'Como controlar ferramentas emprestadas?', r: 'Dê saída no item, marque “Vai ser devolvido” e informe quem está levando. A data é opcional. A tela Empréstimos mostra com quem está cada item e o que passou da data. Faz parte do plano Equipe.' },
    { p: 'A assinatura tem valor legal?', r: 'É um registro interno da sua empresa: guarda o desenho feito na tela, o nome, o item e a data. Não é biometria nem assinatura com certificado digital. Se você precisa de um documento com valor jurídico, consulte um advogado.' },
    { p: 'São cinco itens. A pessoa assina uma vez só?', r: 'Não. Cada saída é de um produto, então cinco itens são cinco saídas, cada uma com a sua assinatura. A assinatura é opcional: você pode pedir só nos itens de maior valor.' },
    { p: 'Funciona sem sinal na obra?', r: 'Entradas e saídas, sim, no app Android: ficam no aparelho e sobem quando a conexão voltar. A assinatura funciona na versão web, com internet, e no app a partir da versão 59. Se essa versão ainda não apareceu para você na Google Play, use a web.' },
    { p: 'Serve como ficha de EPI?', r: 'Não como substituta. Você pode registrar quem retirou luva, óculos ou capacete, mas o sistema não tem número de CA nem os campos de uma ficha de EPI. Siga o modelo que sua empresa usa para a NR-6.' },
    { p: 'E se a ferramenta quebrar ou se perder?', r: 'Registre a devolução e, em seguida, uma saída comum com o motivo na observação. Ela sai da lista de emprestados e o histórico conta o que houve.' },
  ],
  leitura: [
    { href: '/blog/controle-de-estoque-com-funcionarios-como-dividir-tarefas', label: 'Controle de estoque com funcionários: como dividir tarefas' },
    { href: '/blog/estoque-minimo-como-definir-para-nunca-faltar-produto', label: 'Estoque mínimo: como definir para nunca faltar produto' },
    { href: '/blog/historico-de-estoque-por-que-registrar-entradas-e-saidas', label: 'Histórico de estoque: por que registrar entradas e saídas' },
  ],
  final: { titulo: 'Amanhã cedo, comece por uma ferramenta.', texto: 'Cadastre a que mais some e registre a próxima saída com nome.' },
};

const oficina: Segmento = {
  slug: 'controle-de-estoque-oficina-autopecas',
  chave: 'oficina',
  titulo: 'Controle de estoque para oficina e autopeças',
  descricao: 'Ache a peça pelo nome, medida ou código e veja o que repor antes de faltar. Para oficina, motopeças e borracharia. Comece grátis, sem cartão.',
  nome: 'Oficina e autopeças',
  selo: 'Para oficina, autopeças, motopeças e borracharia',
  h1: { termo: 'Controle de estoque para oficina e autopeças:', dor: 'saiba se tem a peça antes de desmontar o carro.' },
  lead: 'Peças, óleo, filtros e pneus no celular, com o local na prateleira e aviso do que está acabando.',
  cta: 'Cadastrar minhas primeiras peças',
  risco: 'Grátis para uma pessoa e até 30 produtos na nuvem. Sem cartão.',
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
      'Comece pelas peças que mais saem, não por todas. Para cada uma, registre o nome com a medida ou aplicação, o lugar na prateleira, quanto tem e o mínimo para não faltar. Depois, dê saída toda vez que uma peça for usada ou vendida.',
      'O que derruba o controle quase nunca é o sistema: é a saída que ninguém lança. Por isso ela precisa levar segundos, no celular, ao lado da prateleira.',
    ],
  },
  cenas: {
    titulo: 'Peça que falta custa mais que a peça.',
    lista: [
      { dor: 'O carro já está no elevador e a peça não está na prateleira.', solucao: 'Consulte o saldo e o local antes de começar o serviço.' },
      { dor: 'Achou uma parecida. Não serve.', solucao: 'Escreva a medida ou o modelo no nome da peça e busque por qualquer parte dele.' },
      { dor: 'Alguém pegou o último filtro e só avisou quando precisou de outro.', solucao: 'Com o mínimo definido, a peça aparece como estoque baixo antes de zerar.' },
    ],
  },
  passos: {
    titulo: 'Uma rotina que cabe entre um carro e outro',
    sub: 'Poucos toques por peça. O saldo se acerta sozinho.',
    lista: [
      { icon: 'plus', titulo: 'Cadastre o que mais sai', texto: 'Filtros, óleos, pastilhas, câmaras. O resto entra depois.' },
      { icon: 'barcode', titulo: 'Use o código da caixa', texto: 'Leia com a câmera e ache a peça na hora.' },
      { icon: 'transfer', titulo: 'Dê saída ao usar', texto: 'Na observação, anote o carro ou a ordem de serviço.' },
      { icon: 'bell', titulo: 'Reponha pela lista', texto: 'Tudo o que chegou ao mínimo aparece junto.' },
    ],
  },
  ferramenta: {
    titulo: 'Como dar nome às peças para nunca cadastrar duas vezes',
    texto: 'Use sempre a mesma ordem: o que é, medida ou aplicação e, por último, a marca. A tabela traz exemplos prontos. Baixe em CSV, troque pelos seus e importe.',
    colunaDica: 'O que não pode faltar',
    modelo: [
      { item: 'Filtro', nome: 'Filtro de óleo motor 1.0 marca X', unidade: 'un', categoria: 'Filtros', local: 'Prateleira B2', dica: 'Tipo do filtro e motor. O código da caixa vai no campo SKU.' },
      { item: 'Óleo a granel', nome: 'Óleo motor 5W30 sintético', unidade: 'L', categoria: 'Lubrificantes', local: 'Tambor 1', dica: 'Viscosidade. Em litros, a saída aceita fração, como 3,5 L.' },
      { item: 'Pneu', nome: 'Pneu 175/70 R13 marca X', unidade: 'un', categoria: 'Pneus', local: 'Galpão, fileira 1', dica: 'A medida completa, sempre no mesmo formato.' },
      { item: 'Câmara de ar', nome: 'Câmara de ar moto aro 18', unidade: 'un', categoria: 'Borracharia', local: 'Gaveta 4', dica: 'Aro e, se houver, o tipo de bico.' },
      { item: 'Pastilha, lona', nome: 'Pastilha de freio dianteira modelo Y', unidade: 'kit', categoria: 'Freios', local: 'Prateleira A1', dica: 'Dianteira ou traseira. Um jogo conta como um kit.' },
      { item: 'Retentor, rolamento', nome: 'Rolamento 6203', unidade: 'un', categoria: 'Rolamentos', local: 'Gaveta 2', dica: 'O número gravado na peça.' },
      { item: 'Kit relação', nome: 'Kit relação moto 150 marca X', unidade: 'kit', categoria: 'Motopeças', local: 'Prateleira C1', dica: 'Cilindrada ou modelo da moto.' },
    ],
    nota: 'Os exemplos são genéricos. Confira sempre a aplicação da peça no catálogo do fabricante.',
  },
  guia: [
    { titulo: 'A mesma peça em duas marcas', texto: 'Cadastre uma para cada marca, com o começo do nome igual. Ao buscar “filtro de óleo 1.0”, as duas aparecem juntas, cada uma com seu saldo e seu custo.' },
    { titulo: 'Usada no serviço ou vendida no balcão', texto: 'As duas são saídas. Escreva “serviço” ou “balcão” na observação e o histórico conta a diferença. Se você cadastra clientes, pode ligar a saída a quem levou.' },
    { titulo: 'Quanto manter de cada peça', texto: 'Pense no tempo de entrega. Se você usa dois filtros por semana e o fornecedor leva uma semana, o mínimo é dois, mais uma folga. Peça cara que quase não sai pode ter mínimo zero.' },
  ],
  naoFaz: [
    { titulo: 'Ordem de serviço', texto: 'Cuidamos só das peças. Se você precisa de OS, orçamento e agenda no mesmo lugar, procure um sistema de oficina.' },
    { titulo: 'Nota fiscal e caixa', texto: 'Não emitimos nota nem funcionamos como PDV.' },
    { titulo: 'Catálogo de aplicação', texto: 'Não dizemos em que carro a peça serve. Você escreve a aplicação no nome ou na descrição.' },
  ],
  equipe: ['Peças sem limite na nuvem', 'Mecânicos e balcão no mesmo estoque, sem custo por pessoa', 'Ferramentas emprestadas, com nome e assinatura', 'Análise de giro e previsão de quando acaba'],
  duvidas: [
    { p: 'Faz ordem de serviço?', r: 'Não. O Estoque Simples controla só as peças. Você pode anotar o número da OS ou o carro na observação de cada saída, mas orçamento, agenda e serviço ficam em outro lugar.' },
    { p: 'Emite nota fiscal?', r: 'Não. Também não é um sistema de caixa.' },
    { p: 'Meu mecânico não vai anotar. Funciona mesmo assim?', r: 'Alguém precisa lançar a saída, e nenhum sistema resolve isso sozinho. Aqui são poucos toques no celular. Se preferir, deixe uma pessoa responsável por lançar tudo no fim do turno.' },
    { p: 'Dá para controlar óleo em litros?', r: 'Sim. Escolha a unidade L e lance a quantidade usada com vírgula, como 3,5. Se você também vende o frasco fechado, cadastre outro produto, em unidades.' },
    { p: 'Funciona sem internet?', r: 'O app Android, sim: você consulta e lança, e tudo sobe quando a conexão voltar. A versão web precisa de internet.' },
    { p: 'Posso importar a planilha que já uso?', r: 'Sim, na versão web, em arquivo CSV. A coluna com o nome da peça é o principal; quantidade, custo, local e estoque mínimo também entram.' },
  ],
  leitura: [
    { href: '/controle-de-almoxarifado-e-ferramentas', label: 'Como controlar as ferramentas emprestadas da oficina' },
    { href: '/blog/reposicao-de-estoque-quando-e-quanto-comprar-com-simplicidade', label: 'Reposição de estoque: quando e quanto comprar' },
    { href: '/blog/como-usar-codigo-de-barras-no-estoque-com-a-camera', label: 'Como usar código de barras no estoque com a câmera' },
  ],
  final: { titulo: 'Comece pelas dez peças que mais saem.', texto: 'Em poucos minutos você já sabe o que tem e o que repor.' },
};

const roupas: Segmento = {
  slug: 'controle-de-estoque-loja-de-roupas',
  chave: 'roupas',
  titulo: 'Controle de estoque para loja de roupas e calçados',
  descricao: 'Saiba o que tem de cada cor e tamanho sem revirar o estoque. Gere a lista de variações, baixe em CSV e importe. Comece grátis, sem cartão.',
  nome: 'Loja de roupas e calçados',
  selo: 'Para loja de roupas, calçados e acessórios',
  h1: { termo: 'Controle de estoque para loja de roupas e calçados:', dor: 'tem no 38? Responda sem revirar o estoque.' },
  lead: 'Procure a referência e veja o que sobrou de cada cor e tamanho, no celular ou no computador.',
  cta: 'Testar com 5 modelos',
  risco: 'Grátis para uma pessoa e até 30 produtos na nuvem. Sem cartão. Se assinar, seus produtos continuam onde estão.',
  atalho: { href: '#modelo', label: 'Gerar minha lista de tamanhos' },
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
      'Trate cada combinação de modelo, cor e tamanho como um item, com o próprio saldo. “Calça 2041 preta 38” é um item; “Calça 2041 preta 40” é outro. Use sempre a mesma ordem no nome: peça, referência, cor e tamanho.',
      'Assim, ao buscar “2041 preta”, você vê a numeração inteira de uma vez e sabe o que falta repor.',
    ],
  },
  cenas: {
    titulo: 'A venda se perde enquanto você procura.',
    lista: [
      { dor: 'A cliente gostou, pediu o 38, e você sumiu dez minutos lá atrás.', solucao: 'Digite a referência e veja a numeração que tem, sem sair do lado dela.' },
      { dor: 'Sobrou GG de tudo. O M acabou na primeira semana.', solucao: 'Com o saldo por tamanho, a próxima compra segue o que saiu, não o palpite.' },
      { dor: 'Vendeu pelo WhatsApp a peça que já tinha saído na loja.', solucao: 'Lance a saída na hora da venda e consulte o saldo antes de responder.' },
    ],
  },
  passos: {
    titulo: 'Do cabide ao celular',
    sub: 'Monte uma vez. Depois é só entrada e saída.',
    lista: [
      { icon: 'layers', titulo: 'Gere as variações', texto: 'Referência, cores e tamanhos viram a lista pronta.' },
      { icon: 'upload', titulo: 'Importe', texto: 'Na versão web, envie o arquivo e confira a prévia.' },
      { icon: 'camera', titulo: 'Ponha uma foto', texto: 'Ajuda quem atende a achar o modelo certo.' },
      { icon: 'transfer', titulo: 'Lance venda e troca', texto: 'Saída do que foi, entrada do que voltou.' },
    ],
  },
  ferramenta: {
    titulo: 'Gerador de lista: referência, cor e tamanho',
    texto: 'Digite o modelo, as cores e os tamanhos. O gerador monta um item para cada combinação e baixa o arquivo pronto para importar. Nada é enviado: a lista fica no seu navegador.',
    colunaDica: 'Como fica o saldo',
    modelo: [
      { item: 'Calça', nome: 'Calça 2041 preta 38', unidade: 'un', categoria: 'Calças', local: 'Arara 2', dica: 'Um saldo para cada número.' },
      { item: 'Camiseta', nome: 'Camiseta 1010 branca M', unidade: 'un', categoria: 'Camisetas', local: 'Prateleira A', dica: 'Um saldo para cada tamanho e cor.' },
      { item: 'Vestido', nome: 'Vestido 3305 floral P', unidade: 'un', categoria: 'Vestidos', local: 'Arara 1', dica: 'A estampa entra no lugar da cor.' },
      { item: 'Tênis', nome: 'Tênis 550 branco 38', unidade: 'par', categoria: 'Calçados', local: 'Estante 3', dica: 'A unidade é o par, não o pé.' },
      { item: 'Cinto, bolsa', nome: 'Cinto 88 couro marrom', unidade: 'un', categoria: 'Acessórios', local: 'Vitrine', dica: 'Tamanho único: um item só.' },
    ],
    nota: 'Um modelo com 4 cores e 5 tamanhos são 20 itens. O plano Gratuito guarda até 30 na nuvem; o Equipe não tem limite.',
  },
  guia: [
    { titulo: 'Como registrar uma troca', texto: 'São dois lançamentos: entrada da peça que voltou e saída da que foi. Escreva “troca” na observação dos dois. O saldo de cada tamanho fica certo e o histórico explica o que houve.' },
    { titulo: 'O que fazer com a peça parada', texto: 'Olhe o que não teve saída na estação. Peça parada ocupa arara e segura dinheiro. Junte os tamanhos que sobraram numa promoção antes de comprar a coleção nova.' },
    { titulo: 'Loja e WhatsApp com o mesmo saldo', texto: 'O estoque é um só, no celular e no computador. O cuidado é lançar a saída na hora: quem responde a mensagem vê o que já foi vendido no balcão.' },
  ],
  naoFaz: [
    { titulo: 'Grade automática', texto: 'Cada cor e tamanho é um produto. O gerador desta página monta a lista por você, mas não existe uma tela de grade.' },
    { titulo: 'Caixa e nota fiscal', texto: 'Não somos PDV e não emitimos nota. Você lança a saída de cada venda.' },
    { titulo: 'Ligação com loja virtual', texto: 'O saldo não se atualiza sozinho com marketplace, Instagram ou site.' },
  ],
  equipe: ['Produtos sem limite, para a grade inteira', 'Vendedoras no mesmo estoque, sem custo por pessoa', 'Clientes sem limite, com o que cada um comprou', 'Análise do que gira e do que está parado'],
  duvidas: [
    { p: 'Tem grade de cor e tamanho?', r: 'Não há uma tela de grade. Cada combinação é um produto, como “Calça 2041 preta 38”. O gerador desta página cria a lista e você importa de uma vez na versão web.' },
    { p: '30 produtos dão para a minha loja?', r: 'Dão para testar. Oito modelos em quatro tamanhos já são 32 itens. Para a loja inteira, o plano Equipe não tem limite de produtos.' },
    { p: 'Como registro uma troca?', r: 'Dê entrada na peça que voltou e saída na que foi levada, com “troca” na observação.' },
    { p: 'Posso importar minha planilha?', r: 'Sim, na versão web, em CSV. Antes de gravar, uma prévia mostra as colunas reconhecidas.' },
    { p: 'Tem PDV ou nota fiscal?', r: 'Não. O Estoque Simples cuida do estoque. Você registra a saída de cada venda, com o cliente, se quiser.' },
    { p: 'Funciona no iPhone?', r: 'Sim, pelo navegador, e dá para colocar o atalho na tela inicial. O aplicativo da loja é só para Android.' },
  ],
  leitura: [
    { href: '/blog/vender-pelo-whatsapp-sem-vender-o-que-nao-tem', label: 'Vender pelo WhatsApp sem vender o que não tem' },
    { href: '/blog/como-vender-produto-encalhado-com-promocoes-inteligentes', label: 'Como vender produto encalhado com promoções' },
    { href: '/blog/como-importar-estoque-de-planilha-para-o-aplicativo-rapidamente', label: 'Como importar o estoque de uma planilha' },
  ],
  final: { titulo: 'Comece pelo modelo que mais vende.', texto: 'Gere os tamanhos, importe e responda à próxima cliente em segundos.' },
};

const salao: Segmento = {
  slug: 'controle-de-estoque-salao-e-cosmeticos',
  chave: 'salao',
  titulo: 'Controle de estoque para salão de beleza e cosméticos',
  descricao: 'Separe o que é de revenda do que é usado no atendimento e veja o que vence primeiro, por lote. No celular e no computador. Comece grátis.',
  nome: 'Salão de beleza e cosméticos',
  selo: 'Para salão, estética, esmalteria e loja de cosméticos',
  h1: { termo: 'Controle de estoque para salão de beleza e cosméticos:', dor: 'veja o que vence e o que acaba primeiro.' },
  lead: 'Separe o produto de revenda do produto de bancada, registre lote e validade e saiba o que comprar antes da agenda cheia.',
  cta: 'Criar conta grátis',
  risco: 'Lote e validade também no plano grátis, para uma pessoa e até 30 produtos na nuvem. Sem cartão.',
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
      'Divida em dois grupos. Revenda é o que a cliente leva para casa, e cada unidade tem preço. Bancada é o que se gasta no atendimento, como coloração, oxidante e luva. Um pede margem; o outro pede reposição.',
      'Depois, dê saída nos dois. Na revenda, a cada venda. Na bancada, quando a embalagem é aberta ou, se preferir medir, em gramas e mililitros.',
    ],
  },
  cenas: {
    titulo: 'A agenda está cheia. E a prateleira?',
    lista: [
      { dor: 'A cliente está na cadeira e o tubo do tom dela acabou.', solucao: 'Cada tom tem o próprio saldo e o próprio mínimo. Você vê a falta antes do horário marcado.' },
      { dor: 'Três caixas novas na frente, uma vencendo no fundo.', solucao: 'A tela Validades põe o que vence primeiro no topo, por lote.' },
      { dor: 'Vendeu o xampu que era da bancada, e o mês não fecha.', solucao: 'Revenda e bancada em categorias separadas, cada uma com seu saldo.' },
    ],
  },
  passos: {
    titulo: 'Revenda de um lado, bancada do outro',
    sub: 'A mesma conta, dois jeitos de dar saída.',
    lista: [
      { icon: 'tag', titulo: 'Crie duas categorias', texto: '“Revenda” e “Bancada”. Filtre por uma ou por outra.' },
      { icon: 'calendar', titulo: 'Anote lote e validade', texto: 'Na entrada, quando a mercadoria chega.' },
      { icon: 'transfer', titulo: 'Dê saída ao abrir', texto: 'Ou lance em g e ml, se você mede o consumo.' },
      { icon: 'bell', titulo: 'Compre pela lista', texto: 'O que chegou ao mínimo aparece junto.' },
    ],
  },
  ferramenta: {
    titulo: 'Como cadastrar cada item do salão',
    texto: 'Unidade errada é o que mais atrapalha a conta. A tabela mostra um jeito que funciona para cada tipo de produto. Baixe em CSV, troque pelos seus e importe.',
    colunaDica: 'Como dar saída',
    modelo: [
      { item: 'Coloração', nome: 'Coloração 7.0 louro médio 60 g', unidade: 'un', categoria: 'Bancada', local: 'Armário 1', dica: 'Um tubo ao abrir. Um item por tom. Use lote.' },
      { item: 'Oxidante', nome: 'Oxidante 20 volumes', unidade: 'ml', categoria: 'Bancada', local: 'Armário 1', dica: 'Em ml, o que foi usado na mistura. Use lote.' },
      { item: 'Máscara, creme grande', nome: 'Máscara de hidratação profissional', unidade: 'g', categoria: 'Bancada', local: 'Lavatório', dica: 'Em gramas, por atendimento, ou o pote inteiro ao abrir.' },
      { item: 'Xampu de revenda', nome: 'Xampu hidratante 300 ml', unidade: 'un', categoria: 'Revenda', local: 'Vitrine', dica: 'Uma unidade por venda. Use lote.' },
      { item: 'Esmalte', nome: 'Esmalte vermelho 8 ml', unidade: 'un', categoria: 'Bancada', local: 'Expositor', dica: 'Um frasco ao terminar. Um item por cor.' },
      { item: 'Maquiagem', nome: 'Batom matte rosa 04', unidade: 'un', categoria: 'Revenda', local: 'Vitrine', dica: 'Uma unidade por venda. A cor vai no nome.' },
      { item: 'Descartáveis', nome: 'Luva de vinil M', unidade: 'caixa', categoria: 'Bancada', local: 'Armário 2', dica: 'Uma caixa ao abrir.' },
    ],
    nota: 'A validade registrada é a da embalagem fechada. O prazo depois de aberta, indicado no rótulo, precisa ser acompanhado à parte.',
  },
  guia: [
    { titulo: 'O mesmo produto na bancada e na vitrine', texto: 'Cadastre dois itens: “Xampu hidratante 300 ml” em Revenda e “Xampu hidratante bancada” em Bancada. Pegou um da vitrine para usar? Saída em um, entrada no outro.' },
    { titulo: 'Medir em gramas ou por tubo?', texto: 'Por tubo é mais rápido e basta para saber quando comprar. Em gramas faz sentido quando você quer saber quanto produto cada serviço gasta. Escolha um jeito por item e não misture.' },
    { titulo: 'Uma rotina de cinco minutos', texto: 'Uma vez por semana, abra Validades e Estoque baixo. Ponha na frente o que vence primeiro, separe o vencido e anote a compra.' },
  ],
  naoFaz: [
    { titulo: 'Agenda e comissão', texto: 'Não marcamos horário nem calculamos o repasse das profissionais.' },
    { titulo: 'Caixa e nota fiscal', texto: 'Não somos PDV e não emitimos nota.' },
    { titulo: 'Prazo depois de aberto', texto: 'Controlamos a validade da embalagem. O sistema também não calcula sozinho o consumo de cada serviço.' },
  ],
  equipe: ['Produtos sem limite, para todos os tons e cores', 'Cada profissional com a própria conta, sem custo por pessoa', 'Acesso só de consulta para quem apenas olha', 'Clientes sem limite, com o que cada uma levou'],
  duvidas: [
    { p: 'Controla a validade por lote?', r: 'Sim. Ligue em Opções › Lote e validade. Cada entrada pode ter lote, fabricação e validade, e a tela Validades mostra o que vence primeiro. Está nos dois planos.' },
    { p: 'Preciso escolher o lote na saída?', r: 'Não. A conta considera que sai primeiro o que vence primeiro. Por isso, deixe na frente da prateleira o que está para vencer.' },
    { p: 'Como registro meio tubo de coloração?', r: 'Cadastre em gramas e lance o que usou, como 30 g de um tubo de 60 g. Se for mais simples, conte por tubo e dê saída ao abrir.' },
    { p: 'Como separo revenda de uso no salão?', r: 'Use duas categorias. Se o mesmo produto serve para os dois, cadastre dois itens, cada um com seu saldo.' },
    { p: 'Tem agenda ou comissão?', r: 'Não. O Estoque Simples cuida só dos produtos e funciona ao lado da agenda que você já usa.' },
    { p: 'Minha equipe pode usar?', r: 'Sim, no plano Equipe, com quantas pessoas quiser e sem custo por pessoa. Você escolhe quem lança e quem só consulta.' },
  ],
  leitura: [
    { href: '/blog/controle-de-validade-como-gerenciar-produtos-que-vencem', label: 'Controle de validade: como gerenciar produtos que vencem' },
    { href: '/blog/como-precificar-produtos-de-revenda-com-custo-e-margem-adequados', label: 'Como precificar produtos de revenda' },
    { href: '/blog/como-fazer-contagem-de-estoque-sem-fechar-a-loja', label: 'Como fazer a contagem sem fechar as portas' },
  ],
  final: { titulo: 'Comece pelo que vence primeiro.', texto: 'Cadastre os produtos da bancada e saiba o que usar, repor e separar.' },
};

export const SEGMENTOS: readonly Segmento[] = [almoxarifado, oficina, roupas, salao];
