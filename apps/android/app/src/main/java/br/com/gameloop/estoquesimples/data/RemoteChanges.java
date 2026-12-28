package br.com.gameloop.estoquesimples.data;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import br.com.gameloop.estoquesimples.photos.PhotoFiles;
import br.com.gameloop.estoquesimples.photos.PhotoRules;

/**
 * Aplica no banco local as alterações vindas da nuvem.
 *
 * Duas regras governam tudo aqui e valem a pena antes do código:
 *
 * <p>A primeira é que aplicar duas vezes precisa dar no mesmo. A conexão vai
 * cair no meio de uma página e o app vai pedir aquele trecho de novo; se
 * reaplicar somasse de novo, o estoque cresceria a cada queda de sinal.
 *
 * <p>A segunda é que alteração local pendente tem precedência. O que ainda está
 * na fila de saída representa algo que o usuário digitou e que a nuvem nem viu.
 * Sobrescrever esse registro com a versão de lá apagaria da tela um trabalho que
 * ainda estava a caminho.
 */
public final class RemoteChanges {

    private static final String TAG = "RemoteChanges";

    /** {@link #apply} devolve isto quando nada foi gravado por causa de um erro. */
    public static final int FALHOU = -1;

    private final SQLiteDatabase db;
    private final OutboxRepository outbox;

    /** Identificadores vistos na passada, usados na recarga completa. */
    private final Set<String> produtosVistos = new HashSet<>();
    private final Set<String> movimentacoesVistas = new HashSet<>();

    /** Quantas alterações o servidor entregou, somando todas as páginas. */
    private int recebidasNoTotal;

    /**
     * Uma alteração precisou ficar para depois porque a entidade tem edição
     * local na fila. O cursor parou antes dela.
     */
    private boolean adiadoPorPendencia;

    /**
     * Pasta das fotos. Sem ela a foto vinda da nuvem não é tocada (o resto do
     * produto é aplicado normalmente).
     */
    private File imagesFolder;

    /** Arquivos de fotos substituídas/removidas; apagados após o commit se órfãos. */
    private final List<String> arquivosSubstituidos = new ArrayList<>();

    public RemoteChanges(SQLiteDatabase db) {
        this.db = db;
        this.outbox = new OutboxRepository(db);
    }

    public RemoteChanges withImagesFolder(File folder) {
        this.imagesFolder = folder;
        return this;
    }

    public Set<String> produtosVistos() {
        return produtosVistos;
    }

    public Set<String> movimentacoesVistas() {
        return movimentacoesVistas;
    }

    /**
     * A leitura precisa parar aqui: o cursor não passou da alteração adiada e
     * seguir adiante gravaria um cursor à frente dela.
     */
    public boolean adiadoPorPendencia() {
        return adiadoPorPendencia;
    }

    public int recebidasNoTotal() {
        return recebidasNoTotal;
    }

    /** O que cada alteração recebida produziu. */
    private enum Efeito {
        /** Gravada. */
        APLICADA,
        /** Reconhecida e sem efeito — já estava assim. */
        IGNORADA,
        /** Não pode ser gravada agora; o cursor tem de esperar por ela. */
        ADIADA
    }

    /**
     * Aplica uma página inteira e avança o cursor na mesma transação.
     *
     * O cursor precisa avançar junto com os dados. Guardado depois, uma queda
     * entre as duas gravações faria o app reprocessar a página; guardado antes,
     * faria pular. Só dentro da transação as duas coisas são inseparáveis.
     *
     * <p>Duas situações interrompem o avanço do cursor. A primeira é uma
     * alteração adiada: se o produto tem edição local esperando na fila, a
     * versão do servidor não pode ser gravada por cima, e o cursor precisa
     * parar <b>antes</b> dela para que o servidor a entregue de novo quando a
     * fila esvaziar. Passar por cima descartava aquela versão para sempre. A
     * segunda é uma falha: a página volta atrás inteira e o retorno é
     * {@link #FALHOU}, para que quem chama interrompa a leitura em vez de
     * seguir para a página seguinte — que gravaria um cursor mais adiantado e
     * enterraria a página com problema.
     *
     * @return quantas alterações foram aplicadas, ou {@link #FALHOU}.
     */
    public int apply(JSONArray changes, String cursor) {
        int aplicadas = 0;
        boolean adiou = false;
        arquivosSubstituidos.clear();

        db.beginTransaction();
        try {
            for (int i = 0; i < changes.length(); i++) {
                JSONObject change = changes.optJSONObject(i);
                if (change == null) {
                    continue;
                }
                Efeito efeito = applyOne(change);
                if (efeito == Efeito.ADIADA) {
                    adiou = true;
                    break;
                }
                if (efeito == Efeito.APLICADA) {
                    aplicadas++;
                }
            }

            // O que foi aplicado antes da alteração adiada fica gravado: tudo
            // aqui é idempotente, então recebê-lo de novo não faz diferença.
            if (!adiou) {
                new SyncMeta(db).put(SyncMeta.CURSOR, cursor);
            }
            db.setTransactionSuccessful();
        } catch (Exception e) {
            Log.e(TAG, "falha ao aplicar alterações recebidas", e);
            return FALHOU;
        } finally {
            db.endTransaction();
        }

        // Só depois do commit: se a página voltasse atrás, o arquivo antigo
        // ainda seria o da foto de cada produto.
        for (String caminho : arquivosSubstituidos) {
            PhotoFiles.deleteIfUnreferenced(db, imagesFolder, caminho);
        }
        arquivosSubstituidos.clear();

        adiadoPorPendencia = adiou;
        recebidasNoTotal += changes.length();
        return aplicadas;
    }

    private Efeito applyOne(JSONObject change) {
        JSONObject data = change.optJSONObject("data");
        if (data == null) {
            return Efeito.IGNORADA;
        }
        String entity = change.optString("entity");

        if (OutboxRepository.ENTITY_PRODUTO.equals(entity)) {
            return applyProduct(data, change.optBoolean("deleted", false));
        }
        if (OutboxRepository.ENTITY_MOVIMENTACAO.equals(entity)) {
            return applyMovement(data);
        }
        if (OutboxRepository.ENTITY_CLIENTE.equals(entity)) {
            return new CustomerRepository(db).applyRemote(data, change.optBoolean("deleted", false))
                    ? Efeito.APLICADA : Efeito.IGNORADA;
        }
        if (OutboxRepository.ENTITY_VEICULO.equals(entity)) {
            return new VehicleRepository(db).applyRemote(data, change.optBoolean("deleted", false))
                    ? Efeito.APLICADA : Efeito.IGNORADA;
        }
        return Efeito.IGNORADA;
    }

    /**
     * Releitura depois de atualizar o app: completa o que a versão anterior
     * recebeu e não soube guardar (ver {@code LocalDb.markForReread}).
     *
     * Não passa pelo {@link #apply} porque não é leitura nova: o cursor normal
     * fica onde está, nenhum saldo muda e nada que a pessoa editou aqui é
     * sobrescrito. Só preenche coluna que está vazia.
     *
     * @return falso se a página não foi gravada; a próxima rodada tenta de novo.
     */
    public boolean complete(JSONArray changes, String proximoCursor) {
        db.beginTransaction();
        try {
            for (int i = 0; changes != null && i < changes.length(); i++) {
                JSONObject change = changes.optJSONObject(i);
                JSONObject data = change == null ? null : change.optJSONObject("data");
                if (data == null) {
                    continue;
                }
                String entity = change.optString("entity");
                if (OutboxRepository.ENTITY_MOVIMENTACAO.equals(entity)) {
                    completeMovement(data.optString("id", ""), data);
                } else if (OutboxRepository.ENTITY_PRODUTO.equals(entity)) {
                    completeProduct(data);
                } else if (OutboxRepository.ENTITY_VEICULO.equals(entity)
                        || OutboxRepository.ENTITY_CLIENTE.equals(entity)) {
                    // Clientes entram junto: na versão 54 o mesmo buraco existiu.
                    applyOne(change);
                }
            }
            new SyncMeta(db).put(SyncMeta.RELEITURA_CURSOR, proximoCursor);
            db.setTransactionSuccessful();
            return true;
        } catch (Exception e) {
            Log.e(TAG, "falha ao completar o que a versão anterior não guardou", e);
            return false;
        } finally {
            db.endTransaction();
        }
    }

    private void completeProduct(JSONObject data) {
        if (data.isNull("unitWeightKg") || !data.has("unitWeightKg")) {
            return;
        }
        ContentValues values = new ContentValues();
        values.put("unit_weight_kg", Quantities.forStorage(data.optDouble("unitWeightKg", 0d)));
        db.update(LocalDb.TABLE_PRODUCTS, values, "uuid=? AND unit_weight_kg IS NULL",
                new String[]{data.optString("id", "")});
    }

    private void completeMovement(String uuid, JSONObject data) {
        MovementExtras extras = MovementExtras.from(data);
        if (extras.isEmpty()) {
            return;
        }
        ContentValues values = new ContentValues();
        MovementColumns.write(values, extras);
        db.update(LocalDb.TABLE_MOVEMENTS, values,
                "uuid=? AND loan_to IS NULL AND vehicle_id IS NULL", new String[]{uuid});
        // À parte: um empréstimo que a versão 57 já guardou pode ter sido
        // assinado na web, e a condição de cima não o alcança.
        ContentValues quem = new ContentValues();
        MovementColumns.writeTaker(quem, extras);
        if (quem.size() > 0) {
            db.update(LocalDb.TABLE_MOVEMENTS, quem, "uuid=? AND signed IS NULL", new String[]{uuid});
        }
    }

    private Efeito applyProduct(JSONObject data, boolean excluido) {
        String uuid = data.optString("id", null);
        if (uuid == null) {
            return Efeito.IGNORADA;
        }
        produtosVistos.add(uuid);

        if (outbox.hasPending(uuid)) {
            return Efeito.ADIADA;
        }

        ContentValues values = new ContentValues();
        values.put("uuid", uuid);
        values.put("name", data.optString("name", ""));
        values.put("description", optString(data, "description"));
        values.put("value", Quantities.forStorage(data.optDouble("unitValue", 0d)));
        // Servidor anterior à versão 31 não manda o campo: não mexe no custo local.
        if (data.has("unitCost")) {
            if (data.isNull("unitCost")) {
                values.putNull("cost");
            } else {
                values.put("cost", Quantities.forStorage(data.optDouble("unitCost", 0d)));
            }
        }
        if (data.has("unitWeightKg")) {
            if (data.isNull("unitWeightKg")) {
                values.putNull("unit_weight_kg");
            } else {
                values.put("unit_weight_kg", Quantities.forStorage(data.optDouble("unitWeightKg", 0d)));
            }
        }
        values.put("min_stock", Quantities.forStorage(data.optDouble("minStock", 0d)));
        values.put("unit", optString(data, "unit"));
        values.put("category", optString(data, "category"));
        values.put("supplier", optString(data, "supplier"));
        values.put("location", optString(data, "location"));
        values.put("sku", optString(data, "sku"));
        values.put("barcode", optString(data, "barcode"));
        values.put("rev", data.optLong("rev", 0L));
        values.put("updated_at", data.optLong("updatedAt", System.currentTimeMillis()));

        if (excluido) {
            values.put("deleted_at", data.optLong("deletedAt", System.currentTimeMillis()));
        } else {
            values.putNull("deleted_at");
            applyPhoto(uuid, data, values);
        }

        if (exists(LocalDb.TABLE_PRODUCTS, uuid)) {
            // A quantidade fica de fora da atualização de propósito: ela é
            // consequência das movimentações, que chegam como alterações
            // próprias. Sobrescrever aqui poderia desfazer o efeito de um
            // movimento que já foi aplicado nesta mesma passada.
            db.update(LocalDb.TABLE_PRODUCTS, values, "uuid=?", new String[]{uuid});
        } else {
            values.put("amount", Quantities.forStorage(data.optDouble("quantity", 0d)));
            db.insert(LocalDb.TABLE_PRODUCTS, null, values);
        }
        return Efeito.APLICADA;
    }

    /**
     * Reflete a foto do servidor no produto (ver {@link PhotoRules#decidePull}).
     *
     * Só grava referência e hash; o download acontece depois, fora da
     * transação, e quem não conseguir baixar fica com {@code photo_hash} e sem
     * arquivo — o marcador que a rodada seguinte usa para tentar de novo.
     * Nada aqui apaga o arquivo que ainda é a foto de outro produto.
     */
    private void applyPhoto(String uuid, JSONObject data, ContentValues values) {
        if (imagesFolder == null) {
            return;
        }
        boolean informa = data.has("photoHash");
        String hash = informa && !data.isNull("photoHash") ? data.optString("photoHash", null) : null;

        String fotoLocal = null;
        String hashLocal = null;
        Cursor cursor = null;
        try {
            cursor = db.rawQuery("SELECT photo, photo_hash FROM " + LocalDb.TABLE_PRODUCTS
                    + " WHERE uuid=?", new String[]{uuid});
            if (cursor.moveToFirst()) {
                fotoLocal = cursor.isNull(0) ? null : cursor.getString(0);
                hashLocal = cursor.isNull(1) ? null : cursor.getString(1);
            }
        } finally {
            LocalDb.closeQuietly(cursor);
        }

        switch (PhotoRules.decidePull(informa, hash, fotoLocal, hashLocal)) {
            case ADOPT_SERVER: {
                File alvo = new File(imagesFolder, PhotoRules.canonicalName(hash));
                if (alvo.exists() && !PhotoFiles.fileMatches(alvo, hash)) {
                    //noinspection ResultOfMethodCallIgnored
                    alvo.delete();
                }
                values.put("photo", alvo.getAbsolutePath());
                values.put("photo_hash", hash);
                values.putNull("photo_base_hash");
                if (!PhotoRules.isEmptyPath(fotoLocal)
                        && !fotoLocal.equals(alvo.getAbsolutePath())) {
                    arquivosSubstituidos.add(fotoLocal);
                }
                break;
            }
            case REMOVE_LOCAL:
                values.putNull("photo");
                values.putNull("photo_hash");
                values.putNull("photo_base_hash");
                if (!PhotoRules.isEmptyPath(fotoLocal)) {
                    arquivosSubstituidos.add(fotoLocal);
                }
                break;
            default:
                break;
        }
    }

    private Efeito applyMovement(JSONObject data) {
        String uuid = data.optString("id", null);
        if (uuid == null) {
            return Efeito.IGNORADA;
        }
        movimentacoesVistas.add(uuid);

        // O aparelho recebe de volta as movimentações que ele mesmo enviou.
        // Reconhecer que a linha já existe é o que impede o saldo de ser
        // debitado duas vezes pela mesma saída.
        if (exists(LocalDb.TABLE_MOVEMENTS, uuid)) {
            completeMovement(uuid, data);
            return Efeito.IGNORADA;
        }

        String productUuid = optString(data, "productId");
        double quantidade = data.optDouble("quantity", 0d);

        ContentValues values = new ContentValues();
        values.put("uuid", uuid);
        values.put("product_uuid", productUuid);
        values.put("product_name", optString(data, "productName"));
        values.put("change_type", data.optString("changeType", MovementRepository.AJUSTE));
        // Chega com sinal e é gravada assim. As regras de leitura já tratam
        // valor negativo em qualquer tipo, então o efeito no saldo continua
        // sendo lido corretamente pelas telas e relatórios.
        values.put("quantity", quantidade);
        values.put("timestamp", data.optLong("occurredAt", System.currentTimeMillis()));
        values.put("updated_at", data.optLong("recordedAt", System.currentTimeMillis()));
        values.put("note", optString(data, "note"));
        // Vínculo de estorno, quando o outro aparelho (ou a carga inicial da
        // nuvem) cancelou uma movimentação. Sem isso, o cancelamento chegava
        // aqui como um evento solto, indistinguível de uma correção qualquer.
        values.put("reverses_uuid", optString(data, "reversesMovementId"));
        // Lote da entrada, quando o outro cliente informou. Ausente nas
        // movimentações antigas e nas de quem não usa o controle de validade.
        values.put("batch_code", optString(data, "batchCode"));
        values.put("manufactured_on", optString(data, "manufacturedOn"));
        values.put("expires_on", optString(data, "expiresOn"));
        // Cliente da saída e o preço do momento, quando vieram.
        values.put("customer_uuid", optString(data, "customerId"));
        values.put("customer_name", optString(data, "customerName"));
        if (data.has("unitValue") && !data.isNull("unitValue")) {
            values.put("unit_value", data.optDouble("unitValue", 0d));
        }
        MovementColumns.write(values, MovementExtras.from(data));
        values.put("rev", 0);

        if (db.insert(LocalDb.TABLE_MOVEMENTS, null, values) < 0) {
            return Efeito.IGNORADA;
        }

        if (productUuid != null) {
            double atual = amountOf(productUuid);
            ContentValues produto = new ContentValues();
            produto.put("amount", Quantities.forStorage(atual + quantidade));
            db.update(LocalDb.TABLE_PRODUCTS, produto, "uuid=?", new String[]{productUuid});
        }
        return Efeito.APLICADA;
    }

    /**
     * Marca como excluído o que ficou de fora de uma recarga completa.
     *
     * Só faz sentido depois de varrer o servidor inteiro: o que não apareceu
     * lá não existe mais. O que ainda está na fila de saída é poupado — é
     * alteração local que a nuvem nem chegou a ver.
     *
     * <p>É exclusão suave, com {@code deleted_at}, e não {@code DELETE}. Esta
     * é a única operação do app que decide sozinha apagar produtos e histórico
     * do usuário, a partir de <b>ausência</b> — de algo que o servidor não
     * disse. Basta uma resposta incompleta, uma empresa errada ou um bug no
     * outro lado para que a ausência signifique a coisa errada, e um DELETE
     * não tem volta. Marcado, o registro some das listas e continua no arquivo,
     * recuperável pela restauração de cópia.
     *
     * <p>Pela mesma razão, uma recarga que não trouxe alteração nenhuma não
     * remove nada. Servidor vazio e servidor mudo chegam aqui idênticos, e
     * entre esvaziar o estoque de alguém e não fazer nada, não fazer nada é a
     * resposta certa.
     */
    public int removeAusentes() {
        if (recebidasNoTotal == 0) {
            Log.w(TAG, "recarga sem nenhuma alteração recebida; nada será marcado como excluído");
            return 0;
        }

        int removidos = 0;
        long agora = System.currentTimeMillis();

        db.beginTransaction();
        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                    "SELECT uuid FROM " + LocalDb.TABLE_PRODUCTS
                            + " WHERE uuid IS NOT NULL AND deleted_at IS NULL", null);
            while (cursor.moveToNext()) {
                String uuid = cursor.getString(0);
                if (produtosVistos.contains(uuid) || outbox.hasPending(uuid)) {
                    continue;
                }

                ContentValues movimentacao = new ContentValues();
                movimentacao.put("deleted_at", agora);
                db.update(LocalDb.TABLE_MOVEMENTS, movimentacao,
                        "product_uuid=? AND deleted_at IS NULL", new String[]{uuid});

                ContentValues produto = new ContentValues();
                produto.put("deleted_at", agora);
                produto.put("updated_at", agora);
                db.update(LocalDb.TABLE_PRODUCTS, produto, "uuid=?", new String[]{uuid});
                removidos++;
            }
            db.setTransactionSuccessful();
        } catch (Exception e) {
            Log.e(TAG, "falha ao marcar registros ausentes na recarga", e);
        } finally {
            LocalDb.closeQuietly(cursor);
            db.endTransaction();
        }

        return removidos;
    }

    private boolean exists(String tabela, String uuid) {
        Cursor cursor = null;
        try {
            cursor = db.rawQuery("SELECT 1 FROM " + tabela + " WHERE uuid=? LIMIT 1",
                    new String[]{uuid});
            return cursor.moveToFirst();
        } catch (Exception e) {
            return false;
        } finally {
            LocalDb.closeQuietly(cursor);
        }
    }

    private double amountOf(String uuid) {
        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                    "SELECT amount FROM " + LocalDb.TABLE_PRODUCTS + " WHERE uuid=?",
                    new String[]{uuid});
            return cursor.moveToFirst() ? Quantities.parse(cursor.getString(0)) : 0d;
        } catch (Exception e) {
            return 0d;
        } finally {
            LocalDb.closeQuietly(cursor);
        }
    }

    private static String optString(JSONObject json, String campo) {
        return json.isNull(campo) ? null : json.optString(campo, null);
    }
}
