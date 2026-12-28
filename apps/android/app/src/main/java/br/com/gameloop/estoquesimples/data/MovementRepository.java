package br.com.gameloop.estoquesimples.data;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import org.json.JSONObject;

import java.util.UUID;

/**
 * Registro de movimentações de estoque.
 *
 * A regra central desta classe: alterar a quantidade de um produto e gravar a
 * movimentação correspondente é <b>uma única operação</b>. Antes, eram dois
 * comandos soltos — se o app fosse encerrado entre eles, o saldo mudava sem
 * deixar rastro, ou o histórico registrava algo que não aconteceu. Os dois
 * casos produzem um estoque que não bate com o histórico, e nenhum deles é
 * detectável depois.
 */
public final class MovementRepository {

    private static final String TAG = "MovementRepository";

    /** Tipos gravados no campo {@code change_type}. */
    public static final String ENTRADA = "entrada";
    public static final String SAIDA = "saida";
    public static final String AJUSTE = "ajuste";
    public static final String CADASTRO = "cadastro";
    public static final String IMPORTACAO = "importacao";
    public static final String EDICAO = "edicao";
    public static final String CANCELAMENTO = "cancelamento";

    /**
     * Tipos herdados. O app antigo gravava "venda" e "compra" além de
     * "entrada"/"saida", às vezes em maiúsculas — cada tela usou a sua
     * convenção. Nenhum deles é gerado hoje, mas todos existem no histórico dos
     * aparelhos e precisam somar corretamente. "compra" não precisa de menção
     * explícita: como entrada, cai no caso padrão.
     */
    private static final String VENDA = "venda";

    /**
     * Menor diferença de quantidade que o sistema trata como real. Abaixo
     * disto é ruído de ponto flutuante (0,1 g, 0,001 unidade). Usada pela
     * conferência de saldo (`sync/BalanceAudit`).
     */
    public static final double ACERTO_MINIMO = 0.0001d;

    /**
     * Tipos que gravam {@code quantity} com sinal, porque representam uma
     * correção de saldo e podem ir nos dois sentidos. Nos demais tipos o
     * sentido já está no próprio nome, e a quantidade é sempre positiva.
     */
    private static boolean keepsSign(String changeType) {
        return AJUSTE.equalsIgnoreCase(changeType)
                || CANCELAMENTO.equalsIgnoreCase(changeType)
                || EDICAO.equalsIgnoreCase(changeType);
    }

    /**
     * Efeito real da movimentação sobre o saldo.
     *
     * Guardar entradas e saídas com sinal seria mais elegante em teoria, mas
     * todo o histórico já existente nos aparelhos usa valores positivos para
     * saídas. Passar a gravar negativo exigiria reescrever dados históricos do
     * usuário e mudar todas as telas que exibem a quantidade, para chegar ao
     * mesmo resultado que esta função entrega sem tocar em nada.
     */
    public static double signedQuantity(String changeType, double storedQuantity) {
        if (SAIDA.equalsIgnoreCase(changeType) || VENDA.equalsIgnoreCase(changeType)) {
            return -Math.abs(storedQuantity);
        }
        if (keepsSign(changeType)) {
            return storedQuantity;
        }
        return Math.abs(storedQuantity);
    }

    /**
     * Mesma regra da função acima, para uso dentro de SQL.
     *
     * A comparação passa por {@code LOWER} porque o histórico legado mistura
     * "SAIDA" e "saida"; sem isso, uma saída antiga entraria na soma como
     * entrada e o saldo calculado ficaria maior que o real.
     */
    public static final String SIGNED_QUANTITY_SQL =
            "CASE LOWER(change_type)"
                    + " WHEN '" + SAIDA + "' THEN -ABS(quantity)"
                    + " WHEN '" + VENDA + "' THEN -ABS(quantity)"
                    + " WHEN '" + AJUSTE + "' THEN quantity"
                    + " WHEN '" + CANCELAMENTO + "' THEN quantity"
                    + " WHEN '" + EDICAO + "' THEN quantity"
                    + " ELSE ABS(quantity) END";

    private final SQLiteDatabase db;

    public MovementRepository(SQLiteDatabase db) {
        this.db = db;
    }

    /** Resultado de uma tentativa de movimentação. */
    public static final class Result {
        public final boolean success;
        public final String message;
        public final double newAmount;
        public final String movementUuid;

        private Result(boolean success, String message, double newAmount, String movementUuid) {
            this.success = success;
            this.message = message;
            this.newAmount = newAmount;
            this.movementUuid = movementUuid;
        }

        static Result ok(double newAmount, String movementUuid) {
            return new Result(true, null, newAmount, movementUuid);
        }

        static Result fail(String message) {
            return new Result(false, message, 0d, null);
        }
    }

    /**
     * Aplica uma entrada ou saída de estoque.
     *
     * A quantidade atual é lida <b>dentro da transação</b>, e não recebida de
     * quem chamou. A tela antiga usava o valor que estava na lista da interface,
     * o que significa que duas saídas registradas em sequência rápida partiam
     * do mesmo saldo e uma sobrescrevia a outra. Lendo do banco, saídas
     * concorrentes somam, que é o comportamento que o usuário espera.
     *
     * @param delta positivo para entrada, negativo para saída.
     */
    public Result apply(String productUuid, String changeType, double delta, String note) {
        return apply(productUuid, changeType, delta, note, 0L);
    }

    /**
     * @param when data da movimentação em millis, ou 0 para "agora". Datas
     *             passadas servem para registrar a compra de ontem; nunca
     *             futuras (o chamador limita).
     */
    public Result apply(String productUuid, String changeType, double delta, String note, long when) {
        return apply(productUuid, changeType, delta, note, when, null);
    }

    /**
     * @param batch lote da mercadoria, ou {@code null}. Só faz sentido no que
     *              entra: o que sai é decidido pela validade (o que vence
     *              antes sai antes), então guardar lote numa saída criaria um
     *              segundo saldo possível para o mesmo produto.
     */
    public Result apply(String productUuid, String changeType, double delta, String note, long when,
                        Batch batch) {
        return apply(productUuid, changeType, delta, note, when, batch, null, null);
    }

    /**
     * @param customerUuid cliente da saída, ou {@code null}. Ignorado em
     *                     entradas: cliente é de quem leva a mercadoria.
     * @param customerName cópia do nome, guardada junto (a venda continua
     *                     com o nome depois que o cliente for excluído).
     */
    public Result apply(String productUuid, String changeType, double delta, String note, long when,
                        Batch batch, String customerUuid, String customerName) {
        return apply(productUuid, changeType, delta, note, when, batch, customerUuid, customerName, null);
    }

    /**
     * @param extras empréstimo e caminhão da saída, ou {@code null}. Sem peso
     *               informado, o do cadastro do produto é usado (e guardado:
     *               corrigir o cadastro amanhã não muda a carga de hoje).
     */
    public Result apply(String productUuid, String changeType, double delta, String note, long when,
                        Batch batch, String customerUuid, String customerName, MovementExtras extras) {
        if (productUuid == null) {
            return Result.fail("Produto sem identificação.");
        }
        if (delta == 0d) {
            return Result.fail("Informe uma quantidade diferente de zero.");
        }

        db.beginTransaction();
        try {
            Snapshot atual = readForUpdate(productUuid);
            if (atual == null) {
                return Result.fail("Produto não encontrado.");
            }

            double newAmount = atual.amount + delta;
            if (newAmount < 0d) {
                return Result.fail("Quantidade insuficiente em estoque.");
            }

            long now = System.currentTimeMillis();
            long movementTime = when > 0 && when <= now ? when : now;

            // O saldo é atualizado sem mexer no `rev` do produto: quantidade
            // não é um campo editável que dois aparelhos disputam, é o
            // resultado das movimentações. Contá-la como edição faria uma
            // simples saída parecer conflito com quem mudou a descrição.
            ContentValues product = new ContentValues();
            product.put("amount", Quantities.forStorage(newAmount));
            product.put("updated_at", now);
            int rows = db.update(LocalDb.TABLE_PRODUCTS, product, "uuid=?",
                    new String[]{productUuid});
            if (rows == 0) {
                return Result.fail("Produto não encontrado.");
            }

            boolean saida = delta < 0d;
            if (saida && extras != null && extras.vehicleUuid != null && extras.weightKg == null) {
                extras = extras.withVehicle(extras.vehicleUuid, extras.vehicleName,
                        VehicleLoad.weightOf(atual.unitWeightKg, delta));
            }
            String movementUuid = insertMovement(UUID.randomUUID().toString(), productUuid,
                    atual.name, changeType, Math.abs(delta), note, movementTime, null,
                    delta > 0d ? batch : null,
                    saida ? customerUuid : null, saida ? customerName : null,
                    saida ? atual.unitValue : null, saida ? extras : null);
            if (movementUuid == null) {
                return Result.fail("Não foi possível registrar a movimentação.");
            }

            db.setTransactionSuccessful();
            return Result.ok(newAmount, movementUuid);
        } catch (Exception e) {
            Log.e(TAG, "falha ao registrar movimentação", e);
            return Result.fail("Erro ao registrar movimentação.");
        } finally {
            db.endTransaction();
        }
    }

    /**
     * Devolução (total ou parcial) de um empréstimo: uma entrada ligada à
     * saída. O que falta é conferido dentro da transação, para dois toques
     * seguidos não devolverem duas vezes.
     */
    public Result returnLoan(String loanUuid, double quantity, String note) {
        if (quantity <= 0d) {
            return Result.fail("A quantidade deve ser maior que zero.");
        }
        Cursor cursor = null;
        db.beginTransaction();
        try {
            cursor = db.rawQuery("SELECT product_uuid, ABS(quantity), loan_to, cancelled_at FROM "
                    + LocalDb.TABLE_MOVEMENTS + " WHERE uuid=? AND loan_to IS NOT NULL "
                    + "AND loan_movement_id IS NULL AND deleted_at IS NULL", new String[]{loanUuid});
            if (!cursor.moveToFirst()) {
                return Result.fail("Empréstimo não encontrado.");
            }
            if (!cursor.isNull(3) || reversed(loanUuid)) {
                return Result.fail("Este empréstimo foi estornado.");
            }
            double pendente = Loan.pending(cursor.getDouble(1), returnedOf(loanUuid));
            if (pendente <= 0d) {
                return Result.fail("Este empréstimo já foi devolvido.");
            }
            if (quantity > pendente) {
                return Result.fail("A devolução é maior do que falta devolver.");
            }
            String productUuid = cursor.getString(0);
            Snapshot atual = productUuid == null ? null : readForUpdate(productUuid);
            if (atual == null || atual.deleted) {
                return Result.fail("O produto deste empréstimo não existe mais.");
            }

            long now = System.currentTimeMillis();
            double newAmount = atual.amount + quantity;
            ContentValues product = new ContentValues();
            product.put("amount", Quantities.forStorage(newAmount));
            product.put("updated_at", now);
            db.update(LocalDb.TABLE_PRODUCTS, product, "uuid=?", new String[]{productUuid});

            String uuid = insertMovement(UUID.randomUUID().toString(), productUuid, atual.name,
                    ENTRADA, quantity, note, now, null, null, null, null, null,
                    MovementExtras.giveBack(loanUuid, cursor.getString(2)));
            if (uuid == null) {
                return Result.fail("Não foi possível registrar a devolução.");
            }
            db.setTransactionSuccessful();
            return Result.ok(newAmount, uuid);
        } catch (Exception e) {
            Log.e(TAG, "falha ao registrar devolução", e);
            return Result.fail("Erro ao registrar a devolução.");
        } finally {
            LocalDb.closeQuietly(cursor);
            db.endTransaction();
        }
    }

    /** Quanto já voltou de um empréstimo, descontando devoluções estornadas. */
    private double returnedOf(String loanUuid) {
        try (Cursor c = db.rawQuery(LoanRepository.RETURNED_SQL, new String[]{loanUuid})) {
            return c.moveToFirst() ? c.getDouble(0) : 0d;
        }
    }

    /** Estornada em outro aparelho: aqui a original não ganha {@code cancelled_at}. */
    private boolean reversed(String uuid) {
        try (Cursor c = db.rawQuery("SELECT 1 FROM " + LocalDb.TABLE_MOVEMENTS
                + " WHERE reverses_uuid=? AND deleted_at IS NULL LIMIT 1", new String[]{uuid})) {
            return c.moveToFirst();
        }
    }

    /**
     * Define a quantidade para um valor absoluto, registrando a diferença como
     * ajuste. Usada na edição de produto e no ajuste em massa, onde o usuário
     * informa o saldo final e não a variação.
     */
    public Result setAbsolute(String productUuid, String changeType, double target, String note) {
        if (productUuid == null) {
            return Result.fail("Produto sem identificação.");
        }
        if (target < 0d) {
            return Result.fail("A quantidade não pode ser negativa.");
        }

        db.beginTransaction();
        try {
            Snapshot atual = readForUpdate(productUuid);
            if (atual == null) {
                return Result.fail("Produto não encontrado.");
            }

            double delta = target - atual.amount;
            long now = System.currentTimeMillis();

            ContentValues product = new ContentValues();
            product.put("amount", Quantities.forStorage(target));
            product.put("updated_at", now);
            db.update(LocalDb.TABLE_PRODUCTS, product, "uuid=?", new String[]{productUuid});

            String movementUuid = null;
            // Sem diferença de saldo não há evento: registrar um ajuste de zero
            // só encheria o histórico de ruído.
            if (delta != 0d) {
                movementUuid = insertMovement(productUuid, atual.name, changeType, delta, note, now);
                if (movementUuid == null) {
                    return Result.fail("Não foi possível registrar o ajuste.");
                }
            }

            db.setTransactionSuccessful();
            return Result.ok(target, movementUuid);
        } catch (Exception e) {
            Log.e(TAG, "falha ao ajustar quantidade", e);
            return Result.fail("Erro ao ajustar a quantidade.");
        } finally {
            db.endTransaction();
        }
    }

    public boolean exists(String uuid) {
        if (uuid == null) {
            return false;
        }
        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                    "SELECT 1 FROM " + LocalDb.TABLE_MOVEMENTS + " WHERE uuid=? LIMIT 1",
                    new String[]{uuid});
            return cursor.moveToFirst();
        } catch (Exception e) {
            Log.e(TAG, "falha ao verificar movimentação", e);
            return false;
        } finally {
            LocalDb.closeQuietly(cursor);
        }
    }

    /**
     * Recria um evento de histórico vindo de um arquivo, sem gerar uuid novo.
     *
     * Reimportar o mesmo JSON precisa ser inócuo: se o evento já existe, o
     * saldo não pode ser aplicado de novo. A quantidade chega com sinal, no
     * mesmo contrato da API, e é gravada na convenção local (saída positiva
     * com o tipo dizendo o sentido).
     *
     * <p>Não recusa saldo negativo. Um ledger antigo pode passar por zero no
     * meio do caminho se a ordem original não for exatamente a que o arquivo
     * traz; recusar aqui deixaria o histórico pela metade.
     */
    public Result importLedgerEvent(String movementUuid, String productUuid, String productName,
                                    String changeType, double signedQuantity, String note,
                                    long occurredAt) {
        return importLedgerEvent(movementUuid, productUuid, productName, changeType, signedQuantity,
                note, occurredAt, null, null);
    }

    /**
     * @param reversesUuid movimentação que esta estorna. Sem o vínculo, um
     *                     empréstimo estornado voltaria da cópia como pendente.
     */
    public Result importLedgerEvent(String movementUuid, String productUuid, String productName,
                                    String changeType, double signedQuantity, String note,
                                    long occurredAt, MovementExtras extras, String reversesUuid) {
        if (movementUuid == null || !ProductRepository.isUuid(movementUuid)) {
            movementUuid = UUID.randomUUID().toString();
        }
        if (exists(movementUuid)) {
            return Result.ok(productUuid == null ? 0d : currentAmount(productUuid), movementUuid);
        }
        if (changeType == null || changeType.trim().isEmpty()) {
            return Result.fail("Tipo de movimentação ausente.");
        }

        db.beginTransaction();
        try {
            double stored = keepsSign(changeType) ? signedQuantity : Math.abs(signedQuantity);
            double effect = signedQuantity(changeType, stored);
            double newAmount = 0d;

            if (productUuid != null) {
                Snapshot atual = readForUpdate(productUuid);
                if (atual != null) {
                    newAmount = atual.amount + effect;
                    if (productName == null || productName.trim().isEmpty()) {
                        productName = atual.name;
                    }
                    ContentValues product = new ContentValues();
                    product.put("amount", Quantities.forStorage(newAmount));
                    product.put("updated_at", occurredAt > 0 ? occurredAt : System.currentTimeMillis());
                    db.update(LocalDb.TABLE_PRODUCTS, product, "uuid=?",
                            new String[]{productUuid});
                }
            }

            String gravado = insertMovement(movementUuid, productUuid, productName, changeType,
                    stored, note, occurredAt > 0 ? occurredAt : System.currentTimeMillis(),
                    reversesUuid, null, null, null, null, extras);
            if (gravado == null) {
                return Result.fail("Não foi possível registrar a movimentação importada.");
            }
            db.setTransactionSuccessful();
            return Result.ok(newAmount, gravado);
        } catch (Exception e) {
            Log.e(TAG, "falha ao importar movimentação", e);
            return Result.fail("Erro ao importar movimentação.");
        } finally {
            db.endTransaction();
        }
    }

    private double currentAmount(String productUuid) {
        Snapshot atual = readForUpdate(productUuid);
        return atual == null ? 0d : atual.amount;
    }

    /**
     * Grava a movimentação de saldo inicial de um produto recém-criado.
     *
     * Deve ser chamada dentro da transação de cadastro. Sem este evento, a
     * soma do histórico nunca reproduz o saldo do produto, e o histórico deixa
     * de ser uma explicação completa de como o estoque chegou onde está.
     *
     * @param productName nome vindo de quem cadastrou. Recebê-lo pronto evita
     *                    uma consulta por registro durante a importação de um
     *                    CSV, onde o cadastro acontece milhares de vezes
     *                    seguidas e quem chama já tem o nome em mãos.
     */
    public String recordInitialBalance(String productUuid, String productName, double amount,
                                       String changeType) {
        if (productUuid == null || amount == 0d) {
            return null;
        }
        return insertMovement(productUuid, productName, changeType, amount, null,
                System.currentTimeMillis());
    }

    /**
     * Cancela uma movimentação gravando o evento oposto.
     *
     * A movimentação original permanece no histórico. Apagá-la faria o saldo
     * atual deixar de ser explicável pelos eventos registrados, que é
     * exatamente a propriedade que torna um histórico confiável.
     *
     * <p>Ela é marcada com {@code cancelled_at}, e é essa marca que impede o
     * segundo cancelamento. Sem ela, nada distinguia uma movimentação já
     * desfeita de uma intacta, e cada toque repetido — dois cliques, a tela
     * recarregada, o mesmo item aberto de novo — inseria mais um estorno e
     * somava mais uma vez ao estoque. A marca não entra na soma do saldo: o
     * evento original e o estorno se anulam, e é assim que precisa continuar.
     */
    public Result cancel(String movementUuid, String note) {
        Cursor cursor = null;
        db.beginTransaction();
        try {
            cursor = db.rawQuery(
                    "SELECT product_uuid, change_type, quantity, cancelled_at, "
                            + "batch_code, manufactured_on, expires_on, "
                            + "customer_uuid, customer_name, unit_value, "
                            + MovementColumns.EXTRAS + " FROM "
                            + LocalDb.TABLE_MOVEMENTS
                            + " WHERE uuid=? AND deleted_at IS NULL",
                    new String[]{movementUuid});
            if (!cursor.moveToFirst()) {
                return Result.fail("Movimentação não encontrada.");
            }
            if (!cursor.isNull(3)) {
                return Result.fail("Esta movimentação já foi cancelada.");
            }

            MovementExtras extras = MovementColumns.read(cursor, 10);
            // Estornar a saída de algo que já voltou devolveria a mercadoria duas vezes.
            if (extras.loanTo != null && extras.loanMovementUuid == null
                    && returnedOf(movementUuid) > 0d) {
                return Result.fail("Este empréstimo já teve devolução. Estorne a devolução antes.");
            }

            String productUuid = cursor.getString(0);
            String originalType = cursor.getString(1);
            double quantity = cursor.getDouble(2);
            if (productUuid == null) {
                return Result.fail("Movimentação sem produto vinculado.");
            }

            Snapshot atual = readForUpdate(productUuid);
            if (atual == null) {
                return Result.fail("Produto não encontrado.");
            }

            // O evento compensatório é o inverso do efeito real da original,
            // que depende do tipo: cancelar uma saída devolve ao estoque.
            double compensation = -signedQuantity(originalType, quantity);
            double newAmount = atual.amount + compensation;
            if (newAmount < 0d) {
                return Result.fail("O cancelamento deixaria o estoque negativo.");
            }

            long now = System.currentTimeMillis();

            // A marca vem antes do estorno e é condicionada de novo a
            // cancelled_at nulo: duas tentativas simultâneas disputam esta
            // linha, e só uma delas vai encontrar a coluna ainda vazia.
            ContentValues marca = new ContentValues();
            marca.put("cancelled_at", now);
            int marcadas = db.update(LocalDb.TABLE_MOVEMENTS, marca,
                    "uuid=? AND cancelled_at IS NULL", new String[]{movementUuid});
            if (marcadas == 0) {
                return Result.fail("Esta movimentação já foi cancelada.");
            }

            ContentValues product = new ContentValues();
            product.put("amount", Quantities.forStorage(newAmount));
            product.put("updated_at", now);
            db.update(LocalDb.TABLE_PRODUCTS, product, "uuid=?", new String[]{productUuid});

            // Sem copiar o lote, cancelar uma entrada tiraria do saldo do
            // produto sem tirar do lote, e a validade seguiria contando
            // mercadoria que voltou para o fornecedor.
            Batch loteOriginal = Batch.orNull(cursor.getString(4), cursor.getString(5),
                    cursor.getString(6));
            // O estorno de uma venda continua sendo do mesmo cliente: é o que
            // permite à nuvem tirar a compra cancelada do relatório dele.
            String compensationUuid = insertMovement(UUID.randomUUID().toString(),
                    productUuid, atual.name, CANCELAMENTO, compensation, note, now,
                    movementUuid, loteOriginal,
                    cursor.isNull(7) ? null : cursor.getString(7),
                    cursor.isNull(8) ? null : cursor.getString(8),
                    cursor.isNull(9) ? null : cursor.getDouble(9), extras.withoutSignature());
            if (compensationUuid == null) {
                return Result.fail("Não foi possível registrar o cancelamento.");
            }

            db.setTransactionSuccessful();
            return Result.ok(newAmount, compensationUuid);
        } catch (Exception e) {
            Log.e(TAG, "falha ao cancelar movimentação", e);
            return Result.fail("Erro ao cancelar a movimentação.");
        } finally {
            LocalDb.closeQuietly(cursor);
            db.endTransaction();
        }
    }

    /** Saldo e nome do produto lidos numa consulta só, dentro da transação. */
    private static final class Snapshot {
        final double amount;
        final String name;
        /** Preço de venda do produto agora (retrato guardado na saída). */
        final double unitValue;
        /** Quilos de uma unidade agora, ou nulo. */
        final Double unitWeightKg;
        final boolean deleted;

        Snapshot(double amount, String name, double unitValue, Double unitWeightKg, boolean deleted) {
            this.amount = amount;
            this.name = name;
            this.unitValue = unitValue;
            this.unitWeightKg = unitWeightKg;
            this.deleted = deleted;
        }
    }

    private Snapshot readForUpdate(String productUuid) {
        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                    "SELECT amount, name, value, unit, unit_weight_kg, deleted_at FROM " + LocalDb.TABLE_PRODUCTS + " WHERE uuid=?",
                    new String[]{productUuid});
            if (!cursor.moveToFirst()) {
                return null;
            }
            return new Snapshot(Quantities.parse(cursor.getString(0)), cursor.getString(1),
                    Quantities.parse(cursor.getString(2)),
                    VehicleLoad.unitWeight(cursor.getString(3), Product.costOf(cursor.getString(4))),
                    !cursor.isNull(5));
        } finally {
            LocalDb.closeQuietly(cursor);
        }
    }

    /**
     * Insere o evento.
     *
     * O {@code product_name} continua sendo preenchido porque as telas de
     * histórico e os relatórios ainda o exibem, mas ele passa a ser um retrato
     * do nome no momento do evento, não a forma de identificar o produto — esse
     * papel agora é do {@code product_uuid}. Ele chega pronto de quem chama:
     * todos já leram a linha do produto para conferir o saldo, e buscá-lo de
     * novo aqui era uma consulta por movimentação.
     */
    private String insertMovement(String productUuid, String productName, String changeType,
                                  double quantity, String note, long timestamp) {
        return insertMovement(UUID.randomUUID().toString(), productUuid, productName,
                changeType, quantity, note, timestamp);
    }

    private String insertMovement(String movementUuid, String productUuid, String productName,
                                  String changeType, double quantity, String note, long timestamp) {
        return insertMovement(movementUuid, productUuid, productName, changeType, quantity, note,
                timestamp, null);
    }

    private String insertMovement(String movementUuid, String productUuid, String productName,
                                  String changeType, double quantity, String note, long timestamp,
                                  String reversesUuid) {
        return insertMovement(movementUuid, productUuid, productName, changeType, quantity, note,
                timestamp, reversesUuid, null);
    }

    private String insertMovement(String movementUuid, String productUuid, String productName,
                                  String changeType, double quantity, String note, long timestamp,
                                  String reversesUuid, Batch batch) {
        return insertMovement(movementUuid, productUuid, productName, changeType, quantity, note,
                timestamp, reversesUuid, batch, null, null, null, null);
    }

    private String insertMovement(String movementUuid, String productUuid, String productName,
                                  String changeType, double quantity, String note, long timestamp,
                                  String reversesUuid, Batch batch, String customerUuid,
                                  String customerName, Double unitValue, MovementExtras extras) {
        double stored = keepsSign(changeType) ? quantity : Math.abs(quantity);

        ContentValues values = new ContentValues();
        values.put("uuid", movementUuid);
        values.put("product_uuid", productUuid);
        values.put("product_name", productName);
        values.put("change_type", changeType);
        values.put("quantity", stored);
        values.put("timestamp", timestamp);
        values.put("updated_at", timestamp);
        values.put("rev", 0);
        if (note != null && !note.trim().isEmpty()) {
            values.put("note", note.trim());
        }
        if (reversesUuid != null) {
            values.put("reverses_uuid", reversesUuid);
        }
        if (batch != null) {
            values.put("batch_code", batch.code);
            values.put("manufactured_on", batch.manufacturedOn);
            values.put("expires_on", batch.expiresOn);
        }
        if (customerUuid != null) {
            values.put("customer_uuid", customerUuid);
            values.put("customer_name", customerName);
        }
        if (unitValue != null) {
            values.put("unit_value", unitValue);
        }
        MovementColumns.write(values, extras);

        if (db.insert(LocalDb.TABLE_MOVEMENTS, null, values) < 0) {
            Log.e(TAG, "falha ao gravar a movimentação");
            return null;
        }

        if (SyncGate.shouldEnqueue()) {
            JSONObject payload = SyncPayloads.movement(db, movementUuid);
            // Movimentações nunca são compactadas nem reescritas: cada uma é um
            // fato que aconteceu. Se a operação não puder ser enfileirada, a
            // transação inteira precisa cair, senão o evento existiria só aqui.
            if (payload == null || new OutboxRepository(db).enqueue(
                    OutboxRepository.ENTITY_MOVIMENTACAO, movementUuid,
                    OutboxRepository.OP_MOVEMENT, null, payload.toString()) == null) {
                return null;
            }
        }
        return movementUuid;
    }
}
