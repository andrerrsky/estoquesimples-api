package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.AutoCompleteTextView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.List;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerRepository;
import br.com.gameloop.estoquesimples.data.LoanRepository;
import br.com.gameloop.estoquesimples.data.MovementExtras;
import br.com.gameloop.estoquesimples.data.Signature;

/**
 * Nome e assinatura de quem retira, no diálogo de saída. Os dois são
 * opcionais em cada saída; assinatura sem nome é recusada. Só é montado para
 * quem ligou a opção em Configurações.
 */
final class AssinaturaNaSaida {

    private final Activity activity;
    private final TextInputLayout layout;
    private final AutoCompleteTextView quem;
    private final Signature assinatura = new Signature();
    private SignatureView quadro;
    private TextView dica;
    private TextView limpar;
    private TextView erro;
    /** Uso interno: quem retira é o funcionário escolhido no campo dele. */
    private final ClienteNaSaida funcionario;

    /** Monta o nome; o quadro vem por último no diálogo ({@link #montarQuadro}). */
    AssinaturaNaSaida(Activity activity, LinearLayout container, ClienteNaSaida cliente) {
        this.activity = activity;
        // Com funcionários cadastrados, um campo só: perguntar "Funcionário" e
        // "Quem está retirando" seria pedir o mesmo nome duas vezes.
        funcionario = Palavras.de(activity).interno ? cliente : null;
        layout = new TextInputLayout(activity);
        layout.setHint("Quem está retirando (opcional)");
        quem = new AutoCompleteTextView(layout.getContext());
        quem.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        quem.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(200)});
        quem.setThreshold(1);
        quem.setSingleLine(true);
        int p = CustomerUi.dp(activity, 16);
        quem.setPadding(p, p, p, p);
        quem.setAdapter(new ClienteNaSaida.SemAcentoAdapter(activity, nomes(activity)));
        quem.addTextChangedListener(new CampoMudou(() -> layout.setError(null)));
        layout.addView(quem);
        container.addView(CustomerUi.topo(activity, layout, 8));
        emprestando(false);
    }

    static List<String> nomes(Activity activity) {
        try {
            synchronized (MainActivity.DB_LOCK) {
                List<String> nomes = new ArrayList<>(new LoanRepository(MainActivity.stock).borrowers());
                if (Palavras.de(activity).interno) {
                    // Os funcionários cadastrados também são sugestão, sem repetir.
                    java.util.Set<String> vistos = new java.util.HashSet<>();
                    for (String nome : nomes) vistos.add(CustomerRepository.fold(nome.trim()));
                    for (Customer c : new CustomerRepository(MainActivity.stock).basicList()) {
                        if (vistos.add(CustomerRepository.fold(c.name.trim()))) nomes.add(c.name);
                    }
                }
                return nomes;
            }
        } catch (RuntimeException e) {
            // Sem as sugestões o campo continua funcionando.
            android.util.Log.w("AssinaturaNaSaida", "nomes não lidos", e);
            return new ArrayList<>();
        }
    }

    void montarQuadro(LinearLayout container) {
        LinearLayout topo = new LinearLayout(activity);
        topo.setGravity(Gravity.CENTER_VERTICAL);
        TextView rotulo = CustomerUi.text(activity, "Assinatura (opcional)", R.style.TextAppearance_Estoque_Body);
        rotulo.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        topo.addView(rotulo);
        limpar = new TextView(activity);
        limpar.setText("Limpar");
        limpar.setTextColor(BrandStore.color(activity, R.color.color_accent));
        limpar.setTypeface(null, android.graphics.Typeface.BOLD);
        limpar.setGravity(Gravity.CENTER);
        limpar.setMinHeight(CustomerUi.dp(activity, 48));
        limpar.setMinWidth(CustomerUi.dp(activity, 48));
        limpar.setPadding(CustomerUi.dp(activity, 12), 0, 0, 0);
        limpar.setVisibility(View.INVISIBLE);
        limpar.setOnClickListener(v -> {
            assinatura.clear();
            quadro.invalidate();
            pintar();
        });
        topo.addView(limpar);
        container.addView(CustomerUi.topo(activity, topo, 8));

        FrameLayout moldura = new FrameLayout(activity);
        quadro = new SignatureView(activity, assinatura, this::pintar);
        moldura.addView(quadro);
        dica = CustomerUi.text(activity, "Assine aqui com o dedo", R.style.TextAppearance_Estoque_Caption);
        dica.setGravity(Gravity.CENTER);
        dica.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        moldura.addView(dica, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        container.addView(moldura);

        erro = CustomerUi.text(activity, "", R.style.TextAppearance_Estoque_Caption);
        erro.setTextColor(androidx.core.content.ContextCompat.getColor(activity, R.color.color_error));
        erro.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        erro.setVisibility(View.GONE);
        container.addView(CustomerUi.topo(activity, erro, 4));
        pintar();
    }

    private void pintar() {
        boolean vazio = assinatura.isEmpty();
        dica.setVisibility(vazio ? View.VISIBLE : View.GONE);
        limpar.setVisibility(vazio ? View.INVISIBLE : View.VISIBLE);
        erro.setVisibility(View.GONE);
        // O nome é opcional até alguém assinar; o rótulo acompanha a regra.
        if (funcionario != null) {
            funcionario.obrigatorio(!vazio);
        } else {
            layout.setHint(vazio ? "Quem está retirando (opcional)" : "Quem está retirando");
            if (vazio) layout.setError(null);
        }
        quadro.setContentDescription(vazio ? "Quadro para assinar com o dedo" : "Assinatura feita");
    }

    /** No empréstimo o nome já foi pedido; perguntar de novo confundiria. */
    void emprestando(boolean sim) {
        layout.setVisibility(sim || funcionario != null ? View.GONE : View.VISIBLE);
    }

    /** Confere o que foi preenchido; o erro fica junto do campo. */
    boolean valido(boolean emprestando) {
        if (!assinatura.isEmpty() && !assinatura.isSigned()) {
            erro.setText("A assinatura ficou curta demais. Assine de novo ou toque em Limpar.");
            erro.setVisibility(View.VISIBLE);
            erro.post(() -> erro.requestRectangleOnScreen(
                    new android.graphics.Rect(0, 0, erro.getWidth(), erro.getHeight())));
            return false;
        }
        if (!emprestando && assinatura.isSigned() && nome().isEmpty()) {
            if (funcionario != null) {
                funcionario.erro("Informe quem está retirando.");
            } else {
                layout.setError("Informe quem está retirando.");
                quem.requestFocus();
            }
            return false;
        }
        return true;
    }

    boolean assinado() {
        return assinatura.isSigned();
    }

    MovementExtras juntar(MovementExtras base) {
        MovementExtras extras = (base == null ? MovementExtras.EMPTY : base)
                .withTaker(nome(), assinatura.isSigned() ? assinatura.toJson() : null);
        return extras.isEmpty() ? base : extras;
    }

    private String nome() {
        return funcionario != null ? funcionario.nomeEscolhido() : quem.getText().toString().trim();
    }
}
