package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerReport;
import br.com.gameloop.estoquesimples.data.CustomerRepository;
import br.com.gameloop.estoquesimples.data.Periodo;

/**
 * Ficha do cliente: contato (com atalho para ligar e para o WhatsApp), os
 * números do que ele comprou, os produtos que mais leva e as compras, da mais
 * recente para a mais antiga.
 */
public class CustomerDetailActivity extends BaseActivity {

    private static final String EXTRA_ID = "customer_uuid";
    private static final int MENU_EDITAR = 1;
    private static final int MENU_EXCLUIR = 2;
    /** Compras desenhadas por vez. */
    private static final int COMPRAS_VISIVEIS = 30;

    public static void open(Context context, String uuid) {
        context.startActivity(new Intent(context, CustomerDetailActivity.class).putExtra(EXTRA_ID, uuid));
    }

    private static final String STATE_VISIVEIS = "visiveis";

    private LinearLayout container;
    private String uuid;
    private Palavras palavras;
    private Customer cliente;
    private int visiveis = COMPRAS_VISIVEIS;
    private Carga carga;
    /** Todas as compras do cliente, lidas uma vez; mudar o período só recorta. */
    private List<CustomerReport.Sale> vida = new ArrayList<>();
    /** Padrão "Tudo": a ficha abre com a história inteira do cliente. */
    private Periodo periodo = Periodo.atalho(Periodo.TUDO, System.currentTimeMillis(), TimeZone.getDefault());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        palavras = Palavras.de(this);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle(palavras.Um);
        }
        container = findViewById(R.id.expiryContainer);
        carga = new Carga(this, (View) container.getParent());
        periodo = CustomerUi.lerPeriodo(savedInstanceState, periodo);
        if (savedInstanceState != null) {
            visiveis = savedInstanceState.getInt(STATE_VISIVEIS, COMPRAS_VISIVEIS);
        }
        uuid = getIntent().getStringExtra(EXTRA_ID);
        Analytics.track(this, "customer.viewed", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        carregar();
    }

    private void carregar() {
        if (uuid == null || !CustomersActivity.ensureDatabase(this)) {
            sair("Não foi possível abrir o estoque agora.");
            return;
        }
        carga.pedir(() -> {
            synchronized (MainActivity.DB_LOCK) {
                CustomerRepository repo = new CustomerRepository(MainActivity.stock);
                Customer lido = repo.get(uuid);
                return new Object[]{lido, lido == null
                        ? new ArrayList<CustomerReport.Sale>() : repo.sales(0L, Periodo.SEM_FIM, uuid)};
            }
        }, lidos -> {
            cliente = (Customer) lidos[0];
            if (cliente == null) {
                // Excluído em outro aparelho: fechar sem dizer nada parecia defeito.
                sair("Este " + palavras.um + " não está mais na lista.");
                return;
            }
            @SuppressWarnings("unchecked")
            List<CustomerReport.Sale> compras = (List<CustomerReport.Sale>) lidos[1];
            vida = compras;
            render();
        });
    }

    private void sair(String motivo) {
        android.widget.Toast.makeText(this, motivo, android.widget.Toast.LENGTH_LONG).show();
        finish();
    }

    private void render() {
        container.removeAllViews();
        // As compras de um cliente são poucas: lê a vida toda uma vez e recorta
        // o período aqui. "Cliente desde" e "última compra" usam a vida toda.
        long primeira = Long.MAX_VALUE;
        List<CustomerReport.Sale> compras = new ArrayList<>();
        for (CustomerReport.Sale s : vida) {
            primeira = Math.min(primeira, s.when);
            if (periodo.contem(s.when)) compras.add(s);
        }
        Collections.sort(compras, (a, b) -> Long.compare(b.when, a.when));

        cabecalho(vida.isEmpty() ? 0L : primeira);
        if (vida.isEmpty()) {
            container.addView(CustomerUi.vazio(this, "Nenhuma " + palavras.saida + " ainda.\nNa saída, escolha "
                    + cliente.name + " no campo " + palavras.Um + "."));
            return;
        }

        View chips = PeriodChips.build(this, periodo, "customer_detail", p -> {
            periodo = p;
            visiveis = COMPRAS_VISIVEIS;
            render();
        });
        container.addView(CustomerUi.topo(this, chips, CustomerUi.ANTES_DA_SECAO));
        numeros(compras);
        if (compras.isEmpty()) {
            container.addView(CustomerUi.vazio(this, "Nenhuma " + palavras.saida + " " + trecho() + "."));
            return;
        }
        produtos(compras);
        historico(compras);
    }

    private String trecho() {
        return periodo.trecho(System.currentTimeMillis(), TimeZone.getDefault());
    }

    private void cabecalho(long primeiraCompra) {
        LinearLayout topo = new LinearLayout(this);
        topo.setOrientation(LinearLayout.HORIZONTAL);
        topo.setGravity(Gravity.CENTER_VERTICAL);
        topo.addView(CustomerUi.avatar(this, cliente.name, 56));
        LinearLayout textos = new LinearLayout(this);
        textos.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tp.leftMargin = dp(16);
        textos.setLayoutParams(tp);
        textos.addView(text(cliente.name, R.style.TextAppearance_Estoque_Title));
        StringBuilder sub = new StringBuilder();
        for (String parte : new String[]{cliente.phone, cliente.document, cliente.email}) {
            if (parte == null) continue;
            if (sub.length() > 0) sub.append(" · ");
            sub.append(parte);
        }
        if (sub.length() > 0) {
            TextView contato = text(sub.toString(), R.style.TextAppearance_Estoque_Caption);
            contato.setPadding(0, dp(2), 0, 0);
            textos.addView(contato);
        }
        topo.addView(textos);
        container.addView(topo);

        if (primeiraCompra > 0) {
            TextView vida = text(palavras.ou("Cliente desde ", "Primeira retirada em ") + data(primeiraCompra)
                    + " · última " + palavras.ou("compra ", "em ")
                    + data(cliente.lastPurchaseAt), R.style.TextAppearance_Estoque_Caption);
            container.addView(CustomerUi.topo(this, vida, CustomerUi.ENTRE_BLOCOS));
        }

        if (cliente.phone != null) {
            LinearLayout acoes = new LinearLayout(this);
            acoes.setOrientation(LinearLayout.HORIZONTAL);
            CustomerUi.topo(this, acoes, CustomerUi.ENTRE_BLOCOS);
            acoes.addView(botao("Ligar", v -> abrir(Uri.parse("tel:" + cliente.phone), "phone")));
            acoes.addView(botao("WhatsApp", v -> abrir(Uri.parse("https://wa.me/"
                    + whatsapp(cliente.phone)), "whatsapp")));
            container.addView(acoes);
        }
        if (cliente.note != null) {
            TextView nota = text(cliente.note, R.style.TextAppearance_Estoque_Body_Muted);
            nota.setBackgroundResource(R.drawable.bg_surface);
            nota.setPadding(dp(16), dp(12), dp(16), dp(12));
            container.addView(CustomerUi.topo(this, nota, CustomerUi.ENTRE_BLOCOS));
        }
    }

    private void numeros(List<CustomerReport.Sale> compras) {
        int n = compras.size();
        double unidades = 0;
        double valor = 0;
        for (CustomerReport.Sale s : compras) {
            unidades += s.units;
            valor += s.value;
        }
        container.addView(CustomerUi.tiles(this, new String[][]{
                {String.valueOf(n), palavras.Saidas},
                {CurrencyHelper.formatQuantity(unidades), "Unidades"},
                {CurrencyHelper.formatCurrency(this, valor), "Valor"},
                {n > 0 ? CurrencyHelper.formatCurrency(this, valor / n) : "—", palavras.ou("Ticket médio", "Valor médio")},
        }));
    }

    private void produtos(List<CustomerReport.Sale> compras) {
        container.addView(CustomerUi.secao(this, "O que mais leva"));
        for (CustomerReport.ProductRow p : CustomerReport.topProducts(compras, 5)) {
            container.addView(CustomerUi.linha(this, p.name,
                    CurrencyHelper.formatQuantity(p.units) + " un. · "
                            + Texto.plural(p.purchases, palavras.saida, palavras.saidas),
                    p.value > 0 ? CurrencyHelper.formatCurrency(this, p.value) : null, null));
        }
    }

    private void historico(List<CustomerReport.Sale> compras) {
        container.addView(CustomerUi.secao(this, palavras.Saidas));
        int n = Math.min(visiveis, compras.size());
        for (int i = 0; i < n; i++) {
            CustomerReport.Sale s = compras.get(i);
            container.addView(CustomerUi.linha(this,
                    s.productName == null ? "(produto removido)" : s.productName,
                    data(s.when) + " · " + CurrencyHelper.formatQuantity(s.units) + " un.",
                    s.value > 0 ? CurrencyHelper.formatCurrency(this, s.value) : null, null));
        }
        if (n < compras.size()) {
            container.addView(CustomerUi.mostrarMais(this, compras.size() - n, () -> {
                visiveis += COMPRAS_VISIVEIS * 2;
                render();
            }));
        }
        TextView dica = text("Estornos não entram na conta.", R.style.TextAppearance_Estoque_Caption);
        container.addView(CustomerUi.topo(this, dica, CustomerUi.ENTRE_BLOCOS));
    }

    // ------------------------------------------------------------------

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        CustomerUi.salvarPeriodo(outState, periodo);
        outState.putInt(STATE_VISIVEIS, visiveis);
    }

    private TextView botao(String rotulo, View.OnClickListener click) {
        TextView b = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Secondary_Compact);
        b.setText(rotulo);
        b.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        // Dois botões dividindo a largura, com o espaço padrão entre eles.
        if (!"Ligar".equals(rotulo)) {
            lp.leftMargin = dp(CustomerUi.ENTRE_ITENS);
        }
        b.setLayoutParams(lp);
        b.setOnClickListener(click);
        return b;
    }

    private void abrir(Uri uri, String canal) {
        Analytics.track(this, "customer.contacted", Analytics.props("channel", canal));
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (android.content.ActivityNotFoundException e) {
            Feedback.show(this, "Nenhum aplicativo para abrir isso neste aparelho.");
        }
    }

    /** Só dígitos, com o 55 do Brasil quando o número veio sem DDI. */
    static String whatsapp(String phone) {
        String digitos = phone.replaceAll("\\D", "");
        if (digitos.length() == 10 || digitos.length() == 11) {
            return "55" + digitos;
        }
        return digitos;
    }

    private String data(long millis) {
        return new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(new Date(millis));
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        MenuItem editar = menu.add(Menu.NONE, MENU_EDITAR, Menu.NONE, "Editar");
        editar.setIcon(R.drawable.ic_edit);
        if (editar.getIcon() != null) {
            // Os ícones são escuros; na barra da marca, brancos como os do resto do app.
            android.graphics.drawable.Drawable icone = editar.getIcon().mutate();
            icone.setTint(BrandStore.color(this, R.color.color_text_on_brand));
            editar.setIcon(icone);
        }
        editar.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        menu.add(Menu.NONE, MENU_EXCLUIR, Menu.NONE, "Excluir " + palavras.um)
                .setShowAsAction(MenuItem.SHOW_AS_ACTION_NEVER);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == android.R.id.home) {
            onBackPressed();
            return true;
        }
        if (id == MENU_EDITAR && cliente != null) {
            CustomerUi.showForm(this, cliente, null, "customer_detail", (u, nome) -> carregar());
            return true;
        }
        if (id == MENU_EXCLUIR && cliente != null) {
            new AlertDialog.Builder(this)
                    .setTitle("Excluir " + cliente.name + "?")
                    .setMessage("Sai da lista. As " + palavras.saidas + " continuam no histórico.")
                    .setNegativeButton("Cancelar", null)
                    .setPositiveButton("Excluir", (d, w) -> {
                        boolean ok;
                        synchronized (MainActivity.DB_LOCK) {
                            ok = new CustomerRepository(MainActivity.stock).delete(uuid);
                        }
                        if (ok) {
                            Analytics.track(this, "customer.deleted", null);
                            finish();
                        } else {
                            Feedback.show(this, "Não foi possível excluir agora.");
                        }
                    })
                    .show();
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
}
