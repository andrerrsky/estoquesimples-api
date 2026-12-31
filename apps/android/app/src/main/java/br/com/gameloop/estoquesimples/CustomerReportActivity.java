package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.MenuItem;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.CustomerReport;
import br.com.gameloop.estoquesimples.data.CustomerRepository;
import br.com.gameloop.estoquesimples.data.Periodo;

/**
 * Relatório de clientes: no período escolhido, quantas vendas, quanto saiu,
 * quanto disso tem cliente, quem compra mais (com barra proporcional), quem
 * compra menos e quem comprou antes mas não voltou.
 *
 * <p>Calculado no aparelho, sobre o mesmo histórico das outras telas: vale
 * sem internet e nos dois planos.
 */
public class CustomerReportActivity extends BaseActivity {

    private static final int TOP = 10;

    public static void open(Context context, String origem) {
        context.startActivity(new Intent(context, CustomerReportActivity.class).putExtra("origem", origem));
    }

    private LinearLayout container;
    private Carga carga;
    private Palavras palavras;
    /** Padrão "30 dias", como na web. */
    private Periodo periodo = Periodo.atalho(Periodo.DIAS_30, System.currentTimeMillis(), TimeZone.getDefault());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        palavras = Palavras.de(this);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Relatório de " + palavras.varios);
        }
        container = findViewById(R.id.expiryContainer);
        carga = new Carga(this, (View) container.getParent());
        periodo = CustomerUi.lerPeriodo(savedInstanceState, periodo);
        String origem = getIntent().getStringExtra("origem");
        Analytics.track(this, "customer.report_viewed",
                Analytics.props("origin", origem == null ? "reports" : origem));
    }

    @Override
    protected void onResume() {
        super.onResume();
        carregar();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        CustomerUi.salvarPeriodo(outState, periodo);
    }

    private String trecho() {
        return periodo.trecho(System.currentTimeMillis(), TimeZone.getDefault());
    }

    private static final class Lidos {
        int cadastrados;
        CustomerReport report;
        List<CustomerReport.Row> sumidos;
    }

    private void carregar() {
        if (!CustomersActivity.ensureDatabase(this)) {
            android.widget.Toast.makeText(this, "Não foi possível abrir o estoque agora.",
                    android.widget.Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        final Periodo pedido = periodo;
        carga.pedir(() -> {
            synchronized (MainActivity.DB_LOCK) {
                CustomerRepository repo = new CustomerRepository(MainActivity.stock);
                Lidos l = new Lidos();
                l.cadastrados = repo.count();
                l.report = repo.report(pedido);
                l.sumidos = repo.inactive(pedido, 5);
                return l;
            }
        }, l -> render(l.cadastrados, l.report, l.sumidos));
    }

    private void render(int cadastrados, CustomerReport report, List<CustomerReport.Row> sumidos) {
        container.removeAllViews();
        if (cadastrados == 0) {
            container.addView(text(palavras.ou("Saiba quem compra mais", "Saiba quem retira mais"), R.style.TextAppearance_Estoque_Title));
            TextView vazio = text("Cadastre " + palavras.varios + " e escolha quem levou ao dar saída.",
                    R.style.TextAppearance_Estoque_Supporting);
            container.addView(CustomerUi.topo(this, vazio, CustomerUi.ENTRE_ITENS));
            container.addView(CustomerUi.botaoPrimario(this, "Cadastrar " + palavras.varios,
                    v -> CustomersActivity.open(this, "customer_report")));
            return;
        }

        View chips = PeriodChips.build(this, periodo, "customer_report", p -> {
            periodo = p;
            carregar();
        });
        container.addView(chips);

        container.addView(CustomerUi.tiles(this, new String[][]{
                {String.valueOf(report.sales), palavras.Vendas},
                {CurrencyHelper.formatQuantity(report.units), "Unidades"},
                {CurrencyHelper.formatCurrency(this, report.value), palavras.ou("Valor vendido", "Valor retirado")},
                {report.salesWithCustomer > 0
                        ? CurrencyHelper.formatCurrency(this, report.averageTicket()) : "—", palavras.ou("Ticket médio", "Valor médio")},
        }));

        if (report.sales > 0) {
            int pct = (int) Math.round(report.shareWithCustomer() * 100);
            TextView share = text(pct + "% das " + palavras.vendas + " com " + palavras.um + " · "
                            + Texto.plural(report.buyingCustomers(), palavras.ou("cliente comprou", "funcionário retirou"),
                            palavras.ou("clientes compraram", "funcionários retiraram")),
                    R.style.TextAppearance_Estoque_Caption);
            container.addView(CustomerUi.topo(this, share, CustomerUi.ENTRE_ITENS));
        }

        List<CustomerReport.Row> top = report.top(TOP);
        container.addView(CustomerUi.secao(this, palavras.ou("Quem compra mais", "Quem retira mais")));
        if (top.isEmpty()) {
            TextView nada = CustomerUi.vazio(this, "Nenhuma " + palavras.venda + " com " + palavras.um + " " + trecho() + ".");
            ((LinearLayout.LayoutParams) nada.getLayoutParams()).topMargin = 0;
            container.addView(nada);
        } else {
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
                container.addView(CustomerUi.secao(this, palavras.ou("Quem compra menos", "Quem retira menos")));
                for (CustomerReport.Row r : fim) {
                    container.addView(CustomerUi.linha(this, r.name, resumo(r), valor(r),
                            v -> CustomerDetailActivity.open(this, r.uuid)));
                }
            }
        }

        if (!sumidos.isEmpty()) {
            container.addView(CustomerUi.secao(this, palavras.ou("Sem comprar neste período", "Sem retirar neste período")));
            TextView dica = text(palavras.ou("Compraram antes. Vale um contato.", "Retiraram antes, mas não neste período."), R.style.TextAppearance_Estoque_Caption);
            container.addView(dica);
            for (CustomerReport.Row r : sumidos) {
                container.addView(CustomerUi.linha(this, r.name, "Última " + palavras.saida + " em " + data(r.lastPurchaseAt),
                        null, v -> CustomerDetailActivity.open(this, r.uuid)));
            }
        }

        TextView rodape = text("Estornos não entram. Valor pelo preço na hora da saída.",
                R.style.TextAppearance_Estoque_Caption);
        container.addView(CustomerUi.topo(this, rodape, CustomerUi.ANTES_DA_SECAO));
    }

    /** Linha do ranking com barra proporcional ao maior comprador. */
    private View barra(int pos, CustomerReport.Row r, double frac) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        card.setPadding(dp(16), dp(12), dp(16), dp(12));
        CustomerUi.topo(this, card, CustomerUi.ENTRE_ITENS);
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
            valor.setTypeface(null, Typeface.BOLD);
            LinearLayout.LayoutParams vp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            vp.leftMargin = dp(12);
            valor.setLayoutParams(vp);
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
        return Texto.plural(r.purchases, palavras.saida, palavras.saidas) + " · "
                + CurrencyHelper.formatQuantity(r.units) + " un. · última " + dataCurta(r.lastPurchaseAt);
    }

    private String valor(CustomerReport.Row r) {
        return r.value > 0 ? CurrencyHelper.formatCurrency(this, r.value) : null;
    }

    /** "14/12" no ano corrente; com o ano, se for de outro. */
    private String dataCurta(long millis) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        int anoAtual = c.get(java.util.Calendar.YEAR);
        c.setTimeInMillis(millis);
        String formato = c.get(java.util.Calendar.YEAR) == anoAtual ? "dd/MM" : "dd/MM/yyyy";
        return new SimpleDateFormat(formato, Locale.getDefault()).format(new Date(millis));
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
