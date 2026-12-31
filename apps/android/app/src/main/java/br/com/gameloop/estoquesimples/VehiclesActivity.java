package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Vehicle;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.data.VehicleRepository;
import br.com.gameloop.estoquesimples.sync.CompanyOptions;

/** Caminhões: quanto cada um aguenta e o que já está na carga de hoje. */
public class VehiclesActivity extends BaseActivity {

    private static final int MENU_NOVO = 1;

    public static void open(Context context, String origem) {
        context.startActivity(new Intent(context, VehiclesActivity.class).putExtra("origem", origem));
    }

    private LinearLayout container;
    private boolean contada;
    private Carga carga;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Caminhões");
        }
        container = findViewById(R.id.expiryContainer);
        carga = new Carga(this, (View) container.getParent());
        contada = savedInstanceState != null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
        invalidateOptionsMenu();
    }

    private void render() {
        if (!CustomersActivity.ensureDatabase(this)) {
            container.removeAllViews();
            container.addView(CustomerUi.vazio(this, "Não foi possível abrir o estoque agora."));
            return;
        }
        carga.pedir(() -> {
            synchronized (MainActivity.DB_LOCK) {
                return new VehicleRepository(MainActivity.stock).list();
            }
        }, this::desenhar);
    }

    private void desenhar(List<Vehicle> caminhoes) {
        container.removeAllViews();
        if (!contada) {
            contada = true;
            Analytics.track(this, "vehicles.viewed", Analytics.props("vehicles", caminhoes.size()));
        }
        boolean podeEditar = CompanyOptions.canUseVehicles(this);
        if (!podeEditar) {
            container.addView(VehicleUi.planNotice(this, "O controle de caminhões faz parte do plano "
                    + "Equipe. O que você já cadastrou continua guardado.", "vehicles"));
        }
        if (caminhoes.isEmpty()) {
            container.addView(estadoVazio(podeEditar));
            return;
        }
        for (Vehicle v : caminhoes) {
            container.addView(card(v));
        }
        container.addView(CustomerUi.topo(this, CustomerUi.text(this,
                "A carga soma as saídas de hoje e recomeça a cada dia. Se o caminhão faz mais de uma "
                        + "viagem, use “Começar nova carga” quando ele sair.",
                R.style.TextAppearance_Estoque_Caption), CustomerUi.ENTRE_BLOCOS));
    }

    private View estadoVazio(boolean podeEditar) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int dp8 = CustomerUi.dp(this, 8);
        box.setPadding(dp8, dp8 * 4, dp8, dp8);
        TextView titulo = CustomerUi.text(this, "Cadastre seu primeiro caminhão",
                R.style.TextAppearance_Estoque_Title);
        titulo.setGravity(Gravity.CENTER);
        box.addView(titulo);
        TextView corpo = CustomerUi.text(this, "Informe quantos quilos ele aguenta. Ao dar saída, "
                        + "escolha o caminhão: o app soma a carga e avisa se passar do peso.",
                R.style.TextAppearance_Estoque_Supporting);
        corpo.setGravity(Gravity.CENTER);
        box.addView(CustomerUi.topo(this, corpo, CustomerUi.ENTRE_ITENS));
        if (podeEditar) {
            box.addView(CustomerUi.botaoPrimario(this, "Cadastrar caminhão", v -> novo()));
        }
        return box;
    }

    private View card(Vehicle v) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_surface);
        int p = CustomerUi.dp(this, 16);
        card.setPadding(p, p, p, p);
        CustomerUi.topo(this, card, CustomerUi.ENTRE_BLOCOS);
        card.setClickable(true);
        card.setFocusable(true);
        card.setOnClickListener(x -> VehicleDetailActivity.open(this, v.uuid));

        card.addView(CustomerUi.text(this, v.name, R.style.TextAppearance_Estoque_Section));
        card.addView(CustomerUi.text(this, v.summary(), R.style.TextAppearance_Estoque_Caption));
        card.addView(CustomerUi.topo(this, CustomerUi.text(this, "Carga de hoje: " + VehicleUi.loadText(v),
                R.style.TextAppearance_Estoque_Body), CustomerUi.ENTRE_BLOCOS));
        if (v.maxWeightKg != null) {
            card.addView(VehicleUi.bar(this, v.load.weightKg, v.maxWeightKg));
        }
        double passou = v.overBy();
        TextView resumo = CustomerUi.text(this, passou > 0
                        ? "Passou " + VehicleLoad.kg(passou) + " do limite" : resumo(v.load),
                passou > 0 ? R.style.TextAppearance_Estoque_Body : R.style.TextAppearance_Estoque_Caption);
        if (passou > 0) {
            resumo.setTextColor(BrandStore.color(this, R.color.color_error));
            resumo.setTypeface(null, android.graphics.Typeface.BOLD);
        }
        card.addView(CustomerUi.topo(this, resumo, CustomerUi.ENTRE_ITENS));
        return card;
    }

    static String resumo(VehicleLoad carga) {
        if (carga.items == 0) return "Nada na carga de hoje";
        return Texto.plural(carga.items, "saída", "saídas") + " na carga"
                + (carga.withoutWeight > 0 ? " · " + carga.withoutWeight + " sem peso informado" : "");
    }

    private void novo() {
        VehicleUi.showForm(this, null, uuid -> {
            Feedback.show(this, "Caminhão cadastrado.");
            render();
        });
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        if (CompanyOptions.canUseVehicles(this)) {
            VehicleUi.barIcon(this, menu.add(Menu.NONE, MENU_NOVO, Menu.NONE, "Novo caminhão"),
                    R.drawable.ic_add);
        }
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
}
