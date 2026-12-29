/**
 * Catálogo de eventos de uso do produto.
 *
 * É a lista que o app Android e a futura versão web devem emitir, e a que o
 * painel usa para nomear as coisas. Um evento fora do catálogo continua sendo
 * aceito (o nome só precisa respeitar o formato `dominio.acao`) — o catálogo
 * documenta, não restringe, para que uma versão nova do app possa começar a
 * emitir algo antes de a API ser atualizada.
 *
 * Convenções:
 *   - nome em minúsculas, `dominio.acao`, no passado quando é um fato
 *     (`product.created`) e no presente quando é uma tela (`screen.viewed`);
 *   - `properties` só leva o que ajuda a entender o uso: tipo de movimento,
 *     nome da tela, quantidade de itens. Nunca nome de produto, valores em
 *     dinheiro do cliente, e-mail ou qualquer dado pessoal.
 */
export const AnalyticsEventName = {
  // Ciclo de vida do app
  APP_OPENED: 'app.opened',
  APP_INSTALL_ATTRIBUTED: 'app.install_attributed',
  REVIEW_PROMPTED: 'review.prompted',
  SCREEN_VIEWED: 'screen.viewed',

  // Conta (emitidos pela API; o app pode emitir os de intenção)
  LANDING_VIEWED: 'landing.viewed',
  ENTRY_VIEWED: 'entry.viewed',
  SIGNUP_GOOGLE_CLICKED: 'signup.google_clicked',
  SIGNUP_GOOGLE_ONETAP: 'signup.google_onetap',
  SIGNUP_GOOGLE_UNAVAILABLE: 'signup.google_unavailable',
  SIGNUP_EMAIL_EXPANDED: 'signup.email_expanded',
  SIGNUP_STARTED: 'signup.started',
  ACCOUNT_FORM_VIEWED: 'account_form.viewed',
  SIGNUP_SUBMITTED: 'signup.submitted',
  SIGNUP_FAILED: 'signup.failed',
  SIGNUP_PROMPT_VIEWED: 'signup.prompt_viewed',
  SIGNUP_PROMPT_CLICKED: 'signup.prompt_clicked',
  SYNC_REAUTH_PROMPT_VIEWED: 'sync.reauth_prompt_viewed',
  SYNC_REAUTH_PROMPT_CLICKED: 'sync.reauth_prompt_clicked',
  WORKSPACE_SWITCH_BLOCKED_PENDING: 'workspace.switch_blocked_pending',
  AUTH_PASSWORD_RESET_REQUESTED: 'auth.password_reset_requested',
  AUTH_PASSWORD_RESET_COMPLETED: 'auth.password_reset_completed',
  SIGNUP_PROMPT_DISMISSED: 'signup.prompt_dismissed',
  ONBOARDING_VIEWED: 'onboarding.viewed',
  ONBOARDING_NAME_SET: 'onboarding.name_set',
  ONBOARDING_NAME_SKIPPED: 'onboarding.name_skipped',
  ONBOARDING_NUDGE_SENT: 'onboarding.nudge_sent',
  USER_REGISTERED: 'user.registered',
  USER_LOGGED_IN: 'user.logged_in',
  USER_EMAIL_VERIFIED: 'user.email_verified',
  USER_DELETION_REQUESTED: 'user.deletion_requested',

  // Empresa e equipe
  WORKSPACE_CREATED: 'workspace.created',
  INVITE_SENT: 'invite.sent',
  INVITE_ACCEPTED: 'invite.accepted',

  // Estoque (emitidos pelo app; a API emite os de sincronização)
  PRODUCT_CREATED: 'product.created',
  PRODUCT_FORM_OPENED: 'product_form.opened',
  PRODUCT_FORM_ABANDONED: 'product_form.abandoned',
  PRODUCT_UPDATED: 'product.updated',
  PRODUCT_DELETED: 'product.deleted',
  MOVEMENT_CREATED: 'movement.created',
  MOVEMENT_CANCELLED: 'movement.cancelled',
  BULK_EDIT_APPLIED: 'bulk_edit.applied',
  BULK_DELETE_APPLIED: 'bulk_delete.applied',
  BARCODE_SCANNED: 'barcode.scanned',
  SEARCH_PERFORMED: 'search.performed',
  LOW_STOCK_FILTER_USED: 'low_stock.filter_used',

  // Clientes (opcional; app e web)
  CUSTOMER_CREATED: 'customer.created',
  CUSTOMER_UPDATED: 'customer.updated',
  CUSTOMER_DELETED: 'customer.deleted',
  CUSTOMER_SELECTED_ON_SALE: 'customer.selected_on_sale',
  CUSTOMERS_VIEWED: 'customers.viewed',
  CUSTOMERS_REPORT_VIEWED: 'customers.report_viewed',
  CUSTOMER_PERIOD: 'customer.period',

  // Controles opcionais do plano Equipe (app e web)
  OPTIONS_BATCHES: 'options.batches',
  OPTIONS_LOANS: 'options.loans',
  OPTIONS_VEHICLES: 'options.vehicles',
  OPTIONS_INTERNAL_USE: 'options.internal_use',
  LOAN_CREATED: 'loan.created',
  LOAN_RETURNED: 'loan.returned',
  LOANS_VIEWED: 'loans.viewed',
  VEHICLE_CREATED: 'vehicle.created',
  VEHICLE_SELECTED_ON_SALE: 'vehicle.selected_on_sale',
  VEHICLE_LOAD_STARTED: 'vehicle.load_started',
  VEHICLES_VIEWED: 'vehicles.viewed',

  // Relatórios, importação e exportação
  REPORT_GENERATED: 'report.generated',
  ANALYSIS_VIEWED: 'analysis.viewed',
  ANALYSIS_PREVIEW_VIEWED: 'analysis.preview_viewed',
  REORDER_VIEWED: 'reorder.viewed',
  REORDER_SHARED: 'reorder.shared',
  IMPORT_OPENED: 'import.opened',
  IMPORT_COMPLETED: 'import.completed',
  IMPORT_FAILED: 'import.failed',
  EXPORT_COMPLETED: 'export.completed',
  BACKUP_CREATED: 'backup.created',
  BACKUP_RESTORED: 'backup.restored',

  // Sincronização (emitidos pela API)
  SYNC_INITIAL_UPLOAD_COMPLETED: 'sync.initial_upload_completed',
  SYNC_PUSHED: 'sync.pushed',
  SYNC_PULLED: 'sync.pulled',
  SYNC_CONFLICT_RESOLVED: 'sync.conflict_resolved',

  // Assinatura
  PAYWALL_VIEWED: 'paywall.viewed',
  PAYWALL_WEB_OPENED: 'paywall.web_opened',
  PURCHASE_STARTED: 'purchase.started',
  PURCHASE_FAILED: 'purchase.failed',
  PURCHASE_COMPLETED: 'purchase.completed',
  CHECKOUT_OPENED: 'checkout.opened',
  CHECKOUT_FAILED: 'checkout.failed',
  CHECKOUT_CHARGE_VIEWED: 'checkout.charge_viewed',
  CHECKOUT_CODE_COPIED: 'checkout.code_copied',
  PLAY_CLICKED: 'play.clicked',
  SUBSCRIPTION_LINKED: 'subscription.linked',
  SUBSCRIPTION_STATE_CHANGED: 'subscription.state_changed',
  SUBSCRIPTION_CHECKOUT_STARTED: 'subscription.checkout_started',
  SUBSCRIPTION_CANCEL_REQUESTED: 'subscription.cancel_requested',

  // Promoções (Black Friday 2026: docs/black-friday-2026.md)
  PROMO_BANNER_VIEWED: 'promo.banner_viewed',
  PROMO_BANNER_CLICKED: 'promo.banner_clicked',
  PROMO_BANNER_DISMISSED: 'promo.banner_dismissed',
  PROMO_LANDING_VIEWED: 'promo.landing_viewed',
  // Convite do plano Equipe no fim das telas (docs/espaco-do-plano-equipe.md)
  PLAN_LIMIT_NEAR_VIEWED: 'plan_limit.near_viewed',
  PLAN_LIMIT_NEAR_CLICKED: 'plan_limit.near_clicked',
  PLAN_LIMIT_NEAR_DISMISSED: 'plan_limit.near_dismissed',
  UPGRADE_SLOT_VIEWED: 'upgrade_slot.viewed',
  UPGRADE_SLOT_CLICKED: 'upgrade_slot.clicked',
  COUPON_APPLIED: 'coupon.applied',
  COUPON_REDEEMED: 'coupon.redeemed',

  // Notificações
  LOW_STOCK_NOTIFIED: 'low_stock.notified',
  NOTIFICATION_PERMISSION_VIEWED: 'notification.permission_viewed',
  NOTIFICATION_PERMISSION_ANSWERED: 'notification.permission_answered',
  NOTIFICATION_OPENED: 'notification.opened',

  // Suporte (emitidos pela API)
  SUPPORT_TICKET_OPENED: 'support.ticket_opened',
  SUPPORT_MESSAGE_SENT: 'support.message_sent',
  SUPPORT_TICKET_RESOLVED: 'support.ticket_resolved',
  SUPPORT_TICKET_SUBMITTED: 'support.ticket_submitted',
  HELP_ARTICLE_OPENED: 'help.article_opened',
  HELP_SEARCHED: 'help.searched',
  PLANILHA_DOWNLOADED: 'planilha.downloaded',
  SEGMENT_MODEL_DOWNLOADED: 'modelo.downloaded',
  PLATFORM_PLAY_CLICKED: 'platform.play_clicked',
  PLATFORM_DEVICE_SELECTED: 'platform.device_selected',
  PLATFORM_INSTALL_CLICKED: 'platform.install_clicked',
  PLATFORM_INSTALL_VIDEO_PLAYED: 'platform.install_video_played',
  BLOG_POST_VIEWED: 'blog.post_viewed',
  BLOG_POST_SHARED: 'blog.post_shared',
  PLATFORM_WEB_APP_INSTALLED: 'platform.web_app_installed',

  // Identidade visual por empresa
  BRAND_UPDATED: 'brand.updated',
  BRAND_LOGO_UPLOADED: 'brand.logo_uploaded',
  BRAND_LOGO_REMOVED: 'brand.logo_removed',
  BRAND_RESET: 'brand.reset',
  BRAND_LOGIN_VIEWED: 'brand.login_viewed',
  BRAND_APPLIED: 'brand.applied',
} as const;

export type AnalyticsEventNameValue = (typeof AnalyticsEventName)[keyof typeof AnalyticsEventName];

export interface AnalyticsEventDefinition {
  name: AnalyticsEventNameValue;
  /** Quem emite: o app, a API, ou os dois. */
  source: 'app' | 'server' | 'both';
  description: string;
  /** Propriedades esperadas, para documentação e para o painel rotular. */
  properties?: Record<string, string>;
}

export const ANALYTICS_EVENT_CATALOG: AnalyticsEventDefinition[] = [
  { name: 'app.opened', source: 'app', description: 'Abriu o app ou a web (inclusive voltando de segundo plano). Conta como uso ativo no dia.', properties: { coldStart: 'sim = abriu do zero; não = voltou de segundo plano' } },
  { name: 'app.install_attributed', source: 'app', description: 'Origem da instalação pela Google Play (Install Referrer), enviada uma vez por aparelho. Mostra de onde vêm as instalações do Android, inclusive de quem nunca cria conta.', properties: { utm_source: 'origem (google-play = orgânico da loja; google = anúncio)', utm_medium: 'meio (organic, cpc…)', utm_campaign: 'campanha', utm_content: 'anúncio', has_click_id: 'boolean' } },
  { name: 'review.prompted', source: 'app', description: 'O app pediu avaliação na Google Play (uma vez, após 3 dias e 10 movimentações). A Play decide se mostra e não informa a nota.' },
  { name: 'screen.viewed', source: 'app', description: 'Uma tela do app ou da web foi aberta. Mostra por onde a pessoa navega.', properties: { screen: 'qual tela (nome da tela no app ou caminho na web)' } },
  { name: 'signup.started', source: 'app', description: 'Começou a preencher o cadastro (primeira digitação no formulário).' },
  { name: 'account_form.viewed', source: 'app', description: 'Tela de criar conta ou entrar aberta no app, sem sessão (app 60).', properties: { mode: 'criar | entrar (com que lado abriu)', origin: 'lista | primeiro_produto | barra | paywall | blog | outro' } },
  { name: 'signup.submitted', source: 'app', description: 'Tocou em "Criar conta" no app (app 60), com o formulário certo ou não.', properties: { origin: 'de onde veio' } },
  { name: 'signup.failed', source: 'app', description: 'O cadastro no app não passou (app 60). Só o motivo, nada do que foi digitado.', properties: { reason: 'nome | email | senha | código do erro da API | inesperado', origin: 'de onde veio' } },
  { name: 'signup.prompt_viewed', source: 'app', description: 'Convite a criar conta mostrado a quem usa o app sem conta (aviso na lista, a partir de 5 produtos).', properties: { surface: 'lista | barra', products: 'quantos produtos a pessoa já tem' } },
  { name: 'signup.prompt_clicked', source: 'app', description: 'Tocou no convite a criar conta (aviso na lista ou nuvem cortada na barra).', properties: { surface: 'lista | barra' } },
  { name: 'sync.reauth_prompt_viewed', source: 'app', description: 'Viu o aviso "Sua sessão terminou": sessão encerrada sozinha com dados ainda vinculados a uma empresa (v51).', properties: { surface: 'lista' } },
  { name: 'sync.reauth_prompt_clicked', source: 'app', description: 'Tocou para entrar de novo depois de a sessão terminar sozinha (v51).', properties: { surface: 'lista | barra' } },
  { name: 'workspace.switch_blocked_pending', source: 'app', description: 'Entrou em outra empresa com alterações da anterior ainda sem enviar: o app avisou antes de esvaziar o aparelho (v52).' },
  { name: 'auth.password_reset_requested', source: 'app', description: 'Pediu pelo app o e-mail de "Esqueci minha senha" (v53).' },
  { name: 'auth.password_reset_completed', source: 'app', description: 'Criou a senha nova pelo app com o código do e-mail (v53).' },
  { name: 'signup.prompt_dismissed', source: 'app', description: 'Fechou o aviso de que o estoque está só no aparelho (desde a v47 volta em 3, 7, 15 e depois 30 dias).', properties: { surface: 'lista | primeiro_produto', dismissals: 'quantas vezes já fechou, contando esta (v47+)' } },
  { name: 'landing.viewed', source: 'app', description: 'Página inicial aberta (web, sem cookie).', properties: { ref: 'família de quem enviou: chatgpt | perplexity | claude | gemini | copilot | google | bing | duckduckgo | social | outro (ausente = direto)', utm_source: 'origem', utm_medium: 'meio', utm_campaign: 'campanha', utm_content: 'anúncio', has_click_id: 'boolean' } },
  { name: 'entry.viewed', source: 'app', description: 'Primeira página pública aberta na aba (blog, ajuda, planilha, plataformas...; a home manda landing.viewed). Sem cookie.', properties: { page: 'caminho de entrada, sem query', ref: 'família de quem enviou a visita (ausente = direto)', utm_source: 'origem', utm_medium: 'meio', utm_campaign: 'campanha', has_click_id: 'boolean' } },
  { name: 'signup.google_clicked', source: 'app', description: 'Tocou em "Continuar com o Google" (web).', properties: { page: 'caminho da tela' } },
  { name: 'signup.google_onetap', source: 'app', description: 'Escolheu a conta no One Tap do Google (web).', properties: { page: 'caminho da tela' } },
  { name: 'signup.google_unavailable', source: 'app', description: 'Botão do Google não mostrado (navegador interno de app, bloqueio).', properties: { reason: 'in_app | load_failed', page: 'caminho' } },
  { name: 'signup.email_expanded', source: 'app', description: 'Abriu o formulário de cadastro por e-mail (recolhido quando o Google está disponível).', properties: { page: 'caminho' } },
  { name: 'user.registered', source: 'server', description: 'Conta criada.', properties: { origin: 'direto | convite', method: 'google (ausente = e-mail e senha)', utm_campaign: 'campanha (cadastro web vindo de campanha)', has_click_id: 'boolean' } },
  { name: 'onboarding.viewed', source: 'app', description: 'Tela de boas-vindas pós-cadastro web exibida.', properties: { segment: 'segmento do anúncio, se houver' } },
  { name: 'onboarding.name_set', source: 'app', description: 'Deu nome à empresa nas boas-vindas.', properties: { segment: 'segmento escolhido ou do anúncio' } },
  { name: 'onboarding.name_skipped', source: 'app', description: 'Pulou o nome da empresa nas boas-vindas (fica "Minha empresa").', properties: { segment: 'segmento escolhido ou do anúncio' } },
  { name: 'onboarding.nudge_sent', source: 'server', description: 'E-mail único de lembrete do primeiro produto enviado (24h sem produto).' },
  { name: 'user.logged_in', source: 'server', description: 'Entrou na conta (e-mail e senha ou Google).', properties: { platform: 'android | web', method: 'google (ausente = e-mail e senha)', linked: 'sim = o Google foi ligado a uma conta de e-mail que já existia' } },
  { name: 'user.email_verified', source: 'server', description: 'Confirmou o e-mail pelo link enviado (ou entrou com o Google, que já confirma).' },
  { name: 'user.deletion_requested', source: 'server', description: 'Exclusão de conta solicitada.' },
  { name: 'workspace.created', source: 'server', description: 'Empresa criada.', properties: { automatic: 'boolean (criada no cadastro web)' } },
  { name: 'invite.sent', source: 'server', description: 'Convite enviado.', properties: { roleKey: 'papel' } },
  { name: 'invite.accepted', source: 'server', description: 'Convite aceito.', properties: { roleKey: 'papel', newAccount: 'boolean' } },
  { name: 'product.created', source: 'app', description: 'Produto cadastrado.', properties: { withPhoto: 'boolean', withBarcode: 'boolean', quick: 'sim = pelo cadastro rápido (app 60)' } },
  { name: 'product_form.opened', source: 'app', description: 'Cadastro de produto aberto.', properties: { mode: 'rapido | completo (app 60)', quickGroup: 'boolean: o aparelho está no grupo que vê o cadastro rápido (app 60)', origin: 'vazio | novo | rapido' } },
  { name: 'product_form.abandoned', source: 'app', description: 'Formulário de cadastro fechado sem salvar (quanto a pessoa preencheu antes de desistir).', properties: { fields_filled: 'campos com conteúdo (0 a 13)', duration_ms: 'tempo na tela' } },
  { name: 'product.updated', source: 'app', description: 'Editou um produto já cadastrado.' },
  { name: 'product.deleted', source: 'app', description: 'Produto excluído.' },
  { name: 'movement.created', source: 'app', description: 'Movimentação registrada.', properties: { type: 'entrada | saida | ajuste' } },
  { name: 'movement.cancelled', source: 'app', description: 'Movimentação cancelada.' },
  { name: 'bulk_edit.applied', source: 'app', description: 'Edição em massa aplicada.', properties: { count: 'itens' } },
  { name: 'bulk_delete.applied', source: 'app', description: 'Produtos excluídos em massa (web).', properties: { count: 'itens' } },
  { name: 'barcode.scanned', source: 'app', description: 'Código de barras lido.', properties: { found: 'boolean' } },
  { name: 'search.performed', source: 'app', description: 'Busca na lista de produtos.', properties: { results: 'quantidade' } },
  { name: 'low_stock.filter_used', source: 'app', description: 'Filtro "Estoque baixo" acionado.' },
  { name: 'customer.created', source: 'app', description: 'Cliente cadastrado (pela lista ou na hora da saída).', properties: { from: 'list | sale' } },
  { name: 'customer.updated', source: 'app', description: 'Dados de um cliente alterados.' },
  { name: 'customer.deleted', source: 'app', description: 'Cliente excluído (as vendas continuam no histórico).' },
  { name: 'customer.selected_on_sale', source: 'app', description: 'Saída registrada com cliente escolhido.' },
  { name: 'customers.viewed', source: 'app', description: 'Lista de clientes aberta.', properties: { customers: 'quantidade' } },
  { name: 'customers.report_viewed', source: 'app', description: 'Relatório de clientes aberto.', properties: { period: 'today | 7d | 30d | 90d | year | lastYear | all | custom' } },
  { name: 'customer.period', source: 'app', description: 'Período trocado na ficha ou no relatório de clientes (app 55).', properties: { screen: 'customer_detail | customer_report', period: 'chave do atalho ou datas' } },
  { name: 'options.batches', source: 'app', description: 'Lote e validade ligado ou desligado em Opções.', properties: { enabled: 'boolean' } },
  { name: 'options.loans', source: 'app', description: 'Empréstimo e devolução ligado ou desligado em Opções.', properties: { enabled: 'boolean' } },
  { name: 'options.vehicles', source: 'app', description: 'Caminhões ligado ou desligado em Opções.', properties: { enabled: 'boolean' } },
  { name: 'options.internal_use', source: 'app', description: 'Uso interno (funcionário e retirada) ligado ou desligado em Opções.', properties: { enabled: 'boolean' } },
  { name: 'loan.created', source: 'app', description: 'Saída registrada como empréstimo.', properties: { has_due: 'boolean' } },
  { name: 'loan.returned', source: 'app', description: 'Devolução registrada.', properties: { partial: 'boolean' } },
  { name: 'loans.viewed', source: 'app', description: 'Tela de empréstimos aberta.', properties: { open: 'quantidade', overdue: 'quantidade' } },
  { name: 'vehicle.created', source: 'app', description: 'Caminhão cadastrado.', properties: { has_limit: 'boolean' } },
  { name: 'vehicle.selected_on_sale', source: 'app', description: 'Saída registrada com caminhão.', properties: { overweight: 'boolean' } },
  { name: 'vehicle.load_started', source: 'app', description: 'Carga fechada: o caminhão saiu.' },
  { name: 'vehicles.viewed', source: 'app', description: 'Tela de caminhões aberta.', properties: { vehicles: 'quantidade' } },
  { name: 'report.generated', source: 'app', description: 'Relatório gerado.', properties: { format: 'pdf | texto' } },
  { name: 'analysis.viewed', source: 'app', description: 'Análise de estoque aberta.' },
  { name: 'analysis.preview_viewed', source: 'app', description: 'Prévia da Análise Avançada (plano gratuito) com os números do próprio estoque.', properties: { surface: 'web | android', hasNumbers: 'se havia algo a mostrar', stalled: 'produtos parados', runningOut: 'produtos que acabam em 15 dias' } },
  { name: 'reorder.viewed', source: 'app', description: 'Lista de reposição aberta.', properties: { origin: 'menu | relatorios | notificacao', items: 'quantidade', suppliers: 'quantidade' } },
  { name: 'reorder.shared', source: 'app', description: 'Pedido de reposição enviado (WhatsApp ou outro app).', properties: { kind: 'fornecedor | todos' } },
  { name: 'import.opened', source: 'app', description: 'Importador aberto por "Já tenho uma planilha", na lista vazia (app 60).', properties: { origin: 'vazio' } },
  { name: 'import.completed', source: 'app', description: 'Importação concluída (pelo menos um produto ou movimentação aplicado).', properties: { format: 'csv | json | db', count: 'produtos criados + atualizados', movements: 'movimentações importadas', failed: 'linhas com erro' } },
  { name: 'import.failed', source: 'app', description: 'Importação não aplicou nada (arquivo recusado, ilegível ou sem linha aproveitável).', properties: { format: 'csv | json | db', reason: 'sem_cabecalho | arquivo_vazio | json_estranho | arquivo_invalido | erro_de_leitura | nada_aplicado', failed: 'linhas com erro' } },
  { name: 'export.completed', source: 'both', description: 'Exportação concluída.', properties: { format: 'csv | json | pdf | csv-produtos | csv-movimentacoes | csv-historico (histórico filtrado da web)', rows: 'n (csv-historico)', filtered: 'boolean (csv-historico)' } },
  { name: 'backup.created', source: 'app', description: 'Backup local criado.' },
  { name: 'backup.restored', source: 'app', description: 'Backup local restaurado.' },
  { name: 'sync.initial_upload_completed', source: 'server', description: 'Carga inicial concluída.', properties: { products: 'n', movements: 'n' } },
  { name: 'sync.pushed', source: 'server', description: 'O aparelho enviou alterações de estoque para a nuvem (sincronização).', properties: { operations: 'n', rejected: 'n', conflicts: 'n' } },
  { name: 'sync.pulled', source: 'server', description: 'O aparelho baixou da nuvem alterações feitas em outro aparelho ou na web.', properties: { changes: 'n' } },
  { name: 'sync.conflict_resolved', source: 'server', description: 'Conflito resolvido pelo usuário.', properties: { choice: 'meu | servidor | restaurar' } },
  { name: 'paywall.viewed', source: 'app', description: 'Tela de assinatura exibida.', properties: { trigger: 'de onde veio' } },
  { name: 'paywall.web_opened', source: 'app', description: 'Android mandou assinar pela web porque a conta Google já assina pela Play para outra empresa (a Play aceita uma assinatura por conta).', properties: { reason: 'already_owned' } },
  { name: 'purchase.started', source: 'app', description: 'Fluxo de compra iniciado.', properties: { cycle: 'MONTHLY | YEARLY (app 60)', offer: 'oferta, se houver' } },
  { name: 'play.clicked', source: 'app', description: 'Clicou no link da Google Play numa página do site (com a origem do anúncio no referrer).', properties: { page: 'página de onde saiu', ref: 'família de quem enviou a visita', utm_source: 'origem de campanha, se houver' } },
  { name: 'checkout.opened', source: 'app', description: 'Janela de assinatura da web aberta (escolha de ciclo e pagamento).', properties: { origin: 'de onde veio (plano, limite_produtos, equipe…)' } },
  { name: 'checkout.failed', source: 'app', description: 'Contratação pela web não gerou a fatura (erro de validação ou da API).', properties: { reason: 'campo ou código do erro' } },
  { name: 'checkout.charge_viewed', source: 'app', description: 'Pix ou boleto mostrado na página do plano, pronto para pagar.', properties: { method: 'PIX | BOLETO' } },
  { name: 'checkout.code_copied', source: 'app', description: 'Copiou o código do Pix ou do boleto (ou abriu o PDF) na página do plano.', properties: { method: 'PIX | BOLETO', kind: 'code | pdf' } },
  { name: 'purchase.completed', source: 'app', description: 'Pagamento da assinatura confirmado e plano Equipe liberado (web pelo Asaas; Android quando a compra da Google Play é vinculada).', properties: { cycle: 'MONTHLY | SEMIANNUALLY | YEARLY (web e app 60)', value: 'valor cobrado em reais (web)', source: 'app | background (Android: na tela ou pela tarefa em segundo plano)' } },
  { name: 'purchase.failed', source: 'app', description: 'Compra não concluída.', properties: { reason: 'user_canceled | billing_error | launch | already_owned (conta Google já assina para outra empresa)', code: 'código do Billing' } },
  { name: 'subscription.linked', source: 'server', description: 'Assinatura vinculada à empresa.', properties: { planKey: 'plano', state: 'estado' } },
  { name: 'subscription.state_changed', source: 'server', description: 'Estado da assinatura mudou.', properties: { from: 'estado', to: 'estado' } },
  { name: 'low_stock.notified', source: 'app', description: 'Notificação de estoque baixo exibida.', properties: { count: 'produtos' } },
  { name: 'notification.permission_viewed', source: 'app', description: 'O app explicou o aviso de estoque baixo e ofereceu ligar as notificações (app 60).', properties: { trigger: 'minimo | estoque_baixo' } },
  { name: 'notification.permission_answered', source: 'app', description: 'Resposta à oferta de ligar as notificações (app 60).', properties: { granted: 'boolean', step: 'convite | sistema | configuracoes' } },
  { name: 'notification.opened', source: 'app', description: 'Notificação tocada.' },
  { name: 'support.ticket_opened', source: 'server', description: 'Solicitação de suporte aberta pelo app.', properties: { category: 'question | problem | suggestion | billing | account | other', signedIn: 'boolean' } },
  { name: 'support.message_sent', source: 'server', description: 'Usuário escreveu numa solicitação já aberta.' },
  { name: 'support.ticket_resolved', source: 'server', description: 'Solicitação encerrada.', properties: { by: 'user | admin' } },
  { name: 'help.article_opened', source: 'app', description: 'Resposta aberta na central de ajuda (app ou web).', properties: { article: 'id do artigo em packages/help' } },
  { name: 'platform.play_clicked', source: 'app', description: 'Clicou em baixar na Google Play, na página Plataformas da web.' },
  { name: 'platform.device_selected', source: 'app', description: 'Escolheu o aparelho no passo a passo de instalar o web app.', properties: { device: 'ios | android | desktop | mac' } },
  { name: 'platform.install_clicked', source: 'app', description: 'Clicou em "Instalar agora" (navegador com instalação em um clique).', properties: { device: 'ios | android | desktop | mac' } },
  { name: 'platform.install_video_played', source: 'app', description: 'Deu play no vídeo de como instalar o web app, na página Plataformas.' },
  { name: 'blog.post_viewed', source: 'app', description: 'Abriu um post do blog (web ou app).', properties: { slug: 'endereço do post', category: 'categoria', origem: 'chatgpt | perplexity | claude | gemini | copilot | google | bing | duckduckgo | social | direto | interno | outro (só na web)' } },
  { name: 'blog.post_shared', source: 'app', description: 'Compartilhou um post do blog.', properties: { slug: 'endereço do post', via: 'whatsapp | share' } },
  { name: 'platform.web_app_installed', source: 'app', description: 'O navegador confirmou a instalação do web app.' },
  { name: 'planilha.downloaded', source: 'server', description: 'Alguém baixou a planilha gratuita de /planilha-de-controle-de-estoque. Contado no servidor, ao entregar o arquivo: a página não tem script nem cookie.', properties: { referer: 'de onde veio o clique (host), quando o navegador informa' } },
  { name: 'modelo.downloaded', source: 'server', description: 'Baixou um modelo (CSV ou ficha em PDF) de uma página por tipo de negócio. Contado no servidor, ao entregar o arquivo.', properties: { file: 'nome do arquivo', referer: 'de onde veio o clique (host), quando o navegador informa' } },
  { name: 'help.searched', source: 'app', description: 'Busca feita na central de ajuda. O termo vai junto quando é mesmo uma dúvida; com cara de dado pessoal (e-mail, telefone, link) ou longo demais, sai só a contagem.', properties: { results: 'quantidade', term: 'o que foi buscado, em minúsculas (ausente quando descartado)' } },
  { name: 'support.ticket_submitted', source: 'app', description: 'Usuário tocou em enviar na tela de nova solicitação.', properties: { category: 'categoria escolhida' } },
  { name: 'subscription.checkout_started', source: 'server', description: 'Contratação do plano iniciada pela web (Asaas).', properties: { provider: 'asaas', cycle: 'MONTHLY | SEMIANNUALLY | YEARLY', billingType: 'forma de pagamento' } },
  { name: 'brand.updated', source: 'server', description: 'Empresa salvou a identidade visual.', properties: { colors: 'quantas cores personalizadas (0-3)', font: 'default | serif', hasLogo: 'boolean' } },
  { name: 'brand.logo_uploaded', source: 'server', description: 'Empresa enviou o logotipo.', properties: { bytes: 'tamanho guardado' } },
  { name: 'brand.logo_removed', source: 'server', description: 'Empresa removeu o logotipo.' },
  { name: 'brand.reset', source: 'server', description: 'Empresa voltou ao visual padrão.' },
  { name: 'brand.login_viewed', source: 'app', description: 'Abriu a tela de entrada personalizada de uma empresa (sem identificar a empresa no evento).' },
  { name: 'brand.applied', source: 'app', description: 'Cliente aplicou a identidade visual da empresa.', properties: { platform: 'web | android' } },
  { name: 'subscription.cancel_requested', source: 'server', description: 'Proprietário cancelou a renovação pela web.', properties: { provider: 'asaas' } },
  { name: 'promo.banner_viewed', source: 'app', description: 'Faixa ou cartão de promoção exibido (web ou Android).', properties: { surface: 'web_topo | web_plano | web_limite | android_cartao', campaign: 'código da campanha (ex.: BF26)' } },
  { name: 'promo.banner_clicked', source: 'app', description: 'Tocou na faixa ou no cartão de promoção.', properties: { surface: 'web_topo | web_plano | web_limite | android_cartao', campaign: 'código da campanha' } },
  { name: 'promo.banner_dismissed', source: 'app', description: 'Fechou a faixa ou o cartão de promoção.', properties: { surface: 'web_topo | web_plano | web_limite | android_cartao', campaign: 'código da campanha' } },
  { name: 'promo.landing_viewed', source: 'app', description: 'Abriu a página pública da campanha (/black-friday).', properties: { campaign: 'código da campanha', coupon: 'cupom do link, se houver' } },
  { name: 'plan_limit.near_viewed', source: 'app', description: 'Aviso de que a empresa usa 80% ou mais do teto de produtos do plano gratuito (app 60).', properties: { used: 'produtos', limit: 'teto da empresa', step: '80 | 90 | 100' } },
  { name: 'plan_limit.near_clicked', source: 'app', description: 'Tocou no aviso de teto próximo (abre o plano Equipe).', properties: { used: 'produtos', limit: 'teto da empresa', step: '80 | 90 | 100' } },
  { name: 'plan_limit.near_dismissed', source: 'app', description: 'Fechou o aviso de teto próximo (volta só no degrau seguinte).', properties: { used: 'produtos', limit: 'teto da empresa', step: '80 | 90 | 100' } },
  { name: 'upgrade_slot.viewed', source: 'app', description: 'Convite do plano Equipe no fim da tela entrou na área visível (plano gratuito).', properties: { screen: 'estoque | historico | relatorios' } },
  { name: 'upgrade_slot.clicked', source: 'app', description: 'Tocou no convite do plano Equipe no fim da tela.', properties: { screen: 'estoque | historico | relatorios' } },
  { name: 'coupon.applied', source: 'app', description: 'Aplicou um cupom na contratação pela web (antes de pagar).', properties: { code: 'código do cupom', cycle: 'MONTHLY | YEARLY' } },
  { name: 'coupon.redeemed', source: 'server', description: 'Cupom resgatado: a 1ª cobrança da assinatura com cupom foi paga.', properties: { code: 'código do cupom', cycle: 'MONTHLY | YEARLY', valueCents: 'valor promocional pago, em centavos' } },
];

/** Formato aceito para nomes de evento (o mesmo CHECK do banco). */
export const EVENT_NAME_PATTERN = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/;

/**
 * Funil padrão do produto: da instalação à assinatura. Cada etapa é um
 * evento; o painel conta usuários (ou instalações) que passaram por cada uma
 * no período. Extensível: acrescentar uma etapa é acrescentar uma linha.
 */
export const DEFAULT_FUNNEL: Array<{ key: string; label: string; event: AnalyticsEventNameValue }> = [
  { key: 'opened', label: 'Abriu o app', event: 'app.opened' },
  { key: 'registered', label: 'Criou conta', event: 'user.registered' },
  { key: 'workspace', label: 'Criou empresa', event: 'workspace.created' },
  { key: 'uploaded', label: 'Enviou o estoque', event: 'sync.initial_upload_completed' },
  { key: 'subscribed', label: 'Assinou', event: 'subscription.linked' },
];
