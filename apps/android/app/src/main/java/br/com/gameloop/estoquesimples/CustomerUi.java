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
        Analytics.track(activity, "customer.limit_reached",
                Analytics.props("origin", origem, "limit", String.valueOf(limite)));
        new AlertDialog.Builder(activity)
                .setTitle("Limite de clientes do plano gratuito")
                .setMessage("O plano gratuito guarda até " + limite + " clientes. No Equipe, "
                        + "o cadastro de clientes é ilimitado — com histórico e relatório de "
                        + "quem compra mais para todos eles.")
                .setPositiveButton("Conhecer o Equipe",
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
        if (novo && !checkLimit(activity, origem)) {
            return;
        }
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(activity, 20);
        box.setPadding(pad, dp(activity, 8), pad, 0);

        TextInputLayout nome = FormValidation.addField(box, "Nome",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        TextInputLayout telefone = FormValidation.addField(box, "Telefone ou WhatsApp (opcional)",
                InputType.TYPE_CLASS_PHONE);
        TextInputLayout email = FormValidation.addField(box, "E-mail (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        TextInputLayout documento = FormValidation.addField(box, "CPF ou CNPJ (opcional)",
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
                .setTitle(novo ? "Novo cliente" : "Editar cliente")
                .setView(scroll)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Salvar", null)
                .create();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(
                    android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        }
        dialog.show();
        if (nome.getEditText() != null) {
            nome.getEditText().requestFocus();
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!FormValidation.required(nome, "Informe o nome do cliente.")) {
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
