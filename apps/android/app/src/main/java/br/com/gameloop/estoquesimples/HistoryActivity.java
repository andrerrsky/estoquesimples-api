package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.analytics.Analytics;

import br.com.gameloop.estoquesimples.data.MovementRepository;

import android.database.Cursor;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.widget.ArrayAdapter;
import android.widget.AdapterView;
import android.widget.ListView;
import android.widget.Spinner;
import android.widget.TextView;

import androidx.appcompat.widget.SearchView;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class HistoryActivity extends BaseActivity {

    // Por efeito no saldo, não pelo nome do tipo: quem quer "tudo que saiu do
    // estoque" precisa ver também o estorno de uma entrada.
    private static final String[] FILTROS_TIPO = {"Todas", "Aumentaram o estoque", "Diminuíram o estoque", "Ajustes e estornos"};

    private ListView historyList;
    private SearchView searchView;
    private Spinner typeFilter;
    private TextView emptyView;

    /** Tudo o que veio do banco, antes de aplicar busca/filtro de tipo. */
    private List<HistoryAdapter.HistoryItem> allItems = new ArrayList<>();
    /** O que passou pela busca e pelo filtro; é a lista que o adapter mostra. */
    private final List<HistoryAdapter.HistoryItem> visiveis = new ArrayList<>();
    private HistoryAdapter adapter;
    private Carga carga;
    /** Quantas vêm na primeira leitura: enchem a tela enquanto o resto chega. */
    private static final int PRIMEIRAS = 200;
    /** O histórico inteiro já está na memória. */
    private boolean completo;
    private android.os.Parcelable rolagemGuardada;
    private long sincronizacaoVista;
    private final br.com.gameloop.estoquesimples.sync.SyncStatus.Listener aoSincronizar = estado -> {
        if (Tela.viva(this) && !estado.running && estado.finishedAt > sincronizacaoVista) {
            sincronizacaoVista = estado.finishedAt;
            if (estado.recebidas > 0) {
                carregarTudo();
            }
        }
    };

    private static final Operacao<Estorno> ESTORNO = new Operacao<>();

    private static final class Estorno {
        int feitos;
        boolean lote;
        String tipo;
        /** Por que o estorno único não foi aceito; nulo se deu certo. */
        String recusa;
    }
    private String searchQuery = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_history);

        getSupportActionBar().setTitle(R.string.history_title);
        SectionNav.attach(this, R.id.navigation_history);

        historyList = (ListView) findViewById(R.id.historyList);
        emptyView = (TextView) findViewById(R.id.emptyHistory);
        historyList.setEmptyView(emptyView);
        adapter = new HistoryAdapter(this, visiveis);
        historyList.setAdapter(adapter);
        historyList.setOnItemClickListener((parent, view, position, id) -> {
            Object obj = parent.getItemAtPosition(position);
            if (obj instanceof HistoryAdapter.HistoryItem) {
                showHistoryDetail((HistoryAdapter.HistoryItem) obj);
            }
        });
        carga = new Carga(this, findViewById(R.id.historyArea));

        searchView = findViewById(R.id.historySearchView);
        searchView.setQueryHint("Buscar por produto ou " + Palavras.de(this).um + "...");
        searchView.setOnQueryTextListener(new SearchView.OnQueryTextListener() {
            @Override
            public boolean onQueryTextSubmit(String query) {
                return true;
            }

            @Override
            public boolean onQueryTextChange(String newText) {
                String novo = newText == null ? "" : newText.trim();
                if (!novo.equals(searchQuery)) {
                    searchQuery = novo;
                    filtrarDoTopo();
                }
                return true;
            }
        });

        typeFilter = findViewById(R.id.historyTypeFilter);
        // A caixa fechada mostra "Tipo: Todas": uma caixa só com "Todas" não
        // parecia um filtro.
        ArrayAdapter<String> typeAdapter = new ArrayAdapter<String>(
                this, android.R.layout.simple_spinner_item, FILTROS_TIPO) {
            @Override
            public android.view.View getView(int position, android.view.View convertView, android.view.ViewGroup parent) {
                android.view.View v = super.getView(position, convertView, parent);
                ((TextView) v).setText("Tipo: " + getItem(position));
                return v;
            }
        };
        typeAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        typeFilter.setAdapter(typeAdapter);
        typeFilter.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, android.view.View view, int position, long id) {
                if (position != tipoAplicado) {
                    tipoAplicado = position;
                    filtrarDoTopo();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        if (savedInstanceState != null) {
            rolagemGuardada = androidx.core.os.BundleCompat.getParcelable(
                    savedInstanceState, "rolagem", android.os.Parcelable.class);
        }
        ESTORNO.acompanhar(this, this::estornou);
    }

    private int tipoAplicado;

    private void filtrarDoTopo() {
        if (carga.pronta()) {
            applyFilters();
            historyList.setSelection(0);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        sincronizacaoVista = br.com.gameloop.estoquesimples.sync.SyncStatus.current().finishedAt;
        br.com.gameloop.estoquesimples.sync.SyncStatus.addListener(aoSincronizar);
        if (completo || rolagemGuardada != null) {
            carregarTudo();
            return;
        }
        final android.content.Context app = getApplicationContext();
        carga.pedir(() -> ler(app, PRIMEIRAS), itens -> {
            completo = itens.size() < PRIMEIRAS;
            mostrar(itens);
            if (!completo) {
                carregarTudo();
            }
        });
    }

    @Override
    protected void onPause() {
        br.com.gameloop.estoquesimples.sync.SyncStatus.removeListener(aoSincronizar);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        ESTORNO.largar(this);
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(@androidx.annotation.NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putParcelable("rolagem", rolagemGuardada != null
                ? rolagemGuardada : historyList.onSaveInstanceState());
    }

    private void carregarTudo() {
        final android.content.Context app = getApplicationContext();
        carga.pedir(() -> ler(app, 0), itens -> {
            completo = true;
            mostrar(itens);
        });
    }

    private void mostrar(List<HistoryAdapter.HistoryItem> itens) {
        allItems = itens;
        applyFilters();
        if (rolagemGuardada != null && completo) {
            historyList.onRestoreInstanceState(rolagemGuardada);
            rolagemGuardada = null;
        }
    }

    private static boolean casaFiltro(String filtro, HistoryAdapter.HistoryItem item) {
        double efeito = MovementRepository.signedQuantity(item.getType(), item.getQuantity());
        if (FILTROS_TIPO[1].equals(filtro)) return efeito > 0;
        if (FILTROS_TIPO[2].equals(filtro)) return efeito < 0;
        if (FILTROS_TIPO[3].equals(filtro)) return "Ajustes e correções".equals(categoria(item.getType()));
        return true;
    }

    /** Categoria de exibição do tipo, para casar com as opções do filtro. */
    private static String categoria(String changeType) {
        if (changeType == null) {
            return "Entradas";
        }
        String tipo = changeType.toLowerCase(Locale.ROOT);
        if (MovementRepository.SAIDA.equalsIgnoreCase(tipo) || "venda".equalsIgnoreCase(tipo)) {
            return "Saídas";
        }
        if (MovementRepository.AJUSTE.equalsIgnoreCase(tipo)
                || MovementRepository.EDICAO.equalsIgnoreCase(tipo)
                || MovementRepository.CANCELAMENTO.equalsIgnoreCase(tipo)) {
            return "Ajustes e correções";
        }
        return "Entradas";
    }

    private void applyFilters() {
        String filtroTipo = (String) typeFilter.getSelectedItem();
        boolean semFiltroTipo = filtroTipo == null || FILTROS_TIPO[0].equals(filtroTipo);
        String buscaLower = MainActivity.fold(searchQuery);

        visiveis.clear();
        for (HistoryAdapter.HistoryItem item : allItems) {
            boolean casaTipo = semFiltroTipo || casaFiltro(filtroTipo, item);
            // Mesma regra da Início: sem acento, sem caixa ("moida" acha "Moída").
            // A busca também acha pelo cliente: "maria" lista o que a Maria levou.
            boolean casaBusca = buscaLower.isEmpty() || item.casaBusca(buscaLower);
            if (casaTipo && casaBusca) {
                visiveis.add(item);
            }
        }

        String vazio;
        if (allItems.isEmpty()) {
            vazio = "Nenhuma movimentação registrada ainda. Entradas, saídas e ajustes aparecem aqui.";
        } else if (!completo) {
            vazio = "Procurando nas movimentações mais antigas…";
        } else if (!buscaLower.isEmpty()) {
            vazio = "Nenhuma movimentação de \u201c" + searchQuery.trim() + "\u201d"
                    + (semFiltroTipo ? "." : " em \u201c" + filtroTipo + "\u201d.");
        } else {
            vazio = "Nenhuma movimentação em \u201c" + filtroTipo + "\u201d.";
        }
        emptyView.setText(vazio);

        adapter.notifyDataSetChanged();
    }

    /** @param limite quantas ler, das mais novas; 0 lê todas */
    private static List<HistoryAdapter.HistoryItem> ler(android.content.Context app, int limite) {
        android.database.sqlite.SQLiteDatabase db = MainActivity.banco(app);
        List<HistoryAdapter.HistoryItem> items = new ArrayList<>();
        // Os produtos de uma vez: a unidade e a exclusão vinham de duas
        // subconsultas por linha, 24 mil para 12 mil movimentações.
        java.util.Map<String, String[]> produtos = new java.util.HashMap<>();
        java.util.Map<String, Double> saldo = new java.util.HashMap<>();
        try (Cursor c = db.rawQuery("SELECT uuid, unit, deleted_at, amount FROM Estoque WHERE uuid IS NOT NULL", null)) {
            while (c.moveToNext()) {
                produtos.put(c.getString(0), new String[]{c.getString(1), c.getString(2)});
                saldo.put(c.getString(0), CurrencyHelper.parseCurrency(c.getString(3), 0));
            }
        }
        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                    "SELECT h.uuid, h.product_name, h.change_type, h.quantity, h.timestamp, h.note, "
                            + "h.reverses_uuid, h.product_uuid, h.updated_at, h.customer_name, "
                            + br.com.gameloop.estoquesimples.data.MovementColumns.EXTRAS + " "
                            + "FROM EstoqueHistorico h WHERE h.deleted_at IS NULL "
                            + "ORDER BY h.timestamp DESC, h.id DESC" + (limite > 0 ? " LIMIT " + limite : ""),
                    null
            );

            if (cursor != null && cursor.moveToFirst()) {
                do {
                    String uuid = cursor.getString(0);
                    String product = cursor.getString(1);
                    String type = cursor.getString(2);
                    double qty = cursor.getDouble(3);
                    long ts = cursor.getLong(4);
                    String note = cursor.getString(5);
                    String reversesUuid = cursor.getString(6);
                    String[] produto = produtos.get(cursor.getString(7));

                    HistoryAdapter.HistoryItem item = new HistoryAdapter.HistoryItem(
                            uuid, product, type, qty, ts, note, reversesUuid);
                    item.setUnit(produto == null ? null : produto[0]);
                    item.setProductUuid(cursor.getString(7));
                    item.setRecordedAt(cursor.isNull(8) ? 0L : cursor.getLong(8));
                    item.setProductDeleted(produto != null && produto[1] != null);
                    item.setCustomerName(cursor.isNull(9) ? null : cursor.getString(9));
                    item.setExtras(br.com.gameloop.estoquesimples.data.MovementColumns.read(cursor, 10));
                    item.prepararBusca();
                    items.add(item);
                } while (cursor.moveToNext());
            }
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {}
            }
        }

        marcarEstornadas(items);
        calcularSaldos(items, saldo);
        return items;
    }

    /**
     * "Ficou com quanto?" depois de cada movimentação. O histórico não guarda
     * saldo; ele é refeito de trás para frente a partir do saldo atual de cada
     * produto, desfazendo o efeito de cada movimentação mais nova.
     */
    private static void calcularSaldos(List<HistoryAdapter.HistoryItem> items,
                                       java.util.Map<String, Double> saldo) {
        // items vêm do mais novo para o mais antigo
        for (HistoryAdapter.HistoryItem item : items) {
            String pid = item.getProductUuid();
            if (pid == null || !saldo.containsKey(pid)) {
                continue;
            }
            double depois = saldo.get(pid);
            item.setBalanceAfter(depois);
            saldo.put(pid, depois - MovementRepository.signedQuantity(item.getType(), item.getQuantity()));
        }
    }

    /**
     * Exibe um diálogo com o detalhamento completo da movimentação,
     * incluindo as observações/informações adicionais registradas na saída.
     */
    private void showHistoryDetail(HistoryAdapter.HistoryItem item) {
        String dateStr = new java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", java.util.Locale.getDefault())
                .format(new java.util.Date(item.getTimestamp()));

        // Rótulos em negrito e uma linha por informação: o bloco de texto
        // corrido era a parte menos legível do Histórico.
        StringBuilder sb = new StringBuilder();
        sb.append("<b>Produto</b><br>").append(esc(item.getProductName())).append("<br><br>");
        sb.append("<b>Tipo</b><br>").append(esc(MovementDisplay.sentenceLabel(item.getType()))).append("<br><br>");
        String unidade = item.getUnit().isEmpty() ? "" : " " + item.getUnit();
        double efeito = MovementRepository.signedQuantity(item.getType(), item.getQuantity());
        sb.append("<b>Quantidade</b><br>")
                .append(CurrencyHelper.formatQuantity(Math.abs(item.getQuantity())))
                .append(esc(unidade))
                .append(efeito < 0 ? " (saiu do estoque)" : efeito > 0 ? " (entrou no estoque)" : "")
                .append("<br><br>");
        sb.append("<b>Data</b><br>").append(dateStr);
        if (item.hasBalanceAfter()) {
            sb.append("<br><br><b>Estoque depois</b><br>")
                    .append(CurrencyHelper.formatQuantity(item.getBalanceAfter())).append(esc(unidade));
        }

        if (item.getLoanLine() != null) {
            sb.append("<br><br><b>Empréstimo</b><br>").append(esc(item.getLoanLine()));
        }
        if (item.getTakerLine() != null) {
            sb.append("<br><br><b>Quem retirou</b><br>").append(esc(item.getTakerLine()));
        }
        if (item.getVehicleLine() != null) {
            sb.append("<br><br><b>Caminhão</b><br>").append(esc(item.getVehicleLine()));
        }

        String note = item.getNote();
        if (note != null && !note.isEmpty() && !"null".equalsIgnoreCase(note)) {
            sb.append("<br><br><b>Observação</b><br>").append(esc(note));
        }

        if (item.getReversesUuid() != null) {
            HistoryAdapter.HistoryItem original = findByUuid(item.getReversesUuid());
            sb.append("<br><br><b>Estorna</b><br>").append(esc(descreverVinculo(original)));
        }
        HistoryAdapter.HistoryItem estorno = findReversalOf(item.getUuid());
        if (estorno != null) {
            sb.append("<br><br><b>Estornada por</b><br>").append(esc(descreverVinculo(estorno)));
        }

        androidx.appcompat.app.AlertDialog.Builder builder =
                new androidx.appcompat.app.AlertDialog.Builder(this)
                        .setTitle("Detalhes da movimentação")
                        .setMessage(androidx.core.text.HtmlCompat.fromHtml(sb.toString(),
                                androidx.core.text.HtmlCompat.FROM_HTML_MODE_LEGACY))
                        .setPositiveButton("OK", null);

        if (canCancel(item)) {
            builder.setNegativeButton("Estornar",
                    (dialog, which) -> confirmCancellation(item));
        }
        final List<HistoryAdapter.HistoryItem> lote = loteDoMesmoAjuste(item);
        if (item.isSigned()) {
            builder.setNeutralButton("Ver assinatura", (dialog, which) -> AssinaturaDialog.abrir(this,
                    item.getUuid(), item.getExtras().person(), item.getProductName() + " · "
                            + CurrencyHelper.formatQuantity(Math.abs(item.getQuantity())) + unidade
                            + " · " + dateStr));
        } else if (lote.size() > 1) {
            builder.setNeutralButton("Estornar todos (" + lote.size() + ")",
                    (dialog, which) -> confirmBatchCancellation(lote));
        }

        androidx.appcompat.app.AlertDialog dialog = builder.show();
        android.widget.Button estornar = dialog.getButton(androidx.appcompat.app.AlertDialog.BUTTON_NEGATIVE);
        if (estornar != null) {
            // Ação que mexe no saldo: destacada em vermelho e com verbo próprio,
            // para não ser lida como "fechar" ao lado do OK.
            estornar.setTextColor(androidx.core.content.ContextCompat.getColor(this, R.color.color_error));
        }
    }

    /**
     * Marca, na própria lista recém-carregada, quem foi estornado por outra
     * movimentação — para a lista mostrar isso de relance, sem precisar abrir
     * o detalhe de cada item para descobrir que ele não vale mais para o
     * saldo atual.
     */
    private static void marcarEstornadas(List<HistoryAdapter.HistoryItem> items) {
        java.util.Set<String> estornadas = new java.util.HashSet<>();
        for (HistoryAdapter.HistoryItem item : items) {
            if (item.getReversesUuid() != null) {
                estornadas.add(item.getReversesUuid());
            }
        }
        if (estornadas.isEmpty()) {
            return;
        }
        for (HistoryAdapter.HistoryItem item : items) {
            if (estornadas.contains(item.getUuid())) {
                item.markReversed();
            }
        }
    }

    /** Busca em {@link #allItems}, não filtrado — o vínculo existe mesmo que a outra ponta esteja fora do filtro atual. */
    private HistoryAdapter.HistoryItem findByUuid(String uuid) {
        if (uuid == null) {
            return null;
        }
        for (HistoryAdapter.HistoryItem candidato : allItems) {
            if (uuid.equals(candidato.getUuid())) {
                return candidato;
            }
        }
        return null;
    }

    /** O item, se houver, cujo {@code reverses_uuid} aponta para {@code uuid}. */
    private HistoryAdapter.HistoryItem findReversalOf(String uuid) {
        if (uuid == null) {
            return null;
        }
        for (HistoryAdapter.HistoryItem candidato : allItems) {
            if (uuid.equals(candidato.getReversesUuid())) {
                return candidato;
            }
        }
        return null;
    }

    private static String esc(String text) {
        return android.text.TextUtils.htmlEncode(text == null ? "" : text);
    }

    private String descreverVinculo(HistoryAdapter.HistoryItem item) {
        if (item == null) {
            // Pode não ter chegado ainda por sincronização, ou pertencer a um
            // produto excluído há muito tempo — o vínculo continua verdadeiro
            // mesmo sem os detalhes para mostrar aqui.
            return "movimentação não encontrada neste aparelho";
        }
        String dateStr = new java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", java.util.Locale.getDefault())
                .format(new java.util.Date(item.getTimestamp()));
        String unidade = item.getUnit().isEmpty() ? "" : " " + item.getUnit();
        return MovementDisplay.sentenceLabel(item.getType()) + " de "
                + CurrencyHelper.formatQuantity(Math.abs(item.getQuantity())) + unidade + " em " + dateStr;
    }

    /**
     * O cancelamento em si não pode ser cancelado: seria uma cadeia de eventos
     * que se anulam sem que o usuário consiga acompanhar o efeito. Movimentações
     * legadas sem uuid também ficam de fora, porque não há como endereçá-las.
     * Uma movimentação já estornada também não oferece o botão de novo — sem
     * isso, o toque só resultava num aviso de "já foi cancelada".
     */
    /**
     * Movimentações do mesmo ajuste em massa (mesma nota "Ajuste em massa
     * dd/MM HH:mm (+N)") ainda não estornadas. Reverter um a um era o jeito
     * mais caro de corrigir o erro mais caro.
     */
    private List<HistoryAdapter.HistoryItem> loteDoMesmoAjuste(HistoryAdapter.HistoryItem item) {
        List<HistoryAdapter.HistoryItem> lote = new ArrayList<>();
        String nota = item.getNote();
        if (nota == null || !nota.startsWith("Ajuste em massa ")) {
            return lote;
        }
        for (HistoryAdapter.HistoryItem outro : allItems) {
            if (nota.equals(outro.getNote()) && canCancel(outro)) {
                lote.add(outro);
            }
        }
        return lote;
    }

    private void confirmBatchCancellation(List<HistoryAdapter.HistoryItem> lote) {
        new androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("Estornar o ajuste em massa?")
                .setMessage(lote.size() + " movimentações deste ajuste serão estornadas de uma vez. "
                        + "Os registros originais ficam no histórico.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Estornar todos", (d, w) -> {
                    final android.content.Context app = getApplicationContext();
                    final List<String> uuids = new ArrayList<>();
                    for (HistoryAdapter.HistoryItem it : lote) uuids.add(it.getUuid());
                    ESTORNO.iniciar("Estornando " + Texto.plural(uuids.size(), "movimentação", "movimentações") + "…", () -> {
                        android.database.sqlite.SQLiteDatabase db = MainActivity.banco(app);
                        MovementRepository repo = new MovementRepository(db);
                        Estorno fim = new Estorno();
                        fim.lote = true;
                        synchronized (MainActivity.DB_LOCK) {
                            fim.feitos = br.com.gameloop.estoquesimples.data.Lote.aplicar(db, uuids, uuid ->
                                    repo.cancel(uuid, "Estorno do ajuste em massa").success ? uuid : null).size();
                        }
                        return fim;
                    }, HistoryActivity::avisarInicio);
                })
                .show();
    }

    private boolean canCancel(HistoryAdapter.HistoryItem item) {
        return item.getUuid() != null
                && !item.isReversed()
                && !MovementRepository.CANCELAMENTO.equalsIgnoreCase(item.getType());
    }

    private void confirmCancellation(HistoryAdapter.HistoryItem item) {
        // "Estoque atual X → ficará Y": quem já corrigiu o saldo na mão depois
        // desta movimentação acabava com estoque dobrado sem perceber.
        String efeito = "";
        String alerta = "";
        String pid = item.getProductUuid();
        if (pid != null) {
            double atual = new br.com.gameloop.estoquesimples.data.ProductRepository(MainActivity.banco(this)).currentAmount(pid);
            double depois = atual - MovementRepository.signedQuantity(item.getType(), item.getQuantity());
            String un = item.getUnit().isEmpty() ? "" : " " + item.getUnit();
            efeito = "\n\nEstoque atual: " + CurrencyHelper.formatQuantity(atual) + un
                    + " → ficará: " + CurrencyHelper.formatQuantity(Math.max(0, depois)) + un;
            for (HistoryAdapter.HistoryItem outro : allItems) {
                if (pid.equals(outro.getProductUuid()) && outro.getTimestamp() > item.getTimestamp()
                        && (MovementRepository.AJUSTE.equalsIgnoreCase(outro.getType())
                        || MovementRepository.EDICAO.equalsIgnoreCase(outro.getType()))) {
                    alerta = "\n\nAtenção: houve um ajuste manual neste produto depois desta movimentação. "
                            + "Se ele já corrigiu o saldo, estornar vai contar duas vezes.";
                    break;
                }
            }
        }
        new androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("Estornar movimentação?")
                .setMessage(descreverVinculo(item) + "\n" + item.getProductName() + efeito + alerta + "\n\n"
                        + "O registro original permanece no histórico e uma movimentação "
                        + "de correção será criada para desfazer o efeito no estoque.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Estornar", (dialog, which) -> applyCancellation(item))
                .show();
    }

    private void applyCancellation(HistoryAdapter.HistoryItem item) {
        final android.content.Context app = getApplicationContext();
        final String uuid = item.getUuid();
        final String tipo = item.getType();
        ESTORNO.iniciar("Estornando…", () -> {
            Estorno fim = new Estorno();
            fim.tipo = tipo;
            MovementRepository.Result result;
            synchronized (MainActivity.DB_LOCK) {
                result = new MovementRepository(MainActivity.banco(app))
                        .cancel(uuid, "Estorno de " + MovementDisplay.sentenceLabel(tipo).toLowerCase());
            }
            fim.feitos = result.success ? 1 : 0;
            fim.recusa = result.success ? null
                    : result.message == null ? "Não foi possível estornar. Tente de novo." : result.message;
            return fim;
        }, HistoryActivity::avisarInicio);
    }

    /** Mesmo que esta tela já tenha fechado, a Início mostra o saldo novo. */
    private static void avisarInicio(Estorno fim) {
        if (fim != null && fim.feitos > 0 && MainActivity.instance != null) {
            MainActivity.instance.markListDirty(true);
        }
    }

    private void estornou(Estorno fim) {
        if (fim == null) {
            Feedback.show(this, "Não foi possível estornar. Tente de novo.");
            return;
        }
        if (fim.recusa != null) {
            Feedback.show(this, fim.recusa);
            return;
        }
        Analytics.track(this, "movement.cancelled", fim.lote
                ? Analytics.props("batch", true, "count", fim.feitos)
                : Analytics.props("type", fim.tipo, "batch", false));
        Feedback.show(this, fim.lote
                ? "Ajuste em massa estornado em " + Texto.plural(fim.feitos, "produto", "produtos") + "."
                : "Movimentação estornada.");
        // A lista fica onde está: quem estornou um item antigo quer vê-lo mudar.
        carregarTudo();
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
}
