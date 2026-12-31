package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerRepository;
import br.com.gameloop.estoquesimples.data.Periodo;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;

/**
 * Pedaços de tela de clientes usados em mais de um lugar: o formulário de
 * cadastro (lista, ficha e "Cadastrar" direto da saída), o avatar com as
 * iniciais e a regra do teto do plano gratuito.
 */
public final class CustomerUi {

    private CustomerUi() {
    }

    /** Recebe o cliente depois de gravado. */
    public interface Saved {
        void onSaved(String uuid, String name);
    }

    /**
     * Pode cadastrar mais um? Se não, abre a assinatura explicando o motivo
     * e devolve {@code false}. Editar nunca passa por aqui.
     */
    public static boolean checkLimit(Activity activity, String origem) {
        int limite = new EntitlementManager(activity).customerLimit();
        if (limite == EntitlementManager.SEM_LIMITE) {
            return true;
        }
        int atual;
        synchronized (MainActivity.DB_LOCK) {
            atual = new CustomerRepository(MainActivity.stock).count();
        }
        if (atual < limite) {
            return true;
        }
        Palavras palavras = Palavras.de(activity);
        Analytics.track(activity, "customer.limit_reached",
                Analytics.props("origin", origem, "limit", String.valueOf(limite)));
        new AlertDialog.Builder(activity)
                .setTitle("Limite do plano gratuito")
                .setMessage("O gratuito guarda até " + limite + " " + palavras.varios
                        + ". No Equipe, " + palavras.varios + " sem limite.")
                .setPositiveButton("Ver o Equipe",
                        (d, w) -> SubscriptionActivity.open(activity, "customer_limit"))
                .setNegativeButton("Agora não", null)
                .show();
        return false;
    }

    /**
     * Formulário de cadastro ou edição.
     *
     * @param existente  cliente a editar, ou {@code null} para um novo
     * @param nomeInicial nome já digitado (vindo da saída), ou {@code null}
     */
    public static void showForm(Activity activity, Customer existente, String nomeInicial,
                                String origem, Saved callback) {
        boolean novo = existente == null;
        Palavras palavras = Palavras.de(activity);
        if (novo && !checkLimit(activity, origem)) {
            return;
        }
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(activity, 20);
        box.setPadding(pad, dp(activity, 8), pad, 0);

        TextInputLayout nome = FormValidation.addField(box, "Nome",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        TextInputLayout telefone = FormValidation.addField(box, "Telefone (opcional)",
                InputType.TYPE_CLASS_PHONE);
        TextInputLayout email = FormValidation.addField(box, "E-mail (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        TextInputLayout documento = FormValidation.addField(box, palavras.ou("CPF ou CNPJ (opcional)", "CPF (opcional)"),
                InputType.TYPE_CLASS_TEXT);
        TextInputLayout obs = FormValidation.addField(box, "Observação (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                        | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        for (TextInputLayout campo : new TextInputLayout[]{telefone, email, documento, obs}) {
            LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) campo.getLayoutParams();
            lp.topMargin = dp(activity, 8);
            campo.setLayoutParams(lp);
        }

        if (!novo) {
            set(nome, existente.name);
            set(telefone, existente.phone);
            set(email, existente.email);
            set(documento, existente.document);
            set(obs, existente.note);
        } else if (nomeInicial != null) {
            set(nome, nomeInicial.trim());
        }

        android.widget.ScrollView scroll = new android.widget.ScrollView(activity);
        scroll.addView(box);

        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle((novo ? "Novo " : "Editar ") + palavras.um)
                .setView(scroll)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Salvar", null)
                .create();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(
                    android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        }
        FormularioEmDialogo.proteger(dialog);
        dialog.show();
        if (nome.getEditText() != null) {
            nome.getEditText().requestFocus();
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!dialog.isShowing()) {
                return; // segundo toque enquanto fecha: cadastraria dois
            }
            if (!FormValidation.required(nome, "Informe o nome do " + palavras.um + ".")) {
                return;
            }
            String emailTxt = text(email);
            if (!FormValidation.check(email, !emailTxt.isEmpty()
                            && !android.util.Patterns.EMAIL_ADDRESS.matcher(emailTxt).matches(),
                    "E-mail inválido.")) {
                return;
            }
            Customer draft = Customer.draft(novo ? null : existente.uuid, text(nome),
                    text(telefone), emailTxt, text(documento), text(obs));
            String uuid;
            synchronized (MainActivity.DB_LOCK) {
                uuid = new CustomerRepository(MainActivity.stock).save(draft);
            }
            if (uuid == null) {
                FormValidation.check(nome, true, "Não foi possível salvar. Tente de novo.");
                return;
            }
            Analytics.track(activity, novo ? "customer.created" : "customer.updated",
                    Analytics.props("origin", origem));
            dialog.dismiss();
            if (callback != null) {
                callback.onSaved(uuid, draft.name.trim());
            }
        });
    }

    /** Círculo com as iniciais, na cor da marca. */
    public static TextView avatar(Activity activity, String name, int sizeDp) {
        TextView view = new TextView(activity);
        int size = dp(activity, sizeDp);
        view.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        view.setGravity(Gravity.CENTER);
        view.setText(Customer.initials(name));
        view.setTextColor(BrandStore.color(activity, R.color.color_text_on_brand));
        view.setTypeface(null, Typeface.BOLD);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeDp >= 56 ? 22 : 15);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(BrandStore.color(activity, R.color.color_brand));
        view.setBackground(bg);
        return view;
    }

    // ------------------------------------------------------------------
    // Blocos das telas de clientes, com um espaçamento só:
    //   16 dp dentro dos cartões, 12 dp entre blocos, 8 dp entre itens de
    //   lista e entre o título de uma seção e o conteúdo, 24 dp antes de
    //   cada seção e 16 dp acima de botões.
    // ------------------------------------------------------------------

    static final int ENTRE_BLOCOS = 12;
    static final int ENTRE_ITENS = 8;
    static final int ANTES_DA_SECAO = 24;
    static final int ACIMA_DO_BOTAO = 16;

    /** Botão do fim de uma lista cortada, com alvo de 48 dp. */
    static TextView mostrarMais(Activity activity, int faltam, Runnable acao) {
        TextView mais = text(activity, "Mostrar mais (" + faltam + ")",
                R.style.TextAppearance_Estoque_Section);
        mais.setTextColor(BrandStore.color(activity, R.color.color_accent));
        mais.setGravity(Gravity.CENTER);
        mais.setMinHeight(dp(activity, 48));
        mais.setOnClickListener(v -> acao.run());
        return topo(activity, mais, ENTRE_ITENS);
    }

    /** Chip de filtro: 48 dp para o dedo, com o desenho menor. */
    static void chip(TextView chip, int lados) {
        chip.setBackgroundResource(R.drawable.bg_chip_toggle_touch);
        chip.setPadding(lados, 0, lados, 0);
        chip.setGravity(Gravity.CENTER);
        chip.setMinHeight(dp((Activity) chip.getContext(), 48));
        chip.setTypeface(null, Typeface.BOLD);
    }

    private static final String STATE_PERIODO = "periodo";

    static void salvarPeriodo(android.os.Bundle estado, Periodo periodo) {
        estado.putString(STATE_PERIODO, periodo.chave);
        estado.putLong(STATE_PERIODO + "_desde", periodo.desde);
        estado.putLong(STATE_PERIODO + "_ate", periodo.ate);
    }

    /** O período guardado, inclusive o intervalo de datas; sem nada guardado, {@code padrao}. */
    static Periodo lerPeriodo(android.os.Bundle estado, Periodo padrao) {
        String chave = estado == null ? null : estado.getString(STATE_PERIODO);
        if (chave == null) {
            return padrao;
        }
        java.util.TimeZone fuso = java.util.TimeZone.getDefault();
        if (!Periodo.DATAS.equals(chave)) {
            return Periodo.atalho(chave, System.currentTimeMillis(), fuso);
        }
        java.util.Calendar a = java.util.Calendar.getInstance(fuso);
        a.setTimeInMillis(estado.getLong(STATE_PERIODO + "_desde"));
        java.util.Calendar b = java.util.Calendar.getInstance(fuso);
        b.setTimeInMillis(estado.getLong(STATE_PERIODO + "_ate"));
        return Periodo.datas(a.get(java.util.Calendar.YEAR), a.get(java.util.Calendar.MONTH) + 1,
                a.get(java.util.Calendar.DAY_OF_MONTH), b.get(java.util.Calendar.YEAR),
                b.get(java.util.Calendar.MONTH) + 1, b.get(java.util.Calendar.DAY_OF_MONTH), fuso);
    }

    /** Texto em largura total. */
    static TextView text(Activity activity, String value, int style) {
        TextView view = new TextView(activity);
        view.setTextAppearance(style);
        view.setText(value);
        view.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return view;
    }

    /** Afasta a vista do bloco de cima. */
    static <V extends android.view.View> V topo(Activity activity, V view, int dp) {
        LinearLayout.LayoutParams lp = view.getLayoutParams() instanceof LinearLayout.LayoutParams
                ? (LinearLayout.LayoutParams) view.getLayoutParams()
                : new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(activity, dp);
        view.setLayoutParams(lp);
        return view;
    }

    /** Título de seção ("Quem compra mais"). */
    static TextView secao(Activity activity, String titulo) {
        TextView t = text(activity, titulo, R.style.TextAppearance_Estoque_Section);
        t.setPadding(0, dp(activity, ANTES_DA_SECAO), 0, dp(activity, ENTRE_ITENS));
        return t;
    }

    /**
     * Grade de números em duas colunas, com 8 dp só entre os cartões (a borda
     * direita alinha com o resto da tela). Cada par é {valor, rótulo}.
     */
    static LinearLayout tiles(Activity activity, String[][] pares) {
        LinearLayout grade = new LinearLayout(activity);
        grade.setOrientation(LinearLayout.VERTICAL);
        topo(activity, grade, ENTRE_BLOCOS);
        for (int i = 0; i < pares.length; i += 2) {
            LinearLayout linha = new LinearLayout(activity);
            linha.setOrientation(LinearLayout.HORIZONTAL);
            linha.setBaselineAligned(false);
            if (i > 0) topo(activity, linha, ENTRE_ITENS);
            linha.addView(tile(activity, pares[i][0], pares[i][1], false));
            if (i + 1 < pares.length) {
                linha.addView(tile(activity, pares[i + 1][0], pares[i + 1][1], true));
            }
            grade.addView(linha);
        }
        return grade;
    }

    private static android.view.View tile(Activity activity, String valor, String rotulo, boolean direita) {
        LinearLayout t = new LinearLayout(activity);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setBackgroundResource(R.drawable.bg_surface);
        int p = dp(activity, 16);
        t.setPadding(p, dp(activity, 12), p, dp(activity, 12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1f);
        if (direita) lp.leftMargin = dp(activity, ENTRE_ITENS);
        t.setLayoutParams(lp);
        TextView r = text(activity, rotulo, R.style.TextAppearance_Estoque_Caption);
        t.addView(r);
        TextView v = text(activity, valor, R.style.TextAppearance_Estoque_Section);
        v.setMaxLines(1);
        v.setEllipsize(android.text.TextUtils.TruncateAt.END);
        v.setPadding(0, dp(activity, 2), 0, 0);
        t.addView(v);
        return t;
    }

    /** Cartão de lista: título em negrito, detalhe embaixo e valor à direita. */
    static LinearLayout linha(Activity activity, String titulo, String detalhe, String valor,
                              android.view.View.OnClickListener click) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackgroundResource(R.drawable.bg_surface);
        int p = dp(activity, 16);
        row.setPadding(p, dp(activity, 12), p, dp(activity, 12));
        topo(activity, row, ENTRE_ITENS);
        if (click != null) {
            row.setClickable(true);
            row.setFocusable(true);
            row.setOnClickListener(click);
        }
        LinearLayout textos = new LinearLayout(activity);
        textos.setOrientation(LinearLayout.VERTICAL);
        textos.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        TextView t = text(activity, titulo, R.style.TextAppearance_Estoque_Body);
        t.setTypeface(null, Typeface.BOLD);
        t.setMaxLines(2);
        t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        textos.addView(t);
        if (detalhe != null) {
            TextView d = text(activity, detalhe, R.style.TextAppearance_Estoque_Caption);
            d.setPadding(0, dp(activity, 2), 0, 0);
            textos.addView(d);
        }
        row.addView(textos);
        if (valor != null) {
            TextView v = text(activity, valor, R.style.TextAppearance_Estoque_Body);
            v.setTypeface(null, Typeface.BOLD);
            LinearLayout.LayoutParams vp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            vp.leftMargin = dp(activity, 12);
            v.setLayoutParams(vp);
            row.addView(v);
        }
        return row;
    }

    /** Botão primário em largura total, afastado do texto de cima. */
    static TextView botaoPrimario(Activity activity, String rotulo, android.view.View.OnClickListener click) {
        TextView b = new TextView(activity, null, 0, R.style.Widget_Estoque_Button_Primary);
        b.setText(rotulo);
        b.setGravity(Gravity.CENTER);
        b.setOnClickListener(click);
        topo(activity, b, ACIMA_DO_BOTAO);
        return b;
    }

    /** Aviso de lista vazia: texto curto, centralizado, com respiro. */
    static TextView vazio(Activity activity, String texto) {
        TextView t = text(activity, texto, R.style.TextAppearance_Estoque_Supporting);
        t.setGravity(Gravity.CENTER);
        int p = dp(activity, 16);
        t.setBackgroundResource(R.drawable.bg_surface);
        t.setPadding(p, dp(activity, 20), p, dp(activity, 20));
        topo(activity, t, ENTRE_BLOCOS);
        return t;
    }

    private static void set(TextInputLayout layout, String value) {
        EditText e = layout.getEditText();
        if (e != null && value != null) {
            e.setText(value);
            e.setSelection(e.getText().length());
        }
    }

    private static String text(TextInputLayout layout) {
        EditText e = layout.getEditText();
        return e == null ? "" : e.getText().toString().trim();
    }

    static int dp(Activity activity, int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
    }
}
