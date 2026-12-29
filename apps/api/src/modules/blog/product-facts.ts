/**
 * Limites do produto, SÓ para uso interno: entram nas instruções das IAs
 * (blog, suporte e respostas a avaliações) para nenhuma prometer o que não
 * existe. Não vão para o llms.txt nem para página pública: lá se fala do que
 * o app faz (decisão do dono, dez/2026).
 */
export const PRODUCT_LIMIT_LINES: readonly string[] = [
  'NÃO faz: emissão de nota fiscal, PDV/frente de caixa, integração automática com marketplaces, multi-depósito, contas a pagar, ordem de serviço, grade automática de cor e tamanho, agenda, ficha técnica de produção.',
  'Não existe app na App Store: no iPhone e no iPad usa-se a versão web.',
  'A assinatura na retirada não é biometria nem assinatura com certificado digital, e não substitui a ficha de EPI. Cada saída é de um produto.',
];

/**
 * Fatos do produto em fonte única: a IA do blog escreve a partir deles e os
 * arquivos para buscadores de IA (llms.txt) os publicam. Só o que o app faz
 * hoje; sem preços (são configuráveis no servidor).
 */
export const PRODUCT_FACT_LINES: readonly string[] = [
  'É um controle de estoque brasileiro para pequenos negócios: mercearia, loja de roupas, pet shop, papelaria, distribuidora, lanchonete, revenda, salão, oficina, almoxarifado de obra e manutenção.',
  'Existe como aplicativo Android (Google Play) e como versão web em estoquesimples.com.br (navegador no computador, tablet e celular, inclusive iPhone e iPad como web app na tela inicial).',
  'Cadastro de produtos com nome, categoria, fornecedor, localização, unidade (un, kg, L, caixa…), valor unitário, estoque mínimo, código de barras e foto.',
  'Entradas e saídas em poucos toques; o saldo se atualiza na hora; todo movimento fica no histórico com data e quem lançou; é possível estornar.',
  'Aviso de estoque baixo: na lista, nos relatórios e, no Android, uma notificação diária no aparelho; na web, avisos opcionais no navegador.',
  'Leitor de código de barras pela câmera (Android e navegadores com câmera) e por leitor USB no computador.',
  'Conferência de estoque (contagem física/inventário), no app Android: a pessoa escolhe o escopo (tudo, uma categoria, um local ou um fornecedor), conta bipando o código de barras ou buscando pelo nome e digita quanto tem de verdade, sem ver o saldo — contagem cega. Ao fechar, mostra item a item a diferença e o total em reais a preço de custo, e aplica os ajustes com a nota da conferência; produto não contado fica como está e nunca vira zero. Três por mês no plano Gratuito, completas; no Equipe são ilimitadas, com histórico para acompanhar se a perda está subindo ou caindo. A conferência em si não tem exportação nem PDF: os ajustes aparecem no histórico e no relatório de movimentações por período.',
  'Lote, fabricação e validade, nos dois clientes: na web a empresa liga em Opções › Lote e validade; no app Android, em Configurações › Lote e validade (a partir da versão 40 — quem estiver em versão anterior precisa atualizar). Ligado, cada entrada de estoque pode registrar o lote, a data de fabricação e a validade da mercadoria. A tela Validades lista os lotes em estoque com o que vence primeiro na frente, marca o que já venceu e o que vence nos próximos dias, e na web o detalhe do produto mostra quanto há de cada lote. A saída não precisa escolher lote: a conta usa a regra da prateleira, sai primeiro o que vence primeiro (FEFO). A opção é da empresa e vale nos dois clientes. Está nos dois planos, Gratuito e Equipe, e desligada não muda nada para quem não trabalha com produto que vence.',
  'Empréstimo e devolução (plano Equipe): na saída, a pessoa marca que o item vai ser devolvido, informa quem está levando e, se quiser, a data combinada. A tela Empréstimos mostra com quem está cada item, o que falta voltar e o que passou da data; a devolução pode ser parcial. No app Android, a partir da versão 57.',
  'Assinatura na retirada (plano Equipe): na saída, guarda o nome de quem retirou e a assinatura feita na tela com o dedo ou o mouse, que depois aparecem no histórico. Na versão web e no app Android a partir da versão 59. Uma assinatura por saída.',
  'Uso interno, nos dois planos: para quem entrega material à própria equipe em vez de vender (almoxarifado, obra, manutenção). A empresa liga em Opções, na web, ou em Configurações, no app Android a partir da versão 61, e as telas passam a dizer funcionário e retirada no lugar de cliente e compra. A saída indica o funcionário, a ficha mostra o que cada um retirou e o relatório mostra quem retira mais. O plano Gratuito guarda até 5 funcionários; no Equipe não há limite.',
  'Limite de peso por caminhão (plano Equipe): a saída indica o caminhão, o sistema soma a carga e avisa se passar do limite, sem impedir o registro.',
  'No app Android, o menu traz Novidades do app (o que mudou em cada versão, com a versão instalada marcada) e Blog (os artigos do site). Quando sai versão nova na Play Store, o app mostra um aviso dispensável na tela inicial, com um toque para atualizar; quem usa a versão web está sempre na mais recente e vê a mesma lista em Novidades.',
  'Relatórios: valor do estoque, produtos abaixo do mínimo, movimentações por período, em PDF para compartilhar. Análise avançada (tendências, giro) no plano Equipe.',
  'Importar e exportar por planilha (CSV/Excel) e JSON; backup; os dados ficam na nuvem com conta grátis.',
  'Plano Gratuito: uma pessoa, nuvem incluída, até 30 produtos na nuvem (contas criadas antes de 02/12/2026 mantêm 50) e 100 MB de fotos; no celular, sem a nuvem, não há limite de produtos. Plano Equipe (cancelável quando quiser; na web R$ 24,99 por mês, R$ 129,90 por semestre ou R$ 199,90 por ano, valores de dezembro de 2026; na Google Play o preço aparece na própria loja): várias pessoas no mesmo estoque com papéis (quem cadastra, quem movimenta, quem só consulta), produtos sem limite na nuvem, análise avançada e identidade visual da empresa. Assinatura pela Google Play ou, na web, por cartão (mensal) ou Pix, boleto e cartão (semestral e anual). Sem limite de pessoas e sem cobrança por pessoa.',
  'O app Android funciona sem internet; a versão web precisa de internet.',
];
