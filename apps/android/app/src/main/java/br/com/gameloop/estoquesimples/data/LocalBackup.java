package br.com.gameloop.estoquesimples.data;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Date;
import java.util.Locale;

/**
 * Cópia do banco antes de operações que mudam muita coisa de uma vez.
 *
 * A primeira sincronização é o momento de maior risco de toda a mudança: o
 * banco do usuário passa a conversar com um servidor pela primeira vez. Se algo
 * der errado, precisa existir um arquivo intacto de antes. A cópia é feita sem
 * exceção, mesmo que o diagnóstico não aponte nada.
 */
public final class LocalBackup {

    private static final String TAG = "LocalBackup";

    private static final String PASTA = "backups";
    /** Quantas cópias manter. Além disso, é só ocupar espaço do usuário. */
    private static final int MANTER = 5;

    private LocalBackup() {
    }

    /** O que aconteceu com a troca do banco. */
    public enum Resultado {
        OK,
        /** O arquivo escolhido não é um banco do app, ou está corrompido. */
        ARQUIVO_INVALIDO,
        /** Sem espaço, sem cópia de segurança… O estoque atual não foi tocado. */
        FALHOU
    }

    /** Uma troca por vez, e o nome do temporário é sempre o mesmo. */
    private static final Object TROCA = new Object();

    /** Quantas vezes esperar outra gravação terminar antes de desistir. */
    private static final int TENTATIVAS_DE_CONSOLIDAR = 20;

    /**
     * Integra o WAL ao arquivo do banco e o esvazia.
     *
     * Por rawQuery com leitura do resultado: o pragma devolve uma linha, e o
     * Android recusa {@code execSQL} para comandos que devolvem linhas ("Queries
     * can be performed using rawQuery only") — a consolidação nunca acontecia.
     * Ler a primeira linha é o que faz o cursor (preguiçoso) executar de fato.
     */
    private static void checkpoint(SQLiteDatabase db) {
        try (android.database.Cursor cursor = db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
            cursor.moveToFirst();
        }
    }

    /**
     * Copia o banco em uso, inteiro e de um instante só.
     *
     * O WAL é integrado antes; sem isso a cópia nasceria sem as últimas
     * gravações. E a cópia corre dentro de uma transação de escrita, que não
     * grava nada: ela só impede que outra parte do app altere o arquivo
     * enquanto ele é lido, o que deixaria a cópia misturada.
     */
    private static void copiarBanco(SQLiteDatabase db, Destino destino) throws IOException {
        File origem = new File(db.getPath());
        File wal = new File(db.getPath() + "-wal");
        for (int i = 0; ; i++) {
            try {
                checkpoint(db);
            } catch (RuntimeException e) {
                Log.w(TAG, "não foi possível consolidar o diário", e);
            }
            db.beginTransactionNonExclusive();
            try {
                if (wal.length() == 0L) {
                    try (FileInputStream entrada = new FileInputStream(origem)) {
                        destino.receber(entrada);
                    }
                    return;
                }
            } finally {
                db.endTransaction();
            }
            if (i >= TENTATIVAS_DE_CONSOLIDAR) {
                throw new IOException("o diário do banco não pôde ser consolidado");
            }
            android.os.SystemClock.sleep(100L);
        }
    }

    private interface Destino {
        void receber(InputStream conteudo) throws IOException;
    }

    /**
     * Copia o arquivo do banco para a pasta privada do app.
     *
     * @return a cópia íntegra, ou {@code null} se não foi possível fazê-la.
     */
    public static File create(Context context, SQLiteDatabase db, String motivo) {
        File pasta = new File(context.getFilesDir(), PASTA);
        if (!pasta.exists() && !pasta.mkdirs()) {
            Log.e(TAG, "não foi possível criar a pasta de cópias");
            return null;
        }

        String carimbo = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        File destino = new File(pasta, "estoque-" + carimbo + "-" + motivo + ".db");
        // Só ganha o nome definitivo depois de completa: a lista de cópias
        // nunca oferece um arquivo pela metade, nem se o app morrer no meio.
        File parcial = new File(pasta, destino.getName() + ".tmp");

        try {
            copiarBanco(db, conteudo -> TrocaDeArquivo.copiar(conteudo, parcial));
            if (!parcial.renameTo(destino)) {
                throw new IOException("a cópia não pôde ser concluída");
            }
            Log.i(TAG, "cópia criada em " + destino.getName());
            prune(pasta);
            return destino;
        } catch (IOException | RuntimeException e) {
            Log.e(TAG, "falha ao copiar o banco", e);
            deleteQuietly(parcial);
            return null;
        }
    }

    /** Cópias existentes, da mais recente para a mais antiga. */
    public static File[] list(Context context) {
        File pasta = new File(context.getFilesDir(), PASTA);
        File[] arquivos = pasta.listFiles((dir, name) -> name.endsWith(".db"));
        if (arquivos == null) {
            return new File[0];
        }
        Arrays.sort(arquivos, Comparator.comparingLong(File::lastModified).reversed());
        return arquivos;
    }

    /**
     * Volta o banco para o conteúdo de uma cópia.
     *
     * Uma cópia que ninguém consegue restaurar não é uma cópia, é um arquivo
     * ocupando espaço. Este é o caminho de volta que faltava para as cópias
     * criadas antes da carga inicial e antes de uma recarga completa.
     *
     * <p>Antes de sobrescrever, o estado atual é copiado de novo, com o motivo
     * "antes-de-restaurar". Restaurar a cópia errada é um engano fácil de
     * cometer e, sem isso, seria tão irreversível quanto o problema que a
     * restauração veio consertar.
     *
     * <p>Quem chama precisa renovar {@code MainActivity.stock}: a conexão
     * antiga é fechada na troca.
     */
    public static Resultado restore(Context context, File copia, Object trava) {
        if (copia == null || !copia.isFile() || copia.length() == 0L) {
            Log.e(TAG, "cópia inexistente ou vazia");
            return Resultado.ARQUIVO_INVALIDO;
        }
        if (!isOwnedCopy(context, copia)) {
            Log.e(TAG, "cópia fora da pasta de backups ou inválida");
            return Resultado.ARQUIVO_INVALIDO;
        }
        try (FileInputStream entrada = new FileInputStream(copia)) {
            return substituir(context, entrada, trava);
        } catch (IOException e) {
            Log.e(TAG, "falha ao ler a cópia", e);
            return Resultado.FALHOU;
        }
    }

    /**
     * O único caminho que troca o banco. O conteúdo novo é gravado ao lado,
     * conferido, e só então assume o lugar; até esse instante o banco atual
     * não é tocado. Sem a cópia de segurança do estado atual, nada é trocado:
     * é ela que a tela promete antes de a pessoa confirmar.
     *
     * @param trava a trava do banco. Só é pega depois que o conteúdo já está
     *              no aparelho: o arquivo pode vir devagar de um serviço de
     *              nuvem, e as telas esperam por ela.
     */
    private static Resultado substituir(Context context, InputStream conteudo, Object trava) {
        synchronized (TROCA) {
            File banco = context.getDatabasePath(LocalDb.DATABASE_NAME);
            File novo = new File(banco.getPath() + ".novo");
            try {
                TrocaDeArquivo.copiar(conteudo, novo);
                if (!bancoValido(novo)) {
                    return Resultado.ARQUIVO_INVALIDO;
                }
                synchronized (trava) {
                    if (create(context, LocalDb.open(context), "antes-de-restaurar") == null) {
                        return Resultado.FALHOU;
                    }
                    LocalDb.trocarArquivo(context, novo);
                }
                Log.i(TAG, "banco substituído");
                return Resultado.OK;
            } catch (IOException | RuntimeException e) {
                Log.e(TAG, "falha ao substituir o banco; o atual foi mantido", e);
                return Resultado.FALHOU;
            } finally {
                deleteQuietly(novo);
                try {
                    TrocaDeArquivo.apagarDiario(novo);
                } catch (IOException e) {
                    Log.w(TAG, "sobra do arquivo temporário", e);
                }
            }
        }
    }

    /**
     * Abre o candidato e confere se está inteiro e se é um banco do app. O
     * cabeçalho sozinho aceitava um arquivo cortado no meio do download.
     */
    private static boolean bancoValido(File arquivo) throws IOException {
        if (!isSqliteFile(arquivo)) {
            Log.e(TAG, "arquivo não é um banco SQLite");
            return false;
        }
        // O tratador vazio importa: o padrão do Android apaga o arquivo.
        try (SQLiteDatabase db = SQLiteDatabase.openDatabase(arquivo.getPath(), null,
                SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.NO_LOCALIZED_COLLATORS, corrompido -> { })) {
            try (android.database.Cursor c = db.rawQuery("PRAGMA quick_check(1)", null)) {
                if (!c.moveToFirst() || !"ok".equalsIgnoreCase(c.getString(0))) {
                    Log.e(TAG, "banco corrompido");
                    return false;
                }
            }
            try (android.database.Cursor c = db.rawQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=? COLLATE NOCASE",
                    new String[]{LocalDb.TABLE_PRODUCTS})) {
                return c.moveToFirst();
            }
        } catch (android.database.SQLException e) {
            Log.e(TAG, "banco não abre", e);
            return false;
        }
    }

    /**
     * Confirma que o arquivo está dentro da pasta privada de cópias.
     *
     * Restaurar a partir de um caminho arbitrário permitiria que um arquivo
     * escolhido em outro lugar (ou um nome com {@code ..}) substituísse o
     * banco. A lista da tela só oferece o que {@link #list} devolve, mas a
     * checagem fica aqui para não depender de quem chama.
     */
    public static boolean isOwnedCopy(Context context, File copia) {
        if (copia == null) {
            return false;
        }
        try {
            File pasta = new File(context.getFilesDir(), PASTA).getCanonicalFile();
            File alvo = copia.getCanonicalFile();
            String prefixo = pasta.getPath() + "/";
            return alvo.getPath().startsWith(prefixo) && alvo.isFile() && alvo.getName().endsWith(".db");
        } catch (IOException e) {
            Log.w(TAG, "não foi possível validar o caminho da cópia", e);
            return false;
        }
    }

    /**
     * Consolida o WAL e copia o banco para o destino escolhido pelo usuário.
     */
    public static boolean exportTo(SQLiteDatabase db, OutputStream destino) {
        try {
            copiarBanco(db, conteudo -> copy(conteudo, destino));
            destino.flush();
            return true;
        } catch (IOException | RuntimeException e) {
            Log.e(TAG, "falha ao exportar o banco", e);
            return false;
        }
    }

    /**
     * Substitui o banco local pelo conteúdo do fluxo, com as mesmas garantias
     * de {@link #restore}.
     */
    public static Resultado importFrom(Context context, InputStream origem, Object trava) {
        return substituir(context, origem, trava);
    }

    private static boolean isSqliteFile(File arquivo) throws IOException {
        if (arquivo == null || arquivo.length() < 16L) {
            return false;
        }
        byte[] header = new byte[16];
        try (FileInputStream in = new FileInputStream(arquivo)) {
            if (in.read(header) < 16) {
                return false;
            }
        }
        return new String(header, StandardCharsets.US_ASCII)
                .startsWith("SQLite format 3");
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
    }

    /** Rótulo legível de uma cópia, para a lista de restauração. */
    public static String describe(File copia) {
        String data = new SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault())
                .format(new Date(copia.lastModified()));
        long kb = Math.max(1L, copia.length() / 1024L);
        String motivo = motivoFromName(copia.getName());
        return data + (motivo.isEmpty() ? "" : " · " + motivo) + " · " + kb + " KB";
    }

    private static String motivoFromName(String name) {
        if (name == null || !name.endsWith(".db")) {
            return "";
        }
        String stem = name.substring(0, name.length() - 3);
        int lastDash = stem.lastIndexOf('-');
        if (lastDash < 0 || lastDash == stem.length() - 1) {
            return "";
        }
        switch (stem.substring(lastDash + 1)) {
            case "carga-inicial":
                return "antes da 1ª sincronização";
            case "recarga-completa":
                return "antes da recarga";
            case "antes-de-restaurar":
                return "antes de restaurar";
            default:
                return "";
        }
    }

    private static void deleteQuietly(File arquivo) {
        if (arquivo.exists() && !arquivo.delete()) {
            Log.w(TAG, "não foi possível remover " + arquivo.getName());
        }
    }

    private static void prune(File pasta) {
        File[] arquivos = pasta.listFiles((dir, name) -> name.endsWith(".db"));
        if (arquivos == null || arquivos.length <= MANTER) {
            return;
        }
        Arrays.sort(arquivos, Comparator.comparingLong(File::lastModified).reversed());
        for (int i = MANTER; i < arquivos.length; i++) {
            if (!arquivos[i].delete()) {
                Log.w(TAG, "cópia antiga não pôde ser removida: " + arquivos[i].getName());
            }
        }
    }
}
