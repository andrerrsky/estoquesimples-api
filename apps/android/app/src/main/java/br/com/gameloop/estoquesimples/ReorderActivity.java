package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.ReorderPlanner;
import br.com.gameloop.estoquesimples.sync.SessionManager;

/**
 * Lista de reposição (versão 31).
 *
 * Junta o que está acabando por fornecedor, sugere quanto pedir e monta a
 * mensagem para mandar pelo WhatsApp (ou qualquer app de mensagem). A pessoa
 * ajusta a quantidade ou desmarca o que não quer antes de enviar.
 *
 * Grátis: é uso de todo dia e faz o estoque mínimo e o fornecedor, que já
 * eram cadastrados, servirem para alguma coisa.
 */
public class ReorderActivity extends BaseActivity {

    /**
     * Teto de itens na tela. A lista é montada com views simples, e um estoque
     * com milhares de produtos zerados (planilha importada sem quantidade)
     * travaria a tela; ninguém faz um pedido de 6.000 itens pelo WhatsApp.
     */
    static final int MAX_ITEMS = 300;
    private int hiddenItems;

    public static void open(Context context, String origin) {
        Intent intent = new Intent(context, ReorderActivity.class);
        intent.putExtra("origem", origin);
        context.startActivity(intent);
    }

    /** A lista pronta para a tela, lida fora da thread dela. */
    private static final class Lista {
        Map<String, List<ReorderPlanner.Item>> grupos;
        int mostrados;
        int deFora;
        String empresa;
    }

    private static final String ESTADO_NOMES = "itens";
    private static final String ESTADO_QUANTIDADES = "quantidades";
    private static final String ESTADO_MARCADOS = "marcados";

    private LinearLayout container;
    private Carga carga;
    private EmPartes emPartes;
    private Map<String, List<ReorderPlanner.Item>> groups;
    private String empresa;
    /** Quantidades e marcações de antes de girar, até a lista ser lida. */
    private Bundle antes;
    private boolean jaVista;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_reorder);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Lista de reposição");
        }
        container = findViewById(R.id.reorderContainer);
        emPartes = new EmPartes(this, (android.widget.ScrollView) container.getParent());
        if (savedInstanceState != null) {
            emPartes.rolarPara(savedInstanceState.getInt("rolagem"));
        }
        antes = savedInstanceState;
        jaVista = savedInstanceState != null;
        carga = new Carga(this, container);
        final Context app = getApplicationContext();
        carga.pedir(() -> ler(app), this::mostrar);
    }

    private void mostrar(Lista lista) {
        groups = lista.grupos;
        hiddenItems = lista.deFora;
        empresa = lista.empresa;
        recuperar();
        if (!jaVista) {
            jaVista = true;
            String origem = getIntent() != null ? getIntent().getStringExtra("origem") : null;
            Analytics.track(this, "reorder.viewed", Analytics.props(
                    "origin", origem == null ? "menu" : origem,
                    "items", lista.mostrados,
                    "suppliers", groups.size()));
        }
        render();
    }

    private static String chave(ReorderPlanner.Item item) {
        return item.uuid;
    }

    @Override
    protected void onSaveInstanceState(@androidx.annotation.NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putInt("rolagem", emPartes.altura());
        if (groups == null) {
            if (antes != null) {
                outState.putStringArrayList(ESTADO_NOMES, antes.getStringArrayList(ESTADO_NOMES));
                outState.putDoubleArray(ESTADO_QUANTIDADES, antes.getDoubleArray(ESTADO_QUANTIDADES));
                outState.putBooleanArray(ESTADO_MARCADOS, antes.getBooleanArray(ESTADO_MARCADOS));
            }
            return;
        }
        List<ReorderPlanner.Item> todos = new ArrayList<>();
        for (List<ReorderPlanner.Item> lista : groups.values()) todos.addAll(lista);
        ArrayList<String> nomes = new ArrayList<>();
        double[] quantidades = new double[todos.size()];
        boolean[] marcados = new boolean[todos.size()];
        for (int i = 0; i < quantidades.length; i++) {
            nomes.add(chave(todos.get(i)));
            quantidades[i] = todos.get(i).quantity;
            marcados[i] = todos.get(i).selected;
        }
        outState.putStringArrayList(ESTADO_NOMES, nomes);
        outState.putDoubleArray(ESTADO_QUANTIDADES, quantidades);
        outState.putBooleanArray(ESTADO_MARCADOS, marcados);
    }

    private void recuperar() {
        Bundle estado = antes;
        antes = null;
        List<String> nomes = estado == null ? null : estado.getStringArrayList(ESTADO_NOMES);
        double[] quantidades = estado == null ? null : estado.getDoubleArray(ESTADO_QUANTIDADES);
        boolean[] marcados = estado == null ? null : estado.getBooleanArray(ESTADO_MARCADOS);
        if (nomes == null || quantidades == null || marcados == null) {
            return;
        }
        Map<String, Integer> onde = new java.util.HashMap<>();
        for (int i = 0; i < nomes.size(); i++) onde.put(nomes.get(i), i);
        for (List<ReorderPlanner.Item> lista : groups.values()) {
            for (ReorderPlanner.Item item : lista) {
                Integer i = onde.get(chave(item));
                if (i != null && i < quantidades.length && i < marcados.length) {
                    item.quantity = quantidades[i];
                    item.selected = marcados[i];
                }
            }
        }
    }

    @Override
    public boolean onSupportNavigateUp() {
        finish();
        return true;
    }

    private static Lista ler(Context app) {
        List<ReorderPlanner.Item> items = new ArrayList<>();
        try (Cursor c = MainActivity.banco(app).rawQuery(
                "SELECT name, unit, amount, min_stock, supplier, uuid FROM " + LocalDb.TABLE_PRODUCTS
                        + " WHERE " + LocalDb.ACTIVE_PRODUCTS,
                null)) {
            while (c.moveToNext()) {
                double amount = CurrencyHelper.parseCurrency(c.getString(2), 0);
                double min = CurrencyHelper.parseCurrency(c.getString(3), 0);
                if (ReorderPlanner.needsReorder(amount, min)) {
                    ReorderPlanner.Item item =
                            new ReorderPlanner.Item(c.getString(0), c.getString(1), amount, min, c.getString(4));
                    item.uuid = c.getString(5);
                    items.add(item);
                }
            }
        }
        List<ReorderPlanner.Item> urgentes = ReorderPlanner.mostUrgent(items, MAX_ITEMS);
        Lista lista = new Lista();
        lista.mostrados = urgentes.size();
        lista.deFora = Math.max(0, items.size() - urgentes.size());
        lista.grupos = ReorderPlanner.bySupplier(urgentes);
        // Aqui, e não no botão de enviar: abrir a sessão pode demorar.
        lista.empresa = SessionManager.get(app).workspaceName();
        return lista;
    }

    private void render() {
        container.removeAllViews();
        if (groups.isEmpty()) {
            TextView vazio = text("Nada para repor agora. 🎉\n\nQuando um produto chegar no estoque mínimo "
                    + "(ou zerar), ele aparece aqui, separado por fornecedor, com o pedido pronto "
                    + "para mandar no WhatsApp.\n\nDica: cadastre o estoque mínimo e o fornecedor "
                    + "de cada produto na edição.", R.style.TextAppearance_Estoque_Supporting);
            container.addView(vazio);
            return;
        }

        int total = 0;
        for (List<ReorderPlanner.Item> lista : groups.values()) total += lista.size();
        TextView resumo = text(Texto.plural(total, "produto precisa", "produtos precisam") + " de reposição"
                + " · " + Texto.plural(groups.size(), "fornecedor", "fornecedores")
                + (hiddenItems > 0 ? " (mostrando os " + MAX_ITEMS + " mais urgentes; "
                        + hiddenItems + " ficaram de fora)" : "")
                + "\nA quantidade sugerida leva o estoque ao dobro do mínimo. Ajuste à vontade.",
                R.style.TextAppearance_Estoque_Supporting);
        container.addView(resumo);

        // Cada passo acrescenta uma linha (ou abre e fecha o cartão): centenas
        // de campos de uma vez travavam a abertura por segundos.
        List<Runnable> passos = new ArrayList<>();
        for (Map.Entry<String, List<ReorderPlanner.Item>> grupo : groups.entrySet()) {
            LinearLayout card = supplierCard(grupo.getKey());
            passos.add(() -> container.addView(card));
            for (ReorderPlanner.Item item : grupo.getValue()) {
                passos.add(() -> card.addView(itemRow(item)));
            }
            passos.add(() -> card.addView(botaoEnviar(grupo.getKey(), grupo.getValue())));
        }
        emPartes.montar(passos.size(), i -> passos.get(i).run(), this::botaoTodos);
    }

    private void botaoTodos() {
        Button todos = new Button(this, null, 0, R.style.Widget_Estoque_Button_Secondary);
        todos.setText("Compartilhar a lista completa");
        todos.setAllCaps(false);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(8);
        todos.setLayoutParams(lp);
        todos.setOnClickListener(v -> share(ReorderPlanner.fullList(groups), "todos"));
        container.addView(todos);
    }

    private LinearLayout supplierCard(String supplier) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        int pad = dp(16);
        card.setPadding(pad, pad, pad, pad);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(12);
        card.setLayoutParams(params);
        card.addView(text(supplier, R.style.TextAppearance_Estoque_Title));
        return card;
    }

    private View botaoEnviar(String supplier, List<ReorderPlanner.Item> items) {
        Button enviar = new Button(this, null, 0, R.style.Widget_Estoque_Button_Primary);
        enviar.setText(ReorderPlanner.SEM_FORNECEDOR.equals(supplier)
                ? "Enviar lista pelo WhatsApp" : "Enviar pedido pelo WhatsApp");
        enviar.setAllCaps(false);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        enviar.setLayoutParams(lp);
        enviar.setOnClickListener(v -> {
            String mensagem = ReorderPlanner.message(supplier, items, empresa);
            if (mensagem == null) {
                Toast.makeText(this, "Marque ao menos um produto.", Toast.LENGTH_SHORT).show();
                return;
            }
            share(mensagem, "fornecedor");
        });
        return enviar;
    }

    private View itemRow(ReorderPlanner.Item item) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(6), 0, 0);

        CheckBox check = new CheckBox(this);
        check.setChecked(item.selected);
        String situacao = item.amount <= 0
                ? "zerado"
                : "tem " + CurrencyHelper.formatQuantity(item.amount)
                        + (item.minStock > 0 ? " · mín. " + CurrencyHelper.formatQuantity(item.minStock) : "");
        check.setText(item.name + "\n" + situacao);
        check.setTextColor(ContextCompat.getColor(this, R.color.color_text));
        check.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        check.setOnCheckedChangeListener((b, marcado) -> item.selected = marcado);
        row.addView(check);

        EditText qtd = new EditText(this);
        qtd.setText(ReorderPlanner.formatQuantity(item.quantity));
        qtd.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        FormValidation.aceitarDecimal(qtd, false);
        qtd.setSelectAllOnFocus(true);
        // A tela devolve as quantidades pelos itens (ver recuperar).
        qtd.setSaveEnabled(false);
        qtd.setMinEms(3);
        qtd.setGravity(Gravity.END);
        qtd.setContentDescription("Quantidade a pedir de " + item.name);
        qtd.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) {
                item.quantity = CurrencyHelper.parseCurrency(s.toString(), 0);
            }
        });
        row.addView(qtd);

        TextView unidade = text(" " + item.unit, R.style.TextAppearance_Estoque_Supporting);
        unidade.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        row.addView(unidade);
        return row;
    }

    /** Abre o seletor de apps (WhatsApp aparece primeiro para quem usa). */
    private void share(String mensagem, String tipo) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, mensagem);
        try {
            startActivity(Intent.createChooser(send, "Enviar pedido"));
            Analytics.track(this, "reorder.shared", Analytics.props("kind", tipo));
        } catch (Exception e) {
            Toast.makeText(this, "Nenhum app de mensagem encontrado.", Toast.LENGTH_SHORT).show();
        }
    }

    private TextView text(String value, int style) {
        TextView view = new TextView(this);
        view.setTextAppearance(style);
        view.setText(value);
        view.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return view;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }
}
