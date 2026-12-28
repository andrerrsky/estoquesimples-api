package br.com.gameloop.estoquesimples.data;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Leitura dos empréstimos. Emprestar e devolver são movimentações: {@link MovementRepository}. */
public final class LoanRepository {

    /**
     * Devolvido até agora, com sinal: o estorno de uma devolução aponta para o
     * mesmo empréstimo com quantidade negativa e reabre o que faltava.
     */
    static final String RETURNED_SQL = "SELECT COALESCE(SUM("
            + MovementRepository.SIGNED_QUANTITY_SQL + "), 0) FROM " + LocalDb.TABLE_MOVEMENTS
            + " WHERE loan_movement_id=? AND deleted_at IS NULL";

    private final SQLiteDatabase db;

    public LoanRepository(SQLiteDatabase db) {
        this.db = db;
    }

    /** Todos os empréstimos não estornados, em aberto ou não. */
    public List<Loan> all() {
        Map<String, double[]> voltas = returns();
        List<Loan> lista = new ArrayList<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT h.uuid, COALESCE(e.name, h.product_name), e.unit, h.loan_to, "
                    + "h.loan_due_on, h.timestamp, h.note, ABS(h.quantity), "
                    + "CASE WHEN e.uuid IS NOT NULL AND e.deleted_at IS NULL THEN 1 ELSE 0 END, h.signed "
                    + "FROM " + LocalDb.TABLE_MOVEMENTS + " h " + LocalDb.JOIN_MOVEMENT_PRODUCT
                    + " WHERE h.loan_to IS NOT NULL AND h.loan_movement_id IS NULL "
                    + "AND LOWER(h.change_type) IN ('saida', 'venda') "
                    + "AND h.deleted_at IS NULL AND h.cancelled_at IS NULL "
                    + "AND NOT EXISTS (SELECT 1 FROM " + LocalDb.TABLE_MOVEMENTS
                    + " r WHERE r.reverses_uuid = h.uuid AND r.deleted_at IS NULL)", null);
            while (c.moveToNext()) {
                double[] volta = voltas.get(c.getString(0));
                String nome = c.getString(1);
                lista.add(new Loan(c.getString(0), nome == null ? "(produto removido)" : nome,
                        c.getString(2), c.getString(3), c.getString(4), c.getLong(5),
                        c.getString(6), c.getDouble(7), volta == null ? 0d : volta[0],
                        volta == null ? 0L : (long) volta[1], c.getInt(8) == 1,
                        c.getInt(9) == 1));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return lista;
    }

    /** Empréstimo → {total devolvido, data da última devolução}, numa passada só. */
    private Map<String, double[]> returns() {
        Map<String, double[]> mapa = new LinkedHashMap<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT loan_movement_id, change_type, quantity, timestamp FROM "
                    + LocalDb.TABLE_MOVEMENTS
                    + " WHERE loan_movement_id IS NOT NULL AND deleted_at IS NULL", null);
            while (c.moveToNext()) {
                double[] v = mapa.get(c.getString(0));
                if (v == null) {
                    v = new double[2];
                    mapa.put(c.getString(0), v);
                }
                double q = MovementRepository.signedQuantity(c.getString(1), c.getDouble(2));
                v[0] += q;
                if (q > 0) v[1] = Math.max(v[1], c.getLong(3));
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return mapa;
    }

    /** Quem já levou ou retirou algo, do mais recente ao mais antigo, sem repetir grafias. */
    public List<String> borrowers() {
        Map<String, String> nomes = new LinkedHashMap<>();
        Cursor c = null;
        try {
            c = db.rawQuery("SELECT COALESCE(loan_to, taken_by) FROM " + LocalDb.TABLE_MOVEMENTS
                    + " WHERE loan_to IS NOT NULL OR taken_by IS NOT NULL "
                    + "ORDER BY timestamp DESC LIMIT 2000", null);
            while (c.moveToNext()) {
                String nome = c.getString(0).trim();
                String chave = CustomerRepository.fold(nome);
                if (!chave.isEmpty() && !nomes.containsKey(chave)) nomes.put(chave, nome);
            }
        } finally {
            LocalDb.closeQuietly(c);
        }
        return new ArrayList<>(nomes.values());
    }
}
