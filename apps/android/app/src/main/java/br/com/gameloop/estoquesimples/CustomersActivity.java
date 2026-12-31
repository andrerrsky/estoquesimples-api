package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerRepository;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;

/**
 * Clientes: a lista, com busca e três ordens (nome, quem mais comprou, quem
 * comprou por último). Um toque abre a ficha com o histórico.
 *
 * <p>Recurso opcional (solicitação #1023): sem nenhum cliente, a tela explica
 * para que serve e o resto do app segue igual — o campo de cliente só aparece
 * na saída depois do primeiro cadastro.
 */
public class CustomersActivity extends BaseActivity {

    private static final String TAG = "CustomersActivity";
    private static final int MENU_NOVO = 1;

    public static void open(Context context, String origem) {
        Intent intent = new Intent(context, CustomersActivity.class);
        intent.putExtra("origem", origem);
        context.startActivity(intent);
    }

    private LinearLayout container;
    private LinearLayout lista;
    private EditText busca;
    private Palavras palavras;
    private String ordem = CustomerRepository.SORT_NAME;
    /** Cartões desenhados por vez: com muitos cadastros, desenhar todos travava a tela. */
    private static final int POR_VEZ = 60;
    /** Espera a pessoa parar de digitar antes de ler o banco. */
    private static final long ATRASO_BUSCA_MS = 250;
    private static final String STATE_ORDEM = "ordem";
    private static final String STATE_BUSCA = "busca";
    private static final String STATE_VISIVEIS = "visiveis";
    private int visiveis = POR_VEZ;
    private Carga carga;
    private View linhaOrdens;
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable buscar = this::renderLista;
    private final TextView[] chips = new TextView[3];

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        palavras = Palavras.de(this);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle(palavras.Varios);
        }
        container = findViewById(R.id.expiryContainer);
        String origem = getIntent() != null ? getIntent().getStringExtra("origem") : null;
        Analytics.track(this, "customer.list_viewed",
                Analytics.props("origin", origem == null ? "menu" : origem));
        montarCabecalho();
        carga = new Carga(this, lista);
        if (savedInstanceState != null) {
            ordem = savedInstanceState.getString(STATE_ORDEM, ordem);
            visiveis = savedInstanceState.getInt(STATE_VISIVEIS, POR_VEZ);
            pintarChips();
            busca.setText(savedInstanceState.getString(STATE_BUSCA));
        }
        busca.addTextChangedListener(new CampoMudou(() -> {
            visiveis = POR_VEZ;
            main.removeCallbacks(buscar);
            main.postDelayed(buscar, ATRASO_BUSCA_MS);
        }));
        // A busca não abre o teclado sozinha ao entrar na tela.
        container.setFocusableInTouchMode(true);
        container.requestFocus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_ORDEM, ordem);
        outState.putString(STATE_BUSCA, busca.getText().toString());
        outState.putInt(STATE_VISIVEIS, visiveis);
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacks(buscar);
        super.onDestroy();
    }

    private void montarCabecalho() {
        busca = new EditText(this);
        busca.setHint("Buscar " + palavras.um);
        busca.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        busca.setBackgroundResource(R.drawable.bg_search);
        busca.setSingleLine(true);
        int p = dp(12);
        busca.setPadding(p, p, p, p);
        busca.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_search, 0, 0, 0);
        busca.setCompoundDrawablePadding(dp(8));
        // O texto de dentro some ao digitar; o leitor de tela precisa do nome.
        busca.setContentDescription("Buscar " + palavras.um);
        container.addView(busca);

        LinearLayout ordens = new LinearLayout(this);
        ordens.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(CustomerUi.ENTRE_BLOCOS);
        // Rolagem lateral: com fonte grande, as três ordens não cabem na tela.
        android.widget.HorizontalScrollView rolagem = new android.widget.HorizontalScrollView(this);
        rolagem.setHorizontalScrollBarEnabled(false);
        rolagem.setLayoutParams(lp);
        rolagem.addView(ordens);
        linhaOrdens = rolagem;
        String[] rotulos = {"A–Z", palavras.ou("Compram mais", "Retiram mais"), "Recentes"};
        String[] chaves = {CustomerRepository.SORT_NAME, CustomerRepository.SORT_VALUE,
                CustomerRepository.SORT_RECENT};
        for (int i = 0; i < 3; i++) {
            TextView chip = new TextView(this);
            chip.setText(rotulos[i]);
            CustomerUi.chip(chip, dp(14));
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = dp(8);
            chip.setLayoutParams(cp);
            final String chave = chaves[i];
            chip.setOnClickListener(v -> {
                ordem = chave;
                visiveis = POR_VEZ;
                pintarChips();
                renderLista();
            });
            chips[i] = chip;
            ordens.addView(chip);
        }
        container.addView(rolagem);
        pintarChips();

        lista = new LinearLayout(this);
        lista.setOrientation(LinearLayout.VERTICAL);
        container.addView(lista);
    }

    private void pintarChips() {
        String[] chaves = {CustomerRepository.SORT_NAME, CustomerRepository.SORT_VALUE,
                CustomerRepository.SORT_RECENT};
        for (int i = 0; i < 3; i++) {
            boolean ativo = chaves[i].equals(ordem);
            chips[i].setSelected(ativo);
            chips[i].setTextColor(ativo
                    ? BrandStore.color(this, R.color.color_text_on_brand)
                    : BrandStore.color(this, R.color.color_text));
        }
    }

    private void render() {
        if (!ensureDatabaseAvailable()) {
            lista.removeAllViews();
            lista.addView(text("Não foi possível abrir o estoque agora.",
                    R.style.TextAppearance_Estoque_Supporting));
            return;
        }
        renderLista();
        invalidateOptionsMenu();
    }

    private void renderLista() {
        if (MainActivity.stock == null) {
            return;
        }
        final String termo = busca.getText().toString();
        final String ordenar = ordem;
        // A leitura soma as compras de todos: fora da thread da tela.
        carga.pedir(() -> {
            synchronized (MainActivity.DB_LOCK) {
                CustomerRepository repo = new CustomerRepository(MainActivity.stock);
                return new Lidos(repo.count(), repo.list(termo, ordenar));
            }
        }, lidos -> desenhar(lidos.total, lidos.clientes));
    }

    private static final class Lidos {
        final int total;
        final List<Customer> clientes;

        Lidos(int total, List<Customer> clientes) {
            this.total = total;
            this.clientes = clientes;
        }
    }

    private void desenhar(int total, List<Customer> clientes) {
        lista.removeAllViews();
        boolean vazio = total == 0;
        busca.setVisibility(vazio ? View.GONE : View.VISIBLE);
        linhaOrdens.setVisibility(vazio ? View.GONE : View.VISIBLE);

        if (vazio) {
            lista.addView(estadoVazio());
            return;
        }

        int limite = new EntitlementManager(this).customerLimit();
        StringBuilder resumo = new StringBuilder(Texto.plural(total, palavras.um, palavras.varios));
        if (limite != EntitlementManager.SEM_LIMITE) {
            resumo.append(" de ").append(limite).append(" no plano gratuito");
        }
        TextView resumoView = text(resumo.toString(), R.style.TextAppearance_Estoque_Caption);
        resumoView.setPadding(0, dp(CustomerUi.ENTRE_BLOCOS), 0, dp(4));
        lista.addView(resumoView);

        if (clientes.isEmpty()) {
            lista.addView(CustomerUi.vazio(this, "Nenhum " + palavras.um + " encontrado."));
            return;
        }
        int n = Math.min(visiveis, clientes.size());
        for (int i = 0; i < n; i++) {
            lista.addView(card(clientes.get(i)));
        }
        if (n < clientes.size()) {
            lista.addView(CustomerUi.mostrarMais(this, clientes.size() - n, () -> {
                visiveis += POR_VEZ;
                desenhar(total, clientes);
            }));
        }
    }

    private View estadoVazio() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(8), dp(32), dp(8), dp(8));

        TextView titulo = text(palavras.ou("Saiba quem compra de você", "Saiba quem retira cada item"), R.style.TextAppearance_Estoque_Title);
        titulo.setGravity(Gravity.CENTER);
        box.addView(titulo);
        TextView corpo = text("Escolha o " + palavras.um + " na saída e veja o histórico de cada um e "
                        + palavras.ou("quem compra mais.", "quem retira mais."),
                R.style.TextAppearance_Estoque_Supporting);
        corpo.setGravity(Gravity.CENTER);
        corpo.setPadding(0, dp(CustomerUi.ENTRE_ITENS), 0, 0);
        box.addView(corpo);
        TextView opcional = text("É opcional: sem " + palavras.varios + ", a saída fica igual.",
                R.style.TextAppearance_Estoque_Caption);
        opcional.setGravity(Gravity.CENTER);
        opcional.setPadding(0, dp(CustomerUi.ENTRE_ITENS), 0, 0);
        box.addView(opcional);

        box.addView(CustomerUi.botaoPrimario(this, "Cadastrar primeiro " + palavras.um, v -> novo()));
        return box;
    }

    private View card(Customer c) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        card.setPadding(dp(16), dp(12), dp(16), dp(12));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(CustomerUi.ENTRE_ITENS);
        card.setLayoutParams(params);
        card.setClickable(true);
        card.setFocusable(true);
        card.setOnClickListener(v -> CustomerDetailActivity.open(this, c.uuid));

        card.addView(CustomerUi.avatar(this, c.name, 44));

        LinearLayout textos = new LinearLayout(this);
        textos.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tp.leftMargin = dp(12);
        textos.setLayoutParams(tp);
        TextView nome = text(c.name, R.style.TextAppearance_Estoque_Section);
        nome.setMaxLines(1);
        nome.setEllipsize(android.text.TextUtils.TruncateAt.END);
        textos.addView(nome);
        textos.addView(text(linhaResumo(c), R.style.TextAppearance_Estoque_Caption));
        card.addView(textos);

        if (c.value > 0) {
            TextView valor = text(CurrencyHelper.formatCurrency(this, c.value),
                    R.style.TextAppearance_Estoque_Value);
            valor.setLayoutParams(new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            valor.setPadding(dp(12), 0, 0, 0);
            card.addView(valor);
        }
        return card;
    }

    private String linhaResumo(Customer c) {
        if (c.purchases == 0) {
            return c.phone != null ? c.phone + " · sem " + palavras.saidas : "Sem " + palavras.saidas;
        }
        return Texto.plural(c.purchases, palavras.saida, palavras.saidas) + " · última "
                + new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(new Date(c.lastPurchaseAt));
    }

    private void novo() {
        CustomerUi.showForm(this, null, null, "customers", (uuid, nome) -> {
            Feedback.show(this, nome + " cadastrado.");
            render();
        });
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        MenuItem item = menu.add(Menu.NONE, MENU_NOVO, Menu.NONE, "Novo " + palavras.um);
        item.setIcon(R.drawable.ic_add);
        if (item.getIcon() != null) {
            // Os ícones são escuros; na barra da marca, brancos como os do resto do app.
            android.graphics.drawable.Drawable icone = item.getIcon().mutate();
            icone.setTint(BrandStore.color(this, R.color.color_text_on_brand));
            item.setIcon(icone);
        }
        item.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
            return true;
        }
        if (item.getItemId() == MENU_NOVO) {
            novo();
            return true;
        }
        return super.onOptionsItemSelected(item);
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
        return CustomerUi.dp(this, value);
    }

    static boolean ensureDatabase(android.app.Activity activity) {
        try {
            if (MainActivity.stock != null && MainActivity.stock.isOpen()) {
                return true;
            }
            if (MainActivity.instance != null) {
                MainActivity.instance.openOrCreateDB();
                return MainActivity.stock != null && MainActivity.stock.isOpen();
            }
            MainActivity.stock = LocalDb.open(activity);
            return MainActivity.stock != null && MainActivity.stock.isOpen();
        } catch (Exception e) {
            Log.e(TAG, "banco indisponível", e);
            return false;
        }
    }

    private boolean ensureDatabaseAvailable() {
        return ensureDatabase(this);
    }
}
