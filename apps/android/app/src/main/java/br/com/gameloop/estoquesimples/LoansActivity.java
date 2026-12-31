package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.MenuItem;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Dias;
import br.com.gameloop.estoquesimples.data.Loan;
import br.com.gameloop.estoquesimples.data.LoanRepository;
import br.com.gameloop.estoquesimples.data.MovementRepository;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.sync.CompanyOptions;

/**
 * Empréstimos: o que está com alguém e ainda não voltou.
 *
 * Aqui só se faz uma coisa: dar baixa. Emprestar é uma saída, feita na Início
 * como qualquer outra.
 */
public class LoansActivity extends BaseActivity {

    /** Cartões desenhados por vez; a lista de devolvidos cresce para sempre. */
    private static final int POR_VEZ = 60;
    private static final String[] FILTROS = {Loan.OPEN, Loan.OVERDUE, Loan.CLOSED};
    private static final String STATE_FILTRO = "filtro";
    private static final String STATE_BUSCA = "busca";
    private static final String STATE_VISIVEIS = "visiveis";

    public static void open(Context context, String origem) {
        context.startActivity(new Intent(context, LoansActivity.class).putExtra("origem", origem));
    }

    private LinearLayout topo;
    private LinearLayout lista;
    private EditText busca;
    private View linhaChips;
    private final TextView[] chips = new TextView[3];
    private String filtro = Loan.OPEN;
    private List<Loan> todos = new ArrayList<>();
    private int visiveis = POR_VEZ;
    private boolean contada;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_expiry);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Empréstimos");
        }
        if (savedInstanceState != null) {
            filtro = savedInstanceState.getString(STATE_FILTRO, Loan.OPEN);
            visiveis = savedInstanceState.getInt(STATE_VISIVEIS, POR_VEZ);
            contada = true;
        }
        LinearLayout container = findViewById(R.id.expiryContainer);
        topo = coluna();
        container.addView(topo);

        busca = new EditText(this);
        busca.setHint("Buscar por pessoa ou item");
        busca.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        busca.setBackgroundResource(R.drawable.bg_search);
        busca.setSingleLine(true);
        busca.setPadding(dp(12), dp(12), dp(12), dp(12));
        busca.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_search, 0, 0, 0);
        busca.setCompoundDrawablePadding(dp(8));
        // O texto de dentro some ao digitar; o leitor de tela precisa do nome.
        busca.setContentDescription("Buscar por pessoa ou item");
        if (savedInstanceState != null) {
            busca.setText(savedInstanceState.getString(STATE_BUSCA));
        }
        busca.addTextChangedListener(new CampoMudou(() -> {
            visiveis = POR_VEZ;
            renderLista();
        }));
        container.addView(CustomerUi.topo(this, busca, CustomerUi.ENTRE_BLOCOS));

        // Rolagem lateral: com fonte grande, os três filtros não cabem na tela.
        android.widget.HorizontalScrollView rolagem = new android.widget.HorizontalScrollView(this);
        rolagem.setHorizontalScrollBarEnabled(false);
        LinearLayout ordens = new LinearLayout(this);
        rolagem.addView(ordens);
        for (int i = 0; i < 3; i++) {
            TextView chip = new TextView(this);
            CustomerUi.chip(chip, dp(11));
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = i < 2 ? dp(6) : 0;
            chip.setLayoutParams(cp);
            final String chave = FILTROS[i];
            chip.setOnClickListener(v -> {
                filtro = chave;
                visiveis = POR_VEZ;
                renderLista();
                // Com fonte grande o filtro tocado pode estar cortado na borda.
                rolagem.smoothScrollTo(Math.max(0, v.getLeft() - dp(24)), 0);
            });
            chips[i] = chip;
            ordens.addView(chip);
        }
        linhaChips = rolagem;
        container.addView(CustomerUi.topo(this, rolagem, CustomerUi.ENTRE_BLOCOS));
        lista = coluna();
        container.addView(lista);
        // A busca não abre o teclado sozinha ao entrar na tela. O foco fica no
        // topo, e não no container: com ele, a rolagem começava no meio.
        topo.setFocusableInTouchMode(true);
        topo.requestFocus();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_FILTRO, filtro);
        outState.putString(STATE_BUSCA, busca.getText().toString());
        outState.putInt(STATE_VISIVEIS, visiveis);
    }

    @Override
    protected void onResume() {
        super.onResume();
        carregar();
    }

    private void carregar() {
        topo.removeAllViews();
        lista.removeAllViews();
        boolean ok = CustomersActivity.ensureDatabase(this);
        if (ok) {
            synchronized (MainActivity.DB_LOCK) {
                todos = new LoanRepository(MainActivity.stock).all();
            }
        }
        boolean vazio = !ok || todos.isEmpty();
        busca.setVisibility(vazio ? View.GONE : View.VISIBLE);
        linhaChips.setVisibility(vazio ? View.GONE : View.VISIBLE);
        if (!ok) {
            topo.addView(CustomerUi.vazio(this, "Não foi possível abrir o estoque agora."));
            return;
        }

        List<Loan> abertos = Loan.filter(todos, Loan.OPEN, "", Dias.hoje());
        int atrasados = Loan.filter(todos, Loan.OVERDUE, "", Dias.hoje()).size();
        if (!contada) {
            contada = true;
            Analytics.track(this, "loans.viewed",
                    Analytics.props("open", abertos.size(), "overdue", atrasados));
        }
        if (!CompanyOptions.canLend(this)) {
            topo.addView(VehicleUi.planNotice(this, "Novos empréstimos fazem parte do plano Equipe. "
                    + "As devoluções do que já saiu continuam funcionando.", "loans"));
        }
        if (vazio) {
            topo.addView(estadoVazio());
            return;
        }
        topo.addView(CustomerUi.tiles(this, new String[][]{
                {String.valueOf(abertos.size()), "Falta devolver"},
                {String.valueOf(atrasados), "Atrasados"},
        }));
        int pessoas = Loan.people(abertos);
        if (pessoas > 0) {
            topo.addView(CustomerUi.topo(this, CustomerUi.text(this,
                    "Com " + Texto.plural(pessoas, "pessoa", "pessoas"),
                    R.style.TextAppearance_Estoque_Caption), CustomerUi.ENTRE_ITENS));
        }
        chips[0].setText("Falta devolver (" + abertos.size() + ")");
        chips[1].setText("Atrasados (" + atrasados + ")");
        chips[2].setText("Devolvidos");
        renderLista();
    }

    private void renderLista() {
        for (int i = 0; i < 3; i++) {
            boolean ativo = FILTROS[i].equals(filtro);
            chips[i].setSelected(ativo);
            chips[i].setTextColor(BrandStore.color(this,
                    ativo ? R.color.color_text_on_brand : R.color.color_text));
        }
        lista.removeAllViews();
        if (todos.isEmpty()) return;
        String termo = busca.getText().toString();
        List<Loan> itens = Loan.filter(todos, filtro, termo, Dias.hoje());
        if (itens.isEmpty()) {
            lista.addView(CustomerUi.vazio(this, !termo.trim().isEmpty() ? "Nada encontrado."
                    : Loan.CLOSED.equals(filtro) ? "O que voltar por inteiro aparece aqui."
                    : Loan.OVERDUE.equals(filtro) ? "Nada atrasado." : "Tudo devolvido."));
            return;
        }
        for (int i = 0; i < Math.min(visiveis, itens.size()); i++) {
            lista.addView(card(itens.get(i)));
        }
        if (itens.size() > visiveis) {
            lista.addView(CustomerUi.mostrarMais(this, itens.size() - visiveis, () -> {
                visiveis += POR_VEZ;
                renderLista();
            }));
        }
    }

    private View estadoVazio() {
        LinearLayout box = coluna();
        box.setPadding(dp(8), dp(32), dp(8), dp(8));
        TextView titulo = CustomerUi.text(this, "Nada emprestado ainda", R.style.TextAppearance_Estoque_Title);
        titulo.setGravity(Gravity.CENTER);
        box.addView(titulo);
        TextView corpo = CustomerUi.text(this, "Dê saída no item e marque “Vai ser devolvido”. "
                + "Ele aparece aqui até voltar.", R.style.TextAppearance_Estoque_Supporting);
        corpo.setGravity(Gravity.CENTER);
        box.addView(CustomerUi.topo(this, corpo, CustomerUi.ENTRE_ITENS));
        return box;
    }

    private View card(Loan e) {
        boolean devolvido = e.pending() <= 0;
        LinearLayout card = coluna();
        card.setBackgroundResource(R.drawable.bg_surface);
        card.setPadding(dp(16), dp(12), dp(16), dp(12));
        CustomerUi.topo(this, card, CustomerUi.ENTRE_ITENS);

        LinearLayout linha = new LinearLayout(this);
        TextView item = CustomerUi.text(this, e.productName, R.style.TextAppearance_Estoque_Section);
        item.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        linha.addView(item);
        TextView qtd = CustomerUi.text(this, quantidade(devolvido ? e.quantity : e.pending(), e.unit),
                R.style.TextAppearance_Estoque_Section);
        LinearLayout.LayoutParams qp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        qp.leftMargin = dp(12);
        qtd.setLayoutParams(qp);
        linha.addView(qtd);
        card.addView(linha);

        TextView quem = CustomerUi.text(this, "Com " + e.loanTo, R.style.TextAppearance_Estoque_Body);
        if (devolvido) quem.setText("Devolvido por " + e.loanTo);
        card.addView(quem);
        StringBuilder sub = new StringBuilder("Saiu em ").append(data(e.when));
        if (devolvido) {
            sub.append(" · voltou em ").append(data(e.lastReturnAt));
        } else if (e.returned > 0) {
            sub.append(" · já voltou ").append(quantidade(e.returned, e.unit))
                    .append(" de ").append(quantidade(e.quantity, e.unit));
        }
        card.addView(CustomerUi.text(this, sub.toString(), R.style.TextAppearance_Estoque_Caption));
        if (e.note != null && !e.note.isEmpty() && !"null".equals(e.note)) {
            card.addView(CustomerUi.text(this, e.note, R.style.TextAppearance_Estoque_Caption));
        }
        if (e.signed) {
            TextView ver = new TextView(this);
            ver.setText("Ver assinatura");
            ver.setContentDescription("Ver assinatura de " + e.loanTo);
            ver.setTextColor(BrandStore.color(this, R.color.color_accent));
            ver.setTypeface(null, Typeface.BOLD);
            ver.setGravity(Gravity.CENTER_VERTICAL);
            ver.setMinHeight(dp(48));
            ver.setOnClickListener(v -> AssinaturaDialog.abrir(this, e.uuid, e.loanTo,
                    e.productName + " · " + quantidade(e.quantity, e.unit) + " · "
                            + new java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", java.util.Locale.getDefault())
                            .format(new java.util.Date(e.when))));
            card.addView(ver);
        }
        if (devolvido) return card;

        LinearLayout rodape = new LinearLayout(this);
        rodape.setGravity(Gravity.CENTER_VERTICAL);
        String hoje = Dias.hoje();
        Integer dias = e.daysLeft(hoje);
        TextView prazo = CustomerUi.text(this, e.dueLabel(hoje)
                + (e.dueOn == null ? "" : " · " + Dias.legivel(e.dueOn)), R.style.TextAppearance_Estoque_Body);
        prazo.setTypeface(null, Typeface.BOLD);
        if (dias != null && dias <= 1) {
            prazo.setTextColor(BrandStore.color(this, dias < 0 ? R.color.color_error : R.color.color_warning));
        }
        prazo.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        rodape.addView(prazo);
        if (e.canReturn()) {
            TextView devolver = new TextView(this, null, 0, R.style.Widget_Estoque_Button_Secondary_Compact);
            devolver.setText("Devolver");
            devolver.setGravity(Gravity.CENTER);
            devolver.setPadding(dp(16), dp(8), dp(16), dp(8));
            devolver.setContentDescription("Devolver " + e.productName + ", com " + e.loanTo);
            devolver.setOnClickListener(v -> devolver(e));
            LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            dp.leftMargin = dp(12);
            devolver.setLayoutParams(dp);
            rodape.addView(devolver);
        }
        card.addView(CustomerUi.topo(this, rodape, CustomerUi.ENTRE_ITENS));
        return card;
    }

    /** Já vem com tudo o que falta; mudar o número devolve em parte. */
    private void devolver(Loan e) {
        LinearLayout box = coluna();
        box.setPadding(dp(20), dp(8), dp(20), 0);
        // Dentro da rolagem, e não em setMessage: com o teclado aberto, o
        // AlertDialog empurraria os botões para fora da tela.
        TextView resumo = CustomerUi.text(this, e.productName + "\nCom " + e.loanTo + " · falta "
                + quantidade(e.pending(), e.unit), R.style.TextAppearance_Estoque_Body);
        resumo.setPadding(dp(4), 0, 0, dp(12));
        box.addView(resumo);
        TextInputLayout qtd = FormValidation.addField(box, "Quantidade devolvida",
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        qtd.setHelperText("Voltou só uma parte? Mude o número: o resto continua na lista.");
        qtd.getEditText().setText(VehicleLoad.editable(e.pending()));
        TextInputLayout obs = FormValidation.addField(box, "Observação (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        CustomerUi.topo(this, obs, 8);
        android.widget.ScrollView rolagem = new android.widget.ScrollView(this);
        rolagem.addView(box);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Registrar devolução")
                .setView(rolagem)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Devolver", null)
                .create();
        FormularioEmDialogo.proteger(dialog);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!dialog.isShowing()) {
                return; // segundo toque enquanto fecha: devolveria duas vezes
            }
            double valor = CurrencyHelper.parseCurrency(qtd.getEditText().getText().toString().trim(), -1);
            if (!FormValidation.check(qtd, valor <= 0, "A quantidade deve ser maior que zero.")
                    || !FormValidation.check(qtd, Unidades.inteira(e.unit) && Unidades.fracionada(valor),
                            Unidades.mensagemFracao(e.unit))
                    || !FormValidation.check(qtd, valor > e.pending(),
                            "Só falta devolver " + quantidade(e.pending(), e.unit) + ".")) {
                return;
            }
            MovementRepository.Result r;
            synchronized (MainActivity.DB_LOCK) {
                r = new MovementRepository(MainActivity.stock)
                        .returnLoan(e.uuid, valor, obs.getEditText().getText().toString().trim());
            }
            if (!r.success) {
                FormValidation.check(qtd, true, r.message);
                return;
            }
            dialog.dismiss();
            Analytics.track(this, "loan.returned", Analytics.props("partial", valor < e.pending()));
            mudou();
            com.google.android.material.snackbar.Snackbar aviso = Feedback.make(this,
                    e.loanTo + " devolveu " + quantidade(valor, e.unit) + ". Estoque agora: "
                            + quantidade(r.newAmount, e.unit) + ".",
                    com.google.android.material.snackbar.Snackbar.LENGTH_LONG);
            if (aviso != null) {
                aviso.setDuration(8000);
                aviso.setAction("Desfazer", x -> desfazer(r.movementUuid));
                aviso.show();
            }
        });
    }

    private void desfazer(String uuid) {
        MovementRepository.Result r;
        synchronized (MainActivity.DB_LOCK) {
            r = new MovementRepository(MainActivity.stock)
                    .cancel(uuid, "Devolução desfeita logo após o registro");
        }
        mudou();
        Feedback.show(this, r.success ? "Devolução desfeita."
                : r.message == null ? "Não foi possível desfazer." : r.message);
    }

    private void mudou() {
        if (MainActivity.instance != null) {
            MainActivity.instance.markListDirty(true);
        }
        carregar();
    }

    private static String quantidade(double valor, String unidade) {
        boolean tem = unidade != null && !unidade.isEmpty() && !"null".equals(unidade);
        return CurrencyHelper.formatQuantity(valor) + (tem ? "\u00a0" + unidade : "");
    }

    private static String data(long millis) {
        return new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(new Date(millis));
    }

    private LinearLayout coluna() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }

    private int dp(int valor) {
        return CustomerUi.dp(this, valor);
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
