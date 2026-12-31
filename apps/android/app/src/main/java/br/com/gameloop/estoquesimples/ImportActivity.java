package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.analytics.Analytics;

import android.content.DialogInterface;
import android.content.Intent;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Bundle;
import android.text.Html;
import android.util.Log;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.Callable;

import br.com.gameloop.estoquesimples.data.CsvCodec;
import br.com.gameloop.estoquesimples.data.DataExchange;
import br.com.gameloop.estoquesimples.data.LocalBackup;
import br.com.gameloop.estoquesimples.data.OutboxRepository;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.ExportClient;
import br.com.gameloop.estoquesimples.sync.SessionManager;

public class ImportActivity extends BaseActivity {

    private static final String TAG = "ImportActivity";
    private static final int MAX_JSON_BYTES = 16 * 1024 * 1024;

    private TextView status;
    private TextView importDesc2;
    private TextView importExportDesc;

    /** O que a tela diz quando uma operação termina. */
    private static final class Fim {
        final String texto;
        /** O arquivo do banco foi trocado: a conexão precisa ser renovada. */
        final boolean bancoTrocado;
        /** Produtos ou movimentações entraram: a lista e a nuvem precisam saber. */
        final boolean importou;

        Fim(String texto, boolean bancoTrocado, boolean importou) {
            this.texto = texto;
            this.bancoTrocado = bancoTrocado;
            this.importou = importou;
        }
    }

    /**
     * Do processo, não da tela: girar ou sair no meio não interrompe a
     * gravação, e a tela recriada recebe o resultado.
     */
    private static final Operacao<Fim> OPERACAO = new Operacao<>();
    private static final String STATE_AVANCADO = "avancado";

    private ActivityResultLauncher<Intent> importFileLauncher;
    private ActivityResultLauncher<Intent> importDBLauncher;
    private ActivityResultLauncher<Intent> exportDBLauncher;
    private ActivityResultLauncher<Intent> exportCSVLauncher;
    private ActivityResultLauncher<Intent> exportMovementsCsvLauncher;
    private ActivityResultLauncher<Intent> exportJsonLauncher;
    private ActivityResultLauncher<Intent> exportCloudLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_import);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle("Importar e exportar");
        }
        SectionNav.attach(this, R.id.navigation_import);

        status = findViewById(R.id.importStatus);
        importDesc2 = findViewById(R.id.importDesc2);
        importExportDesc = findViewById(R.id.importExportDesc);

        if (status == null || importDesc2 == null || importExportDesc == null) {
            Toast.makeText(this, "Não foi possível abrir esta tela. Feche o app e abra de novo.",
                    Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        CharSequence formato = Html.fromHtml(
                "Para abrir no Excel ou Google Planilhas, ou trazer produtos de uma planilha. "
                        + "Um produto que já existe (mesmo SKU, código de barras ou nome) é atualizado, não duplicado.<br>"
                        + "<b>Colunas:</b> nome, descrição, quantidade, valor, categoria, SKU, código de "
                        + "barras, fornecedor, localização, estoque mínimo, unidade.",
                Html.FROM_HTML_MODE_LEGACY);
        importDesc2.setText(formato);

        refreshRestoreButton();

        View advancedHeader = findViewById(R.id.advancedHeader);
        View advancedContent = findViewById(R.id.advancedContent);
        android.widget.ImageView advancedChevron = findViewById(R.id.advancedChevron);
        if (advancedHeader != null && advancedContent != null) {
            advancedHeader.setOnClickListener(v -> mostrarAvancado(advancedContent, advancedChevron,
                    advancedContent.getVisibility() != View.VISIBLE));
            if (savedInstanceState != null && savedInstanceState.getBoolean(STATE_AVANCADO)) {
                mostrarAvancado(advancedContent, advancedChevron, true);
            }
        }

        initializeActivityResultLaunchers();
        OPERACAO.acompanhar(this, this::terminou);
    }

    private static void mostrarAvancado(View conteudo, android.widget.ImageView seta, boolean aberto) {
        conteudo.setVisibility(aberto ? View.VISIBLE : View.GONE);
        if (seta != null) {
            seta.setImageResource(aberto ? R.drawable.ic_expand_less : R.drawable.ic_expand_more);
            seta.setContentDescription(aberto ? "Ocultar opções avançadas" : "Mostrar opções avançadas");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        View avancado = findViewById(R.id.advancedContent);
        outState.putBoolean(STATE_AVANCADO, avancado != null && avancado.getVisibility() == View.VISIBLE);
    }

    @Override
    protected void onDestroy() {
        OPERACAO.largar(this);
        super.onDestroy();
    }

    private void iniciar(String mensagem, Callable<Fim> tarefa) {
        android.content.Context app = getApplicationContext();
        OPERACAO.iniciar(mensagem, tarefa, fim -> {
            if (fim == null) {
                return;
            }
            if (fim.bancoTrocado) {
                reopenAfterSwap(app);
            } else if (fim.importou) {
                if (MainActivity.instance != null) {
                    MainActivity.instance.refreshAfterImport();
                }
                syncAfterImport(app);
            }
        });
    }

    private void terminou(Fim fim) {
        setImportExportDescText(fim != null ? fim.texto
                : "Não foi possível concluir. Seu estoque não foi alterado. Tente de novo.");
        refreshRestoreButton();
    }

    private void initializeActivityResultLaunchers() {
        importFileLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        handlePortableImport(result.getData().getData());
                    }
                });

        importDBLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        handleDBImport(result.getData().getData());
                    }
                });

        exportDBLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        handleDBExport(result.getData().getData());
                    }
                });

        exportCSVLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        runExport(result.getData().getData(), ExchangeKind.PRODUCTS_CSV);
                    }
                });

        exportMovementsCsvLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        runExport(result.getData().getData(), ExchangeKind.MOVEMENTS_CSV);
                    }
                });

        exportJsonLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        runExport(result.getData().getData(), ExchangeKind.JSON);
                    }
                });

        exportCloudLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null
                            && result.getData().getData() != null) {
                        handleCloudExport(result.getData().getData());
                    }
                });
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.section_menu, menu);
        SyncIndicator.bind(this, menu);
        AppMenu.prepare(this, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
            return true;
        }
        return AppMenu.handle(this, item) || super.onOptionsItemSelected(item);
    }

    public void importFile(View v) {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "text/plain", "text/csv", "text/comma-separated-values",
                "application/json", "application/octet-stream"
        });
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            importFileLauncher.launch(intent);
        } catch (android.content.ActivityNotFoundException ex) {
            Toast.makeText(this, "Por favor, instale um aplicativo gerenciador de arquivos.",
                    Toast.LENGTH_SHORT).show();
        }
    }

    public void importDBFile(View v) {
        semPendencias(this::confirmarSubstituicao);
    }

    private void confirmarSubstituicao() {
        new AlertDialog.Builder(this)
                .setTitle("Substituir todo o estoque?")
                .setMessage("Todos os produtos e o histórico deste aparelho serão trocados pelos do "
                        + "arquivo escolhido. Uma cópia automática do estado atual é gravada antes.")
                .setIcon(android.R.drawable.ic_dialog_alert)
                .setPositiveButton("Substituir tudo", (DialogInterface dialog, int whichButton) -> {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.setType("*/*");
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    try {
                        importDBLauncher.launch(intent);
                    } catch (android.content.ActivityNotFoundException ex) {
                        Toast.makeText(ImportActivity.this,
                                "Por favor, instale um aplicativo gerenciador de arquivos.",
                                Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("Cancelar", null)
                .show();
    }

    public void exportDBFile(View view) {
        launchCreateDocument("application/x-sqlite3", "EstoqueSimples_" + stamp() + ".db",
                exportDBLauncher);
    }

    public void exportCSVFile(View view) {
        launchCreateDocument("text/csv", "EstoqueSimples_produtos_" + stamp() + ".csv",
                exportCSVLauncher);
    }

    public void exportMovementsCsvFile(View view) {
        launchCreateDocument("text/csv", "EstoqueSimples_movimentacoes_" + stamp() + ".csv",
                exportMovementsCsvLauncher);
    }

    public void exportJsonFile(View view) {
        launchCreateDocument("application/json", "EstoqueSimples_" + stamp() + ".json",
                exportJsonLauncher);
    }

    public void exportCloudJson(View view) {
        android.content.Context app = getApplicationContext();
        new Carga(this).pedir(() -> {
            SessionManager session = SessionManager.get(app);
            return session.isSignedIn() && session.workspaceId() != null;
        }, conectado -> {
            if (!conectado) {
                Toast.makeText(this, "Entre na sua conta para baixar a cópia da nuvem.",
                        Toast.LENGTH_LONG).show();
                startActivity(new Intent(this, AccountActivity.class));
                return;
            }
            launchCreateDocument("application/json",
                    "EstoqueSimples_nuvem_" + stamp() + ".json", exportCloudLauncher);
        }, this::falhaAoComecar);
    }

    /**
     * Sem cópia automática o botão não faz nada: fica desabilitado e diz
     * isso, em vez de responder com um aviso ao toque.
     */
    private void refreshRestoreButton() {
        android.widget.Button restore = findViewById(R.id.buttonRestoreBackup);
        if (restore == null) {
            return;
        }
        File[] copias = LocalBackup.list(this);
        boolean tem = copias != null && copias.length > 0;
        restore.setEnabled(tem);
        restore.setText(tem
                ? "Restaurar cópia automática (" + LocalBackup.describe(copias[0]) + ")"
                : "Restaurar cópia automática (nenhuma ainda)");
    }

    public void restoreAutomaticBackup(View view) {
        semPendencias(this::escolherCopia);
    }

    private void escolherCopia() {
        File[] copias = LocalBackup.list(this);
        if (copias.length == 0) {
            Toast.makeText(this, "Nenhuma cópia automática encontrada.", Toast.LENGTH_LONG).show();
            return;
        }

        String[] labels = new String[copias.length];
        for (int i = 0; i < copias.length; i++) {
            labels[i] = LocalBackup.describe(copias[i]);
        }

        new AlertDialog.Builder(this)
                .setTitle("Restaurar cópia automática")
                .setItems(labels, (dialog, which) -> confirmRestore(copias[which]))
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private void confirmRestore(File copia) {
        new AlertDialog.Builder(this)
                .setTitle("Restaurar esta cópia?")
                .setMessage("O estoque atual será substituído por:\n" + LocalBackup.describe(copia)
                        + "\n\nUma cópia do estado de agora é gravada antes.")
                .setPositiveButton("Restaurar", (d, w) -> runRestore(copia))
                .setNegativeButton("Cancelar", null)
                .show();
    }

    /** Recado de quando a troca não aconteceu. */
    private static String textoDaFalha(LocalBackup.Resultado resultado) {
        return resultado == LocalBackup.Resultado.ARQUIVO_INVALIDO
                ? "Este arquivo não é uma cópia do Estoque Simples ou está danificado. Seu estoque não foi alterado."
                : "Não foi possível concluir a troca. Seu estoque não foi alterado. "
                        + "Confira o espaço livre do aparelho e tente de novo.";
    }

    private void runRestore(File copia) {
        android.content.Context app = getApplicationContext();
        iniciar("Restaurando a cópia. Não feche o aplicativo.", () -> {
            LocalBackup.Resultado r = LocalBackup.restore(app, copia, MainActivity.DB_LOCK);
            if (r != LocalBackup.Resultado.OK) {
                return new Fim(textoDaFalha(r), false, false);
            }
            Analytics.track(app, "backup.restored");
            return new Fim("Cópia restaurada. Os produtos já estão na lista.", true, false);
        });
    }

    private void handlePortableImport(Uri uri) {
        android.content.Context app = getApplicationContext();
        iniciar("Importando o arquivo…", () -> {
            DataExchange.Report done;
            String formato = "csv";
            try (InputStream in = abrir(app, uri)) {
                byte[] bytes = readCapped(in, MAX_JSON_BYTES);
                String text = CsvCodec.stripBom(new String(bytes, StandardCharsets.UTF_8)).trim();
                // A trava do banco é pega linha a linha dentro da importação.
                // Segurá-la pelo arquivo inteiro deixava a tela principal
                // parada esperando e o Android acusava "não está respondendo".
                DataExchange exchange = new DataExchange(MainActivity.banco(app), MainActivity.DB_LOCK);
                if (text.startsWith("{")) {
                    formato = "json";
                    done = exchange.importJson(new JSONObject(text));
                } else {
                    done = exchange.importCsv(
                            new InputStreamReader(new java.io.ByteArrayInputStream(bytes),
                                    StandardCharsets.UTF_8));
                }
            } catch (Exception e) {
                Log.e(TAG, "Erro ao importar arquivo", e);
                Analytics.track(app, "import.failed", Analytics.props(
                        "format", formato, "reason", "erro_de_leitura"));
                return new Fim(e instanceof ArquivoGrande
                        ? "Este arquivo é grande demais para importar (máximo de 16 MB)."
                        : "Não foi possível ler este arquivo. Confira se é um backup do Estoque Simples "
                                + "ou uma planilha salva em CSV.",
                        // Uma falha no meio pode ter deixado parte dos produtos.
                        false, true);
            }

            int aplicados = done.created + done.updated + done.movementsImported;
            // Importação que não aplica nada é falha, não conclusão: era
            // justamente o caso sem rastro nenhum até a versão 33 — o painel
            // via silêncio e não dava para distinguir "ninguém importa" de
            // "a importação não funciona".
            String motivo = done.failureCode != null
                    ? done.failureCode
                    : (aplicados == 0 ? "nada_aplicado" : null);
            if (motivo == null) {
                Analytics.track(app, "import.completed", Analytics.props(
                        "format", formato, "count", done.created + done.updated,
                        "movements", done.movementsImported, "failed", done.failed));
            } else {
                Analytics.track(app, "import.failed", Analytics.props(
                        "format", formato, "reason", motivo, "failed", done.failed));
            }
            return new Fim((motivo != null ? "Não foi possível importar.\n\n" : "Importação concluída.\n\n")
                    + done.asLog(), false, aplicados > 0);
        });
    }

    private void handleDBImport(Uri uri) {
        android.content.Context app = getApplicationContext();
        iniciar("Trocando o estoque pelo do arquivo. Não feche o aplicativo.", () -> {
            LocalBackup.Resultado r;
            try (InputStream in = abrir(app, uri)) {
                r = LocalBackup.importFrom(app, in, MainActivity.DB_LOCK);
            }
            if (r != LocalBackup.Resultado.OK) {
                Analytics.track(app, "import.failed", Analytics.props("format", "db", "reason",
                        r == LocalBackup.Resultado.ARQUIVO_INVALIDO ? "arquivo_invalido" : "troca_falhou"));
                return new Fim(textoDaFalha(r), false, false);
            }
            Analytics.track(app, "import.completed", Analytics.props("format", "db"));
            return new Fim("Estoque substituído pelo do arquivo.\n\nOs produtos já estão na lista.", true, false);
        });
    }

    private void handleDBExport(Uri uri) {
        android.content.Context app = getApplicationContext();
        exportar(uri, "Salvando a cópia…", out -> {
            synchronized (MainActivity.DB_LOCK) {
                if (!LocalBackup.exportTo(MainActivity.banco(app), out)) {
                    throw new java.io.IOException("cópia não gravada");
                }
            }
            Analytics.track(app, "export.completed", Analytics.props("format", "db"));
            return "Cópia deste aparelho salva no local escolhido.";
        });
    }

    private void runExport(Uri uri, ExchangeKind kind) {
        android.content.Context app = getApplicationContext();
        exportar(uri, "Gerando o arquivo…", out -> {
            DataExchange.Report done;
            synchronized (MainActivity.DB_LOCK) {
                DataExchange exchange = new DataExchange(MainActivity.banco(app));
                if (kind == ExchangeKind.PRODUCTS_CSV) {
                    done = exchange.exportProductsCsv(out);
                } else if (kind == ExchangeKind.MOVEMENTS_CSV) {
                    done = exchange.exportMovementsCsv(out);
                } else {
                    done = exchange.exportJson(out);
                }
            }
            Analytics.track(app, "export.completed", Analytics.props(
                    "format", kind == ExchangeKind.PRODUCTS_CSV ? "csv-produtos"
                            : kind == ExchangeKind.MOVEMENTS_CSV ? "csv-movimentacoes" : "json",
                    "count", done.exported));
            if (kind == ExchangeKind.MOVEMENTS_CSV) {
                return Texto.plural(done.exported, "movimentação gravada", "movimentações gravadas") + " no arquivo escolhido.";
            }
            if (done.productsExported >= 0) {
                int movs = Math.max(0, done.exported - done.productsExported);
                return "Backup salvo " + new SimpleDateFormat("dd/MM 'às' HH:mm", Locale.getDefault()).format(new Date())
                        + ": " + Texto.plural(done.productsExported, "produto", "produtos")
                        + " e " + Texto.plural(movs, "movimentação", "movimentações") + ", no arquivo escolhido.";
            }
            return Texto.plural(done.exported, "produto gravado", "produtos gravados") + " no arquivo escolhido.";
        });
    }

    private void handleCloudExport(Uri uri) {
        android.content.Context app = getApplicationContext();
        iniciar("Baixando a cópia da nuvem…", () -> {
            JSONObject json;
            try {
                // Antes de abrir o arquivo: sem internet, nada chega a ser gravado.
                json = new ExportClient(app).downloadJson();
            } catch (ApiException e) {
                Log.w(TAG, "falha ao baixar cópia da nuvem", e);
                apagarSobra(app, uri, false);
                return new Fim(e.userMessage(), false, false);
            }
            return gravar(app, uri, out -> {
                out.write(json.toString(2).getBytes(StandardCharsets.UTF_8));
                int produtos = json.optJSONArray("products") == null
                        ? 0 : json.optJSONArray("products").length();
                Analytics.track(app, "export.completed", Analytics.props("format", "cloud-json", "count", produtos));
                return "Cópia da nuvem salva: " + Texto.plural(produtos, "produto", "produtos")
                        + " no arquivo. Isso não alterou o estoque deste aparelho.";
            });
        });
    }

    /** Escreve o arquivo e devolve a frase de confirmação. */
    private interface Escrita {
        String gravar(OutputStream destino) throws Exception;
    }

    private void exportar(Uri uri, String mensagem, Escrita escrita) {
        android.content.Context app = getApplicationContext();
        iniciar(mensagem, () -> gravar(app, uri, escrita));
    }

    private static Fim gravar(android.content.Context app, Uri uri, Escrita escrita) {
        boolean abriu = false;
        try (OutputStream out = app.getContentResolver().openOutputStream(uri)) {
            if (out == null) {
                throw new java.io.IOException("destino indisponível");
            }
            abriu = true;
            String texto = escrita.gravar(out);
            out.flush();
            return new Fim(texto, false, false);
        } catch (Exception e) {
            Log.e(TAG, "Erro ao gravar o arquivo", e);
            apagarSobra(app, uri, abriu);
            return new Fim("Não foi possível salvar o arquivo. Confira o espaço livre e tente de novo.",
                    false, false);
        }
    }

    /**
     * O seletor cria o arquivo antes de a exportação começar. Se ela falha,
     * sobra um arquivo vazio ou cortado com cara de backup bom.
     *
     * @param escrito o destino chegou a ser aberto para gravação; se não, só é
     *                apagado quando está vazio (a pessoa pode ter escolhido um
     *                arquivo que já existia)
     */
    private static void apagarSobra(android.content.Context app, Uri uri, boolean escrito) {
        try {
            if (!escrito) {
                try (android.os.ParcelFileDescriptor f =
                             app.getContentResolver().openFileDescriptor(uri, "r")) {
                    if (f == null || f.getStatSize() != 0L) {
                        return;
                    }
                }
            }
            android.provider.DocumentsContract.deleteDocument(app.getContentResolver(), uri);
        } catch (Exception e) {
            Log.w(TAG, "arquivo incompleto não pôde ser apagado", e);
        }
    }

    private static InputStream abrir(android.content.Context app, Uri uri) throws java.io.IOException {
        InputStream in = app.getContentResolver().openInputStream(uri);
        if (in == null) {
            throw new java.io.IOException("arquivo indisponível");
        }
        return in;
    }

    private void launchCreateDocument(String mime, String title, ActivityResultLauncher<Intent> launcher) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, title);
        try {
            launcher.launch(intent);
        } catch (Exception e) {
            Toast.makeText(this, "Não foi possível escolher onde salvar o arquivo.", Toast.LENGTH_LONG).show();
            Log.e(TAG, "Erro ao iniciar exportação", e);
        }
    }

    private void showPendingSyncDialog(int pendentes) {
        new AlertDialog.Builder(this)
                .setTitle("Sincronize antes de substituir")
                .setMessage(pendentes + (pendentes == 1
                        ? " alteração ainda não foi enviada para a nuvem."
                        : " alterações ainda não foram enviadas para a nuvem.")
                        + " Substituir o banco agora faria você perdê-la"
                        + (pendentes == 1 ? "" : "s") + " definitivamente.\n\n"
                        + "Sincronize primeiro pela tela de conta e tente de novo.")
                .setPositiveButton("Entendi", null)
                .show();
    }

    /** Segue só se nada espera para subir; senão explica por que não dá. */
    private void semPendencias(Runnable seguir) {
        android.content.Context app = getApplicationContext();
        new Carga(this).pedir(() -> {
            SQLiteDatabase db = MainActivity.banco(app);
            synchronized (MainActivity.DB_LOCK) {
                return new OutboxRepository(db).pendingCount();
            }
        }, pendentes -> {
            if (pendentes > 0) {
                showPendingSyncDialog(pendentes);
            } else {
                seguir.run();
            }
        }, this::falhaAoComecar);
    }

    private void falhaAoComecar() {
        Feedback.show(this, "Não foi possível abrir agora. Tente de novo.");
    }

    /** Roda sempre depois da troca, mesmo que a tela de importação não exista mais. */
    private static void reopenAfterSwap(android.content.Context app) {
        try {
            MainActivity.banco(app);
        } catch (RuntimeException e) {
            Log.e(TAG, "banco trocado não abriu", e);
            return;
        }
        if (MainActivity.instance != null) {
            MainActivity.instance.openOrCreateDB();
            MainActivity.instance.refreshAfterImport();
        }
        // Com a conta conectada, o banco trocado é conferido com a nuvem na
        // próxima rodada (que já pedimos): baixa o que está lá e envia o que só
        // existe na cópia. Sem isso a cópia e a nuvem ficavam divergentes.
        SessionManager session = SessionManager.get(app);
        if (session.isSignedIn() && session.workspaceId() != null) {
            try {
                br.com.gameloop.estoquesimples.sync.SyncEngine.markForReconcile(
                        br.com.gameloop.estoquesimples.data.LocalDb.open(app));
                syncAfterImport(app);
            } catch (Exception e) {
                Log.w(TAG, "não foi possível marcar a reconciliação com a nuvem", e);
            }
        }
    }

    /** Leva o que acabou de entrar para a nuvem agora, em vez de esperar a rodada periódica. */
    private static void syncAfterImport(android.content.Context app) {
        SessionManager session = SessionManager.get(app);
        if (session.isSignedIn() && session.workspaceId() != null) {
            br.com.gameloop.estoquesimples.sync.SyncStatus.markRequestedByUser();
            br.com.gameloop.estoquesimples.sync.SyncBootstrap.start(app);
        }
    }

    /**
     * Resultado das operações avançadas (.db, cópia automática). Antes ia
     * para a descrição do card, que agora é o subtítulo do "Avançado"
     * recolhido — a mensagem ficaria escondida. Vai para a área de status
     * da tela e para uma confirmação no rodapé.
     */
    private void setImportExportDescText(String text) {
        if (status != null) {
            status.setText(text);
        }
        if (text != null) {
            Feedback.show(this, text.split("\n")[0]);
        }
    }

    /** Passou do limite de leitura; vira uma mensagem própria. */
    private static final class ArquivoGrande extends java.io.IOException {
    }

    private static byte[] readCapped(InputStream in, int maxBytes) throws java.io.IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int read;
        int total = 0;
        while ((read = in.read(chunk)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new ArquivoGrande();
            }
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }

    private static String stamp() {
        // Mesmo formato dos PDFs: ordena certo na pasta.
        return new SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.getDefault()).format(new Date());
    }

    private enum ExchangeKind {
        PRODUCTS_CSV,
        MOVEMENTS_CSV,
        JSON
    }
}
