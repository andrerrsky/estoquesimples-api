package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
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

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerReport;
import br.com.gameloop.estoquesimples.data.CustomerRepository;

/**
 * Ficha do cliente: contato (com atalho para ligar e para o WhatsApp), os
 * números do que ele comprou, os produtos que mais leva e as compras, da mais
 * recente para a mais antiga.
 */
public class CustomerDetailActivity extends BaseActivity {

    private static final String EXTRA_ID = "customer_uuid";
    private static final int MENU_EDITAR = 1;
    private static final int MENU_EXCLUIR = 2;
    /** Compras mostradas antes do "ver todas". */
    private static final int COMPRAS_VISIVEIS = 30;

    public static void open(Context context, String uuid) {
        context.startActivity(new Intent(context, CustomerDetailActivity.class).putExtra(EXTRA_ID, uuid));
    }

    private LinearLayout container;
    private String uuid;
    private Customer cliente;
    private boolean todas;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Cliente");
        }
        container = findViewById(R.id.expiryContainer);
        uuid = getIntent().getStringExtra(EXTRA_ID);
        Analytics.track(this, "customer.viewed", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private void render() {
        container.removeAllViews();
        if (!CustomersActivity.ensureDatabase(this) || uuid == null) {
            finish();
            return;
        }
        List<CustomerReport.Sale> compras;
        synchronized (MainActivity.DB_LOCK) {
            CustomerRepository repo = new CustomerRepository(MainActivity.stock);
            cliente = repo.get(uuid);
            compras = cliente == null ? new ArrayList<>() : repo.sales(0L, uuid);
        }
        if (cliente == null) {
            // Excluído em outro aparelho enquanto a ficha estava aberta.
            finish();
            return;
        }
        Collections.sort(compras, (a, b) -> Long.compare(b.when, a.when));

        cabecalho();
        numeros();
        if (!compras.isEmpty()) {
            produtos(compras);
            historico(compras);
        } else {
            TextView vazio = text("Nenhuma compra ainda.\n\nAo dar saída de um produto, escolha "
                    + cliente.name + " no campo Cliente: a compra aparece aqui.",
                    R.style.TextAppearance_Estoque_Supporting);
            vazio.setPadding(0, dp(20), 0, 0);
            container.addView(vazio);
        }
    }

    private void cabecalho() {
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
        if (cliente.document != null) sub.append(cliente.document);
        if (cliente.email != null) {
            if (sub.length() > 0) sub.append(" · ");
            sub.append(cliente.email);
        }
        if (sub.length() > 0) {
            textos.addView(text(sub.toString(), R.style.TextAppearance_Estoque_Caption));
        }
        topo.addView(textos);
        container.addView(topo);

        if (cliente.phone != null) {
            LinearLayout acoes = new LinearLayout(this);
            acoes.setOrientation(LinearLayout.HORIZONTAL);
            LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            ap.topMargin = dp(14);
            acoes.setLayoutParams(ap);
            acoes.addView(botao("Ligar", v -> abrir(Uri.parse("tel:" + cliente.phone), "phone")));
            acoes.addView(botao("WhatsApp", v -> abrir(Uri.parse("https://wa.me/"
                    + whatsapp(cliente.phone)), "whatsapp")));
            container.addView(acoes);
        }
        if (cliente.note != null) {
            TextView nota = text(cliente.note, R.style.TextAppearance_Estoque_Body_Muted);
            nota.setPadding(0, dp(12), 0, 0);
            container.addView(nota);
        }
    }

    private void numeros() {
        LinearLayout grade = new LinearLayout(this);
        grade.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        gp.topMargin = dp(18);
        grade.setLayoutParams(gp);
        grade.addView(tile(String.valueOf(cliente.purchases),
                cliente.purchases == 1 ? "compra" : "compras"));
        grade.addView(tile(CurrencyHelper.formatQuantity(cliente.units), "unidades"));
        grade.addView(tile(CurrencyHelper.formatCurrency(this, cliente.value), "em compras"));
        container.addView(grade);

        if (cliente.purchases > 0) {
            String linha = "Valor médio " + CurrencyHelper.formatCurrency(this, cliente.averageTicket())
                    + " · última compra " + data(cliente.lastPurchaseAt);
            TextView t = text(linha, R.style.TextAppearance_Estoque_Caption);
            t.setPadding(0, dp(8), 0, 0);
            container.addView(t);
        }
    }

    private void produtos(List<CustomerReport.Sale> compras) {
        container.addView(secao("O que mais leva"));
        for (CustomerReport.ProductRow p : CustomerReport.topProducts(compras, 5)) {
            container.addView(linha(p.name,
                    CurrencyHelper.formatQuantity(p.units) + " un. · "
                            + Texto.plural(p.purchases, "vez", "vezes"),
                    p.value > 0 ? CurrencyHelper.formatCurrency(this, p.value) : null));
        }
    }

    private void historico(List<CustomerReport.Sale> compras) {
        container.addView(secao("Compras"));
        int n = todas ? compras.size() : Math.min(COMPRAS_VISIVEIS, compras.size());
        for (int i = 0; i < n; i++) {
            CustomerReport.Sale s = compras.get(i);
            container.addView(linha(s.productName == null ? "(produto removido)" : s.productName,
                    data(s.when) + " · " + CurrencyHelper.formatQuantity(s.units) + " un.",
                    s.value > 0 ? CurrencyHelper.formatCurrency(this, s.value) : null));
        }
        if (n < compras.size()) {
            TextView mais = text("Ver todas as " + compras.size() + " compras",
                    R.style.TextAppearance_Estoque_Section);
            mais.setTextColor(BrandStore.color(this, R.color.color_accent));
            mais.setPadding(0, dp(14), 0, dp(4));
            mais.setOnClickListener(v -> {
                todas = true;
                render();
            });
            container.addView(mais);
        }
        TextView dica = text("Compras estornadas não entram na conta.",
                R.style.TextAppearance_Estoque_Caption);
        dica.setPadding(0, dp(12), 0, 0);
        container.addView(dica);
    }

    // ------------------------------------------------------------------

    private View tile(String valor, String rotulo) {
        LinearLayout t = new LinearLayout(this);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setBackgroundResource(R.drawable.bg_surface);
        t.setPadding(dp(12), dp(12), dp(12), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        lp.rightMargin = dp(8);
        t.setLayoutParams(lp);
        TextView v = text(valor, R.style.TextAppearance_Estoque_Value);
        v.setMaxLines(1);
        v.setEllipsize(android.text.TextUtils.TruncateAt.END);
        t.addView(v);
        t.addView(text(rotulo, R.style.TextAppearance_Estoque_Caption));
        return t;
    }

    private TextView secao(String titulo) {
        TextView t = text(titulo, R.style.TextAppearance_Estoque_Label);
        t.setPadding(0, dp(24), 0, dp(4));
        return t;
    }

    private View linha(String titulo, String detalhe, String valor) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackgroundResource(R.drawable.bg_surface);
        row.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        row.setLayoutParams(lp);
        LinearLayout textos = new LinearLayout(this);
        textos.setOrientation(LinearLayout.VERTICAL);
        textos.setLayoutParams(new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        TextView t = text(titulo, R.style.TextAppearance_Estoque_Body);
        t.setTypeface(null, Typeface.BOLD);
        textos.addView(t);
        textos.addView(text(detalhe, R.style.TextAppearance_Estoque_Caption));
        row.addView(textos);
        if (valor != null) {
            TextView v = text(valor, R.style.TextAppearance_Estoque_Body);
            v.setLayoutParams(new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            v.setPadding(dp(8), 0, 0, 0);
            row.addView(v);
        }
        return row;
    }

    private TextView botao(String rotulo, View.OnClickListener click) {
        TextView b = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Secondary_Compact);
        b.setText(rotulo);
        b.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.rightMargin = dp(8);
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
        menu.add(Menu.NONE, MENU_EXCLUIR, Menu.NONE, "Excluir cliente")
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
            CustomerUi.showForm(this, cliente, null, "customer_detail", (u, nome) -> render());
            return true;
        }
        if (id == MENU_EXCLUIR && cliente != null) {
            new AlertDialog.Builder(this)
                    .setTitle("Excluir " + cliente.name + "?")
                    .setMessage("O cliente sai da lista. As saídas já registradas continuam no "
                            + "histórico com o nome dele.")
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
