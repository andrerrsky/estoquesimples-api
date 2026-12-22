package br.com.gameloop.estoquesimples.sync;

import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import java.io.File;
import java.io.IOException;

import br.com.gameloop.estoquesimples.data.LocalBackup;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.OutboxRepository;
import br.com.gameloop.estoquesimples.data.SyncMeta;

/**
 * Troca da empresa com que este aparelho trabalha.
 *
 * <p>O aparelho guarda um banco só. Até aqui ninguém sabia de qual empresa era
 * esse banco depois de sair da conta, porque sair limpa o {@code sync_meta}
 * inteiro. Entrar em seguida em outra empresa mandava o estoque da primeira
 * para a segunda: pela carga inicial, se a segunda estava vazia, ou pelo
 * {@link br.com.gameloop.estoquesimples.data.LocalMerge}, se já tinha dados.
 *
 * <p>Por isso o dono dos dados fica guardado à parte, em preferências que sair
 * da conta não apaga. Quando a empresa escolhida é outra, o banco local é
 * copiado ({@link LocalBackup}) e esvaziado antes de sincronizar: a empresa
 * nova chega inteira da nuvem e a anterior continua lá, intacta, para quando
 * a pessoa voltar. É a única situação em que o app apaga dados locais, e só
 * por escolha explícita de quem usa, nunca por uma resposta da API.
 */
public final class WorkspaceSwitch {

    private static final String TAG = "WorkspaceSwitch";
    private static final String PREFS = "empresa_do_aparelho";
    private static final String KEY_OWNER = "workspace_id";

    private WorkspaceSwitch() {
    }

    /** Empresa a que pertencem os dados deste aparelho, ou null se nunca sincronizou. */
    public static String dataOwner(Context context, SQLiteDatabase db) {
        String saved = prefs(context).getString(KEY_OWNER, null);
        if (saved != null) {
            return saved;
        }
        // Aparelhos que sincronizaram antes desta versão só têm o registro no sync_meta.
        return new SyncMeta(db).get(SyncMeta.WORKSPACE_ID);
    }

    public static void rememberOwner(Context context, String workspaceId) {
        if (workspaceId == null) {
            return;
        }
        prefs(context).edit().putString(KEY_OWNER, workspaceId).apply();
    }

    /**
     * Motivo para ainda não trocar, ou null quando a troca é segura.
     *
     * <p>Trocar apaga o banco local; só é seguro quando tudo o que ele tem já
     * está na nuvem da empresa atual.
     */
    public static String blockReason(SQLiteDatabase db) {
        OutboxRepository outbox = new OutboxRepository(db);
        int pendentes = outbox.pendingCount() + outbox.failedCount();
        if (pendentes > 0) {
            return pendentes == 1
                    ? "Há 1 alteração deste aparelho que ainda não foi para a nuvem."
                    : "Há " + pendentes + " alterações deste aparelho que ainda não foram para a nuvem.";
        }
        if (!new SyncMeta(db).getBoolean(SyncMeta.CARGA_INICIAL_CONCLUIDA, false) && hasLocalData(db)) {
            return "Este aparelho ainda não terminou de enviar o estoque para a nuvem.";
        }
        return null;
    }

    /** O banco tem algum produto ou movimentação (excluídos inclusive). */
    public static boolean hasLocalData(SQLiteDatabase db) {
        return exists(db, LocalDb.TABLE_PRODUCTS) || exists(db, LocalDb.TABLE_MOVEMENTS);
    }

    /**
     * Precisa esvaziar o banco antes de usar {@code workspaceId}? Sim quando os
     * dados daqui são de outra empresa conhecida. Sem dono conhecido (aparelho
     * que nunca sincronizou), o que existe foi feito aqui e sobe junto, como antes.
     */
    public static boolean needsClear(Context context, SQLiteDatabase db, String workspaceId) {
        return shouldClear(dataOwner(context, db), workspaceId, hasLocalData(db));
    }

    /** A decisão de {@link #needsClear}, sem banco, para poder ser testada. */
    static boolean shouldClear(String owner, String workspaceId, boolean hasLocalData) {
        return hasLocalData && owner != null && !owner.equals(workspaceId);
    }

    /**
     * Copia e esvazia o banco local. Sem cópia, não apaga nada.
     *
     * @return a cópia de segurança criada, ou null se não havia o que copiar
     */
    public static File clearLocalData(Context context, SQLiteDatabase db) throws IOException {
        File backup = null;
        if (hasLocalData(db)) {
            backup = LocalBackup.create(context, db, "troca-de-empresa");
            if (backup == null) {
                throw new IOException("Não foi possível guardar a cópia de segurança.");
            }
        }
        db.beginTransaction();
        try {
            db.delete(LocalDb.TABLE_CONFERENCE_COUNTS, null, null);
            db.delete(LocalDb.TABLE_CONFERENCES, null, null);
            db.delete(LocalDb.TABLE_MOVEMENTS, null, null);
            db.delete(LocalDb.TABLE_PRODUCTS, null, null);
            db.delete(LocalDb.TABLE_CUSTOMERS, null, null);
            db.delete(LocalDb.TABLE_VEHICLES, null, null);
            new OutboxRepository(db).clear();
            new SyncMeta(db).clear();
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        // As opções eram da outra empresa; as desta vêm na próxima leitura.
        CompanyOptions.forgetCompany(context);
        Log.i(TAG, "banco local esvaziado para trocar de empresa"
                + (backup != null ? "; cópia em " + backup.getName() : ""));
        return backup;
    }

    private static boolean exists(SQLiteDatabase db, String table) {
        try (Cursor cursor = db.rawQuery("SELECT 1 FROM " + table + " LIMIT 1", null)) {
            return cursor.moveToFirst();
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
