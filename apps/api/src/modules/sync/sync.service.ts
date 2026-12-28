import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';

import { pgErrorCode, type Transaction } from '../../platform/db/client.js';
import {
  conflictLog,
  customers,
  movementSignatures,
  products,
  stockMovements,
  syncCursors,
  syncOperations,
  vehicles,
  workspaceImages,
  workspaces,
} from '../../platform/db/schema/index.js';
import { AppError, ErrorCode } from '../../platform/http/errors.js';
import { Feature, countLiveProducts, planLimitReached, productLimitMessage } from '../billing/plan-limits.js';
import type { PlanContext } from './initial-upload.service.js';
import {
  recordConflict,
  recordSyncOperation,
  recordSyncPull,
} from '../../platform/observability/metrics.js';
import { AuditAction, recordAudit } from '../audit/audit.service.js';
import { nextChangeSeq } from './change-seq.js';
import {
  ENTITY_CLIENTE,
  ENTITY_MOVIMENTACAO,
  ENTITY_PRODUTO,
  ENTITY_VEICULO,
  customerInputSchema,
  customerTombstoneSchema,
  movementInputSchema,
  productInputSchema,
  productTombstoneSchema,
  vehicleInputSchema,
  type Change,
  type Operation,
  type OperationResult,
  type BalancesQuery,
  type MovementIdsQuery,
  type PullQuery,
  type PushBody,
} from './sync.schemas.js';

/**
 * Campos cujo conflito não tem resposta automática.
 *
 * Nome e preço são decisões de negócio. Escolher sozinho entre "Café" e "Café
 * torrado", ou entre R$ 18,00 e R$ 19,50, seria adivinhar — e o erro só
 * apareceria na hora de vender.
 */
const CAMPOS_DE_DECISAO = new Set(['name', 'unitValue']);

/** Campos descritivos, onde prevalecer o mais recente é aceitável. */
const CAMPOS_MESCLAVEIS = new Set([
  'description',
  'category',
  'supplier',
  'location',
  'unit',
  'minStock',
  'sku',
  'barcode',
  // Ponteiro da foto: em edição concorrente prevalece o do servidor, e a
  // imagem perdedora some na coleta de lixo.
  'photoHash',
  // Custo é dado interno de quem compra, não decide a venda como o preço:
  // em edição concorrente prevalece o do servidor e o descartado fica no
  // registro de conflitos.
  'unitCost',
  'unitWeightKg',
]);

const CAMPOS_COMPARAVEIS = new Set([...CAMPOS_DE_DECISAO, ...CAMPOS_MESCLAVEIS]);

/**
 * Compara valores que atravessaram JSON e o banco.
 *
 * Uma quantidade sai do aparelho como número, volta do Postgres como texto
 * `"3.0000"` e um texto vazio é indistinguível de nulo para quem digitou.
 * Comparar sem normalizar acusaria conflito onde nada mudou.
 */
function iguais(a: unknown, b: unknown): boolean {
  const normalizar = (valor: unknown): string => {
    if (valor === null || valor === undefined || valor === '') return '';
    if (typeof valor === 'number') return String(valor);
    const texto = String(valor).trim();
    const numero = Number(texto);
    return texto !== '' && !Number.isNaN(numero) ? String(numero) : texto;
  };
  return normalizar(a) === normalizar(b);
}

/** Permissão exigida por tipo de operação (produtos — movimentação é à parte, abaixo). */
const PERMISSAO_POR_OPERACAO: Record<string, string> = {
  'produto:upsert': 'produtos.criar',
  'produto:delete': 'produtos.excluir',
  // Quem vende cadastra o cliente na hora da venda; excluir é de quem pode
  // excluir produto (o vendedor não apaga a carteira da loja).
  'cliente:upsert': 'movimentacoes.saida',
  'cliente:delete': 'produtos.excluir',
  // Quem dá a saída escolhe o caminhão e fecha a carga dele.
  'veiculo:upsert': 'movimentacoes.saida',
  'veiculo:delete': 'produtos.excluir',
};

/**
 * Permissão exigida por tipo real de movimentação.
 *
 * O RBAC distingue quem pode lançar entrada/saída de quem pode ajustar ou
 * cancelar — um "operador" tem os dois primeiros mas não os últimos. Isso só
 * faz alguma diferença se a permissão for escolhida pelo `changeType` do
 * payload, e não por um valor fixo igual para toda movimentação: do
 * contrário, qualquer um com permissão de "entrada" conseguiria gravar um
 * "ajuste" só trocando o campo no aparelho.
 */
const PERMISSAO_POR_TIPO_MOVIMENTO: Record<string, string> = {
  entrada: 'movimentacoes.entrada',
  cadastro: 'movimentacoes.entrada',
  importacao: 'movimentacoes.entrada',
  compra: 'movimentacoes.entrada', // legado, nunca gerado hoje
  saida: 'movimentacoes.saida',
  venda: 'movimentacoes.saida', // legado, nunca gerado hoje
  ajuste: 'movimentacoes.ajuste',
  edicao: 'movimentacoes.ajuste', // correção de quantidade fora do diálogo de entrada/saída
  cancelamento: 'movimentacoes.cancelar',
};

/**
 * Tipo não reconhecido cai na permissão mais restrita, não na mais frouxa.
 * Um valor que não está no mapa não pode herdar a permissão de "entrada" só
 * por ser tratado como padrão em outro lugar do sistema.
 */
function permissaoDeMovimento(payload: unknown): string {
  const resultado = movementInputSchema.safeParse(payload);
  if (!resultado.success) return 'movimentacoes.ajuste';
  const tipo = resultado.data.changeType.trim().toLowerCase();
  return PERMISSAO_POR_TIPO_MOVIMENTO[tipo] ?? 'movimentacoes.ajuste';
}

type ProdutoRow = typeof products.$inferSelect;
type MovimentoRow = typeof stockMovements.$inferSelect;
type ClienteRow = typeof customers.$inferSelect;
type VeiculoRow = typeof vehicles.$inferSelect;

/**
 * Sincronização incremental: o que o aparelho alterou sobe, o que os outros
 * alteraram desce.
 *
 * As duas metades são independentes de propósito. O envio é uma lista de
 * operações identificadas, cada uma resolvida por conta própria; a leitura é
 * uma varredura ordenada a partir de um cursor. Nenhuma das duas precisa que a
 * outra tenha rodado antes, o que significa que uma conexão que cai no meio
 * nunca deixa o aparelho num estado que só um caminho específico consegue
 * desfazer.
 */
export class SyncService {
  // ---------------------------------------------------------------------------
  // Envio
  // ---------------------------------------------------------------------------

  /**
   * Aplica as operações vindas do aparelho.
   *
   * Cada operação roda no próprio savepoint. Sem isso, um único produto com
   * nome repetido derrubaria a transação inteira e o aparelho reenviaria o
   * lote completo para sempre, sem nunca conseguir passar — o dado que dá
   * problema precisa ser isolado do resto.
   */
  async push(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    permissions: ReadonlySet<string>,
    body: PushBody,
    plan: PlanContext = { productLimit: null, planKey: 'gratuito' },
  ): Promise<{ results: OperationResult[]; cursor: string; serverChangeSeq?: string }> {
    const results: OperationResult[] = [];

    await this.assertProductLimit(tx, workspaceId, body, plan);

    for (const operation of body.operations) {
      const resultado = await this.applyOperation(
        tx,
        workspaceId,
        userId,
        deviceId,
        permissions,
        operation,
      );
      results.push(resultado);
      recordSyncOperation(resultado.status);
    }

    let deviceCursor = 0;
    if (deviceId) {
      await this.touchCursor(tx, workspaceId, deviceId, userId, { push: true });
      const [cursorRow] = await tx
        .select({ cursor: syncCursors.cursor })
        .from(syncCursors)
        .where(
          and(eq(syncCursors.workspaceId, workspaceId), eq(syncCursors.deviceId, deviceId)),
        );
      deviceCursor = cursorRow?.cursor ?? 0;
    }

    const [posicao] = await tx
      .select({ changeSeq: workspaces.changeSeq })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));

    // `cursor` é o ponto de leitura deste aparelho — nunca o high-water mark
    // da empresa. Devolver changeSeq faria o cliente pular alterações alheias.
    return {
      results,
      cursor: String(deviceCursor),
      serverChangeSeq: String(posicao?.changeSeq ?? 0),
    };
  }

  /**
   * Teto de produtos do plano, avaliado sobre o lote inteiro.
   *
   * Recusar operação por operação deixaria produtos "meio sincronizados" —
   * criados no aparelho, recusados na nuvem, com movimentações órfãs atrás.
   * Em vez disso o lote é aceito ou recusado por completo: o aparelho
   * guarda tudo na fila e tenta de novo quando o plano (ou o estoque) mudar.
   * Exclusões no mesmo lote contam a favor, para que reduzir o estoque seja
   * um caminho possível sem assinar.
   */
  private async assertProductLimit(
    tx: Transaction,
    workspaceId: string,
    body: PushBody,
    plan: PlanContext,
  ): Promise<void> {
    if (plan.productLimit === null) return;

    const upserts = new Set<string>();
    const deletes = new Set<string>();
    for (const operation of body.operations) {
      if (operation.entity !== ENTITY_PRODUTO) continue;
      if (operation.op === 'upsert') upserts.add(operation.entityId);
      if (operation.op === 'delete') deletes.add(operation.entityId);
    }
    if (upserts.size === 0 && deletes.size === 0) return;

    const ids = [...new Set([...upserts, ...deletes])];
    const existentes = await tx
      .select({ id: products.id, deletedAt: products.deletedAt })
      .from(products)
      .where(and(eq(products.workspaceId, workspaceId), inArray(products.id, ids)));
    const vivosNaNuvem = new Set(existentes.filter((row) => row.deletedAt === null).map((row) => row.id));
    const conhecidos = new Set(existentes.map((row) => row.id));

    let novos = 0;
    for (const id of upserts) {
      if (!conhecidos.has(id) && !deletes.has(id)) novos += 1;
    }
    let removidos = 0;
    for (const id of deletes) {
      if (vivosNaNuvem.has(id)) removidos += 1;
    }
    if (novos === 0) return;

    const atual = await countLiveProducts(tx, workspaceId);
    const projetado = atual + novos - removidos;
    if (projetado > plan.productLimit) {
      throw planLimitReached({
        feature: Feature.PRODUCTS,
        limit: plan.productLimit,
        current: projetado,
        planKey: plan.planKey,
        message: productLimitMessage(plan.productLimit, projetado),
      });
    }
  }

  private async applyOperation(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    permissions: ReadonlySet<string>,
    operation: Operation,
  ): Promise<OperationResult> {
    // A resposta pode ter se perdido no caminho e o aparelho reenviado a
    // mesma operação. Devolver o resultado guardado é o que impede uma saída
    // de estoque de ser cobrada duas vezes.
    const [anterior] = await tx
      .select({ result: syncOperations.result })
      .from(syncOperations)
      .where(
        and(eq(syncOperations.workspaceId, workspaceId), eq(syncOperations.opId, operation.opId)),
      );

    if (anterior) {
      // Devolve o resultado original intacto. Sobrescrever com 'duplicada'
      // fazia o cliente descartar rejeições e conflitos após um reenvio.
      const guardado = anterior.result as OperationResult;
      return {
        ...guardado,
        opId: operation.opId,
        entityId: operation.entityId,
        replayed: true,
      };
    }

    // Reserva o opId antes de aplicar. Duas requisições concorrentes com o
    // mesmo opId: só uma ganha o INSERT; a outra lê o resultado já gravado.
    const reivindicada = await tx
      .insert(syncOperations)
      .values({
        workspaceId,
        opId: operation.opId,
        entityType: operation.entity,
        entityId: operation.entityId,
        deviceId,
        status: 'pendente',
        result: { opId: operation.opId, entityId: operation.entityId, status: 'aplicada' },
      })
      .onConflictDoNothing()
      .returning({ opId: syncOperations.opId });

    if (reivindicada.length === 0) {
      const [duplicada] = await tx
        .select({ result: syncOperations.result, status: syncOperations.status })
        .from(syncOperations)
        .where(
          and(eq(syncOperations.workspaceId, workspaceId), eq(syncOperations.opId, operation.opId)),
        );
      // A outra requisição ainda está aplicando: pedir retry em vez de mentir
      // que a operação já foi gravada.
      if (!duplicada || duplicada.status === 'pendente') {
        return {
          opId: operation.opId,
          entityId: operation.entityId,
          status: 'rejeitada',
          code: ErrorCode.CONFLICT,
          message: 'Esta operação ainda está sendo processada. Tente novamente.',
        };
      }
      const guardado = duplicada.result as OperationResult;
      return { ...guardado, opId: operation.opId, entityId: operation.entityId, replayed: true };
    }

    const exigida =
      operation.entity === ENTITY_MOVIMENTACAO && operation.op === 'movement'
        ? permissaoDeMovimento(operation.payload)
        : PERMISSAO_POR_OPERACAO[`${operation.entity}:${operation.op}`];
    if (exigida && !permissions.has(exigida)) {
      // Rejeitada, e não adiada: o papel do usuário não vai mudar por insistir,
      // e a operação precisa sair da fila com aviso em vez de repetir sozinha
      // até o fim dos tempos.
      return this.atualizarResultado(tx, workspaceId, operation, {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.MISSING_PERMISSION,
        message: 'Seu perfil não permite esta alteração.',
      });
    }

    let resultado: OperationResult;
    try {
      resultado = await tx.transaction(async (savepoint) =>
        this.executar(savepoint, workspaceId, userId, deviceId, operation),
      );
    } catch (error) {
      const rejeicao = this.traduzirFalha(error, operation);
      if (!rejeicao) throw error;
      resultado = rejeicao;
    }

    return this.atualizarResultado(tx, workspaceId, operation, resultado);
  }

  private async executar(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    operation: Operation,
  ): Promise<OperationResult> {
    if (operation.entity === ENTITY_PRODUTO && operation.op === 'upsert') {
      return this.upsertProduto(tx, workspaceId, userId, deviceId, operation);
    }
    if (operation.entity === ENTITY_PRODUTO && operation.op === 'delete') {
      return this.excluirProduto(tx, workspaceId, userId, operation);
    }
    if (operation.entity === ENTITY_MOVIMENTACAO && operation.op === 'movement') {
      return this.registrarMovimento(tx, workspaceId, userId, operation);
    }
    if (operation.entity === ENTITY_CLIENTE && operation.op === 'upsert') {
      return this.upsertCliente(tx, workspaceId, userId, operation);
    }
    if (operation.entity === ENTITY_CLIENTE && operation.op === 'delete') {
      return this.excluirCliente(tx, workspaceId, userId, operation);
    }
    if (operation.entity === ENTITY_VEICULO && operation.op === 'upsert') {
      return this.upsertVeiculo(tx, workspaceId, userId, operation);
    }
    if (operation.entity === ENTITY_VEICULO && operation.op === 'delete') {
      return this.excluirVeiculo(tx, workspaceId, userId, operation);
    }

    return {
      opId: operation.opId,
      entityId: operation.entityId,
      status: 'rejeitada',
      code: ErrorCode.VALIDATION_FAILED,
      message: `Operação não reconhecida: ${operation.entity}/${operation.op}.`,
    };
  }

  private async upsertProduto(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = productInputSchema.safeParse(operation.payload);
    if (!entrada.success) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Produto em formato não reconhecido.',
      };
    }
    let payload = entrada.data;

    // A foto só vale se a imagem existe nesta empresa. Ponteiro para uma
    // imagem desconhecida é ignorado (o resto do produto é aplicado): travar o
    // estoque por causa de uma foto seria o contrário do que o usuário quer. O
    // aparelho vê no pull que a foto não foi aceita e reenvia a imagem.
    if (typeof payload.photoHash === 'string') {
      const [imagem] = await tx
        .select({ hash: workspaceImages.hash })
        .from(workspaceImages)
        .where(and(eq(workspaceImages.workspaceId, workspaceId), eq(workspaceImages.hash, payload.photoHash)))
        .limit(1);
      if (!imagem) {
        const { photoHash: _descartado, ...resto } = payload;
        const previous = payload.previous ? Object.fromEntries(Object.entries(payload.previous).filter(([campo]) => campo !== 'photoHash')) : undefined;
        payload = { ...resto, ...(previous ? { previous } : {}) };
      }
    }

    const [atual] = await tx
      .select()
      .from(products)
      .where(and(eq(products.workspaceId, workspaceId), eq(products.id, payload.id)));

    if (!atual) {
      const seq = await nextChangeSeq(tx, workspaceId);
      await tx.insert(products).values({
        id: payload.id,
        workspaceId,
        ...this.camposEditaveis(payload),
        // O saldo é a soma das movimentações, sempre. O cliente que cria um
        // produto com quantidade inicial envia junto a movimentação de
        // `cadastro` (ou `importacao`) que a explica; aceitar também o
        // `quantity` do cadastro contava esse saldo duas vezes. A exceção é a
        // carga inicial, que tem caminho próprio e traz o saldo pronto.
        quantityCache: '0',
        rev: payload.rev,
        changeSeq: seq,
        lastOpId: operation.opId,
      });

      // Movimentações que chegaram antes do produto (ver registrarMovimento)
      // passam a apontar para ele e entram no saldo. O gatilho de saldo só
      // roda na inserção da movimentação, então a soma vai à mão. Elas têm
      // changeSeq menor que o do produto, logo o pull as entrega antes dele e
      // o saldo que vai junto com o produto já as inclui — a conta de
      // `posteriores` continua certa.
      const adotadas = await tx
        .update(stockMovements)
        .set({ productId: payload.id, intendedProductId: null })
        .where(
          and(
            eq(stockMovements.workspaceId, workspaceId),
            eq(stockMovements.intendedProductId, payload.id),
            isNull(stockMovements.productId),
            // Só as que subiram por aqui. As da carga inicial são ligadas ao
            // produto no fim da carga e não entram nesta conta: lá o saldo
            // veio declarado do aparelho e já as inclui.
            isNotNull(stockMovements.opId),
          ),
        )
        .returning({ quantity: stockMovements.quantity });
      if (adotadas.length > 0) {
        const saldo = adotadas.reduce((total, row) => total + Number(row.quantity), 0);
        await tx
          .update(products)
          .set({ quantityCache: String(Math.round(saldo * 10_000) / 10_000) })
          .where(and(eq(products.workspaceId, workspaceId), eq(products.id, payload.id)));
      }

      return {
        opId: operation.opId,
        entityId: payload.id,
        status: 'aplicada',
        rev: payload.rev,
        changeSeq: String(seq),
      };
    }

    // Editar um produto que já foi excluído por outra pessoa não é erro do
    // usuário, mas também não pode ressuscitar o registro em silêncio. A
    // exclusão prevalece e a edição fica guardada para quem quiser restaurar.
    if (atual.deletedAt) {
      await this.registrarConflito(tx, workspaceId, userId, deviceId, operation, {
        kind: 'exclusao_vs_edicao',
        status: 'pendente',
        field: null,
        baseValue: null,
        keptValue: { deletedAt: atual.deletedAt.getTime() },
        discardedValue: payload,
      });
      return this.conflito(operation, atual, 'Este produto foi excluído em outro aparelho.');
    }

    // Sem baseRev não há como saber de que versão a edição partiu. Aceitar
    // cegamente era last-write-wins silencioso — a coisa que a tabela de
    // conflitos existe para impedir. Recusar com código estável é acionável
    // pelo cliente (ele reenvia com baseRev após um pull).
    if (operation.baseRev === null || operation.baseRev === undefined) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Envie a revisão de origem (baseRev) para editar um produto existente.',
      };
    }

    if (operation.baseRev !== atual.rev) {
      return this.mesclarProduto(tx, workspaceId, userId, deviceId, operation, payload, atual);
    }

    const seq = await nextChangeSeq(tx, workspaceId);
    const novoRev = atual.rev + 1;

    // Compare-and-set atômico: se outro push ganhou a corrida entre a leitura
    // e este UPDATE, zero linhas voltam e a edição vira merge/conflito.
    const atualizados = await tx
      .update(products)
      .set({
        ...this.camposEditaveis(payload),
        rev: novoRev,
        changeSeq: seq,
        lastOpId: operation.opId,
      })
      .where(
        and(
          eq(products.workspaceId, workspaceId),
          eq(products.id, payload.id),
          eq(products.rev, atual.rev),
        ),
      )
      .returning({ rev: products.rev });

    if (atualizados.length === 0) {
      const [recente] = await tx
        .select()
        .from(products)
        .where(and(eq(products.workspaceId, workspaceId), eq(products.id, payload.id)));
      if (!recente) {
        return {
          opId: operation.opId,
          entityId: operation.entityId,
          status: 'rejeitada',
          code: ErrorCode.NOT_FOUND,
          message: 'Produto não encontrado.',
        };
      }
      return this.mesclarProduto(tx, workspaceId, userId, deviceId, operation, payload, recente);
    }

    return {
      opId: operation.opId,
      entityId: payload.id,
      status: 'aplicada',
      rev: novoRev,
      changeSeq: String(seq),
    };
  }

  /**
   * Resolve uma edição que partiu de uma versão que já não é a atual.
   *
   * A pergunta que importa não é "quem salvou por último", é "vocês mexeram na
   * mesma coisa?". Duas pessoas ajustando o mesmo produto quase nunca estão
   * discordando: uma corrigiu o fornecedor, a outra a categoria. Comparando o
   * valor de partida de cada campo com o que está no servidor, as edições que
   * não se cruzam são mescladas e ninguém perde trabalho.
   *
   * Sobra o caso em que os dois mexeram no mesmo campo. Aí não existe resposta
   * automática correta para nome e preço — são decisões de negócio — e o
   * aparelho recebe o estado atual para que uma pessoa escolha. Nos campos
   * descritivos, prevalece o que já está no servidor, e o valor descartado vai
   * para o registro de conflitos em vez de sumir.
   */
  private async mesclarProduto(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    operation: Operation,
    payload: ReturnType<typeof productInputSchema.parse>,
    atual: ProdutoRow,
  ): Promise<OperationResult> {
    const partida = payload.previous ?? {};
    const alterados = Object.keys(partida).filter(
      (campo) =>
        CAMPOS_COMPARAVEIS.has(campo) &&
        // Custo ausente no payload é "não mexi", mesmo que `previous` o cite:
        // tratá-lo como alterado gravaria nulo por cima do custo cadastrado.
        !(campo === 'unitCost' && payload.unitCost === undefined) &&
        !(campo === 'unitWeightKg' && payload.unitWeightKg === undefined),
    );

    // Aparelho de uma versão que ainda não informa o ponto de partida. Sem
    // isso, mesclar seria adivinhação: o estado do servidor volta e o app
    // refaz a edição por cima da versão nova.
    if (alterados.length === 0) {
      await this.registrarConflito(tx, workspaceId, userId, deviceId, operation, {
        kind: 'campo',
        status: 'pendente',
        field: null,
        baseValue: null,
        keptValue: this.produtoComoAlteracao(atual).data,
        discardedValue: payload,
      });
      return this.conflito(operation, atual, 'Este produto foi alterado em outro aparelho.');
    }

    const disputados = alterados.filter((campo) => {
      const noServidor = this.valorNoServidor(atual, campo);
      const doAparelho = this.valorEnviado(payload, campo);
      // O outro lado mexeu no campo, e não para o mesmo valor.
      return (
        !iguais(noServidor, partida[campo] ?? null) && !iguais(noServidor, doAparelho)
      );
    });

    const exigemDecisao = disputados.filter((campo) => CAMPOS_DE_DECISAO.has(campo));

    if (exigemDecisao.length > 0) {
      for (const campo of exigemDecisao) {
        await this.registrarConflito(tx, workspaceId, userId, deviceId, operation, {
          kind: 'campo',
          status: 'pendente',
          field: campo,
          baseValue: partida[campo] ?? null,
          keptValue: this.valorNoServidor(atual, campo),
          discardedValue: this.valorEnviado(payload, campo),
        });
      }
      return this.conflito(
        operation,
        atual,
        exigemDecisao.includes('name')
          ? 'O nome deste produto foi alterado em outro aparelho.'
          : 'O preço deste produto foi alterado em outro aparelho.',
      );
    }

    const mesclados: Record<string, unknown> = {};
    for (const campo of alterados) {
      if (disputados.includes(campo)) {
        // Campo descritivo alterado dos dois lados: prevalece o que já está no
        // servidor, que é a alteração mais recente na ordem dele.
        await this.registrarConflito(tx, workspaceId, userId, deviceId, operation, {
          kind: 'campo',
          status: 'automatico',
          field: campo,
          baseValue: partida[campo] ?? null,
          keptValue: this.valorNoServidor(atual, campo),
          discardedValue: this.valorEnviado(payload, campo),
        });
        continue;
      }
      Object.assign(mesclados, this.colunaDe(campo, payload));
    }

    const seq = await nextChangeSeq(tx, workspaceId);
    const novoRev = atual.rev + 1;

    await tx
      .update(products)
      .set({ ...mesclados, rev: novoRev, changeSeq: seq, lastOpId: operation.opId })
      .where(and(eq(products.workspaceId, workspaceId), eq(products.id, payload.id)));

    return {
      opId: operation.opId,
      entityId: payload.id,
      status: 'aplicada',
      rev: novoRev,
      changeSeq: String(seq),
    };
  }

  private valorNoServidor(atual: ProdutoRow, campo: string): string | number | null {
    switch (campo) {
      case 'name':
        return atual.name;
      case 'description':
        return atual.description;
      case 'unitValue':
        return Number(atual.unitValue);
      case 'minStock':
        return Number(atual.minStock);
      case 'unit':
        return atual.unit;
      case 'category':
        return atual.category;
      case 'supplier':
        return atual.supplier;
      case 'location':
        return atual.location;
      case 'sku':
        return atual.sku;
      case 'barcode':
        return atual.barcode;
      case 'photoHash':
        return atual.photoHash;
      case 'unitCost':
        return atual.unitCost === null ? null : Number(atual.unitCost);
      case 'unitWeightKg':
        return atual.unitWeightKg === null ? null : Number(atual.unitWeightKg);
      default:
        return null;
    }
  }

  private valorEnviado(
    payload: ReturnType<typeof productInputSchema.parse>,
    campo: string,
  ): string | number | null {
    const valor = (payload as unknown as Record<string, unknown>)[campo];
    if (valor === undefined || valor === null) return null;
    return typeof valor === 'number' ? valor : String(valor);
  }

  private colunaDe(
    campo: string,
    payload: ReturnType<typeof productInputSchema.parse>,
  ): Record<string, unknown> {
    switch (campo) {
      case 'name':
        return { name: payload.name };
      case 'description':
        return { description: payload.description ?? null };
      case 'unitValue':
        return { unitValue: String(payload.unitValue) };
      case 'minStock':
        return { minStock: String(payload.minStock) };
      case 'unit':
        return { unit: payload.unit ?? null };
      case 'category':
        return { category: payload.category ?? null };
      case 'supplier':
        return { supplier: payload.supplier ?? null };
      case 'location':
        return { location: payload.location ?? null };
      case 'sku':
        return { sku: payload.sku ?? null };
      case 'barcode':
        return { barcode: payload.barcode ?? null };
      case 'photoHash':
        return { photoHash: payload.photoHash ?? null };
      case 'unitCost':
        if (payload.unitCost === undefined) return {};
        return { unitCost: payload.unitCost === null ? null : String(payload.unitCost) };
      case 'unitWeightKg':
        if (payload.unitWeightKg === undefined) return {};
        return { unitWeightKg: payload.unitWeightKg === null ? null : String(payload.unitWeightKg) };
      default:
        return {};
    }
  }

  private async registrarConflito(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    operation: Operation,
    dados: {
      kind: 'campo' | 'exclusao_vs_edicao';
      status: 'automatico' | 'pendente';
      field: string | null;
      baseValue: unknown;
      keptValue: unknown;
      discardedValue: unknown;
    },
  ): Promise<void> {
    recordConflict(dados.kind);

    await tx.insert(conflictLog).values({
      workspaceId,
      entityType: operation.entity,
      entityId: operation.entityId,
      field: dados.field,
      kind: dados.kind,
      status: dados.status,
      baseValue: dados.baseValue,
      keptValue: dados.keptValue,
      discardedValue: dados.discardedValue,
      opId: operation.opId,
      deviceId,
      createdBy: userId,
    });

    await recordAudit(tx, {
      workspaceId,
      actorUserId: userId,
      actorDeviceId: deviceId,
      action: AuditAction.SYNC_CONFLICT_RECORDED,
      entityType: operation.entity,
      entityId: operation.entityId,
      metadata: { field: dados.field, kind: dados.kind, status: dados.status },
    });
  }

  /**
   * Campos que uma edição pode alterar.
   *
   * `quantityCache` fica de fora: o saldo é consequência das movimentações, e
   * aceitá-lo de um formulário de edição permitiria corrigir o estoque sem
   * deixar rastro de quem mudou e por quê.
   */
  private camposEditaveis(payload: ReturnType<typeof productInputSchema.parse>) {
    return {
      name: payload.name,
      description: payload.description ?? null,
      unitValue: String(payload.unitValue),
      minStock: String(payload.minStock),
      unit: payload.unit ?? null,
      category: payload.category ?? null,
      supplier: payload.supplier ?? null,
      location: payload.location ?? null,
      sku: payload.sku ?? null,
      barcode: payload.barcode ?? null,
      // Só quando o aparelho informou (null remove): ver `productInputSchema`.
      ...(payload.photoHash !== undefined ? { photoHash: payload.photoHash } : {}),
      // Idem para o custo: versões antigas do app não o enviam.
      ...(payload.unitCost !== undefined
        ? { unitCost: payload.unitCost === null ? null : String(payload.unitCost) }
        : {}),
      ...(payload.unitWeightKg !== undefined
        ? { unitWeightKg: payload.unitWeightKg === null ? null : String(payload.unitWeightKg) }
        : {}),
    };
  }

  private async excluirProduto(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = productTombstoneSchema.safeParse(operation.payload);
    if (!entrada.success) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Exclusão em formato não reconhecido.',
      };
    }

    const [atual] = await tx
      .select()
      .from(products)
      .where(and(eq(products.workspaceId, workspaceId), eq(products.id, operation.entityId)));

    // Excluir o que não existe é o resultado que se queria. Recusar faria a
    // operação ficar presa na fila do aparelho sem nada a corrigir.
    if (!atual) {
      return { opId: operation.opId, entityId: operation.entityId, status: 'aplicada' };
    }
    if (atual.deletedAt) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'aplicada',
        rev: atual.rev,
        changeSeq: String(atual.changeSeq),
      };
    }

    const seq = await nextChangeSeq(tx, workspaceId);
    const novoRev = atual.rev + 1;

    await tx
      .update(products)
      .set({
        deletedAt: new Date(entrada.data.deletedAt),
        deletedBy: userId,
        rev: novoRev,
        changeSeq: seq,
        lastOpId: operation.opId,
      })
      .where(and(eq(products.workspaceId, workspaceId), eq(products.id, operation.entityId)));

    return {
      opId: operation.opId,
      entityId: operation.entityId,
      status: 'aplicada',
      rev: novoRev,
      changeSeq: String(seq),
    };
  }

  /**
   * Grava uma movimentação.
   *
   * Movimentação é fato consumado: não tem versão, não tem edição e não entra
   * em conflito. Duas pessoas registrando saídas do mesmo produto ao mesmo
   * tempo não estão discordando — as duas saídas aconteceram, e o saldo é a
   * soma delas.
   */
  private async registrarMovimento(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = movementInputSchema.safeParse(operation.payload);
    if (!entrada.success) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Movimentação em formato não reconhecido.',
      };
    }
    const payload = entrada.data;

    const [existente] = await tx
      .select({ changeSeq: stockMovements.changeSeq })
      .from(stockMovements)
      .where(and(eq(stockMovements.workspaceId, workspaceId), eq(stockMovements.id, payload.id)));

    if (existente) {
      return {
        opId: operation.opId,
        entityId: payload.id,
        status: 'duplicada',
        changeSeq: String(existente.changeSeq),
      };
    }

    const [produto] = payload.productId
      ? await tx
          .select({ id: products.id, name: products.name, unitValue: products.unitValue })
          .from(products)
          .where(and(eq(products.workspaceId, workspaceId), eq(products.id, payload.productId)))
      : [];

    const seq = await nextChangeSeq(tx, workspaceId);

    await tx.insert(stockMovements).values({
      id: payload.id,
      workspaceId,
      // Produto ausente vira vínculo nulo em vez de recusa: o histórico é
      // verdadeiro mesmo quando o produto foi apagado, e perdê-lo seria pior.
      // Mas o produto pode simplesmente ainda não ter chegado (a fila do app
      // pode mandar o cadastro depois da movimentação): o id pretendido fica
      // guardado, e a criação do produto adota a movimentação e o saldo.
      productId: produto ? produto.id : null,
      intendedProductId: produto ? null : (payload.productId ?? null),
      productName: payload.productName ?? produto?.name ?? null,
      type: payload.changeType.toLowerCase(),
      quantity: String(payload.quantity),
      note: payload.note ?? null,
      occurredAt: new Date(payload.occurredAt),
      createdBy: userId,
      changeSeq: seq,
      opId: operation.opId,
      // Vínculo de estorno. Referência para fora do workspace ou para um id
      // que não existe cai na FK composta (workspace_id, reverses_movement_id)
      // e vira 23503 — traduzido para VALIDATION_FAILED pelo error handler.
      reversesMovementId: payload.reversesMovementId ?? null,
      // Lote da mercadoria: vem só de quem usa o controle de validade.
      batchCode: payload.batchCode?.trim() || null,
      manufacturedOn: payload.manufacturedOn ?? null,
      expiresOn: payload.expiresOn ?? null,
      // Cliente da saída (opcional). Sem id não há nome a guardar: um nome
      // solto não teria como entrar no relatório de nenhum cliente.
      customerId: payload.customerId ?? null,
      customerName: payload.customerId ? (payload.customerName?.trim() || null) : null,
      // Retrato do preço: o que o aparelho mandou ou, na falta (versões
      // antigas, web), o valor do produto agora.
      unitValue:
        payload.unitValue != null
          ? String(payload.unitValue)
          : produto
            ? String(produto.unitValue)
            : null,
      // Empréstimo e caminhão: só de quem ligou os controles em Opções.
      loanTo: payload.loanTo?.trim() || null,
      loanDueOn: payload.loanDueOn ?? null,
      loanMovementId: payload.loanMovementId ?? null,
      takenBy: payload.takenBy?.trim() || null,
      vehicleId: payload.vehicleId ?? null,
      vehicleName: payload.vehicleId ? (payload.vehicleName?.trim() || null) : null,
      weightKg: payload.weightKg != null ? String(payload.weightKg) : null,
    });

    // Na mesma transação: ou ficam a saída e a assinatura, ou nenhuma das duas.
    // Reenvio não chega aqui (é `duplicada`), então não se assina uma saída antiga.
    if (payload.signature && (payload.loanTo?.trim() || payload.takenBy?.trim())) {
      await tx.insert(movementSignatures).values({ workspaceId, movementId: payload.id, strokes: payload.signature });
    }

    return {
      opId: operation.opId,
      entityId: payload.id,
      status: 'aplicada',
      changeSeq: String(seq),
    };
  }

  /**
   * Grava o cadastro de um cliente. A última gravação vale: não há mesclagem
   * nem conflito para telefone e observação, e recusar uma edição feita sem
   * internet deixaria a operação presa na fila sem nada a corrigir.
   */
  private async upsertCliente(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = customerInputSchema.safeParse(operation.payload);
    if (!entrada.success || entrada.data.id !== operation.entityId) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Cliente em formato não reconhecido.',
      };
    }
    const payload = entrada.data;
    const limpo = (valor: string | null | undefined) => valor?.trim() || null;
    const seq = await nextChangeSeq(tx, workspaceId);
    const campos = {
      name: payload.name.trim(),
      phone: limpo(payload.phone),
      email: limpo(payload.email),
      document: limpo(payload.document),
      note: limpo(payload.note),
      changeSeq: seq,
    };

    const [atual] = await tx
      .select({ deletedAt: customers.deletedAt })
      .from(customers)
      .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, payload.id)));

    // Editar um cliente já excluído em outro aparelho não o ressuscita: a
    // exclusão foi uma decisão explícita, a edição provavelmente não a viu.
    if (atual?.deletedAt) {
      return { opId: operation.opId, entityId: payload.id, status: 'aplicada' };
    }

    if (atual) {
      await tx
        .update(customers)
        .set(campos)
        .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, payload.id)));
    } else {
      await tx.insert(customers).values({ id: payload.id, workspaceId, createdBy: userId, ...campos });
    }

    // O nome guardado nas vendas acompanha o cadastro: a cópia existe para
    // sobreviver à exclusão, não para congelar um erro de digitação.
    await tx
      .update(stockMovements)
      .set({ customerName: campos.name })
      .where(
        and(
          eq(stockMovements.workspaceId, workspaceId),
          eq(stockMovements.customerId, payload.id),
          sql`${stockMovements.customerName} IS DISTINCT FROM ${campos.name}`,
        ),
      );

    return { opId: operation.opId, entityId: payload.id, status: 'aplicada', changeSeq: String(seq) };
  }

  private async excluirCliente(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = customerTombstoneSchema.safeParse(operation.payload);
    if (!entrada.success) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Exclusão em formato não reconhecido.',
      };
    }
    const [atual] = await tx
      .select({ deletedAt: customers.deletedAt })
      .from(customers)
      .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, operation.entityId)));
    if (!atual || atual.deletedAt) {
      return { opId: operation.opId, entityId: operation.entityId, status: 'aplicada' };
    }
    const seq = await nextChangeSeq(tx, workspaceId);
    await tx
      .update(customers)
      .set({ deletedAt: new Date(), deletedBy: userId, changeSeq: seq })
      .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, operation.entityId)));
    return { opId: operation.opId, entityId: operation.entityId, status: 'aplicada', changeSeq: String(seq) };
  }

  /** Cadastro de caminhão; mesmas regras do cliente (última gravação vale). */
  private async upsertVeiculo(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = vehicleInputSchema.safeParse(operation.payload);
    if (!entrada.success || entrada.data.id !== operation.entityId) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Caminhão em formato não reconhecido.',
      };
    }
    const payload = entrada.data;
    const seq = await nextChangeSeq(tx, workspaceId);
    const campos = {
      name: payload.name.trim(),
      plate: payload.plate?.trim().toUpperCase() || null,
      maxWeightKg: payload.maxWeightKg != null ? String(payload.maxWeightKg) : null,
      note: payload.note?.trim() || null,
      changeSeq: seq,
      // Editar o nome num aparelho não pode reabrir a carga fechada em outro.
      ...(payload.loadStartedAt !== undefined
        ? { loadStartedAt: payload.loadStartedAt === null ? null : new Date(payload.loadStartedAt) }
        : {}),
    };

    const [atual] = await tx
      .select({ deletedAt: vehicles.deletedAt })
      .from(vehicles)
      .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, payload.id)));
    if (atual?.deletedAt) {
      return { opId: operation.opId, entityId: payload.id, status: 'aplicada' };
    }

    if (atual) {
      await tx
        .update(vehicles)
        .set(campos)
        .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, payload.id)));
    } else {
      await tx.insert(vehicles).values({ id: payload.id, workspaceId, createdBy: userId, ...campos });
    }

    await tx
      .update(stockMovements)
      .set({ vehicleName: campos.name })
      .where(
        and(
          eq(stockMovements.workspaceId, workspaceId),
          eq(stockMovements.vehicleId, payload.id),
          sql`${stockMovements.vehicleName} IS DISTINCT FROM ${campos.name}`,
        ),
      );

    return { opId: operation.opId, entityId: payload.id, status: 'aplicada', changeSeq: String(seq) };
  }

  private async excluirVeiculo(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    operation: Operation,
  ): Promise<OperationResult> {
    const entrada = customerTombstoneSchema.safeParse(operation.payload);
    if (!entrada.success) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Exclusão em formato não reconhecido.',
      };
    }
    const [atual] = await tx
      .select({ deletedAt: vehicles.deletedAt })
      .from(vehicles)
      .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, operation.entityId)));
    if (!atual || atual.deletedAt) {
      return { opId: operation.opId, entityId: operation.entityId, status: 'aplicada' };
    }
    const seq = await nextChangeSeq(tx, workspaceId);
    await tx
      .update(vehicles)
      .set({ deletedAt: new Date(), deletedBy: userId, changeSeq: seq })
      .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, operation.entityId)));
    return { opId: operation.opId, entityId: operation.entityId, status: 'aplicada', changeSeq: String(seq) };
  }

  // ---------------------------------------------------------------------------
  // Leitura
  // ---------------------------------------------------------------------------

  /**
   * Entrega as alterações posteriores ao cursor, em ordem.
   *
   * Produtos e movimentações são lidos em consultas separadas sob READ
   * COMMITTED (cada instrução tem snapshot próprio). Sem um teto comum, uma
   * alteração que commitasse entre as duas consultas entraria numa e não na
   * outra, e o nextCursor avançaria por cima dela para sempre. O teto é o
   * `changeSeq` já lido da empresa: como `next_change_seq` segura o lock da
   * linha até o commit, tudo ≤ esse valor está garantidamente visível.
   */
  /**
   * Retrato do saldo de cada produto vivo, para o aparelho conferir o dele.
   *
   * Existe porque os dois lados guardam o saldo de formas diferentes — campo
   * do produto no aparelho, soma das movimentações aqui (regra 9) — e, até
   * esta rota, nada comparava um com o outro: cada lado ficava internamente
   * coerente e a divergência só aparecia quando o cliente reclamava.
   *
   * Devolve junto o `changeSeq` da empresa no instante da leitura. O aparelho
   * só pode agir sobre a diferença se o cursor dele for esse mesmo: qualquer
   * alteração que ele ainda não baixou explicaria o desencontro sem haver
   * defeito nenhum.
   */
  async balances(
    tx: Transaction,
    workspaceId: string,
    query: BalancesQuery,
    limitePadrao: number,
  ): Promise<{
    items: { id: string; quantity: string }[];
    nextAfter: string | null;
    hasMore: boolean;
    changeSeq: string;
    seededAt: number | null;
  }> {
    const limite = query.limit ?? limitePadrao;

    const linhas = await tx
      .select({ id: products.id, quantity: products.quantityCache })
      .from(products)
      .where(
        and(
          eq(products.workspaceId, workspaceId),
          isNull(products.deletedAt),
          ...(query.after ? [gt(products.id, query.after)] : []),
        ),
      )
      .orderBy(asc(products.id))
      .limit(limite + 1);

    // A posição é lida DEPOIS das linhas, e não antes: a transação roda em
    // READ COMMITTED, então cada comando vê um retrato próprio. Lendo por
    // último, uma gravação concorrente faz a posição ficar à frente do cursor
    // do aparelho — que então adia a conferência. Na ordem inversa o aparelho
    // receberia quantidades novas com uma posição velha, acharia que está
    // tudo em dia e desfaria a alteração feita na web um instante antes.
    //
    // E a posição é o maior `change_seq` **entregue**, não o contador da
    // empresa: o cursor do aparelho vem do `pull`, que devolve o seq da
    // última alteração que ele leu. Um seq alocado e não gravado (uma troca
    // que perdeu a corrida, por exemplo) deixa o contador à frente para
    // sempre — e compará-lo com o cursor desligaria a conferência em
    // silêncio, justamente nas empresas mais movimentadas.
    const [posicao] = await tx.execute<{ change_seq: string }>(sql`
      SELECT GREATEST(
        (SELECT coalesce(max(change_seq), 0) FROM products WHERE workspace_id = ${workspaceId}),
        (SELECT coalesce(max(change_seq), 0) FROM stock_movements WHERE workspace_id = ${workspaceId})
      )::text AS change_seq
    `).then((resultado) => resultado.rows);

    const [empresa] = await tx
      .select({ id: workspaces.id, seededAt: workspaces.seededAt })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));

    if (!empresa) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Empresa não encontrada.');
    }

    const hasMore = linhas.length > limite;
    const items = hasMore ? linhas.slice(0, limite) : linhas;

    return {
      items: items.map((linha) => ({ id: linha.id, quantity: String(linha.quantity) })),
      nextAfter: hasMore ? (items[items.length - 1]?.id ?? null) : null,
      hasMore,
      changeSeq: posicao?.change_seq ?? '0',
      // Quando a carga inicial fechou. É a fronteira entre o histórico que
      // subiu como saldo declarado — e que a nuvem pode nem ter em registro —
      // e os fatos que vieram depois, um a um. Só estes últimos o aparelho
      // pode repor: reenviar os antigos somaria um saldo já contado.
      seededAt: empresa.seededAt ? empresa.seededAt.getTime() : null,
    };
  }

  /**
   * Identificadores das movimentações que a nuvem tem para um produto.
   *
   * Segunda etapa da conferência de saldo: sabendo quais a nuvem conhece, o
   * aparelho descobre quais das suas nunca chegaram e as reenvia. É assim, e
   * não com um ajuste de diferença, porque o que falta lá são fatos — e um
   * ajuste sintético deixaria o histórico do aparelho sem explicar o próprio
   * saldo, estragando a conferência, a exportação e a restauração de cópia.
   */
  async productMovementIds(
    tx: Transaction,
    workspaceId: string,
    productId: string,
    query: MovementIdsQuery,
    limitePadrao: number,
  ): Promise<{ items: string[]; nextAfter: string | null; hasMore: boolean }> {
    const limite = query.limit ?? limitePadrao;

    const linhas = await tx
      .select({ id: stockMovements.id })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.workspaceId, workspaceId),
          // O vínculo pretendido conta como vínculo: a movimentação que
          // chegou antes do produto está na nuvem, e tratá-la como ausente
          // faria o aparelho reenviá-la todo dia sem nunca mudar nada.
          or(
            eq(stockMovements.productId, productId),
            and(isNull(stockMovements.productId), eq(stockMovements.intendedProductId, productId)),
          ),
          ...(query.after ? [gt(stockMovements.id, query.after)] : []),
        ),
      )
      .orderBy(asc(stockMovements.id))
      .limit(limite + 1);

    const hasMore = linhas.length > limite;
    const items = hasMore ? linhas.slice(0, limite) : linhas;

    return {
      items: items.map((linha) => linha.id),
      nextAfter: hasMore ? (items[items.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  async pull(
    tx: Transaction,
    workspaceId: string,
    userId: string,
    deviceId: string | null,
    query: PullQuery,
    limitePadrao: number,
  ): Promise<{ changes: Change[]; nextCursor: string; hasMore: boolean; serverTime: string }> {
    const limite = query.limit ?? limitePadrao;

    const [empresa] = await tx
      .select({
        changeSeq: workspaces.changeSeq,
        horizonte: workspaces.tombstoneHorizonSeq,
      })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));

    if (!empresa) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Empresa não encontrada.');
    }

    // Cursor anterior à limpeza de lápides não pode ser atendido: as exclusões
    // que ele ainda não viu já não estão mais lá para serem entregues.
    if (query.cursor > 0 && query.cursor < empresa.horizonte) {
      throw this.pedirRecarga(
        'Este aparelho ficou muito tempo sem sincronizar e precisa recarregar os dados.',
      );
    }

    // Cursor à frente do servidor significa que ele veio de outro banco — uma
    // empresa restaurada de backup, um aparelho trocado de conta. Continuar
    // daí faria o aparelho ignorar em silêncio tudo que existe hoje.
    if (query.cursor > empresa.changeSeq) {
      throw this.pedirRecarga('O ponto de leitura deste aparelho não confere com o do servidor.');
    }

    const teto = empresa.changeSeq;

    // `posteriores` é a soma das movimentações do produto com changeSeq maior
    // que o do próprio produto, lida no mesmo snapshot do saldo. O aparelho
    // que ainda não conhece o produto grava o saldo que vem aqui e, em
    // seguida, soma cada movimentação posterior que receber — então o saldo
    // entregue precisa ser o daquele ponto da sequência, não o atual. Entregar
    // o saldo atual fazia o segundo aparelho contar essas movimentações duas
    // vezes. As colunas vão com o nome da tabela escrito à mão: numa consulta
    // de uma tabela só o Drizzle as renderiza sem qualificador, e dentro da
    // subconsulta elas seriam lidas como colunas de `m`.
    const produtos = await tx
      .select({
        row: products,
        posteriores: sql<string>`coalesce((
          SELECT sum(m.quantity) FROM stock_movements m
          WHERE m.workspace_id = products.workspace_id
            AND m.product_id = products.id
            AND m.change_seq > products.change_seq
        ), 0)`,
      })
      .from(products)
      .where(
        and(
          eq(products.workspaceId, workspaceId),
          gt(products.changeSeq, query.cursor),
          lte(products.changeSeq, teto),
        ),
      )
      .orderBy(asc(products.changeSeq))
      .limit(limite + 1);

    const movimentos = await tx
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.workspaceId, workspaceId),
          gt(stockMovements.changeSeq, query.cursor),
          lte(stockMovements.changeSeq, teto),
        ),
      )
      .orderBy(asc(stockMovements.changeSeq))
      .limit(limite + 1);

    // Só se há assinatura; o desenho é buscado quando alguém quer ver.
    const comNome = movimentos.filter((row) => row.takenBy || row.loanTo).map((row) => row.id);
    const assinadas = new Set(
      comNome.length === 0
        ? []
        : (
            await tx
              .select({ id: movementSignatures.movementId })
              .from(movementSignatures)
              .where(and(eq(movementSignatures.workspaceId, workspaceId), inArray(movementSignatures.movementId, comNome)))
          ).map((row) => row.id),
    );

    const clientes = await tx
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.workspaceId, workspaceId),
          gt(customers.changeSeq, query.cursor),
          lte(customers.changeSeq, teto),
        ),
      )
      .orderBy(asc(customers.changeSeq))
      .limit(limite + 1);

    const veiculos = await tx
      .select()
      .from(vehicles)
      .where(
        and(
          eq(vehicles.workspaceId, workspaceId),
          gt(vehicles.changeSeq, query.cursor),
          lte(vehicles.changeSeq, teto),
        ),
      )
      .orderBy(asc(vehicles.changeSeq))
      .limit(limite + 1);

    const todas: Change[] = [
      ...produtos.map(({ row, posteriores }) => this.produtoComoAlteracao(row, Number(posteriores))),
      ...movimentos.map((row) => this.movimentoComoAlteracao(row, assinadas.has(row.id))),
      ...clientes.map((row) => this.clienteComoAlteracao(row)),
      ...veiculos.map((row) => this.veiculoComoAlteracao(row)),
    ].sort((a, b) => Number(a.changeSeq) - Number(b.changeSeq));

    const pagina = todas.slice(0, limite);
    const hasMore = todas.length > limite;
    const ultima = pagina[pagina.length - 1];
    const nextCursor = ultima ? ultima.changeSeq : String(query.cursor);

    if (deviceId) {
      await this.touchCursor(tx, workspaceId, deviceId, userId, {
        pull: true,
        cursor: Number(nextCursor),
      });
    }

    recordSyncPull(pagina.length);
    return { changes: pagina, nextCursor, hasMore, serverTime: new Date().toISOString() };
  }

  /**
   * @param movimentosPosteriores soma das movimentações que o leitor ainda vai
   *   receber depois desta alteração (só na leitura incremental).
   */
  private produtoComoAlteracao(row: ProdutoRow, movimentosPosteriores = 0): Change {
    return {
      entity: ENTITY_PRODUTO,
      changeSeq: String(row.changeSeq),
      deleted: row.deletedAt !== null,
      data: {
        id: row.id,
        name: row.name,
        description: row.description,
        // Quatro casas, como a coluna: evita 4.999999 por soma em ponto flutuante.
        quantity: Math.round((Number(row.quantityCache) - movimentosPosteriores) * 10_000) / 10_000,
        unitValue: Number(row.unitValue),
        minStock: Number(row.minStock),
        unit: row.unit,
        category: row.category,
        supplier: row.supplier,
        location: row.location,
        sku: row.sku,
        barcode: row.barcode,
        photoHash: row.photoHash,
        unitCost: row.unitCost === null ? null : Number(row.unitCost),
        unitWeightKg: row.unitWeightKg === null ? null : Number(row.unitWeightKg),
        rev: row.rev,
        updatedAt: row.updatedAt.getTime(),
        deletedAt: row.deletedAt ? row.deletedAt.getTime() : null,
      },
    };
  }

  private movimentoComoAlteracao(row: MovimentoRow, signed: boolean): Change {
    return {
      entity: ENTITY_MOVIMENTACAO,
      changeSeq: String(row.changeSeq),
      deleted: false,
      data: {
        id: row.id,
        productId: row.productId,
        productName: row.productName,
        changeType: row.type,
        quantity: Number(row.quantity),
        note: row.note,
        occurredAt: row.occurredAt.getTime(),
        recordedAt: row.recordedAt.getTime(),
        reversesMovementId: row.reversesMovementId,
        batchCode: row.batchCode,
        manufacturedOn: row.manufacturedOn,
        expiresOn: row.expiresOn,
        customerId: row.customerId,
        customerName: row.customerName,
        unitValue: row.unitValue === null ? null : Number(row.unitValue),
        loanTo: row.loanTo,
        loanDueOn: row.loanDueOn,
        loanMovementId: row.loanMovementId,
        takenBy: row.takenBy,
        signed,
        vehicleId: row.vehicleId,
        vehicleName: row.vehicleName,
        weightKg: row.weightKg === null ? null : Number(row.weightKg),
      },
    };
  }

  private clienteComoAlteracao(row: ClienteRow): Change {
    return {
      entity: ENTITY_CLIENTE,
      changeSeq: String(row.changeSeq),
      deleted: row.deletedAt !== null,
      data: {
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
        document: row.document,
        note: row.note,
        createdAt: row.createdAt.getTime(),
        updatedAt: row.updatedAt.getTime(),
        deletedAt: row.deletedAt ? row.deletedAt.getTime() : null,
      },
    };
  }

  private veiculoComoAlteracao(row: VeiculoRow): Change {
    return {
      entity: ENTITY_VEICULO,
      changeSeq: String(row.changeSeq),
      deleted: row.deletedAt !== null,
      data: {
        id: row.id,
        name: row.name,
        plate: row.plate,
        maxWeightKg: row.maxWeightKg === null ? null : Number(row.maxWeightKg),
        note: row.note,
        loadStartedAt: row.loadStartedAt ? row.loadStartedAt.getTime() : null,
        createdAt: row.createdAt.getTime(),
        updatedAt: row.updatedAt.getTime(),
        deletedAt: row.deletedAt ? row.deletedAt.getTime() : null,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------------

  private conflito(operation: Operation, atual: ProdutoRow, mensagem: string): OperationResult {
    return {
      opId: operation.opId,
      entityId: operation.entityId,
      status: 'conflito',
      rev: atual.rev,
      changeSeq: String(atual.changeSeq),
      code: ErrorCode.SYNC_CONFLICT,
      message: mensagem,
      server: this.produtoComoAlteracao(atual).data,
    };
  }

  private pedirRecarga(mensagem: string): AppError {
    return new AppError(409, ErrorCode.SYNC_RESYNC_REQUIRED, mensagem, {
      extra: { resyncRequired: true },
    });
  }

  /**
   * Converte falhas previsíveis do banco em rejeição da operação.
   *
   * Nome repetido é o caso real: dois aparelhos offline cadastraram "Café" e o
   * segundo esbarra no índice único. Isso não é falha do servidor nem motivo
   * para repetir — é uma decisão que só o usuário pode tomar.
   */
  private traduzirFalha(error: unknown, operation: Operation): OperationResult | null {
    const codigo = pgErrorCode(error);

    if (codigo === '23505') {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.DUPLICATE_NAME,
        message: 'Já existe um produto com este nome nesta empresa.',
      };
    }

    // reversesMovementId apontando para um id que não existe (ou existe só
    // em outro workspace, já que a FK é composta por workspace_id) esbarra
    // aqui. Sem este caso, um vínculo de estorno inválido derrubava o lote
    // inteiro em vez de recusar só esta operação.
    if (codigo === '23503' && operation.entity === ENTITY_MOVIMENTACAO) {
      return {
        opId: operation.opId,
        entityId: operation.entityId,
        status: 'rejeitada',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'A movimentação original do estorno não foi encontrada nesta empresa.',
      };
    }

    return null;
  }

  /** Atualiza o resultado da operação já reivindicada por opId. */
  private async atualizarResultado(
    tx: Transaction,
    workspaceId: string,
    operation: Operation,
    resultado: OperationResult,
  ): Promise<OperationResult> {
    await tx
      .update(syncOperations)
      .set({
        status: resultado.status,
        result: resultado,
        entityId: operation.entityId,
      })
      .where(
        and(eq(syncOperations.workspaceId, workspaceId), eq(syncOperations.opId, operation.opId)),
      );

    return resultado;
  }

  private async touchCursor(
    tx: Transaction,
    workspaceId: string,
    deviceId: string,
    userId: string,
    evento: { push?: boolean; pull?: boolean; cursor?: number },
  ): Promise<void> {
    const agora = new Date();
    const valores = {
      workspaceId,
      deviceId,
      userId,
      cursor: evento.cursor ?? 0,
      lastPushAt: evento.push ? agora : null,
      lastPullAt: evento.pull ? agora : null,
      updatedAt: agora,
    };

    await tx
      .insert(syncCursors)
      .values(valores)
      .onConflictDoUpdate({
        target: [syncCursors.workspaceId, syncCursors.deviceId],
        set: {
          userId,
          // O cursor só avança. Um pull antigo chegando atrasado não pode
          // fazer o servidor achar que o aparelho leu menos do que já leu.
          ...(evento.cursor !== undefined
            ? { cursor: sql`GREATEST(${syncCursors.cursor}, ${evento.cursor})` }
            : {}),
          ...(evento.push ? { lastPushAt: agora } : {}),
          ...(evento.pull ? { lastPullAt: agora } : {}),
          updatedAt: agora,
        },
      });
  }
}
