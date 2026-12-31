import { z } from 'zod';

import { rangeQuery, type PeriodKey } from './period.js';

/**
 * Contratos da API de estoque usada pela aplicação web.
 *
 * A web é um cliente online: lê por aqui e grava por aqui, mas a gravação
 * passa pelo mesmo motor da sincronização do app (`SyncService.push`). Os
 * limites de tamanho são os mesmos de `sync.schemas.ts`.
 */

const quantity = z.number().finite();
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((value) => value.trim())
    .nullish();

export const workspaceParams = z.object({ workspaceId: z.string().uuid() });
export const productParams = workspaceParams.extend({ productId: z.string().uuid() });
export const movementParams = workspaceParams.extend({ movementId: z.string().uuid() });

export const productFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Informe o nome do produto.').max(200),
  description: optionalText(2000),
  unitValue: quantity.nonnegative().max(999_999_999).default(0),
  /** Preço de custo por unidade; `null` = não informado (fica fora das contas de lucro). */
  unitCost: quantity.nonnegative('O custo não pode ser negativo.').max(999_999_999).nullish(),
  /** Peso de uma unidade em kg, para a carga do caminhão; `null` = não informado. */
  unitWeightKg: quantity.nonnegative('O peso não pode ser negativo.').max(999_999).nullish(),
  minStock: quantity.nonnegative().max(999_999_999).default(0),
  unit: optionalText(30),
  category: optionalText(120),
  supplier: optionalText(120),
  location: optionalText(120),
  sku: optionalText(80),
  barcode: optionalText(80),
  /** SHA-256 devolvido por `PUT /images`; `null` remove a foto. */
  photoHash: z.string().regex(/^[0-9a-f]{64}$/, 'Identificador de imagem inválido.').nullish(),
});

/** Dia de calendário (`YYYY-MM-DD`): a validade impressa não tem fuso. */
const calendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Data inválida.');

/** Lote da mercadoria que entrou; só chega de quem usa o controle de validade. */
export const batchFieldsSchema = z.object({
  batchCode: optionalText(60),
  manufacturedOn: calendarDay.nullish(),
  expiresOn: calendarDay.nullish(),
});

export const createProductBodySchema = productFieldsSchema
  .extend({
    /** Gerado pelo cliente para que repetir o envio não duplique o produto. */
    id: z.string().uuid().optional(),
    /** Estoque inicial; vira a movimentação de `cadastro`. */
    quantity: quantity.nonnegative('A quantidade não pode ser negativa.').max(999_999_999).default(0),
  })
  .merge(batchFieldsSchema)
  .strict();

export const updateProductBodySchema = z
  .object({
    /** Versão que a tela carregou; é o que detecta edição concorrente. */
    rev: z.number().int().nonnegative(),
    /** Só os campos alterados. */
    changes: productFieldsSchema.partial().default({}),
    /** Valor que cada campo alterado tinha quando a tela abriu (para mesclar). */
    base: z.record(z.union([z.string(), z.number(), z.null()])).optional(),
    /** Correção de quantidade: vira movimentação de ajuste com o delta. */
    quantity: z
      .object({
        target: quantity.nonnegative('A quantidade não pode ser negativa.').max(999_999_999),
        note: z.string().trim().max(2000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const listProductsQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    category: z.string().max(120).optional(),
    lowStock: z.enum(['true', 'false']).optional(),
    sort: z.enum(['name', 'quantity', 'value', 'updated']).default('name'),
    order: z.enum(['asc', 'desc']).default('asc'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export const listMovementsQuerySchema = z
  .object({
    productId: z.string().uuid().optional(),
    q: z.string().trim().max(200).optional(),
    /** in = aumentaram o estoque; out = diminuíram; adjust = ajustes e estornos. */
    direction: z.enum(['in', 'out', 'adjust']).optional(),
    /** Só as saídas (e estornos) ligadas a este cliente. */
    customerId: z.string().uuid().optional(),
    /** Só as saídas (e estornos) deste caminhão. */
    vehicleId: z.string().uuid().optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    /**
     * Tira os estornos e o que foi estornado: sobra só o que valeu. Pedido de
     * suporte #1024 ("só as saídas, sem aparecer os estornos").
     */
    hideReversed: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** Os mesmos filtros do histórico, sem paginação: a planilha leva tudo. */
export const movementsCsvQuerySchema = listMovementsQuerySchema.omit({ page: true, pageSize: true }).strict();

/**
 * Traços da assinatura: cada um é [x, y, x, y, ...] num quadro de 600 x 240.
 * Os tetos cobrem com folga uma assinatura demorada; o mínimo descarta toque
 * acidental, que não prova nada.
 */
export const signatureSchema = z
  .array(
    z
      .array(z.number().int().min(0).max(600))
      .min(2)
      .max(4000)
      .refine((points) => points.length % 2 === 0 && points.every((value, index) => index % 2 === 0 || value <= 240), 'Assinatura inválida.'),
  )
  .min(1)
  .max(200)
  .refine((strokes) => {
    const total = strokes.reduce((sum, points) => sum + points.length, 0);
    return total >= 10 && total <= 12_000;
  }, 'Assinatura inválida.');

export const createMovementBodySchema = z
  .object({
    id: z.string().uuid().optional(),
    productId: z.string().uuid(),
    type: z.enum(['entrada', 'saida']),
    quantity: quantity.positive('A quantidade deve ser maior que zero.').max(999_999_999),
    note: z.string().trim().max(2000).optional(),
    /** Lançamento retroativo; datas futuras viram "agora". */
    occurredAt: z.coerce.date().optional(),
    /** Cliente da saída (opcional; ignorado em entradas). */
    customerId: z.string().uuid().nullish(),
    /** Empréstimo: quem está levando. Preenchido, a saída espera devolução. */
    loanTo: optionalText(200),
    loanDueOn: calendarDay.nullish(),
    /** Quem retirou o que não volta; no empréstimo, o nome é `loanTo`. */
    takenBy: optionalText(200),
    /** Assinatura de quem retirou. Só vale junto de um nome. */
    signature: signatureSchema.nullish(),
    /** Caminhão da saída; o peso é calculado pelo produto se não vier. */
    vehicleId: z.string().uuid().nullish(),
    weightKg: quantity.nonnegative('O peso não pode ser negativo.').max(999_999_999).nullish(),
  })
  .merge(batchFieldsSchema)
  .strict();

export const cancelMovementBodySchema = z.object({ note: z.string().trim().max(2000).optional() }).strict();

export const bulkBodySchema = z
  .object({
    /** Gerado por quem envia: repetir o mesmo envio não soma o ajuste de novo. */
    id: z.string().uuid().optional(),
    productIds: z.array(z.string().uuid()).min(1).max(500),
    action: z.discriminatedUnion('type', [
      z.object({ type: z.literal('adjust'), delta: quantity.refine((v) => v !== 0, 'Quantidade inválida.'), note: z.string().trim().max(200).optional() }).strict(),
      z.object({ type: z.literal('category'), value: z.string().trim().min(1).max(120) }).strict(),
      z.object({ type: z.literal('supplier'), value: z.string().trim().min(1).max(120) }).strict(),
    ]),
  })
  .strict();

/** Exclusão em massa e o "Desfazer" dela: só os ids, no mesmo teto da edição em massa. */
export const bulkIdsBodySchema = z.object({ productIds: z.array(z.string().uuid()).min(1).max(500) }).strict();

export const bulkCancelBodySchema = z
  .object({ movementIds: z.array(z.string().uuid()).min(1).max(500), note: z.string().trim().max(2000).optional() })
  .strict();

export const importRowSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().max(200).optional(),
    description: z.string().max(2000).optional(),
    quantity: quantity.optional(),
    unitValue: quantity.nonnegative().optional(),
    unitCost: quantity.nonnegative().optional(),
    minStock: quantity.nonnegative().optional(),
    unit: z.string().max(30).optional(),
    category: z.string().max(120).optional(),
    supplier: z.string().max(120).optional(),
    location: z.string().max(120).optional(),
    sku: z.string().max(80).optional(),
    barcode: z.string().max(80).optional(),
  })
  .strict();

export const importBodySchema = z.object({ rows: z.array(importRowSchema).min(1).max(1000) }).strict();

export const listBatchesQuerySchema = z
  .object({
    productId: z.string().uuid().optional(),
    /** `expiring` deixa só o que vence dentro de `window` dias (e o vencido). */
    filter: z.enum(['all', 'expiring']).default('all'),
    window: z.coerce.number().int().min(1).max(365).default(30),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export const reportQuerySchema = rangeQuery('all');

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

export const customerParams = workspaceParams.extend({ customerId: z.string().uuid() });

const customerFields = {
  name: z.string().trim().min(1, 'Informe o nome do cliente.').max(200),
  phone: optionalText(40),
  email: optionalText(200),
  document: optionalText(40),
  note: optionalText(2000),
};

export const createCustomerBodySchema = z
  .object({ id: z.string().uuid().optional(), ...customerFields })
  .strict();

export const updateCustomerBodySchema = z.object(customerFields).partial().strict();

export const listCustomersQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    /** Ordem da lista: nome, quem mais comprou (valor) ou compra mais recente. */
    sort: z.enum(['name', 'value', 'recent']).default('name'),
  })
  .strict();

export const customerReportQuerySchema = rangeQuery('30d');

/** Ficha do cliente: os números do período (padrão: desde sempre). */
export const customerDetailQuerySchema = rangeQuery('all');

// ---------------------------------------------------------------------------
// Empréstimos
// ---------------------------------------------------------------------------

export const listLoansQuerySchema = z
  .object({
    /** open = falta devolver; overdue = passou da data; closed = já voltou tudo. */
    filter: z.enum(['open', 'overdue', 'closed']).default('open'),
    /** Busca por quem levou ou pelo produto. */
    q: z.string().trim().max(200).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export const returnLoanBodySchema = z
  .object({
    /** Gerado pelo cliente para que repetir o envio não devolva duas vezes. */
    id: z.string().uuid().optional(),
    /** Ausente = devolve tudo o que falta. */
    quantity: quantity.positive('A quantidade deve ser maior que zero.').max(999_999_999).optional(),
    note: z.string().trim().max(2000).optional(),
    occurredAt: z.coerce.date().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Caminhões
// ---------------------------------------------------------------------------

export const vehicleParams = workspaceParams.extend({ vehicleId: z.string().uuid() });

const vehicleFields = {
  name: z.string().trim().min(1, 'Informe o nome do caminhão.').max(200),
  plate: optionalText(20),
  maxWeightKg: quantity.positive('O peso máximo deve ser maior que zero.').max(999_999_999).nullish(),
  note: optionalText(2000),
};

export const createVehicleBodySchema = z.object({ id: z.string().uuid().optional(), ...vehicleFields }).strict();
export const updateVehicleBodySchema = z.object(vehicleFields).partial().strict();

export type ListLoansQuery = z.infer<typeof listLoansQuerySchema>;
export type ReturnLoanBody = z.infer<typeof returnLoanBodySchema>;
export type CreateVehicleBody = z.infer<typeof createVehicleBodySchema>;
export type UpdateVehicleBody = z.infer<typeof updateVehicleBodySchema>;
export type CreateCustomerBody = z.infer<typeof createCustomerBodySchema>;
export type UpdateCustomerBody = z.infer<typeof updateCustomerBodySchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type ReportPeriod = PeriodKey;

export type CreateProductBody = z.infer<typeof createProductBodySchema>;
export type UpdateProductBody = z.infer<typeof updateProductBodySchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
export type MovementsCsvQuery = z.infer<typeof movementsCsvQuerySchema>;
export type CreateMovementBody = z.infer<typeof createMovementBodySchema>;
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;
export type BulkBody = z.infer<typeof bulkBodySchema>;
export type ImportRow = z.infer<typeof importRowSchema>;
