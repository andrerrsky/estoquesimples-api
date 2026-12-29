/**
 * Contratos da API usados pela aplicação web. Espelham os schemas do
 * backend (apps/api/src/modules/**); quando um contrato mudar lá, muda aqui.
 */

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  status?: string;
  createdAt: string;
  /** Contas criadas com o Google não têm senha até criarem uma. */
  hasPassword?: boolean;
  signupMethod?: 'email' | 'google';
}

export interface WebAuth {
  accessToken: string;
  /** Segundos até o access token expirar. */
  expiresIn: number;
  refreshExpiresAt: string;
  sessionId: string;
  deviceId: string | null;
  user: User;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: RoleKey;
  /** `suspended`: a pessoa segue na empresa, mas sem acesso até ser reativada. */
  status: 'active' | 'suspended';
  isOwner: boolean;
  memberCount: number;
  /** Identificador da URL de entrada da empresa (`/<slug>/entrar`). */
  brandSlug: string | null;
  createdAt: string;
}

export interface WorkspaceDetail {
  id: string;
  name: string;
  settings: { currencySymbol?: string; trackBatches?: boolean; trackLoans?: boolean; trackVehicles?: boolean; trackSignatures?: boolean; internalUse?: boolean } & Record<string, unknown>;
  ownerUserId: string;
  createdAt: string;
  role: RoleKey;
  isOwner: boolean;
  permissions: string[];
}

export type RoleKey = 'proprietario' | 'administrador' | 'gerente' | 'operador' | 'consulta';

export interface Entitlement {
  workspaceId: string;
  /** Assinatura paga valendo (plano Equipe). */
  active: boolean;
  planKey: string;
  state: SubscriptionState;
  /** Origem da assinatura em vigor; `null` no plano gratuito. */
  provider: 'google_play' | 'asaas' | null;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  autoRenewing: boolean;
  features: Record<string, { enabled: boolean; limit: number | null }>;
  syncAllowed: boolean;
  limits: { products: number | null; members: number | null; images: number | null; customers?: number | null };
  /** `images`: espaço de fotos em uso, em MB. */
  usage: { products: number; members: number; images: number; customers?: number };
  /** Identidade visual a aplicar; `active=false` = visual padrão. */
  branding: BrandingView;
}

export interface BrandTheme {
  primary: string;
  primaryDark: string;
  primaryPressed: string;
  primarySoft: string;
  primaryTint: string;
  onPrimary: string;
  /** Ausentes em respostas antigas: o cliente usa a própria cor principal. */
  primaryInk?: string;
  primaryInkDark?: string;
  accent: string;
  text: string;
  textMuted: string;
  font: 'default' | 'serif';
}

export interface BrandLogo {
  url: string;
  hash: string;
  width: number;
  height: number;
}

export interface BrandingView {
  eligible: boolean;
  active: boolean;
  slug: string | null;
  version: number;
  displayName: string | null;
  loginPath: string | null;
  theme: BrandTheme | null;
  logo: BrandLogo | null;
  loginTitle?: string | null;
  loginSubtitle?: string | null;
}

export interface BrandConfig {
  slug: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  textColor: string | null;
  font: 'default' | 'serif';
  loginTitle: string | null;
  loginSubtitle: string | null;
  logo: BrandLogo | null;
  blocked: boolean;
  blockedReason: string | null;
  version: number;
  updatedAt: string | null;
}

export type SubscriptionState =
  | 'sem_assinatura'
  | 'pendente'
  | 'ativa'
  | 'carencia'
  | 'suspensa'
  | 'cancelada_mas_ativa'
  | 'expirada'
  | 'reembolsada'
  | 'substituida';

export interface Product {
  id: string;
  name: string;
  description: string | null;
  quantity: number;
  unitValue: number;
  /** Preço de custo por unidade; `null` = não informado (fica fora das contas de lucro). */
  unitCost: number | null;
  /** Peso de uma unidade em kg; `null` = não informado. */
  unitWeightKg: number | null;
  minStock: number;
  unit: string | null;
  category: string | null;
  supplier: string | null;
  location: string | null;
  sku: string | null;
  barcode: string | null;
  /** Imagem do produto (SHA-256 do conteúdo); `null` = sem foto. */
  photoHash: string | null;
  rev: number;
  lowStock: boolean;
  outOfStock: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Resposta do cadastro: o produto e se ele é o primeiro que a empresa já teve. */
export interface CreatedProduct extends Product {
  firstProduct: boolean;
}

export type ProductFields = Pick<
  Product,
  'name' | 'description' | 'unitValue' | 'unitCost' | 'minStock' | 'unit' | 'category' | 'supplier' | 'location' | 'sku' | 'barcode' | 'photoHash'
>;

export interface UploadedImage {
  hash: string;
  contentType: string;
  bytes: number;
  width: number;
  height: number;
  created: boolean;
}

export interface ProductList {
  items: Product[];
  page: number;
  pageSize: number;
  total: number;
  counts: { all: number; lowStock: number };
}

export interface Facets {
  categories: Array<{ value: string; count: number }>;
  suppliers: Array<{ value: string; count: number }>;
  units: Array<{ value: string; count: number }>;
  locations: Array<{ value: string; count: number }>;
  uncategorized: number;
  defaultUnits: string[];
}

export type MovementType =
  | 'entrada'
  | 'saida'
  | 'ajuste'
  | 'cadastro'
  | 'importacao'
  | 'edicao'
  | 'cancelamento'
  | 'venda'
  | 'compra';

export interface Movement {
  id: string;
  productId: string | null;
  productName: string;
  productDeleted: boolean;
  unit: string | null;
  type: MovementType | (string & {});
  /** Com sinal: negativo reduz o estoque. */
  quantity: number;
  note: string | null;
  occurredAt: string;
  recordedAt: string;
  lateEntry: boolean;
  reversesMovementId: string | null;
  reversedBy: string | null;
  balanceAfter: number | null;
  createdByName: string | null;
  canCancel: boolean;
  /** Lote da mercadoria; só as entradas de quem usa o controle de validade. */
  batchCode: string | null;
  /** Dias de calendário (`YYYY-MM-DD`): a validade impressa não tem fuso. */
  manufacturedOn: string | null;
  expiresOn: string | null;
  /** Cliente da saída (e do estorno dela); o nome é o guardado na venda. */
  customerId?: string | null;
  customerName?: string | null;
  /** Valor unitário do produto no momento da saída. */
  unitValue?: number | null;
  /** Empréstimo: com quem está. Preenchido também na devolução. */
  loanTo?: string | null;
  loanDueOn?: string | null;
  /** Na devolução, a saída que está voltando. */
  loanMovementId?: string | null;
  /** Quem retirou o que não volta; no empréstimo, o nome é `loanTo`. */
  takenBy?: string | null;
  /** Há assinatura guardada para esta saída. */
  signed?: boolean;
  vehicleId?: string | null;
  vehicleName?: string | null;
  weightKg?: number | null;
}

/** Item emprestado: a saída menos o que já voltou. */
export interface Loan {
  id: string;
  productId: string | null;
  productName: string;
  unit: string | null;
  loanTo: string;
  dueOn: string | null;
  /** Dias até a data combinada, no fuso da loja; negativo = atrasado. */
  daysLeft: number | null;
  overdue: boolean;
  occurredAt: string;
  note: string | null;
  signed: boolean;
  createdByName: string | null;
  quantity: number;
  returned: number;
  pending: number;
  lastReturnAt: string | null;
  canReturn: boolean;
}

export interface LoanPage extends Page<Loan> {
  summary: { open: number; overdue: number; people: number; total: number };
}

export interface Vehicle {
  id: string;
  name: string;
  plate: string | null;
  /** Quanto aguenta, em kg; `null` = sem limite informado. */
  maxWeightKg: number | null;
  note: string | null;
  /** Carga em aberto: as saídas de hoje desde a última "nova carga". */
  load: { startedAt: string | null; items: number; weightKg: number; itemsWithoutWeight: number; overweight: boolean };
}

export interface VehicleDetail extends Vehicle {
  loadItems: Array<{ id: string; productName: string; unit: string | null; quantity: number; weightKg: number | null; customerName: string | null; occurredAt: string | null }>;
}

/** Cliente da empresa, com o que já comprou (saídas não estornadas). */
export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  document: string | null;
  note: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  purchases: number;
  units: number;
  value: number;
  lastPurchaseAt: string | null;
}

export interface CustomerDetail extends Customer {
  /** Compras, unidades, valor e produtos são deste período. */
  range: ReportRange;
  /** Compras de sempre: diz se o vazio é do período ou do cliente. */
  lifetimePurchases: number;
  firstPurchaseAt: string | null;
  topProducts: Array<{ productId: string | null; productName: string; unit: string | null; purchases: number; units: number; value: number }>;
}

export interface CustomerRank {
  id: string;
  name: string;
  purchases: number;
  units: number;
  value: number;
  lastPurchaseAt: string | null;
}

export interface CustomerReport {
  period: ReportPeriod;
  range: ReportRange;
  customers: number;
  totals: {
    sales: number;
    units: number;
    value: number;
    salesWithCustomer: number;
    valueWithCustomer: number;
    buyingCustomers: number;
    averageTicket: number;
  };
  top: CustomerRank[];
  bottom: CustomerRank[];
  ranking: CustomerRank[];
  daily: Array<{ day: string; sales: number; value: number; salesWithCustomer: number }>;
  inactive: Array<{ id: string; name: string; purchases: number; lastPurchaseAt: string | null }>;
}

/**
 * Um lote em estoque, como a API calcula (FEFO sobre o saldo do produto).
 * Não existe tabela de lotes: nada aqui é editável por si.
 */
export interface Batch {
  productId: string;
  productName: string | null;
  unit: string | null;
  batchCode: string | null;
  manufacturedOn: string | null;
  expiresOn: string | null;
  quantity: number;
  /** Negativo = já venceu; `null` = lote sem validade informada. */
  daysToExpire: number | null;
  expired: boolean;
}

export interface BatchPage extends Page<Batch> {
  window: number;
  summary: {
    expired: number;
    expiringSoon: number;
    expiredQuantity: number;
    tracked: number;
    trackedQuantity: number;
    /** Saldo que não está em lote nenhum (entradas de antes do recurso). */
    withoutBatch: number;
  };
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export type ReportPeriod = 'today' | '7d' | '30d' | '90d' | 'year' | 'lastYear' | 'all' | 'custom';

/** Período que a API usou, em dias da loja (`from` null = desde o início). */
export interface ReportRange {
  period: ReportPeriod;
  from: string | null;
  to: string;
}

export interface ReportSummary {
  period: ReportPeriod;
  range: ReportRange;
  products: number;
  stockValue: number;
  /** Valor do estoque pelo preço de custo (só produtos com custo informado). */
  stockCostValue: number;
  /** Lucro se o estoque atual fosse vendido pelo preço atual (só produtos com custo). */
  potentialProfit: number;
  /** Produtos sem custo informado: ficam fora das duas contas acima. */
  productsWithoutCost: number;
  toRestock: number;
  outOfStock: number;
  itemsByUnit: Array<{ unit: string; quantity: number }>;
  topValue: Array<{ id: string; name: string; quantity: number; unitValue: number; unit: string | null; total: number }>;
  lowStock: Array<{ id: string; name: string; quantity: number; minStock: number; unit: string | null; supplier: string | null; location: string | null }>;
  byCategory: Array<{ category: string; products: number; quantity: number; value: number }>;
  movements: {
    entries: { count: number; quantity: number; value: number };
    exits: {
      count: number;
      quantity: number;
      value: number;
      /** Σ quantidade × (preço − custo) das saídas de produtos com custo. */
      estimatedProfit: number;
      /** Valor (a preço de venda) das saídas de produtos sem custo: fora do lucro. */
      valueWithoutCost: number;
    };
    others: { count: number; value: number };
  };
  daily: Array<{ day: string; entries: number; exits: number }>;
}

export interface AnalysisItem {
  id: string;
  name: string;
  unit: string | null;
  stock: number;
  minStock: number;
  outflow: number;
  inflow: number;
  days: number;
  avgDaily: number;
  daysUntilStockOut: number | null;
  stockOutDate: string | null;
  turnover: number | null;
  speed: 'rapido' | 'medio' | 'lento' | 'parado';
  priority: 'urgente' | 'breve' | 'atencao' | null;
}

export interface Analysis {
  windowDays: number;
  summary: { analyzed: number; withMovement: number; urgent: number; soon: number; attention: number; fast: number; slow: number };
  items: AnalysisItem[];
}

export interface ImportRow {
  id?: string;
  name?: string;
  description?: string;
  quantity?: number;
  unitValue?: number;
  unitCost?: number;
  minStock?: number;
  unit?: string;
  category?: string;
  supplier?: string;
  location?: string;
  sku?: string;
  barcode?: string;
}

export interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  errors: number;
  lines: Array<{ index: number; name: string; outcome: 'created' | 'updated' | 'unchanged' | 'error'; message: string | null }>;
}

export interface Conflict {
  id: string;
  entityType: string;
  entityId: string;
  entityName: string | null;
  field: string | null;
  kind: 'campo' | 'exclusao_vs_edicao';
  status: 'pendente' | 'automatico' | 'resolvido';
  baseValue: unknown;
  keptValue: unknown;
  discardedValue: unknown;
  createdAt: string;
  /** Decisão tomada: `meu`, `servidor` ou `restaurar`. */
  resolution: string | null;
  resolvedAt: string | null;
}

export interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: RoleKey;
  status: 'active' | 'suspended';
  joinedAt: string;
}

export interface Invite {
  id: string;
  email: string;
  roleKey: RoleKey;
  status: 'pendente' | 'aceito' | 'cancelado' | 'expirado';
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  /** Para copiar ou mandar pelo WhatsApp; só em convite pendente e para quem pode convidar. */
  link: string | null;
}

/** Convites abertos para o e-mail de quem está na conta. */
export interface MyInvites {
  invites: Array<{ id: string; workspaceName: string; roleKey: RoleKey; expiresAt: string }>;
  needsEmailVerification: boolean;
}

export interface InvitePreview {
  workspaceName: string;
  roleKey: RoleKey;
  email: string;
  expiresAt: string;
  hasAccount: boolean;
}

export interface PaymentView {
  id: string;
  status: string;
  billingType: string | null;
  valueCents: number;
  description: string | null;
  dueDate: string | null;
  paidAt: string | null;
  invoiceUrl: string | null;
  receiptUrl: string | null;
}

export type BillingCycle = 'MONTHLY' | 'SEMIANNUALLY' | 'YEARLY';

/** Total cobrado em cada ciclo, em centavos; `null` = ciclo fora da venda. */
export interface WebPricing {
  monthlyCents: number | null;
  semiannualCents: number | null;
  yearlyCents: number | null;
}

/** Preços da campanha em destaque (Black Friday), em centavos. */
export interface PromoPrices {
  yearly: { fullCents: number; promoCents: number; monthlyEquivalentCents: number };
  monthly: { fullCents: number; firstCents: number; promoCycles: number };
}

/**
 * `GET /v1/public/promo`. Sem campanha: `{ active: false, upcoming: false }`;
 * fora da vigência vêm também as datas e os preços (`upcoming` = ainda não começou).
 */
export interface PublicPromo extends Partial<PromoPrices> {
  active: boolean;
  upcoming: boolean;
  code?: string;
  label?: string;
  startsAt?: string;
  endsAt?: string;
}

/** A campanha vista por uma empresa (`promo` do overview de billing). */
export type WorkspacePromo = PublicPromo & { eligible: boolean; ineligibleReason: string | null };

export type CouponReason = 'invalido' | 'expirado' | 'ainda_nao_comecou';

/** `GET /v1/public/coupons/:code`. */
export interface CouponCheck extends Partial<PromoPrices> {
  valid: boolean;
  reason: CouponReason | null;
  code?: string;
  startsAt?: string;
  endsAt?: string;
}

/** `GET /v1/workspaces/:id/billing/web/pix`: cobrança Pix em aberto. */
export interface PixCharge {
  paymentId: string;
  valueCents: number;
  /** PNG em base64, sem o prefixo `data:`. */
  encodedImage: string;
  /** Pix "copia e cola". */
  payload: string;
  expirationDate: string | null;
}

/** `GET /v1/workspaces/:id/billing/web/boleto`: boleto em aberto. */
export interface BoletoCharge {
  paymentId: string;
  valueCents: number;
  dueDate: string | null;
  /** Linha digitável, só dígitos. */
  identificationField: string;
  /** 44 dígitos do código de barras. */
  barCode: string | null;
  pdfUrl: string | null;
}

export interface PaymentSeller {
  name: string;
  /** CPF ou CNPJ, só dígitos. */
  document: string;
}

export interface BillingOverview {
  checkoutAvailable: boolean;
  pricing: WebPricing;
  /** Campanha ativa para esta empresa; `null` (ou ausente) sem campanha. */
  promo?: WorkspacePromo | null;
  graceDays: number;
  subscription: {
    id: string;
    provider: 'asaas' | 'google_play';
    state: SubscriptionState;
    planKey: string;
    billingCycle: BillingCycle | null;
    billingType: string | null;
    priceCents: number | null;
    autoRenewing: boolean;
    startedAt: string | null;
    currentPeriodEnd: string | null;
    graceUntil: string | null;
    nextDueDate: string | null;
    canceledAt: string | null;
    managedBy: 'web' | 'google_play';
  } | null;
  openPayment: PaymentView | null;
  customer: { name: string; email: string | null; documentType: 'CPF' | 'CNPJ'; documentHint: string } | null;
  payments: PaymentView[];
  history: Array<{
    id: string;
    provider: string;
    state: SubscriptionState;
    billingCycle: string | null;
    startedAt: string | null;
    currentPeriodEnd: string | null;
    canceledAt: string | null;
    createdAt: string;
  }>;
}

export interface CheckoutResult {
  subscriptionId: string;
  state: SubscriptionState;
  payment: PaymentView | null;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  workspaceId: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationList {
  items: AppNotification[];
  hasMore: boolean;
  unread: number;
}

export type TicketCategory = 'question' | 'problem' | 'suggestion' | 'billing' | 'account' | 'other';

export interface Ticket {
  id: string;
  number: number;
  subject: string;
  category: TicketCategory;
  categoryLabel: string;
  status: 'open' | 'answered' | 'resolved';
  messageCount: number;
  lastMessageAt: string;
  lastMessageBy: 'user' | 'admin' | 'system';
  unread: boolean;
  createdAt: string;
  resolvedAt: string | null;
}

export interface TicketMessage {
  id: string;
  author: 'user' | 'support' | 'system';
  authorName: string | null;
  body: string;
  /** Resposta automática por IA: o chat a revela no ritmo de digitação. */
  ai?: boolean;
  createdAt: string;
}

export interface SessionSummary {
  id: string;
  current: boolean;
  deviceId: string | null;
  deviceModel: string | null;
  appVersionName: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export interface DeviceSummary {
  id: string;
  installId: string;
  platform: string;
  model: string | null;
  appVersionName: string | null;
  appVersionCode: number | null;
  lastSeenAt: string;
  createdAt: string;
}
