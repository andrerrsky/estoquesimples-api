package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.data.Vehicle;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.data.VehicleRepository;
import br.com.gameloop.estoquesimples.sync.CompanyOptions;

/** O que está em cima do caminhão agora, saída por saída. */
public class VehicleDetailActivity extends BaseActivity {

    private static final String EXTRA_ID = "caminhao";
    private static final int MENU_EDITAR = 1;
    private static final int MENU_EXCLUIR = 2;

    public static void open(Context context, String uuid) {
        context.startActivity(new Intent(context, VehicleDetailActivity.class).putExtra(EXTRA_ID, uuid));
    }

    private LinearLayout container;
    private Vehicle caminhao;
    /** Saídas desenhadas por vez. */
    private static final int POR_VEZ = 60;
    private int visiveis = POR_VEZ;
    private Carga leitura;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Caminhão");
        }
        container = findViewById(R.id.expiryContainer);
        leitura = new Carga(this, (android.view.View) container.getParent());
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private void render() {
        String uuid = getIntent().getStringExtra(EXTRA_ID);
        if (uuid == null || !CustomersActivity.ensureDatabase(this)) {
            sair("Não foi possível abrir o estoque agora.");
            return;
        }
        leitura.pedir(() -> {
            synchronized (MainActivity.DB_LOCK) {
                VehicleRepository repo = new VehicleRepository(MainActivity.stock);
                Vehicle lido = repo.get(uuid);
                return new android.util.Pair<>(lido, lido == null
                        ? null : repo.loadItems(uuid, lido.loadStartedAt));
            }
        }, lidos -> {
            caminhao = lidos.first;
            if (caminhao == null) {
                // Excluído em outro aparelho: fechar sem dizer nada parecia defeito.
                sair("Este caminhão não está mais na lista.");
                return;
            }
            desenhar(lidos.second);
        });
    }

    private void sair(String motivo) {
        android.widget.Toast.makeText(this, motivo, android.widget.Toast.LENGTH_LONG).show();
        finish();
    }

    private void desenhar(List<VehicleLoad.Item> itens) {
        container.removeAllViews();
        container.addView(CustomerUi.text(this, caminhao.name, R.style.TextAppearance_Estoque_Title));
        container.addView(CustomerUi.text(this, caminhao.summary(), R.style.TextAppearance_Estoque_Caption));
        if (caminhao.note != null) {
            container.addView(CustomerUi.topo(this, CustomerUi.text(this, caminhao.note,
                    R.style.TextAppearance_Estoque_Body_Muted), CustomerUi.ENTRE_ITENS));
        }

        LinearLayout carga = new LinearLayout(this);
        carga.setOrientation(LinearLayout.VERTICAL);
        carga.setBackgroundResource(R.drawable.bg_surface);
        int p = CustomerUi.dp(this, 16);
        carga.setPadding(p, p, p, p);
        carga.addView(CustomerUi.text(this, "Carga de hoje", R.style.TextAppearance_Estoque_Caption));
        carga.addView(CustomerUi.text(this, VehicleUi.loadText(caminhao), R.style.TextAppearance_Estoque_Section));
        if (caminhao.maxWeightKg != null) {
            carga.addView(VehicleUi.bar(this, caminhao.load.weightKg, caminhao.maxWeightKg));
        }
        container.addView(CustomerUi.topo(this, carga, CustomerUi.ENTRE_BLOCOS));
        if (caminhao.overBy() > 0) {
            container.addView(VehicleUi.alert(this,
                    "Passou " + VehicleLoad.kg(caminhao.overBy()) + " do limite."));
        }

        if (itens.isEmpty()) {
            container.addView(CustomerUi.vazio(this, "Nada na carga de hoje.\nNa saída, escolha "
                    + caminhao.name + " no campo Caminhão."));
            return;
        }
        if (CompanyOptions.canUseVehicles(this)) {
            TextView nova = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Secondary);
            nova.setText("Começar nova carga");
            nova.setGravity(android.view.Gravity.CENTER);
            nova.setOnClickListener(v -> novaCarga());
            container.addView(CustomerUi.topo(this, nova, CustomerUi.ACIMA_DO_BOTAO));
        }
        container.addView(CustomerUi.secao(this, VehiclesActivity.resumo(caminhao.load)));
        SimpleDateFormat hora = new SimpleDateFormat("dd/MM HH:mm", Locale.getDefault());
        int n = Math.min(visiveis, itens.size());
        for (VehicleLoad.Item i : itens.subList(0, n)) {
            boolean unidade = i.unit != null && !i.unit.isEmpty() && !"null".equals(i.unit);
            container.addView(CustomerUi.linha(this,
                    i.productName == null ? "(produto removido)" : i.productName,
                    CurrencyHelper.formatQuantity(i.quantity) + (unidade ? "\u00a0" + i.unit : "")
                            + " · " + hora.format(new Date(i.when))
                            + (i.customerName == null ? "" : " · " + i.customerName),
                    i.weightKg == null ? "Sem peso" : VehicleLoad.kg(i.weightKg), null));
        }
        if (n < itens.size()) {
            container.addView(CustomerUi.mostrarMais(this, itens.size() - n, () -> {
                visiveis += POR_VEZ;
                desenhar(itens);
            }));
        }
    }

    private void novaCarga() {
        new AlertDialog.Builder(this)
                .setTitle("Começar nova carga?")
                .setMessage("As próximas saídas de " + caminhao.name + " contam do zero. O que já saiu ("
                        + VehicleLoad.kg(caminhao.load.weightKg) + ") continua no histórico.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Começar nova carga", (d, w) -> {
                    boolean ok;
                    synchronized (MainActivity.DB_LOCK) {
                        ok = new VehicleRepository(MainActivity.stock).startLoad(caminhao.uuid);
                    }
                    if (ok) Analytics.track(this, "vehicle.load_started", null);
                    render();
                    Feedback.show(this, ok ? "Carga zerada." : "Não foi possível começar a carga agora.");
                })
                .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        if (CompanyOptions.canUseVehicles(this)) {
            VehicleUi.barIcon(this, menu.add(Menu.NONE, MENU_EDITAR, Menu.NONE, "Editar"),
                    R.drawable.ic_edit);
        }
        menu.add(Menu.NONE, MENU_EXCLUIR, Menu.NONE, "Excluir caminhão")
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
        if (id == MENU_EDITAR && caminhao != null) {
            VehicleUi.showForm(this, caminhao, uuid -> render());
            return true;
        }
        if (id == MENU_EXCLUIR && caminhao != null) {
            new AlertDialog.Builder(this)
                    .setTitle("Excluir " + caminhao.name + "?")
                    .setMessage("Sai da lista. As saídas feitas com ele continuam no histórico.")
                    .setNegativeButton("Cancelar", null)
                    .setPositiveButton("Excluir", (d, w) -> {
                        boolean ok;
                        synchronized (MainActivity.DB_LOCK) {
                            ok = new VehicleRepository(MainActivity.stock).delete(caminhao.uuid);
                        }
                        if (ok) finish();
                        else Feedback.show(this, "Não foi possível excluir agora.");
                    })
                    .show();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
