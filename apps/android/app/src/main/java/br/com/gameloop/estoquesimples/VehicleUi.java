package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.view.MenuItem;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Vehicle;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.data.VehicleRepository;

/** Pedaços de tela de caminhões usados na lista, no detalhe e na saída. */
final class VehicleUi {

    private VehicleUi() {
    }

    interface Saved {
        void onSaved(String uuid);
    }

    /** Barra da carga: na cor da marca enquanto cabe, vermelha depois do limite. */
    static View bar(Activity activity, double carga, double maximo) {
        LinearLayout trilho = new LinearLayout(activity);
        trilho.setBackground(faixa(activity, BrandStore.color(activity, R.color.color_border)));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, CustomerUi.dp(activity, 8));
        lp.topMargin = CustomerUi.dp(activity, 8);
        trilho.setLayoutParams(lp);
        // A frase ao lado já diz os números; a barra é só desenho.
        trilho.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        float cheio = maximo <= 0 ? 0f : (float) Math.max(0d, Math.min(1d, carga / maximo));
        View parte = new View(activity);
        parte.setBackground(faixa(activity, BrandStore.color(activity,
                carga > maximo ? R.color.color_error : R.color.color_brand)));
        trilho.addView(parte, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, cheio));
        trilho.addView(new View(activity),
                new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f - cheio));
        return trilho;
    }

    private static GradientDrawable faixa(Activity activity, int cor) {
        GradientDrawable d = new GradientDrawable();
        d.setCornerRadius(CustomerUi.dp(activity, 4));
        d.setColor(cor);
        return d;
    }

    /** "5.200 kg de 8.000 kg", com "pelo menos" quando alguma saída não tem peso. */
    static String loadText(Vehicle v) {
        String carga = VehicleLoad.kg(v.load.weightKg);
        if (v.load.withoutWeight > 0) carga = "pelo menos " + carga;
        return v.maxWeightKg == null ? carga : carga + " de " + VehicleLoad.kg(v.maxWeightKg);
    }

    /** Aviso em caixa vermelha: chama atenção sem impedir nada. */
    static TextView alert(Activity activity, String texto) {
        TextView t = CustomerUi.text(activity, texto, R.style.TextAppearance_Estoque_Body);
        t.setBackgroundResource(R.drawable.bg_message_error);
        int p = CustomerUi.dp(activity, 12);
        t.setPadding(p, p, p, p);
        return CustomerUi.topo(activity, t, CustomerUi.ENTRE_BLOCOS);
    }

    /** Convite em cartão clicável, para quem ligou a opção e ficou sem o plano. */
    static View planNotice(Activity activity, String texto, String origem) {
        return CustomerUi.linha(activity, texto, "Conhecer o plano Equipe", null,
                v -> SubscriptionActivity.open(activity, origem));
    }

    /** Ícone de ação na barra: os desenhos são escuros, e a barra é da cor da marca. */
    static void barIcon(Activity activity, MenuItem item, int icone) {
        item.setIcon(icone);
        if (item.getIcon() != null) {
            android.graphics.drawable.Drawable d = item.getIcon().mutate();
            d.setTint(BrandStore.color(activity, R.color.color_text_on_brand));
            item.setIcon(d);
        }
        item.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
    }

    static void showForm(Activity activity, Vehicle existente, Saved callback) {
        boolean novo = existente == null;
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = CustomerUi.dp(activity, 20);
        box.setPadding(pad, CustomerUi.dp(activity, 8), pad, 0);

        TextInputLayout nome = FormValidation.addField(box, "Nome",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        nome.setHelperText("Ex.: Mercedes azul");
        TextInputLayout maximo = FormValidation.addField(box, "Peso máximo em kg (opcional)",
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        maximo.setHelperText("Quanto ele aguenta de carga");
        TextInputLayout placa = FormValidation.addField(box, "Placa (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
        TextInputLayout obs = FormValidation.addField(box, "Observação (opcional)",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                        | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        for (TextInputLayout campo : new TextInputLayout[]{maximo, placa, obs}) {
            CustomerUi.topo(activity, campo, 8);
        }
        limite(nome, 200);
        limite(placa, 20);
        limite(obs, 500);
        if (!novo) {
            nome.getEditText().setText(existente.name);
            if (existente.maxWeightKg != null) {
                maximo.getEditText().setText(VehicleLoad.editable(existente.maxWeightKg));
            }
            placa.getEditText().setText(existente.plate);
            obs.getEditText().setText(existente.note);
        }

        android.widget.ScrollView scroll = new android.widget.ScrollView(activity);
        scroll.addView(box);
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle(novo ? "Novo caminhão" : "Editar caminhão")
                .setView(scroll)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Salvar", null)
                .create();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(
                    android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                            | android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        FormularioEmDialogo.proteger(dialog);
        dialog.show();
        nome.getEditText().requestFocus();
        nome.getEditText().setSelection(nome.getEditText().length());
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!dialog.isShowing()) {
                return; // segundo toque enquanto fecha: cadastraria dois
            }
            if (!FormValidation.required(nome, "Informe o nome do caminhão.")) {
                return;
            }
            String pesoTxt = texto(maximo);
            double peso = VehicleLoad.parseKg(pesoTxt, -1);
            if (!FormValidation.check(maximo, !pesoTxt.isEmpty() && peso <= 0,
                    "O peso máximo deve ser maior que zero.")) {
                return;
            }
            Vehicle draft = Vehicle.draft(novo ? null : existente.uuid, texto(nome), texto(placa),
                    pesoTxt.isEmpty() ? null : Double.valueOf(peso), texto(obs));
            String uuid;
            synchronized (MainActivity.DB_LOCK) {
                uuid = new VehicleRepository(MainActivity.stock).save(draft);
            }
            if (uuid == null) {
                FormValidation.check(nome, true, "Não foi possível salvar. Tente de novo.");
                return;
            }
            if (novo) {
                Analytics.track(activity, "vehicle.created",
                        Analytics.props("has_limit", draft.maxWeightKg != null));
            }
            dialog.dismiss();
            callback.onSaved(uuid);
        });
    }

    private static void limite(TextInputLayout campo, int maximo) {
        campo.getEditText().setFilters(new android.text.InputFilter[]{
                new android.text.InputFilter.LengthFilter(maximo)});
    }

    private static String texto(TextInputLayout campo) {
        EditText e = campo.getEditText();
        return e == null ? "" : e.getText().toString().trim();
    }
}
