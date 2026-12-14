package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.MenuItem;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.CustomerReport;
import br.com.gameloop.estoquesimples.data.CustomerRepository;

/**
 * Relatório de clientes: no período escolhido, quantas vendas, quanto saiu,
 * quanto disso tem cliente, quem compra mais (com barra proporcional), quem
 * compra menos e quem comprou antes mas não voltou.
 *
 * <p>Calculado no aparelho, sobre o mesmo histórico das outras telas: vale
 * sem internet e nos dois planos.
 */
public class CustomerReportActivity extends BaseActivity {

    private static final int[] DIAS = {7, 30, 90, 0};
    private static final String[] ROTULOS = {"7 dias", "30 dias", "90 dias", "Tudo"};
    private static final int TOP = 10;

    public static void open(Context context, String origem) {
        context.startActivity(new Intent(context, CustomerReportActivity.class).putExtra("origem", origem));
    }

    private LinearLayout container;
    private int periodo = 1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Relatório de clientes");
        }
        container = findViewById(R.id.expiryContainer);
        String origem = getIntent().getStringExtra("origem");
        Analytics.track(this, "customer.report_viewed",
                Analytics.props("origin", origem == null ? "reports" : origem));
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private long desde() {
        int dias = DIAS[periodo];
        if (dias == 0) {
            return 0L;
        }
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.set(java.util.Calendar.HOUR_OF_DAY, 0);
        c.set(java.util.Calendar.MINUTE, 0);
        c.set(java.util.Calendar.SECOND, 0);
        c.set(java.util.Calendar.MILLISECOND, 0);
        c.add(java.util.Calendar.DAY_OF_YEAR, -(dias - 1));
        return c.getTimeInMillis();
    }

    private void render() {
        container.removeAllViews();
        if (!CustomersActivity.ensureDatabase(this)) {
            finish();
            return;
        }
        CustomerReport report;
        List<CustomerReport.Row> sumidos;
        int cadastrados;
        long desde = desde();
        synchronized (MainActivity.DB_LOCK) {
            CustomerRepository repo = new CustomerRepository(MainActivity.stock);
            cadastrados = repo.count();
            report = repo.report(desde);
            sumidos = repo.inactiveSince(desde, 5);
        }

        container.addView(periodos());

        // Números do período, para qualquer loja (com ou sem clientes).
        LinearLayout linha1 = grade();
        linha1.addView(tile(String.valueOf(report.sales), report.sales == 1 ? "venda" : "vendas"));
        linha1.addView(tile(CurrencyHelper.formatQuantity(report.units), "unidades"));
        container.addView(linha1);
        LinearLayout linha2 = grade();
        linha2.addView(tile(CurrencyHelper.formatCurrency(this, report.value), "em vendas"));
        linha2.addView(tile(report.salesWithCustomer > 0
                ? CurrencyHelper.formatCurrency(this, report.averageTicket()) : "—", "valor médio por compra"));
        container.addView(linha2);

        if (cadastrados == 0) {
            TextView vazio = text("Cadastre seus clientes e escolha quem levou a mercadoria ao dar "
                    + "saída: aqui aparece quem compra mais, quem compra menos e quem sumiu.",
                    R.style.TextAppearance_Estoque_Supporting);
            vazio.setPadding(0, dp(20), 0, dp(12));
            container.addView(vazio);
            TextView botao = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Primary);
            botao.setText("Cadastrar clientes");
            botao.setGravity(Gravity.CENTER);
            botao.setOnClickListener(v -> CustomersActivity.open(this, "customer_report"));
            container.addView(botao);
            return;
        }

        if (report.sales > 0) {
            int pct = (int) Math.round(report.shareWithCustomer() * 100);
            TextView share = text(pct + "% das vendas com cliente informado · "
                            + Texto.plural(report.buyingCustomers(), "cliente comprou", "clientes compraram"),
                    R.style.TextAppearance_Estoque_Caption);
            share.setPadding(0, dp(10), 0, 0);
            container.addView(share);
        }

        List<CustomerReport.Row> top = report.top(TOP);
        if (top.isEmpty()) {
            TextView nada = text("Nenhuma venda com cliente neste período.",
                    R.style.TextAppearance_Estoque_Supporting);
            nada.setPadding(0, dp(20), 0, 0);
            container.addView(nada);
        } else {
            container.addView(secao("Quem compra mais"));
            double maior = Math.max(top.get(0).value, 0.0001);
            boolean porValor = top.get(0).value > 0;
            double maiorUnid = Math.max(top.get(0).units, 0.0001);
            int pos = 1;
            for (CustomerReport.Row r : top) {
                double frac = porValor ? r.value / maior : r.units / maiorUnid;
                container.addView(barra(pos++, r, frac));
            }
            List<CustomerReport.Row> fim = report.bottom(5, TOP);
            if (!fim.isEmpty()) {
                container.addView(secao("Quem compra menos"));
                for (CustomerReport.Row r : fim) {
                    container.addView(linha(r.name, resumo(r), valor(r), r.uuid));
                }
            }
        }

        if (!sumidos.isEmpty()) {
            container.addView(secao("Sem comprar neste período"));
            TextView dica = text("Compraram antes e não voltaram. Vale um contato.",
                    R.style.TextAppearance_Estoque_Caption);
            container.addView(dica);
            for (CustomerReport.Row r : sumidos) {
                container.addView(linha(r.name, "Última compra em " + data(r.lastPurchaseAt),
                        null, r.uuid));
            }
        }

        TextView rodape = text("Vendas estornadas não entram na conta. O valor usa o preço do "
                + "produto no momento de cada saída.", R.style.TextAppearance_Estoque_Caption);
        rodape.setPadding(0, dp(20), 0, 0);
        container.addView(rodape);
    }

    private View periodos() {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        for (int i = 0; i < DIAS.length; i++) {
            TextView chip = new TextView(this);
            chip.setText(ROTULOS[i]);
            chip.setBackgroundResource(R.drawable.bg_chip_toggle);
            chip.setPadding(dp(14), dp(7), dp(14), dp(7));
            chip.setTypeface(null, Typeface.BOLD);
            boolean ativo = i == periodo;
            chip.setSelected(ativo);
            chip.setTextColor(BrandStore.color(this, ativo ? R.color.color_text_on_brand : R.color.color_text));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.rightMargin = dp(8);
            chip.setLayoutParams(lp);
            final int idx = i;
            chip.setOnClickListener(v -> {
                periodo = idx;
                Analytics.track(this, "customer.report_period", Analytics.props("days", DIAS[idx]));
                render();
            });
            row.addView(chip);
        }
        return row;
    }

    /** Linha do ranking com barra proporcional ao maior comprador. */
    private View barra(int pos, CustomerReport.Row r, double frac) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        card.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        card.setLayoutParams(lp);
        card.setOnClickListener(v -> CustomerDetailActivity.open(this, r.uuid));

        LinearLayout topo = new LinearLayout(this);
        topo.setOrientation(LinearLayout.HORIZONTAL);
        TextView nome = text(pos + ". " + r.name, R.style.TextAppearance_Estoque_Body);
        nome.setTypeface(null, Typeface.BOLD);
        nome.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        nome.setMaxLines(1);
        nome.setEllipsize(android.text.TextUtils.TruncateAt.END);
        topo.addView(nome);
        String v = valor(r);
        if (v != null) {
            TextView valor = text(v, R.style.TextAppearance_Estoque_Body);
            valor.setLayoutParams(new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            topo.addView(valor);
        }
        card.addView(topo);

        FrameLayout trilho = new FrameLayout(this);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(6));
        tp.topMargin = dp(8);
        trilho.setLayoutParams(tp);
        trilho.setBackground(arredondado(BrandStore.color(this, R.color.color_chip)));
        View cheio = new View(this);
        cheio.setBackground(arredondado(BrandStore.color(this, R.color.color_brand)));
        trilho.addView(cheio, new FrameLayout.LayoutParams(0, dp(6)));
        trilho.post(() -> {
            FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) cheio.getLayoutParams();
            p.width = Math.max(dp(6), (int) (trilho.getWidth() * Math.min(1d, frac)));
            cheio.setLayoutParams(p);
        });
        card.addView(trilho);

        TextView det = text(resumo(r), R.style.TextAppearance_Estoque_Caption);
        det.setPadding(0, dp(6), 0, 0);
        card.addView(det);
        return card;
    }

    private GradientDrawable arredondado(int cor) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(cor);
        d.setCornerRadius(dp(3));
        return d;
    }

    private String resumo(CustomerReport.Row r) {
        return Texto.plural(r.purchases, "compra", "compras") + " · "
                + CurrencyHelper.formatQuantity(r.units) + " un. · última em " + data(r.lastPurchaseAt);
    }

    private String valor(CustomerReport.Row r) {
        return r.value > 0 ? CurrencyHelper.formatCurrency(this, r.value) : null;
    }

    private LinearLayout grade() {
        LinearLayout g = new LinearLayout(this);
        g.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        g.setLayoutParams(lp);
        return g;
    }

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

    private View linha(String titulo, String detalhe, String valor, String uuid) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackgroundResource(R.drawable.bg_surface);
        row.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        row.setLayoutParams(lp);
        row.setOnClickListener(v -> CustomerDetailActivity.open(this, uuid));
        LinearLayout textos = new LinearLayout(this);
        textos.setOrientation(LinearLayout.VERTICAL);
        textos.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        TextView t = text(titulo, R.style.TextAppearance_Estoque_Body);
        t.setTypeface(null, Typeface.BOLD);
        textos.addView(t);
        textos.addView(text(detalhe, R.style.TextAppearance_Estoque_Caption));
        row.addView(textos);
        if (valor != null) {
            TextView v = text(valor, R.style.TextAppearance_Estoque_Body);
            v.setLayoutParams(new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            row.addView(v);
        }
        return row;
    }

    private String data(long millis) {
        return new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(new Date(millis));
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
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
