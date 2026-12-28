import { z } from 'zod';

import { signatureSchema } from '../inventory/inventory.schemas.js';

/**
 * Contratos da sincronização.
 *
 * Todos os identificadores são UUID gerados pelo aparelho. É isso que permite
 * reenviar um lote sem duplicar nada: a segunda inserção colide na chave
 * primária e não faz efeito.
 */

/** Quantidades aceitam fração porque o app tem unidades como kg e litro. */
const quantidade = z.number().finite();

/**
 * Tira caracteres de controle do texto que vem do aparelho.
 *
 * O SQLite do app guarda qualquer byte num campo de texto; o Postgres recusa
 * `\u0000` e devolve erro de banco. O caso real: a importação de planilha de
 * até a versão 38 lia o arquivo pela posição das colunas, inclusive um
 * binário renomeado para `.csv`, e bastava um produto assim para **todo**
 * `sync/push` daquele aparelho morrer em 500 — o estoque inteiro ficava preso
 * no celular, sem explicação na tela. Limpar na borda resolve para quem já
 * tem a sujeira gravada, que é quem não pode esperar uma versão nova do app.
 *
 * Fica de fora da limpeza o que é texto de verdade: quebra de linha, retorno
 * de carro e tabulação aparecem em observação e descrição.
 */
export function semControle(valor: string): string {
  // eslint-disable-next-line no-control-regex
  return valor.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/** Texto do aparelho: limpo antes de qualquer medida de tamanho. */
const texto = (max: number) => z.string().transform(semControle).pipe(z.string().max(max));

/** Texto obrigatório: o que sobra depois da limpeza é que precisa ter conteúdo. */
const textoObrigatorio = (max: number) => z.string().transform(semControle).pipe(z.string().trim().min(1).max(max));

export const productInputSchema = z
  .object({
    id: z.string().uuid(),
    name: textoObrigatorio(200),
    description: texto(2000).nullish(),
    quantity: quantidade,
    unitValue: quantidade.nonnegative().default(0),
    minStock: quantidade.nonnegative().default(0),
    unit: texto(30).nullish(),
    category: texto(120).nullish(),
    supplier: texto(120).nullish(),
    location: texto(120).nullish(),
    sku: texto(80).nullish(),
    barcode: texto(80).nullish(),
    /**
     * Imagem do produto: SHA-256 (hex) devolvido por `PUT /images`.
     *
     * Ausente = "não mexi na foto" (aparelhos de versões antigas nunca a
     * enviam e não podem apagá-la sem querer); `null` = "remover a foto".
     */
    photoHash: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
    /**
     * Preço de custo por unidade.
     *
     * Mesma regra da foto: ausente = "não mexi no custo" (versões antigas do
     * app não conhecem o campo e não podem apagar o custo cadastrado pela web
     * ao editar outro dado do produto); `null` = "custo não informado";
     * número = novo custo.
     */
    unitCost: quantidade.nonnegative().nullish(),
    /** Peso de uma unidade em kg. Mesma regra do custo: ausente = "não mexi". */
    unitWeightKg: quantidade.nonnegative().nullish(),
    // Milissegundos do relógio do aparelho. Informativo apenas.
    updatedAt: z.number().int().nonnegative().optional(),
    deletedAt: z.number().int().nonnegative().nullish(),
    rev: z.number().int().nonnegative().default(0),
    /**
     * Valor que cada campo alterado tinha antes da edição.
     *
     * É o que permite mesclar em vez de escolher um vencedor. Comparando o
     * estado do servidor com este valor de partida, dá para saber se o outro
     * aparelho mexeu no mesmo campo ou em outro: no segundo caso as duas
     * edições convivem, e ninguém perde trabalho por ter salvado depois.
     */
    previous: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  })
  .strict();

/**
 * O mesmo produto, sem exigir nome: serve só para o corpo do push passar pela
 * validação de forma e deixar a decisão por operação com o serviço.
 */
export const productLooseSchema = productInputSchema.extend({ name: texto(200) });

/** Dia de calendário (`YYYY-MM-DD`), que é como a validade vem impressa. */
export const diaDoCalendario = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
  .refine((valor) => !Number.isNaN(Date.parse(`${valor}T00:00:00Z`)), 'Data inválida.');

export const movementInputSchema = z
  .object({
    id: z.string().uuid(),
    // Nulo é aceito: o histórico legado tem movimentações de produtos que
    // sumiram antes de existirem identificadores. Recusá-las faria o usuário
    // perder registros verdadeiros logo na primeira sincronização.
    productId: z.string().uuid().nullish(),
    productName: texto(200).nullish(),
    changeType: textoObrigatorio(40),
    quantity: quantidade,
    occurredAt: z.number().int().nonnegative(),
    note: texto(2000).nullish(),
    /**
     * Id da movimentação original, quando esta é o estorno de outra.
     *
     * Sem isso, cancelar só deixava rastro numa nota de texto livre — o
     * vínculo não sobrevivia à sincronização, e um segundo aparelho via o
     * estorno como um evento solto, sem saber que ele anulava outro.
     */
    reversesMovementId: z.string().uuid().nullish(),
    /**
     * Lote, fabricação e validade da mercadoria desta entrada.
     *
     * Ausentes nas versões do app que não conhecem o recurso, e nulos em
     * quem não liga para validade. Datas em `YYYY-MM-DD`: lote é dia de
     * calendário, não instante — a validade impressa no pacote não muda com
     * o fuso de quem olha.
     */
    batchCode: texto(60).nullish(),
    manufacturedOn: diaDoCalendario.nullish(),
    expiresOn: diaDoCalendario.nullish(),
    /**
     * Cliente da saída. Opcional e ausente em versões do app anteriores à 54.
     * O nome vai junto porque o cadastro pode chegar depois da venda.
     */
    customerId: z.string().uuid().nullish(),
    customerName: texto(200).nullish(),
    /** Valor unitário do produto no momento da saída, para os relatórios. */
    unitValue: quantidade.nonnegative().nullish(),
    /**
     * Empréstimo (app 57+): quem levou e até quando. Na devolução, que é uma
     * entrada, `loanMovementId` é a saída que está voltando.
     */
    loanTo: texto(200).nullish(),
    loanDueOn: diaDoCalendario.nullish(),
    loanMovementId: z.string().uuid().nullish(),
    /** Quem retirou o que não volta. No empréstimo, o nome vai em `loanTo`. */
    takenBy: texto(200).nullish(),
    /**
     * Assinatura de quem retirou (app 59+). Desenho fora do formato é
     * descartado em vez de recusar a saída: a mercadoria já saiu, e a
     * operação recusada prenderia o saldo do aparelho.
     */
    signature: signatureSchema.nullish().catch(null),
    /** Caminhão da saída (app 57+) e o peso total dela, em kg. */
    vehicleId: z.string().uuid().nullish(),
    vehicleName: texto(200).nullish(),
    weightKg: quantidade.nonnegative().nullish(),
  })
  .strict();

/**
 * Cadastro de cliente. Sem `rev` nem mesclagem: é dado de contato, e a última
 * gravação que chega vale. Só o nome é obrigatório.
 */
export const customerInputSchema = z
  .object({
    id: z.string().uuid(),
    name: textoObrigatorio(200),
    phone: texto(40).nullish(),
    email: texto(200).nullish(),
    document: texto(40).nullish(),
    note: texto(2000).nullish(),
    updatedAt: z.number().int().nonnegative().optional(),
  })
  .strict();

/** Cadastro de caminhão: como o cliente, a última gravação que chega vale. */
export const vehicleInputSchema = z
  .object({
    id: z.string().uuid(),
    name: textoObrigatorio(200),
    plate: texto(20).nullish(),
    maxWeightKg: quantidade.positive().max(999_999_999).nullish(),
    note: texto(2000).nullish(),
    /** Começo da carga em aberto (ms). Ausente = "não mexi na carga". */
    loadStartedAt: z.number().int().nonnegative().nullish(),
    updatedAt: z.number().int().nonnegative().optional(),
  })
  .strict();

/** Lápide de cliente e de caminhão. */
export const customerTombstoneSchema = z
  .object({
    id: z.string().uuid(),
    deletedAt: z.number().int().nonnegative().optional(),
    // O corpo do push passa antes pela união frouxa, onde a lápide de produto
    // (que é igual) acrescenta `rev: 0`; aceitar aqui evita recusar a exclusão.
    rev: z.number().int().nonnegative().optional(),
  })
  .strict();

export const startUploadBodySchema = z
  .object({
    declaredProducts: z.number().int().nonnegative(),
    declaredMovements: z.number().int().nonnegative(),
    batchSize: z.number().int().positive().max(1000),
    deviceId: z.string().max(128).optional(),
  })
  .strict();

export const uploadBatchBodySchema = z
  .object({
    batchIndex: z.number().int().nonnegative(),
    products: z.array(productInputSchema).max(1000),
    movements: z.array(movementInputSchema).max(1000),
  })
  .strict();

export const completeUploadBodySchema = z
  .object({
    declaredProducts: z.number().int().nonnegative(),
    declaredMovements: z.number().int().nonnegative(),
  })
  .strict();

export const startUploadResponseSchema = z.object({
  uploadId: z.string().uuid(),
  /** Índice do próximo lote esperado; permite retomar de onde parou. */
  nextBatchIndex: z.number().int().nonnegative(),
  receivedProducts: z.number().int().nonnegative(),
  receivedMovements: z.number().int().nonnegative(),
});

export const uploadBatchResponseSchema = z.object({
  batchIndex: z.number().int().nonnegative(),
  /** Verdadeiro quando o lote já havia sido processado antes. */
  duplicate: z.boolean(),
  receivedProducts: z.number().int().nonnegative(),
  receivedMovements: z.number().int().nonnegative(),
});

export const completeUploadResponseSchema = z.object({
  cursor: z.string(),
  products: z.number().int().nonnegative(),
  movements: z.number().int().nonnegative(),
  /** Diferença entre o que o aparelho declarou e o que chegou. */
  missingProducts: z.number().int(),
  missingMovements: z.number().int(),
});

// ---------------------------------------------------------------------------
// Envio incremental
// ---------------------------------------------------------------------------

export const ENTITY_PRODUTO = 'produto';
export const ENTITY_MOVIMENTACAO = 'movimentacao';
export const ENTITY_CLIENTE = 'cliente';
export const ENTITY_VEICULO = 'veiculo';

/**
 * Lápide de produto. Só o essencial: quem foi excluído não tem mais atributos
 * que interessem, e insistir neles faria o aparelho enviar dados que já apagou.
 */
export const productTombstoneSchema = z
  .object({
    id: z.string().uuid(),
    deletedAt: z.number().int().nonnegative(),
    rev: z.number().int().nonnegative().default(0),
  })
  .strict();

/**
 * Uma alteração local esperando para subir.
 *
 * O `opId` é gerado no aparelho e é o que torna o reenvio inofensivo: a
 * segunda chegada da mesma operação encontra o resultado guardado e devolve
 * ele em vez de aplicar de novo.
 *
 * O `baseRev` é a versão de que a edição partiu. Sem ele não há como
 * distinguir uma edição sobre a versão atual de uma edição feita às cegas por
 * cima do trabalho de outra pessoa.
 */
export const operationSchema = z
  .object({
    opId: z.string().uuid(),
    entity: z.enum([ENTITY_PRODUTO, ENTITY_MOVIMENTACAO, ENTITY_CLIENTE, ENTITY_VEICULO]),
    op: z.enum(['upsert', 'delete', 'movement']),
    entityId: z.string().uuid(),
    baseRev: z.number().int().nonnegative().nullish(),
    /**
     * Frouxo de propósito no corpo: cada operação é revalidada uma a uma pelo
     * serviço, com o schema estrito, e a que não passar volta como
     * `rejeitada`. Se a validação forte estivesse aqui, **um** produto podre
     * no lote derrubaria os outros 499 com um 400 — e o aparelho, que reenvia
     * o mesmo lote, nunca mais conseguiria sincronizar nada. Foi assim que
     * uma empresa ficou com o estoque preso no celular desde 06/11/2026.
     */
    payload: z.union([productLooseSchema, productTombstoneSchema, movementInputSchema, customerInputSchema, vehicleInputSchema, customerTombstoneSchema]),
  })
  .strict();

export const pushBodySchema = z
  .object({
    operations: z.array(operationSchema).min(1).max(500),
  })
  .strict();

/**
 * Situação de cada operação enviada.
 *
 * - `aplicada`: gravada agora.
 * - `duplicada`: já havia sido gravada antes; o aparelho pode descartá-la.
 * - `conflito`: o registro mudou no servidor desde o `baseRev`; a versão atual
 *   volta junto para o aparelho reconciliar.
 * - `rejeitada`: não será aceita nunca (falta de permissão, dado inválido).
 *   Repetir não adianta e a operação precisa sair da fila com aviso.
 */
export const operationResultSchema = z.object({
  opId: z.string().uuid(),
  entityId: z.string().uuid(),
  status: z.enum(['aplicada', 'duplicada', 'conflito', 'rejeitada']),
  rev: z.number().int().nonnegative().optional(),
  changeSeq: z.string().optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  /** Estado atual no servidor, presente apenas em conflito. */
  server: z.unknown().optional(),
  /**
   * True quando o aparelho reenviou uma operação já processada. O `status`
   * nesse caso é o resultado original (aplicada/rejeitada/conflito) — nunca
   * uma mentira de "duplicada" que faria o cliente descartar uma rejeição.
   */
  replayed: z.boolean().optional(),
});

export const pushResponseSchema = z.object({
  results: z.array(operationResultSchema),
  /**
   * Cursor de leitura deste aparelho (inalterado pelo push). Não é o
   * changeSeq da empresa — devolver o high-water mark da empresa faria o
   * cliente pular alterações de outros dispositivos.
   */
  cursor: z.string(),
  /** Maior changeSeq conhecido da empresa; só informativo. */
  serverChangeSeq: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Leitura incremental
// ---------------------------------------------------------------------------

export const pullQuerySchema = z
  .object({
    cursor: z.coerce.number().int().nonnegative().default(0),
    limit: z.coerce.number().int().positive().max(1000).optional(),
  })
  .strict();

export const changeSchema = z.object({
  // Versões do app anteriores à 54 ignoram `cliente`, e as anteriores à 57
  // ignoram `veiculo` (RemoteChanges devolve IGNORADA para entidade
  // desconhecida): entidade nova não exige subir a versão do protocolo.
  entity: z.enum([ENTITY_PRODUTO, ENTITY_MOVIMENTACAO, ENTITY_CLIENTE, ENTITY_VEICULO]),
  changeSeq: z.string(),
  deleted: z.boolean(),
  data: z.record(z.unknown()),
});

export const pullResponseSchema = z.object({
  /**
   * Em ordem de `changeSeq`. Aplicar fora de ordem produziria um estado que
   * nunca existiu no servidor — por exemplo, ressuscitar um produto excluído.
   */
  changes: z.array(changeSchema),
  nextCursor: z.string(),
  hasMore: z.boolean(),
  serverTime: z.string(),
});

// ---------------------------------------------------------------------------
// Conferência de saldo
// ---------------------------------------------------------------------------

/**
 * Página da conferência. Percorre os produtos por `id` (não por `changeSeq`),
 * porque aqui não interessa o que mudou e sim o retrato completo.
 */
export const balancesQuerySchema = z
  .object({
    /** Último id da página anterior; vazio começa do início. */
    after: z.string().uuid().optional(),
    limit: z.coerce.number().int().positive().max(1000).optional(),
  })
  .strict();

export const balancesResponseSchema = z.object({
  items: z.array(z.object({ id: z.string(), quantity: z.string() })),
  /** Id para a próxima página, ou `null` quando acabou. */
  nextAfter: z.string().nullable(),
  hasMore: z.boolean(),
  /**
   * Posição da empresa no momento da leitura. O aparelho só pode confiar na
   * comparação se o cursor dele for igual a este valor: qualquer alteração
   * posterior explicaria a diferença sem haver defeito nenhum.
   */
  changeSeq: z.string(),
  /**
   * Quando a carga inicial desta empresa fechou, em milissegundos; `null` se
   * ela nunca fez uma. Marca a fronteira entre o histórico que subiu como
   * saldo declarado — incompleto por natureza — e os fatos posteriores. Só
   * estes o aparelho pode repor: reenviar os antigos somaria duas vezes.
   */
  seededAt: z.number().int().nullable(),
});

/** Página dos identificadores de movimentação de um produto. */
export const movementIdsQuerySchema = z
  .object({
    after: z.string().uuid().optional(),
    limit: z.coerce.number().int().positive().max(1000).optional(),
  })
  .strict();

export const movementIdsResponseSchema = z.object({
  items: z.array(z.string()),
  nextAfter: z.string().nullable(),
  hasMore: z.boolean(),
});

// ---------------------------------------------------------------------------
// Conflitos
// ---------------------------------------------------------------------------

export const conflictsQuerySchema = z
  .object({
    status: z.enum(['pendente', 'automatico', 'resolvido']).optional(),
    limit: z.coerce.number().int().positive().max(200).default(50),
  })
  .strict();

export const conflictSchema = z.object({
  id: z.string().uuid(),
  entityType: z.string(),
  entityId: z.string().uuid(),
  /** Nome atual do produto; um conflito identificado só por uuid é ilegível. */
  entityName: z.string().nullable(),
  field: z.string().nullable(),
  kind: z.enum(['campo', 'exclusao_vs_edicao']),
  status: z.enum(['pendente', 'automatico', 'resolvido']),
  baseValue: z.unknown(),
  keptValue: z.unknown(),
  discardedValue: z.unknown(),
  createdAt: z.string(),
  resolution: z.string().nullable(),
  resolvedAt: z.string().nullable(),
});

export const conflictsResponseSchema = z.object({
  conflicts: z.array(conflictSchema),
  pending: z.number().int().nonnegative(),
});

export const resolveConflictBodySchema = z
  .object({
    /**
     * `meu` reaplica o valor descartado, `servidor` mantém o que está lá e
     * `restaurar` traz de volta um produto excluído durante a edição.
     */
    escolha: z.enum(['meu', 'servidor', 'restaurar']),
  })
  .strict();

export const resolveConflictResponseSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  resolution: z.enum(['meu', 'servidor', 'restaurar']),
});

export type ConflictsQuery = z.infer<typeof conflictsQuerySchema>;
export type ResolveConflictBody = z.infer<typeof resolveConflictBodySchema>;

export type ProductTombstone = z.infer<typeof productTombstoneSchema>;
export type Operation = z.infer<typeof operationSchema>;
export type PushBody = z.infer<typeof pushBodySchema>;
export type OperationResult = z.infer<typeof operationResultSchema>;
export type PullQuery = z.infer<typeof pullQuerySchema>;
export type Change = z.infer<typeof changeSchema>;

export type ProductInput = z.infer<typeof productInputSchema>;
export type MovementInput = z.infer<typeof movementInputSchema>;
export type StartUploadBody = z.infer<typeof startUploadBodySchema>;
export type UploadBatchBody = z.infer<typeof uploadBatchBodySchema>;
export type CompleteUploadBody = z.infer<typeof completeUploadBodySchema>;
export type BalancesQuery = z.infer<typeof balancesQuerySchema>;
export type MovementIdsQuery = z.infer<typeof movementIdsQuerySchema>;
