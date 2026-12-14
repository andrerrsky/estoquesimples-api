package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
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
    private String ordem = CustomerRepository.SORT_NAME;
    private final TextView[] chips = new TextView[3];

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Clientes");
        }
        container = findViewById(R.id.expiryContainer);
        String origem = getIntent() != null ? getIntent().getStringExtra("origem") : null;
        Analytics.track(this, "customer.list_viewed",
                Analytics.props("origin", origem == null ? "menu" : origem));
        montarCabecalho();
        // A busca não abre o teclado sozinha ao entrar na tela.
        container.setFocusableInTouchMode(true);
        container.requestFocus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private void montarCabecalho() {
        busca = new EditText(this);
        busca.setHint("Buscar por nome, telefone ou documento");
        busca.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        busca.setBackgroundResource(R.drawable.bg_search);
        busca.setSingleLine(true);
        int p = dp(12);
        busca.setPadding(p, p, p, p);
        busca.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_search, 0, 0, 0);
        busca.setCompoundDrawablePadding(dp(8));
        busca.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) {
                renderLista();
            }
        });
        container.addView(busca);

        LinearLayout ordens = new LinearLayout(this);
        ordens.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        ordens.setLayoutParams(lp);
        String[] rotulos = {"A–Z", "Compram mais", "Recentes"};
        String[] chaves = {CustomerRepository.SORT_NAME, CustomerRepository.SORT_VALUE,
                CustomerRepository.SORT_RECENT};
        for (int i = 0; i < 3; i++) {
            TextView chip = new TextView(this);
            chip.setText(rotulos[i]);
            chip.setBackgroundResource(R.drawable.bg_chip_toggle);
            chip.setPadding(dp(14), dp(7), dp(14), dp(7));
            chip.setTypeface(null, Typeface.BOLD);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = dp(8);
            chip.setLayoutParams(cp);
            final String chave = chaves[i];
            chip.setOnClickListener(v -> {
                ordem = chave;
                pintarChips();
                renderLista();
            });
            chips[i] = chip;
            ordens.addView(chip);
        }
        container.addView(ordens);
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
        if (lista == null || MainActivity.stock == null) {
            return;
        }
        lista.removeAllViews();
        List<Customer> clientes;
        int total;
        synchronized (MainActivity.DB_LOCK) {
            CustomerRepository repo = new CustomerRepository(MainActivity.stock);
            total = repo.count();
            clientes = repo.list(busca.getText().toString(), ordem);
        }
        boolean vazio = total == 0;
        busca.setVisibility(vazio ? View.GONE : View.VISIBLE);
        ((View) chips[0].getParent()).setVisibility(vazio ? View.GONE : View.VISIBLE);

        if (vazio) {
            lista.addView(estadoVazio());
            return;
        }

        int limite = new EntitlementManager(this).customerLimit();
        StringBuilder resumo = new StringBuilder(Texto.plural(total, "cliente", "clientes"));
        if (limite != EntitlementManager.SEM_LIMITE) {
            resumo.append(" de ").append(limite).append(" no plano gratuito");
        }
        TextView resumoView = text(resumo.toString(), R.style.TextAppearance_Estoque_Supporting);
        resumoView.setPadding(0, dp(12), 0, 0);
        lista.addView(resumoView);

        if (clientes.isEmpty()) {
            TextView nada = text("Nenhum cliente encontrado para essa busca.",
                    R.style.TextAppearance_Estoque_Supporting);
            nada.setPadding(0, dp(16), 0, 0);
            lista.addView(nada);
            return;
        }
        for (Customer c : clientes) {
            lista.addView(card(c));
        }
    }

    private View estadoVazio() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(8), dp(32), dp(8), dp(8));

        TextView titulo = text("Saiba quem compra de você", R.style.TextAppearance_Estoque_Title);
        titulo.setGravity(Gravity.CENTER);
        box.addView(titulo);
        TextView corpo = text("Cadastre seus clientes e escolha quem levou a mercadoria ao dar "
                        + "saída. Você vê o histórico de compras de cada um e, nos Relatórios, "
                        + "quem compra mais, quem compra menos e quem sumiu.\n\n"
                        + "É opcional: enquanto não houver cliente cadastrado, a saída continua "
                        + "igual.",
                R.style.TextAppearance_Estoque_Supporting);
        corpo.setGravity(Gravity.CENTER);
        corpo.setPadding(0, dp(8), 0, dp(20));
        box.addView(corpo);

        TextView botao = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Primary);
        botao.setText("Cadastrar primeiro cliente");
        botao.setGravity(Gravity.CENTER);
        botao.setOnClickListener(v -> novo());
        box.addView(botao);
        return box;
    }

    private View card(Customer c) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        int pad = dp(14);
        card.setPadding(pad, pad, pad, pad);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(10);
        card.setLayoutParams(params);
        card.setClickable(true);
        card.setFocusable(true);
        card.setOnClickListener(v -> CustomerDetailActivity.open(this, c.uuid));

        card.addView(CustomerUi.avatar(this, c.name, 44));

        LinearLayout textos = new LinearLayout(this);
        textos.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tp.leftMargin = dp(14);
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
            valor.setPadding(dp(8), 0, 0, 0);
            card.addView(valor);
        }
        return card;
    }

    private String linhaResumo(Customer c) {
        if (c.purchases == 0) {
            return c.phone != null ? c.phone + " · nenhuma compra ainda" : "Nenhuma compra ainda";
        }
        return Texto.plural(c.purchases, "compra", "compras") + " · última em "
                + new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(new Date(c.lastPurchaseAt));
    }

    private void novo() {
        CustomerUi.showForm(this, null, null, "customers", (uuid, nome) -> {
            Feedback.show(this, "Cliente " + nome + " cadastrado.");
            render();
        });
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        MenuItem item = menu.add(Menu.NONE, MENU_NOVO, Menu.NONE, "Novo cliente");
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
