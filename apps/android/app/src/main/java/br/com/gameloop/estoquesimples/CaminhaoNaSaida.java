package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.text.InputType;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.android.material.textfield.MaterialAutoCompleteTextView;
import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.List;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.MovementExtras;
import br.com.gameloop.estoquesimples.data.Product;
import br.com.gameloop.estoquesimples.data.ProductRepository;
import br.com.gameloop.estoquesimples.data.Vehicle;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.data.VehicleRepository;

/**
 * Caminhão no diálogo de saída, com a carga atual e como ela fica com este
 * item. Só é montado para quem ligou o controle em Opções.
 *
 * <p>Passar do limite avisa e não bloqueia: quem está no pátio pode ter motivo
 * (peso cadastrado errado, item que ainda vai descer), e impedir a saída
 * deixaria o estoque diferente da realidade.
 */
final class CaminhaoNaSaida {

    private final Activity activity;
    private final TextInputLayout layout;
    private final MaterialAutoCompleteTextView campo;
    private final TextInputLayout pesoLayout;
    private final LinearLayout painel;
    private final EditText quantidade;
    private final Runnable aoMudar;
    /** Peso de uma unidade; nulo quando o cadastro não informa. */
    private final Double porUnidade;
    private List<Vehicle> caminhoes = new ArrayList<>();
    private Vehicle escolhido;
    /** Saída lançada em outro dia não entra na carga de hoje. */
    private boolean contaHoje = true;

    CaminhaoNaSaida(Activity activity, LinearLayout container, String produto, EditText quantidade,
                    Runnable aoMudar) {
        this.activity = activity;
        this.quantidade = quantidade;
        this.aoMudar = aoMudar;
        this.porUnidade = pesoDoProduto(produto);

        layout = new TextInputLayout(activity);
        layout.setHint("Caminhão (opcional)");
        layout.setEndIconMode(TextInputLayout.END_ICON_DROPDOWN_MENU);
        campo = new MaterialAutoCompleteTextView(layout.getContext());
        campo.setInputType(InputType.TYPE_NULL);
        int p = CustomerUi.dp(activity, 16);
        campo.setPadding(p, p, p, p);
        layout.addView(campo);
        container.addView(CustomerUi.topo(activity, layout, 8));

        TextView novo = new TextView(activity);
        novo.setText("+ Cadastrar caminhão");
        novo.setTextColor(BrandStore.color(activity, R.color.color_accent));
        novo.setTypeface(null, android.graphics.Typeface.BOLD);
        novo.setPadding(0, CustomerUi.dp(activity, 8), 0, CustomerUi.dp(activity, 8));
        novo.setOnClickListener(v -> VehicleUi.showForm(activity, null, uuid -> {
            ler();
            for (Vehicle c : caminhoes) {
                if (c.uuid.equals(uuid)) escolher(c);
            }
        }));
        container.addView(novo);

        pesoLayout = FormValidation.addField(container, "Peso desta saída em kg (opcional)",
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        pesoLayout.setHelperText("Para calcular sozinho, informe o peso por unidade no cadastro do produto.");
        pesoLayout.setVisibility(View.GONE);
        painel = new LinearLayout(activity);
        painel.setOrientation(LinearLayout.VERTICAL);
        container.addView(painel);

        // O calendário e a lista são menus: o teclado da quantidade só atrapalha.
        campo.setOnClickListener(v -> CustomListView.esconderTeclado(activity, v));
        campo.setOnItemClickListener((parent, view, pos, id) ->
                escolher(pos == 0 ? null : caminhoes.get(pos - 1)));
        quantidade.addTextChangedListener(new CampoMudou(this::pintar));
        pesoLayout.getEditText().addTextChangedListener(new CampoMudou(this::pintar));
        ler();
    }

    private static Double pesoDoProduto(String nome) {
        synchronized (MainActivity.DB_LOCK) {
            ProductRepository produtos = new ProductRepository(MainActivity.stock);
            Product p = produtos.findByUuid(produtos.findUuidByName(nome));
            return p == null ? null : VehicleLoad.unitWeight(p.unit, p.unitWeightAsNumber());
        }
    }

    private void ler() {
        synchronized (MainActivity.DB_LOCK) {
            caminhoes = new VehicleRepository(MainActivity.stock).list();
        }
        List<String> nomes = new ArrayList<>();
        nomes.add("Sem caminhão");
        for (Vehicle v : caminhoes) {
            nomes.add(v.plate == null ? v.name : v.name + " · " + v.plate);
        }
        campo.setAdapter(new ArrayAdapter<>(activity, android.R.layout.simple_list_item_1, nomes));
        layout.setVisibility(caminhoes.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void escolher(Vehicle v) {
        escolhido = v;
        campo.setText(v == null ? "" : v.name, false);
        pesoLayout.setVisibility(v != null && porUnidade == null ? View.VISIBLE : View.GONE);
        pintar();
    }

    void contaHoje(boolean conta) {
        contaHoje = conta;
        pintar();
    }

    /** Peso desta saída: do produto ou, sem ele, o que a pessoa digitou. */
    private Double peso() {
        if (porUnidade != null) {
            double qtd = CurrencyHelper.parseCurrency(quantidade.getText().toString().trim(), 0);
            return qtd > 0 ? VehicleLoad.weightOf(porUnidade, qtd) : null;
        }
        double kg = VehicleLoad.parseKg(pesoLayout.getEditText().getText().toString().trim(), 0);
        return kg > 0 ? kg : null;
    }

    private double depois() {
        Double peso = peso();
        return escolhido.load.weightKg + (peso == null ? 0d : peso);
    }

    boolean passaDoLimite() {
        return escolhido != null && contaHoje && VehicleLoad.overBy(escolhido.maxWeightKg, depois()) > 0;
    }

    private void pintar() {
        painel.removeAllViews();
        if (escolhido != null && contaHoje) {
            LinearLayout caixa = new LinearLayout(activity);
            caixa.setOrientation(LinearLayout.VERTICAL);
            caixa.setBackgroundResource(R.drawable.bg_surface_muted);
            int p = CustomerUi.dp(activity, 12);
            caixa.setPadding(p, p, p, p);
            caixa.addView(CustomerUi.text(activity, "Carga atual: " + VehicleUi.loadText(escolhido),
                    R.style.TextAppearance_Estoque_Body));
            Double peso = peso();
            if (peso != null) {
                TextView com = CustomerUi.text(activity, "Com esta saída: " + VehicleLoad.kg(depois()),
                        R.style.TextAppearance_Estoque_Body);
                com.setTypeface(null, android.graphics.Typeface.BOLD);
                caixa.addView(com);
            }
            if (escolhido.maxWeightKg != null) {
                caixa.addView(VehicleUi.bar(activity, depois(), escolhido.maxWeightKg));
            }
            painel.addView(CustomerUi.topo(activity, caixa, 8));
            double passa = VehicleLoad.overBy(escolhido.maxWeightKg, depois());
            if (passa > 0) {
                painel.addView(VehicleUi.alert(activity, "Passa " + VehicleLoad.kg(passa)
                        + " do limite. " + escolhido.name + " aguenta "
                        + VehicleLoad.kg(escolhido.maxWeightKg)
                        + ". Diminua a quantidade ou escolha outro caminhão."));
            }
        }
        aoMudar.run();
    }

    boolean temCaminhao() {
        return escolhido != null;
    }

    MovementExtras juntar(MovementExtras base) {
        if (escolhido == null) return base;
        MovementExtras extras = base == null ? new MovementExtras(null, null, null, null, null, null) : base;
        return extras.withVehicle(escolhido.uuid, escolhido.name, peso());
    }
}
