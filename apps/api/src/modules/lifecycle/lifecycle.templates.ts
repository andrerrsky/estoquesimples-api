/**
 * Textos dos e-mails do ciclo de vida.
 *
 * Estilo de pré-vendas (SDR), em texto simples e curto: assinados por uma
 * pessoa, um assunto que soa como mensagem e não como propaganda, um
 * benefício concreto, **uma** ação por e-mail e uma pergunta que convida a
 * responder (as respostas vão para o suporte). O último da sequência de
 * ativação é o "e-mail de despedida": avisa que é o último, o que costuma
 * ser o que mais recebe resposta.
 *
 * Nenhum dado do estoque do cliente aparece aqui além de contagens.
 */
export const LIFECYCLE_KINDS = [
  'activation_d1',
  'activation_d4',
  'activation_d8',
  'confirm_email',
  'reengage_14d',
  'limit_40',
  'limit_50',
  // Aviso antes da 1ª cobrança cheia de assinatura com cupom (transacional).
  'promo_renewal_monthly_d7',
  'promo_renewal_yearly_d15',
  'promo_renewal_yearly_d3',
  // Campanha Black Friday 2026 para a base grátis (docs/black-friday-2026.md).
  'bf2026_launch',
  'bf2026_today',
  'bf2026_last_day',
  // Oferta de dezembro 2026 (cupom DEZ26, só o anual com desconto forte).
  'dez2026_launch',
  'dez2026_mid',
  'dez2026_last_day',
  // Mutirão de confirmação de e-mail (10 a 12/12/2026), com link que confirma em 1 toque.
  'confirm_blast_2026_12',
] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number];

export const LIFECYCLE_LABELS: Record<LifecycleKind, string> = {
  activation_d1: 'Ativação · dia 1 (cadastre o 1º produto)',
  activation_d4: 'Ativação · dia 4 (importe a planilha)',
  activation_d8: 'Ativação · dia 8 (último, pessoal)',
  confirm_email: 'Confirmar e-mail (quem já ativou)',
  reengage_14d: 'Reengajamento · 14 dias sem uso',
  limit_40: 'Plano grátis · perto do limite de produtos',
  limit_50: 'Plano grátis · limite atingido',
  promo_renewal_monthly_d7: 'Cupom · mensal, 7 dias antes da 1ª mensalidade cheia',
  promo_renewal_yearly_d15: 'Cupom · anual, 15 dias antes da renovação',
  promo_renewal_yearly_d3: 'Cupom · anual, 3 dias antes da renovação',
  bf2026_launch: 'Black Friday · 20/11 (lançamento)',
  bf2026_today: 'Black Friday · 27/11 (é hoje)',
  bf2026_last_day: 'Black Friday · 01/12 (último dia)',
  dez2026_launch: 'Dezembro · 03/12 (lançamento)',
  dez2026_mid: 'Dezembro · 15/12 (metade do mês)',
  dez2026_last_day: 'Dezembro · 31/12 (último dia)',
  confirm_blast_2026_12: 'Confirmar e-mail · mutirão de 10/12 (1 toque)',
};

/** Avisos de assinatura: saem mesmo para quem não recebe as dicas (só uma vez por marco). */
export const TRANSACTIONAL_KINDS: ReadonlySet<LifecycleKind> = new Set(['promo_renewal_monthly_d7', 'promo_renewal_yearly_d15', 'promo_renewal_yearly_d3']);

/** Dados da oferta ou da assinatura com cupom, para os e-mails de promoção. */
export interface PromoTemplateContext {
  label: string;
  code: string;
  /** Preço cheio do anual e do mensal (de `plans`). */
  yearlyFullCents: number;
  yearlyPromoCents: number;
  monthlyFullCents: number;
  /** 1º mês com desconto, quando o cupom tem (o de dezembro também tem). */
  monthlyFirstCents?: number | null;
  /** Último dia da campanha (inclusivo). */
  endsAt: Date;
  /** Data da próxima cobrança (YYYY-MM-DD) e o valor cheio dela, nos avisos de renovação. */
  nextDueDate?: string | null;
  nextChargeCents?: number | null;
}

/** Exemplo do painel (aba Textos): os números da Black Friday 2026. */
export const SAMPLE_PROMO: PromoTemplateContext = {
  label: 'Black Friday',
  code: 'BF26',
  yearlyFullCents: 19990,
  yearlyPromoCents: 11990,
  monthlyFullCents: 2499,
  endsAt: new Date('2026-12-02T02:59:59Z'),
  nextDueDate: '2026-12-20',
  nextChargeCents: 2499,
};

export interface TemplateContext {
  firstName: string;
  workspaceName: string | null;
  emailVerified: boolean;
  productCount: number;
  lowStockCount: number | null;
  /** Teto de produtos na nuvem da empresa (avisos de limite). */
  productLimit?: number | null;
  /** Monta um link rastreável para um caminho da aplicação web. */
  link: (path: string) => string;
  unsubscribeUrl: string;
  /** Link que confirma o e-mail (token gerado na hora do envio). */
  confirmUrl?: string;
  /** Só nos e-mails de promoção; sem ele, valem os números de exemplo. */
  promo?: PromoTemplateContext | null;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html?: string;
}

function hello(ctx: TemplateContext): string {
  return ctx.firstName ? `Oi, ${ctx.firstName}!` : 'Oi!';
}

function footer(ctx: TemplateContext): string {
  return (
    '\n\n—\nAndré\nEstoque Simples · estoquesimples.com.br\n\n' +
    `Você recebe estas mensagens porque criou uma conta no Estoque Simples. Para não receber mais: ${ctx.unsubscribeUrl}`
  );
}

/** Rodapé dos avisos de assinatura: sem descadastro (não é propaganda). */
function transactionalFooter(): string {
  return (
    '\n\n—\nAndré\nEstoque Simples · estoquesimples.com.br\n\n' +
    'Este é um aviso sobre a assinatura da sua empresa: ele chega mesmo para quem não recebe as dicas por e-mail.'
  );
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * E-mail do mutirão de confirmação: o único com visual (cores do site, sem
 * imagens, para não cair em promoções/spam). Um botão só; a segunda ação é um
 * link de texto. Frases revisadas com um crítico de marketing (10/12/2026).
 * A única urgência é a verdadeira: o link vale 7 dias.
 */
function confirmBlast(ctx: TemplateContext): RenderedEmail {
  const confirm = ctx.confirmUrl ?? ctx.link('/app/conta');
  const next = ctx.productCount > 0
    ? { lead: 'Depois, volte ao app e deixe o estoque em dia.', label: 'Voltar ao meu estoque', url: ctx.link('/app/estoque') }
    : { lead: 'Depois, abra o app e cadastre o primeiro produto. Já tem planilha? Dá para importar.', label: 'Cadastrar meu primeiro produto', url: ctx.link('/app/estoque?primeiro=1') };
  const subject = 'Falta 1 toque para proteger seu estoque';
  const title = 'Seu estoque não pode depender de um só celular.';
  const body = 'Você criou sua conta no Estoque Simples, mas falta confirmar o e-mail. É por ele que você recupera o acesso se trocar ou perder o celular.';
  const text =
    `${hello(ctx)}\n\n${title}\n\n${body}\n\nConfirmar meu e-mail (o link vale 7 dias):\n${confirm}\n\n${next.lead}\n${next.label}: ${next.url}` +
    footer(ctx);
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f4f7fa;${font};color:#1a2330">
<div style="display:none;max-height:0;overflow:hidden">Confirme o e-mail e não fique sem acesso se mudar de aparelho.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fa"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 4px 14px;font-size:17px;font-weight:700;color:#15537e">&#9632;&nbsp;Estoque Simples</td></tr>
<tr><td style="background:#15537e;border-radius:16px 16px 0 0;padding:32px 28px;color:#ffffff;font-size:28px;line-height:1.2;font-weight:800">${title}</td></tr>
<tr><td style="background:#ffffff;border:1px solid #dde4ec;border-top:0;border-radius:0 0 16px 16px;padding:28px">
<p style="margin:0 0 12px;font-size:16px;line-height:1.55">${escapeHtml(hello(ctx))}</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:#4a5868">${body}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#1c679d" style="border-radius:12px">
<a href="${escapeHtml(confirm)}" style="display:block;padding:16px 20px;color:#ffffff;font-size:17px;font-weight:700;text-decoration:none">Confirmar meu e-mail</a></td></tr></table>
<p style="margin:10px 0 24px;text-align:center;font-size:13px;color:#8a5a00"><strong>O link vale 7 dias.</strong></p>
<p style="margin:0;padding-top:20px;border-top:1px solid #e8eef4;font-size:15px;line-height:1.55;color:#4a5868">${next.lead}<br><a href="${escapeHtml(next.url)}" style="color:#1c679d;font-weight:700">${next.label} &rarr;</a></p>
</td></tr>
<tr><td style="padding:18px 6px;font-size:12px;line-height:1.5;color:#7a8796">André · Estoque Simples · <a href="https://estoquesimples.com.br" style="color:#7a8796">estoquesimples.com.br</a><br>Você recebe esta mensagem porque criou uma conta no Estoque Simples. <a href="${escapeHtml(ctx.unsubscribeUrl)}" style="color:#7a8796">Não receber mais</a>.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

const brl = (cents: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100).replace(/\u00a0/g, ' ');

const dayMonth = (date: Date): string =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(date);

/** "2026-12-20" → "20/12/2026". */
const dateBr = (value: string | null | undefined): string => {
  if (!value) return 'a próxima data de cobrança';
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
};

function campaignEmail(kind: 'bf2026_launch' | 'bf2026_today' | 'bf2026_last_day', ctx: TemplateContext): RenderedEmail {
  const p = ctx.promo ?? SAMPLE_PROMO;
  const off = Math.round((1 - p.yearlyPromoCents / p.yearlyFullCents) * 100);
  const until = dayMonth(p.endsAt);
  // Destaque no valor por mês do anual (é como o lojista compara preço), com o
  // total à vista sempre junto: nunca o "R$ 9,99" sem o valor cobrado.
  const perMonth = `${brl(Math.floor(p.yearlyPromoCents / 12))}/mês`;
  const total = `${brl(p.yearlyPromoCents)} à vista`;
  const subject =
    kind === 'bf2026_launch'
      ? `${p.label}: Estoque Simples por ${perMonth}`
      : kind === 'bf2026_today'
        ? `Reta final: anual a ${perMonth}`
        : `Último dia: ${perMonth} no anual`;
  // Texto simples não tem pré-cabeçalho: a 1ª linha é o que aparece na prévia da caixa de entrada.
  const preheader =
    kind === 'bf2026_last_day'
      ? `O cupom ${p.code} vale até 23h59 de hoje (${until}). Depois o anual volta a ${brl(p.yearlyFullCents)}.`
      : kind === 'bf2026_today'
        ? `${total} por 12 meses (de ${brl(p.yearlyFullCents)}). Cupom ${p.code} até ${until}.`
        : `Anual de ${brl(p.yearlyFullCents)} por ${total} com o cupom ${p.code}. Até ${until}.`;
  const opening =
    kind === 'bf2026_today'
      ? `Estamos na reta final da ${p.label}. `
      : kind === 'bf2026_last_day'
        ? `Último dia da ${p.label}: o desconto acaba hoje às 23h59. `
        : '';
  return {
    subject,
    text:
      `${preheader}\n\n` +
      `${hello(ctx)}\n\n` +
      opening +
      `Plano Equipe por ${perMonth} no anual: ${total}, de ${brl(p.yearlyFullCents)} (${off}% off). Produtos ilimitados, sua equipe e seus aparelhos sincronizados. Prefere pagar por mês? O 1º mês também sai com desconto.\n\n` +
      `Ativar com desconto: ${ctx.link(`/black-friday?cupom=${encodeURIComponent(p.code)}`)}` +
      footer(ctx),
  };
}

/**
 * Oferta de dezembro: o argumento é o lojista que trabalha sozinho (94% da
 * base), não a equipe. O valor por mês vem com o total à vista colado, como
 * na Black Friday, e o link abre a página Plano já com o cupom.
 */
function decemberEmail(kind: 'dez2026_launch' | 'dez2026_mid' | 'dez2026_last_day', ctx: TemplateContext): RenderedEmail {
  const p = ctx.promo ?? { ...SAMPLE_PROMO, label: 'Oferta de dezembro', code: 'DEZ26', yearlyPromoCents: 15990, monthlyFirstCents: 1999, endsAt: new Date('2027-01-01T02:59:59Z') };
  const off = Math.round((1 - p.yearlyPromoCents / p.yearlyFullCents) * 100);
  const until = dayMonth(p.endsAt);
  // Mesmo arredondamento da web (`PromotionsService.view`), para o valor bater.
  const perMonth = `${brl(Math.round(p.yearlyPromoCents / 12))}/mês`;
  const total = `${brl(p.yearlyPromoCents)} à vista`;
  const subject =
    kind === 'dez2026_launch'
      ? `Comece 2027 com o estoque em dia: ${perMonth} no anual`
      : kind === 'dez2026_mid'
        ? `Seu estoque sem limite por ${perMonth}`
        : `Último dia: anual a ${perMonth}`;
  const preheader =
    kind === 'dez2026_last_day'
      ? `O cupom ${p.code} vale até 23h59 de hoje (${until}). Depois o anual volta a ${brl(p.yearlyFullCents)}.`
      : `Plano Equipe anual de ${brl(p.yearlyFullCents)} por ${total} com o cupom ${p.code}. Até ${until}.`;
  const opening =
    kind === 'dez2026_last_day'
      ? 'Hoje é o último dia da oferta de dezembro. '
      : kind === 'dez2026_mid'
        ? 'Passando para lembrar da oferta de dezembro. '
        : 'Dezembro é quando o estoque mais gira, e janeiro é quando a gente descobre o que sobrou. ';
  const monthly = p.monthlyFirstCents ? ` Prefere pagar por mês? O 1º mês sai por ${brl(p.monthlyFirstCents)}, depois ${brl(p.monthlyFullCents)}/mês.` : '';
  return {
    subject,
    text:
      `${preheader}\n\n` +
      `${hello(ctx)}\n\n` +
      opening +
      `Com o plano Equipe você tem:\n` +
      '- produtos sem limite na nuvem (o grátis guarda 50);\n' +
      '- Análise Avançada: o que vende, o que está parado e quanto dinheiro está na prateleira;\n' +
      '- conferências de estoque ilimitadas, com histórico;\n' +
      '- celular e computador sempre iguais, e quem trabalha com você entra sem custo a mais.\n\n' +
      `Em dezembro, o anual sai por ${perMonth}: ${total}, de ${brl(p.yearlyFullCents)} (${off}% off).${monthly}\n\n` +
      `Assinar com desconto: ${ctx.link(`/app/plano?cupom=${encodeURIComponent(p.code)}`)}` +
      footer(ctx),
  };
}

function renewalEmail(kind: 'promo_renewal_monthly_d7' | 'promo_renewal_yearly_d15' | 'promo_renewal_yearly_d3', ctx: TemplateContext): RenderedEmail {
  const p = ctx.promo ?? SAMPLE_PROMO;
  const monthly = kind === 'promo_renewal_monthly_d7';
  const value = brl(p.nextChargeCents ?? (monthly ? p.monthlyFullCents : p.yearlyFullCents));
  const when = dateBr(p.nextDueDate);
  const company = ctx.workspaceName ? ` da ${ctx.workspaceName}` : '';
  return {
    subject: monthly ? `Sua próxima mensalidade do plano Equipe: ${value} em ${when}` : `Seu plano Equipe renova em ${when} por ${value}`,
    text:
      `${hello(ctx)}\n\n` +
      (monthly
        ? `O desconto da ${p.label} valeu para o 1º mês do plano Equipe${company}. A próxima mensalidade, em ${when}, será de ${value} (o preço normal), na mesma forma de pagamento.\n\n`
        : `O plano Equipe${company} foi contratado com o desconto da ${p.label} e renova em ${when} por ${value} ao ano (o preço normal), na mesma forma de pagamento.\n\n`) +
      'Para continuar, não precisa fazer nada. Se preferir cancelar a renovação, é só abrir Plano; o acesso continua até o fim do período já pago.\n\n' +
      `Ver o plano: ${ctx.link('/app/plano')}\n\n` +
      'Ficou alguma dúvida? É só responder este e-mail.' +
      transactionalFooter(),
  };
}

function confirmPs(ctx: TemplateContext): string {
  return ctx.emailVerified ? '' : `\n\nP.S.: ainda falta confirmar o seu e-mail (é o que permite convidar a sua equipe): ${ctx.link('/app/conta')}`;
}

export function renderLifecycleEmail(kind: LifecycleKind, ctx: TemplateContext): RenderedEmail {
  switch (kind) {
    case 'activation_d1':
      return {
        subject: 'Seu estoque está pronto (falta 1 passo)',
        text:
          `${hello(ctx)}\n\n` +
          'Vi que você criou a conta no Estoque Simples ontem, mas o estoque ainda está vazio.\n\n' +
          'Cadastrar o primeiro produto leva menos de um minuto: nome, quantidade e, se quiser, o estoque mínimo para ser avisado antes de acabar.\n\n' +
          `Cadastre agora: ${ctx.link('/app/estoque?primeiro=1')}\n\n` +
          'Ficou alguma dúvida? É só responder este e-mail.' +
          confirmPs(ctx) +
          footer(ctx),
      };
    case 'activation_d4':
      return {
        subject: 'Já controla o estoque numa planilha?',
        text:
          `${hello(ctx)}\n\n` +
          'Muita gente que chega ao Estoque Simples já tem a lista de produtos numa planilha ou num caderno.\n\n' +
          'Se for o seu caso, dá para trazer tudo de uma vez:\n' +
          '1. Abra "Importar" no menu\n' +
          '2. Escolha o arquivo (Excel ou CSV)\n' +
          '3. Confira as colunas e confirme\n\n' +
          `Importar agora: ${ctx.link('/app/importar')}\n\n` +
          'Como você controla o estoque hoje? Se me contar, eu te digo o jeito mais rápido de começar.' +
          confirmPs(ctx) +
          footer(ctx),
      };
    case 'activation_d8':
      return {
        subject: 'Posso te ajudar a começar?',
        text:
          `${hello(ctx)}\n\n` +
          'Esta é a minha última mensagem sobre isso, prometo.\n\n' +
          'Você criou a conta no Estoque Simples há uma semana e ainda não cadastrou nenhum produto. Normalmente é por um destes motivos:\n' +
          '- não deu tempo (acontece);\n' +
          '- não ficou claro por onde começar;\n' +
          '- o app não faz algo de que você precisa.\n\n' +
          'Qual foi o seu caso? Responda com uma linha: eu leio pessoalmente e te ajudo a configurar, ou anoto o que falta.\n\n' +
          `Se quiser tentar de novo agora: ${ctx.link('/app/estoque?primeiro=1')}` +
          footer(ctx),
      };
    case 'confirm_blast_2026_12':
      return confirmBlast(ctx);
    case 'confirm_email':
      return {
        subject: 'Confirme seu e-mail para chamar a equipe',
        text:
          `${hello(ctx)}\n\n` +
          `Que bom ver ${ctx.workspaceName ? `a ${ctx.workspaceName}` : 'a sua empresa'} com produtos no Estoque Simples!\n\n` +
          'Falta só confirmar o seu e-mail. Com ele confirmado, você pode convidar outras pessoas para trabalhar no mesmo estoque.\n\n' +
          `Confirmar: ${ctx.link('/app/conta')}` +
          footer(ctx),
      };
    case 'reengage_14d': {
      const low =
        ctx.lowStockCount && ctx.lowStockCount > 0
          ? `Pelo que está registrado, ${ctx.lowStockCount === 1 ? '1 produto está' : `${ctx.lowStockCount} produtos estão`} abaixo do estoque mínimo.\n\n`
          : '';
      return {
        subject: `${ctx.workspaceName ?? 'Seu estoque'}: o estoque está em dia?`,
        text:
          `${hello(ctx)}\n\n` +
          'Faz duas semanas que ninguém mexe no estoque por aqui. ' +
          low +
          'Uma conferida rápida com as entradas e saídas destes dias deixa tudo certo de novo, e o relatório de reposição mostra o que comprar.\n\n' +
          `Abrir o estoque: ${ctx.link('/app/estoque')}\n\n` +
          'Se parou de usar por algum motivo, me conta respondendo este e-mail? Ajuda muito a melhorar.' +
          footer(ctx),
      };
    }
    case 'limit_40':
      return {
        subject: `Você já cadastrou ${ctx.productCount} dos ${ctx.productLimit ?? 30} produtos grátis`,
        text:
          `${hello(ctx)}\n\n` +
          `${ctx.workspaceName ?? 'Sua empresa'} já tem ${ctx.productCount} produtos no Estoque Simples. O plano grátis guarda até ${ctx.productLimit ?? 30} na nuvem.\n\n` +
          'Antes de chegar lá, vale conhecer o plano Equipe: produtos sem limite, a Análise Avançada (o que vende, o que está parado e quanto dinheiro está na prateleira) e conferências ilimitadas. Se um dia alguém for te ajudar, entra sem custo a mais.\n\n' +
          `Ver o plano: ${ctx.link('/app/plano?origem=quase_limite_email')}\n\n` +
          'Tem alguma dúvida sobre o plano? Responda este e-mail.' +
          footer(ctx),
      };
    case 'promo_renewal_monthly_d7':
    case 'promo_renewal_yearly_d15':
    case 'promo_renewal_yearly_d3':
      return renewalEmail(kind, ctx);
    case 'bf2026_launch':
    case 'bf2026_today':
    case 'bf2026_last_day':
      return campaignEmail(kind, ctx);
    case 'dez2026_launch':
    case 'dez2026_mid':
    case 'dez2026_last_day':
      return decemberEmail(kind, ctx);
    case 'limit_50':
      return {
        subject: 'Seu estoque chegou ao limite do plano grátis',
        text:
          `${hello(ctx)}\n\n` +
          `${ctx.workspaceName ?? 'Sua empresa'} chegou aos ${ctx.productLimit ?? 30} produtos do plano grátis. Nada foi apagado e o app continua funcionando no aparelho, mas a cópia na nuvem fica pausada até você assinar o plano Equipe, que não tem limite de produtos.\n\n` +
          `Assinar: ${ctx.link('/app/plano?origem=limite_email')}\n\n` +
          'Se o valor estiver pesando agora, me responda: vejo o que dá para fazer.' +
          footer(ctx),
      };
  }
}
