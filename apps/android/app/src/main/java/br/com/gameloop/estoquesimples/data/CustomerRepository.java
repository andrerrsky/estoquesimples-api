package br.com.gameloop.estoquesimples.data;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import br.com.gameloop.estoquesimples.CurrencyHelper;

/**
 * Clientes no aparelho.
 *
 * <p>Recurso opcional: quem nunca cadastra um cliente não vê nada a mais —
 * as telas perguntam {@link #hasAny()} antes de mostrar o seletor na saída.
 *
 * <p>Sincronização: toda gravação marca {@code pending}; com a sincronização
 * ativa ela já entra na fila na mesma transação, e {@link #enqueuePending()}
 * recolhe o que ficou para trás (cadastros feitos sem conta ou com a
 * sincronização desligada) no começo de cada rodada.
 */
public final class CustomerRepository {

    private static final String TAG = "CustomerRepository";

    public static final String SORT_NAME = "name";
    public static final String SORT_VALUE = "value";
    public static final String SORT_RECENT = "recent";

    private final SQLiteDatabase db;

    public CustomerRepository(SQLiteDatabase db) {
        this.db = db;
    }

    // ---------------------------------------------------------------------
    // Leitura
    // ---------------------------------------------------------------------

    /** Existe ao menos um cliente ativo? Decide se o seletor aparece na saída. */
    public boolean hasAny() {
        return count() > 0;
    }

    public int count() {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT count(*) FROM " + LocalDb.TABLE_CUSTOMERS
                    + " WHERE deleted_at IS NULL", null);
            return c.moveToFirst() ? c.getInt(0) : 0;
        } catch (RuntimeException e) {
            // Banco de uma versão sem a tabela (não deveria acontecer depois
            // da migração, mas a saída não pode quebrar por causa disso).
            Log.w(TAG, "contagem de clientes indisponível", e);
            return 0;
        } finally {
            LocalDb.closeQuietly(c);
        }
    }

    /** Nomes de todos os clientes ativos, em ordem alfabética (para o campo da saída). */
    public List<Customer> basicList() {
        List<Customer> lista = new ArrayList<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT uuid, name, phone, email, document, note FROM "
                    + LocalDb.TABLE_CUSTOMERS + " WHERE deleted_at IS NULL "
                    + "ORDER BY name COLLATE NOCASE", null);
            while (c.moveToNext()) {
                lista.add(Customer.draft(c.getString(0), c.getString(1), c.getString(2),
                        c.getString(3), c.getString(4), c.getString(5)));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return lista;
    }

    /**
     * Lista com os totais de cada cliente.
     *
     * @param query busca por nome, telefone ou documento (sem acento e sem caixa)
     * @param sort  {@link #SORT_NAME}, {@link #SORT_VALUE} ou {@link #SORT_RECENT}
     */
    public List<Customer> list(String query, String sort) {
        Map<String, CustomerReport.Row> totais = new HashMap<>();
        Map<String, String> nomes = new LinkedHashMap<>();
        for (Customer basico : basicList()) {
            nomes.put(basico.uuid, basico.name);
        }
        CustomerReport report = CustomerReport.build(sales(0L, Periodo.SEM_FIM, null), nomes);
        for (CustomerReport.Row row : report.ranking) {
            totais.put(row.uuid, row);
        }

        String termo = query == null ? "" : fold(query.trim());
        List<Customer> lista = new ArrayList<>();
        for (Customer basico : basicList()) {
            if (!termo.isEmpty()
                    && !fold(basico.name).contains(termo)
                    && !(basico.phone != null && basico.phone.contains(query.trim()))
                    && !(basico.document != null && fold(basico.document).contains(termo))) {
                continue;
            }
            CustomerReport.Row t = totais.get(basico.uuid);
            lista.add(new Customer(basico.uuid, basico.name, basico.phone, basico.email,
                    basico.document, basico.note,
                    t == null ? 0 : t.purchases, t == null ? 0d : t.units,
                    t == null ? 0d : t.value, t == null ? 0L : t.lastPurchaseAt));
        }
        if (SORT_VALUE.equals(sort)) {
            Collections.sort(lista, (a, b) -> {
                int v = Double.compare(b.value, a.value);
                return v != 0 ? v : a.name.compareToIgnoreCase(b.name);
            });
        } else if (SORT_RECENT.equals(sort)) {
            Collections.sort(lista, (a, b) -> {
                int v = Long.compare(b.lastPurchaseAt, a.lastPurchaseAt);
                return v != 0 ? v : a.name.compareToIgnoreCase(b.name);
            });
        }
        return lista;
    }

    /** Ficha de um cliente, com os totais; {@code null} se não existe. */
    public Customer get(String uuid) {
        for (Customer c : list(null, SORT_NAME)) {
            if (c.uuid.equals(uuid)) {
                return c;
            }
        }
        return null;
    }

    /** Cliente ativo com este nome exato (ignora caixa e acento), ou {@code null}. */
    public Customer findByName(String name) {
        if (name == null || name.trim().isEmpty()) {
            return null;
        }
        String alvo = fold(name.trim());
        for (Customer c : basicList()) {
            if (fold(c.name).equals(alvo)) {
                return c;
            }
        }
        return null;
    }

    /**
     * Saídas que contam como compra: tipo saída (ou o legado "venda"), não
     * excluídas e não estornadas — nem aqui ({@code cancelled_at}) nem por
     * outro aparelho (estorno recebido apontando para ela).
     *
     * @param desde        millis, inclusive; 0 = desde sempre
     * @param ate          millis, inclusive; {@link Periodo#SEM_FIM} = sem limite
     * @param customerUuid só deste cliente, ou {@code null} para todas
     */
    public List<CustomerReport.Sale> sales(long desde, long ate, String customerUuid) {
        List<CustomerReport.Sale> lista = new ArrayList<>();
        StringBuilder sql = new StringBuilder("SELECT h.customer_uuid, h.product_uuid, "
                + "COALESCE(e.name, h.product_name), ABS(h.quantity), h.unit_value, e.value, h.timestamp "
                + "FROM " + LocalDb.TABLE_MOVEMENTS + " h "
                + LocalDb.JOIN_MOVEMENT_PRODUCT + " "
                + "WHERE LOWER(h.change_type) IN ('" + MovementRepository.SAIDA + "', 'venda') "
                + "AND h.deleted_at IS NULL AND h.cancelled_at IS NULL "
                // Emprestar não é vender: não entra na compra de ninguém.
                + "AND h.loan_to IS NULL "
                + "AND NOT EXISTS (SELECT 1 FROM " + LocalDb.TABLE_MOVEMENTS
                + " r WHERE r.reverses_uuid = h.uuid AND r.deleted_at IS NULL) "
                + "AND h.timestamp >= ?");
        List<String> args = new ArrayList<>();
        args.add(String.valueOf(desde));
        if (ate != Periodo.SEM_FIM) {
            sql.append(" AND h.timestamp <= ?");
            args.add(String.valueOf(ate));
        }
        if (customerUuid != null) {
            sql.append(" AND h.customer_uuid = ?");
            args.add(customerUuid);
        }
        Cursor c = null;
        try {
            c = db.rawQuery(sql.toString(), args.toArray(new String[0]));
            while (c.moveToNext()) {
                double unidades = c.getDouble(3);
                // Preço da hora da saída; nas antigas, o preço de hoje.
                double preco = !c.isNull(4) ? c.getDouble(4)
                        : CurrencyHelper.parseCurrency(c.getString(5), 0d);
                lista.add(new CustomerReport.Sale(c.getString(0), c.getString(1), c.getString(2),
                        unidades, unidades * preco, c.getLong(6)));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return lista;
    }

    /** Relatório do período. */
    public CustomerReport report(Periodo periodo) {
        return CustomerReport.build(sales(periodo.desde, periodo.ate, null), nomesAtivos());
    }

    /**
     * Clientes que compraram antes do período e nada dentro dele: a lista de
     * quem vale chamar de volta. Do sumiço mais recente ao mais antigo.
     */
    public List<CustomerReport.Row> inactive(Periodo periodo, int max) {
        if (periodo.desde <= 0) {
            return new ArrayList<>();
        }
        return CustomerReport.inactive(sales(0L, Periodo.SEM_FIM, null), nomesAtivos(),
                periodo.desde, periodo.ate, max);
    }

    private Map<String, String> nomesAtivos() {
        Map<String, String> nomes = new LinkedHashMap<>();
        for (Customer c : basicList()) {
            nomes.put(c.uuid, c.name);
        }
        return nomes;
    }

    // ---------------------------------------------------------------------
    // Escrita
    // ---------------------------------------------------------------------

    /**
     * Cria ou altera. Devolve o uuid gravado, ou {@code null} se falhou.
     * O nome da cópia guardada nas vendas acompanha a edição.
     */
    public String save(Customer draft) {
        String nome = draft.name == null ? "" : draft.name.trim();
        if (nome.isEmpty()) {
            return null;
        }
        String uuid = draft.uuid != null ? draft.uuid : UUID.randomUUID().toString();
        long agora = System.currentTimeMillis();

        db.beginTransaction();
        try {
            ContentValues values = new ContentValues();
            values.put("name", nome);
            values.put("phone", vazioComoNulo(draft.phone));
            values.put("email", vazioComoNulo(draft.email));
            values.put("document", vazioComoNulo(draft.document));
            values.put("note", vazioComoNulo(draft.note));
            values.put("updated_at", agora);
            values.put("pending", 1);
            int alteradas = db.update(LocalDb.TABLE_CUSTOMERS, values, "uuid=?", new String[]{uuid});
            if (alteradas == 0) {
                values.put("uuid", uuid);
                values.put("created_at", agora);
                if (db.insert(LocalDb.TABLE_CUSTOMERS, null, values) < 0) {
                    return null;
                }
            }

            ContentValues nomeNasVendas = new ContentValues();
            nomeNasVendas.put("customer_name", nome);
            db.update(LocalDb.TABLE_MOVEMENTS, nomeNasVendas, "customer_uuid=?", new String[]{uuid});

            if (SyncGate.shouldEnqueue() && !enqueue(uuid)) {
                return null;
            }
            db.setTransactionSuccessful();
            return uuid;
        } catch (RuntimeException e) {
            Log.e(TAG, "falha ao gravar cliente", e);
            return null;
        } finally {
            db.endTransaction();
        }
    }

    /** Exclusão suave: o cliente some das listas; as vendas dele continuam com o nome. */
    public boolean delete(String uuid) {
        db.beginTransaction();
        try {
            ContentValues values = new ContentValues();
            values.put("deleted_at", System.currentTimeMillis());
            values.put("pending", 1);
            if (db.update(LocalDb.TABLE_CUSTOMERS, values, "uuid=? AND deleted_at IS NULL",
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

    /**
     * Põe na fila o que ainda não foi (cadastros feitos sem sincronização).
     * Chamado no começo de cada rodada, com a sincronização ativa.
     *
     * @return quantos entraram na fila
     */
    public int enqueuePending() {
        List<String> uuids = new ArrayList<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT uuid FROM " + LocalDb.TABLE_CUSTOMERS + " WHERE pending=1", null);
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

    /** Monta a operação (cadastro ou lápide), enfileira e limpa a marca. */
    private boolean enqueue(String uuid) {
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT name, phone, email, document, note, deleted_at FROM "
                    + LocalDb.TABLE_CUSTOMERS + " WHERE uuid=?", new String[]{uuid});
            if (!c.moveToFirst()) {
                return false;
            }
            JSONObject payload = new JSONObject();
            payload.put("id", uuid);
            String op;
            if (!c.isNull(5)) {
                op = OutboxRepository.OP_DELETE;
                payload.put("deletedAt", c.getLong(5));
            } else {
                op = OutboxRepository.OP_UPSERT;
                payload.put("name", c.getString(0));
                payload.put("phone", c.isNull(1) ? JSONObject.NULL : c.getString(1));
                payload.put("email", c.isNull(2) ? JSONObject.NULL : c.getString(2));
                payload.put("document", c.isNull(3) ? JSONObject.NULL : c.getString(3));
                payload.put("note", c.isNull(4) ? JSONObject.NULL : c.getString(4));
            }
            if (new OutboxRepository(db).enqueue(OutboxRepository.ENTITY_CLIENTE, uuid, op, null,
                    payload.toString()) == null) {
                return false;
            }
            ContentValues limpo = new ContentValues();
            limpo.put("pending", 0);
            db.update(LocalDb.TABLE_CUSTOMERS, limpo, "uuid=?", new String[]{uuid});
            return true;
        } catch (JSONException e) {
            Log.e(TAG, "falha ao montar cliente para envio", e);
            return false;
        } finally {
            LocalDb.closeQuietly(c);
        }
    }

    /**
     * Aplica um cliente recebido da nuvem. Alteração local ainda não enviada
     * vence (ela sobe na próxima rodada e o servidor fica com ela).
     *
     * @return {@code true} se gravou
     */
    public boolean applyRemote(JSONObject data, boolean excluido) {
        String uuid = data.optString("id", null);
        if (uuid == null) {
            return false;
        }
        Cursor c = null;
        boolean existe;
        try {
            c = db.rawQuery("SELECT pending FROM " + LocalDb.TABLE_CUSTOMERS + " WHERE uuid=?",
                    new String[]{uuid});
            existe = c.moveToFirst();
            if (existe && c.getInt(0) == 1) {
                return false;
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        if (new OutboxRepository(db).hasPending(uuid)) {
            return false;
        }
        ContentValues values = new ContentValues();
        values.put("name", data.optString("name", ""));
        values.put("phone", opt(data, "phone"));
        values.put("email", opt(data, "email"));
        values.put("document", opt(data, "document"));
        values.put("note", opt(data, "note"));
        values.put("updated_at", data.optLong("updatedAt", System.currentTimeMillis()));
        if (excluido) {
            values.put("deleted_at", data.optLong("deletedAt", System.currentTimeMillis()));
        } else {
            values.putNull("deleted_at");
        }
        values.put("pending", 0);
        if (existe) {
            return db.update(LocalDb.TABLE_CUSTOMERS, values, "uuid=?", new String[]{uuid}) > 0;
        }
        values.put("uuid", uuid);
        values.put("created_at", data.optLong("createdAt", System.currentTimeMillis()));
        return db.insert(LocalDb.TABLE_CUSTOMERS, null, values) >= 0;
    }

    // ---------------------------------------------------------------------

    private static String opt(JSONObject json, String campo) {
        if (json.isNull(campo)) {
            return null;
        }
        String v = json.optString(campo, null);
        return v == null || v.isEmpty() ? null : v;
    }

    private static String vazioComoNulo(String valor) {
        if (valor == null) {
            return null;
        }
        String t = valor.trim();
        return t.isEmpty() ? null : t;
    }

    /** Sem acento e em minúsculas, para a busca. */
    public static String fold(String valor) {
        if (valor == null) {
            return "";
        }
        return Normalizer.normalize(valor, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT);
    }
}
