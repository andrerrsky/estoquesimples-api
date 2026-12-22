package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.app.DatePickerDialog;
import android.text.InputType;
import android.view.View;
import android.widget.AutoCompleteTextView;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Dias;
import br.com.gameloop.estoquesimples.data.LoanRepository;
import br.com.gameloop.estoquesimples.data.MovementExtras;

/**
 * "Vai ser devolvido" no diálogo de saída. Um toque só: desmarcado, a saída é
 * a de sempre; marcado, pergunta quem está levando e, se quiser, até quando.
 * Só é montado para quem ligou o controle em Opções.
 */
final class EmprestimoNaSaida {

    private final Activity activity;
    private final CheckBox marca;
    private final LinearLayout campos;
    private final TextInputLayout layout;
    private final AutoCompleteTextView quem;
    private final TextView prazo;
    private String devolverAte;

    EmprestimoNaSaida(Activity activity, LinearLayout container, Runnable aoMudar) {
        this.activity = activity;
        marca = new CheckBox(activity);
        marca.setText("Vai ser devolvido");
        marca.setMinHeight(CustomerUi.dp(activity, 48));
        marca.setTextAppearance(R.style.TextAppearance_Estoque_Body);
        container.addView(CustomerUi.topo(activity, marca, 4));

        campos = new LinearLayout(activity);
        campos.setOrientation(LinearLayout.VERTICAL);
        campos.setVisibility(View.GONE);
        campos.addView(CustomerUi.text(activity, "Empréstimo: sai do estoque, mas não conta como venda.",
                R.style.TextAppearance_Estoque_Caption));

        List<String> nomes = new ArrayList<>();
        try {
            synchronized (MainActivity.DB_LOCK) {
                nomes = new LoanRepository(MainActivity.stock).borrowers();
            }
        } catch (RuntimeException e) {
            // Sem as sugestões o campo continua funcionando.
            android.util.Log.w("EmprestimoNaSaida", "nomes não lidos", e);
        }
        layout = new TextInputLayout(activity);
        layout.setHint("Quem está levando");
        quem = new AutoCompleteTextView(layout.getContext());
        quem.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        quem.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(200)});
        quem.setThreshold(1);
        quem.setSingleLine(true);
        int p = CustomerUi.dp(activity, 16);
        quem.setPadding(p, p, p, p);
        quem.setAdapter(new ClienteNaSaida.SemAcentoAdapter(activity, nomes));
        layout.addView(quem);
        campos.addView(CustomerUi.topo(activity, layout, 8));

        prazo = new TextView(activity);
        prazo.setTextColor(BrandStore.color(activity, R.color.color_accent));
        prazo.setTypeface(null, android.graphics.Typeface.BOLD);
        prazo.setGravity(android.view.Gravity.CENTER_VERTICAL);
        prazo.setMinHeight(CustomerUi.dp(activity, 48));
        prazo.setOnClickListener(v -> escolherPrazo());
        campos.addView(prazo);
        pintarPrazo();
        container.addView(campos);

        marca.setOnCheckedChangeListener((view, marcado) -> {
            campos.setVisibility(marcado ? View.VISIBLE : View.GONE);
            layout.setError(null);
            if (marcado) quem.requestFocus();
            aoMudar.run();
        });
        quem.addTextChangedListener(new CampoMudou(() -> layout.setError(null)));
    }

    boolean marcado() {
        return marca.isChecked();
    }

    /** O empréstimo informado, ou {@code null} com o erro já no campo. */
    MovementExtras lido() {
        String nome = quem.getText().toString().trim();
        if (nome.isEmpty()) {
            layout.setError("Informe quem está levando.");
            quem.requestFocus();
            return null;
        }
        return MovementExtras.loan(nome, devolverAte);
    }

    private void pintarPrazo() {
        prazo.setText(devolverAte == null ? "Devolver até: sem data · escolher"
                : "Devolver até: " + Dias.legivel(devolverAte) + " · alterar");
    }

    private void escolherPrazo() {
        CustomListView.esconderTeclado(activity, prazo);
        Calendar cal = Calendar.getInstance();
        if (devolverAte != null) {
            cal.set(Integer.parseInt(devolverAte.substring(0, 4)),
                    Integer.parseInt(devolverAte.substring(5, 7)) - 1,
                    Integer.parseInt(devolverAte.substring(8, 10)));
        }
        DatePickerDialog picker = new DatePickerDialog(activity, (dp, y, m, d) -> {
            devolverAte = String.format(Locale.US, "%04d-%02d-%02d", y, m + 1, d);
            pintarPrazo();
        }, cal.get(Calendar.YEAR), cal.get(Calendar.MONTH), cal.get(Calendar.DAY_OF_MONTH));
        picker.getDatePicker().setMinDate(System.currentTimeMillis());
        if (devolverAte != null) {
            picker.setButton(DatePickerDialog.BUTTON_NEUTRAL, "Sem data", (d, w) -> {
                devolverAte = null;
                pintarPrazo();
            });
        }
        CustomListView.pintarBotoes(activity, picker);
        picker.show();
    }
}
