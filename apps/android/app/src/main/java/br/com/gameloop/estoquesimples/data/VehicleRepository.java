package br.com.gameloop.estoquesimples.data;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

/**
 * Caminhões no aparelho, no molde de {@link CustomerRepository}: tabela
 * própria, {@code pending} para o que ainda não foi para a fila e exclusão
 * suave.
 */
public final class VehicleRepository {

    private static final String TAG = "VehicleRepository";

    private final SQLiteDatabase db;

    public VehicleRepository(SQLiteDatabase db) {
        this.db = db;
    }

    // ---------------------------------------------------------------------
    // Leitura
    // ---------------------------------------------------------------------

    /** Caminhões ativos, em ordem alfabética, cada um com a carga em aberto. */
    public List<Vehicle> list() {
        return query("deleted_at IS NULL", null);
    }

    public Vehicle get(String uuid) {
        List<Vehicle> lista = query("deleted_at IS NULL AND uuid=?", new String[]{uuid});
        return lista.isEmpty() ? null : lista.get(0);
    }

    private List<Vehicle> query(String where, String[] args) {
        List<Vehicle> lista = new ArrayList<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT uuid, name, plate, max_weight_kg, note, load_started_at FROM "
                    + LocalDb.TABLE_VEHICLES + " WHERE " + where
                    + " ORDER BY name COLLATE NOCASE", args);
            while (c.moveToNext()) {
                long inicio = c.isNull(5) ? 0L : c.getLong(5);
                lista.add(new Vehicle(c.getString(0), c.getString(1), c.getString(2),
                        c.isNull(3) ? null : Double.valueOf(c.getDouble(3)), c.getString(4), inicio,
                        VehicleLoad.of(loadItems(c.getString(0), inicio))));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return lista;
    }

    /**
     * O que está na carga em aberto. Saída estornada não está mais em cima do
     * caminhão: some ela e o estorno, em vez de somar e subtrair (o estorno de
     * uma saída de ontem descontaria da carga de hoje).
     */
    public List<VehicleLoad.Item> loadItems(String uuid, long loadStartedAt) {
        List<VehicleLoad.Item> itens = new ArrayList<>();
        long desde = VehicleLoad.startOf(loadStartedAt, System.currentTimeMillis(), TimeZone.getDefault());
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT COALESCE(e.name, h.product_name), e.unit, "
                    + "COALESCE(h.customer_name, h.loan_to), h.quantity, h.weight_kg, h.timestamp "
                    + "FROM " + LocalDb.TABLE_MOVEMENTS + " h " + LocalDb.JOIN_MOVEMENT_PRODUCT
                    + " WHERE h.vehicle_id=? AND h.timestamp >= ? "
                    + "AND LOWER(h.change_type) IN ('saida', 'venda') "
                    + "AND h.deleted_at IS NULL AND h.cancelled_at IS NULL "
                    + "AND NOT EXISTS (SELECT 1 FROM " + LocalDb.TABLE_MOVEMENTS
                    + " r WHERE r.reverses_uuid = h.uuid AND r.deleted_at IS NULL) "
                    + "ORDER BY h.timestamp DESC", new String[]{uuid, String.valueOf(desde)});
            while (c.moveToNext()) {
                itens.add(new VehicleLoad.Item(c.getString(0), c.getString(1), c.getString(2),
                        c.getDouble(3), c.isNull(4) ? null : Double.valueOf(c.getDouble(4)), c.getLong(5)));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return itens;
    }

    // ---------------------------------------------------------------------
    // Escrita
    // ---------------------------------------------------------------------

    /** Cria ou altera. Devolve o uuid, ou {@code null} se falhou. Não mexe na carga. */
    public String save(Vehicle draft) {
        String nome = draft.name == null ? "" : draft.name.trim();
        if (nome.isEmpty()) {
            return null;
        }
        String uuid = draft.uuid != null ? draft.uuid : UUID.randomUUID().toString();
        long agora = System.currentTimeMillis();
        ContentValues values = new ContentValues();
        values.put("name", nome);
        values.put("plate", placa(draft.plate));
        values.put("max_weight_kg", draft.maxWeightKg);
        values.put("note", limpo(draft.note));
        values.put("updated_at", agora);

        db.beginTransaction();
        try {
            if (!exists(uuid)) {
                values.put("uuid", uuid);
                values.put("created_at", agora);
                values.put("pending", 1);
                if (db.insert(LocalDb.TABLE_VEHICLES, null, values) < 0) {
                    return null;
                }
            } else {
                values.put("pending", 1);
                db.update(LocalDb.TABLE_VEHICLES, values, "uuid=?", new String[]{uuid});
            }
            renameInHistory(uuid, nome);
            if (SyncGate.shouldEnqueue() && !enqueue(uuid)) {
                return null;
            }
            db.setTransactionSuccessful();
            return uuid;
        } catch (RuntimeException e) {
            Log.e(TAG, "falha ao gravar caminhão", e);
            return null;
        } finally {
            db.endTransaction();
        }
    }

    /** O caminhão saiu: as próximas saídas contam do zero. */
    public boolean startLoad(String uuid) {
        ContentValues values = new ContentValues();
        long agora = System.currentTimeMillis();
        values.put("load_started_at", agora);
        values.put("load_pending", 1);
        values.put("updated_at", agora);
        return change(uuid, values);
    }

    /** Exclusão suave: as saídas dele continuam com o nome. */
    public boolean delete(String uuid) {
        ContentValues values = new ContentValues();
        values.put("deleted_at", System.currentTimeMillis());
        return change(uuid, values);
    }

    private boolean change(String uuid, ContentValues values) {
        values.put("pending", 1);
        db.beginTransaction();
        try {
            if (db.update(LocalDb.TABLE_VEHICLES, values, "uuid=? AND deleted_at IS NULL",
                    new String[]{uuid}) == 0) {
                return false;
            }
            if (SyncGate.shouldEnqueue() && !enqueue(uuid)) {
                return false;
            }
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    /** Põe na fila o que foi gravado sem sincronização. Chamado no começo de cada rodada. */
    public int enqueuePending() {
        List<String> uuids = new ArrayList<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT uuid FROM " + LocalDb.TABLE_VEHICLES + " WHERE pending=1", null);
            while (c.moveToNext()) {
                uuids.add(c.getString(0));
            }
        } catch (RuntimeException e) {
            return 0;
        } finally {
            LocalDb.closeQuietly(c);
        }
        int n = 0;
        for (String uuid : uuids) {
            db.beginTransaction();
            try {
                if (enqueue(uuid)) {
                    db.setTransactionSuccessful();
                    n++;
                }
            } finally {
                db.endTransaction();
            }
        }
        return n;
    }

    private boolean enqueue(String uuid) {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT name, plate, max_weight_kg, note, load_started_at, load_pending, "
                    + "deleted_at FROM " + LocalDb.TABLE_VEHICLES + " WHERE uuid=?", new String[]{uuid});
            if (!c.moveToFirst()) {
                return false;
            }
            boolean excluido = !c.isNull(6);
            JSONObject payload = excluido ? tombstone(uuid, c.getLong(6))
                    : payload(uuid, c.getString(0), c.getString(1),
                            c.isNull(2) ? null : Double.valueOf(c.getDouble(2)), c.getString(3),
                            c.getInt(5) == 1 && !c.isNull(4) ? Long.valueOf(c.getLong(4)) : null);
            if (new OutboxRepository(db).enqueue(OutboxRepository.ENTITY_VEICULO, uuid,
                    excluido ? OutboxRepository.OP_DELETE : OutboxRepository.OP_UPSERT, null,
                    payload.toString()) == null) {
                return false;
            }
            ContentValues limpo = new ContentValues();
            limpo.put("pending", 0);
            limpo.put("load_pending", 0);
            db.update(LocalDb.TABLE_VEHICLES, limpo, "uuid=?", new String[]{uuid});
            return true;
        } catch (JSONException e) {
            Log.e(TAG, "falha ao montar caminhão para envio", e);
            return false;
        } finally {
            LocalDb.closeQuietly(c);
        }
    }

    /**
     * Corpo do envio. {@code loadStartedAt} só vai quando a carga foi fechada
     * aqui: mandá-lo numa edição de nome reabriria a carga que outro aparelho
     * acabou de fechar.
     */
    static JSONObject payload(String uuid, String name, String plate, Double maxWeightKg,
                              String note, Long loadStartedAt) throws JSONException {
        JSONObject json = new JSONObject();
        json.put("id", uuid);
        json.put("name", name);
        json.put("plate", plate == null ? JSONObject.NULL : plate);
        json.put("maxWeightKg", maxWeightKg == null ? JSONObject.NULL : maxWeightKg);
        json.put("note", note == null ? JSONObject.NULL : note);
        if (loadStartedAt != null) {
            json.put("loadStartedAt", loadStartedAt.longValue());
        }
        return json;
    }

    static JSONObject tombstone(String uuid, long deletedAt) throws JSONException {
        return new JSONObject().put("id", uuid).put("deletedAt", deletedAt);
    }

    /**
     * Aplica um caminhão recebido da nuvem. Alteração local ainda não enviada
     * vence: ela sobe em seguida e volta para cá como versão do servidor.
     */
    public boolean applyRemote(JSONObject data, boolean excluido) {
        String uuid = data.optString("id", null);
        if (uuid == null || new OutboxRepository(db).hasPending(uuid)) {
            return false;
        }
        Cursor c = null;
        boolean existe;
        try {
            c = db.rawQuery("SELECT pending FROM " + LocalDb.TABLE_VEHICLES + " WHERE uuid=?",
                    new String[]{uuid});
            existe = c.moveToFirst();
            if (existe && c.getInt(0) == 1) {
                return false;
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        String nome = data.optString("name", "");
        ContentValues values = new ContentValues();
        values.put("name", nome);
        values.put("plate", opt(data, "plate"));
        values.put("max_weight_kg", data.isNull("maxWeightKg") ? null
                : Double.valueOf(data.optDouble("maxWeightKg")));
        values.put("note", opt(data, "note"));
        values.put("load_started_at", data.isNull("loadStartedAt") ? null
                : Long.valueOf(data.optLong("loadStartedAt")));
        values.put("updated_at", data.optLong("updatedAt", System.currentTimeMillis()));
        if (excluido) {
            values.put("deleted_at", data.optLong("deletedAt", System.currentTimeMillis()));
        } else {
            values.putNull("deleted_at");
        }
        values.put("pending", 0);
        values.put("load_pending", 0);
        if (existe) {
            db.update(LocalDb.TABLE_VEHICLES, values, "uuid=?", new String[]{uuid});
        } else {
            values.put("uuid", uuid);
            values.put("created_at", data.optLong("createdAt", System.currentTimeMillis()));
            if (db.insert(LocalDb.TABLE_VEHICLES, null, values) < 0) {
                return false;
            }
        }
        // O servidor renomeia as saídas antigas sem reenviá-las uma a uma.
        renameInHistory(uuid, nome);
        return true;
    }

    private void renameInHistory(String uuid, String nome) {
        ContentValues values = new ContentValues();
        values.put("vehicle_name", nome);
        db.update(LocalDb.TABLE_MOVEMENTS, values, "vehicle_id=?", new String[]{uuid});
    }

    // ---------------------------------------------------------------------
    // Cópia em JSON
    // ---------------------------------------------------------------------

    /** Para a cópia: sem o cadastro, o histórico importado citaria um caminhão que não existe. */
    JSONArray export() throws JSONException {
        JSONArray lista = new JSONArray();
        for (Vehicle v : list()) {
            lista.put(payload(v.uuid, v.name, v.plate, v.maxWeightKg, v.note, null));
        }
        return lista;
    }

    /** Recria só os que faltam: importar uma cópia velha não pode desfazer uma edição recente. */
    void importMissing(JSONArray lista) {
        for (int i = 0; lista != null && i < lista.length(); i++) {
            JSONObject item = lista.optJSONObject(i);
            String uuid = item == null ? null : item.optString("id", null);
            if (uuid == null || !ProductRepository.isUuid(uuid) || exists(uuid)) {
                continue;
            }
            save(Vehicle.draft(uuid, item.optString("name", ""), opt(item, "plate"),
                    item.isNull("maxWeightKg") ? null : Double.valueOf(item.optDouble("maxWeightKg")),
                    opt(item, "note")));
        }
    }

    private boolean exists(String uuid) {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT 1 FROM " + LocalDb.TABLE_VEHICLES + " WHERE uuid=?",
                    new String[]{uuid});
            return c.moveToFirst();
        } finally {
            LocalDb.closeQuietly(c);
        }
    }

    private static String opt(JSONObject json, String campo) {
        return json.isNull(campo) ? null : limpo(json.optString(campo, null));
    }

    private static String limpo(String valor) {
        if (valor == null) return null;
        String t = valor.trim();
        return t.isEmpty() ? null : t;
    }

    /** Maiúscula, como o servidor grava: a placa não muda de cara depois de sincronizar. */
    private static String placa(String valor) {
        String t = limpo(valor);
        return t == null ? null : t.toUpperCase(Locale.ROOT);
    }
}
