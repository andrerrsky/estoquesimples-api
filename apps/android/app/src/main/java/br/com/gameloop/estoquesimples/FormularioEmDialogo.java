package br.com.gameloop.estoquesimples;

import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.EditText;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;

/**
 * Diálogo com campos: um toque fora não fecha, e o Voltar pergunta antes de
 * jogar fora o que foi digitado ou assinado. "Cancelar" continua fechando
 * direto: é um botão, não um gesto que escapa.
 */
final class FormularioEmDialogo {

    private FormularioEmDialogo() {
    }

    static void proteger(AlertDialog dialog) {
        dialog.setCanceledOnTouchOutside(false);
        if (dialog.getWindow() == null) {
            return;
        }
        final View raiz = dialog.getWindow().getDecorView();
        final String[] inicio = {null};
        // Depois de a tela preencher os campos: só conta o que a pessoa mudou.
        raiz.post(() -> inicio[0] = conteudo(raiz));
        dialog.getOnBackPressedDispatcher().addCallback(dialog, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (inicio[0] == null || inicio[0].equals(conteudo(raiz))) {
                    dialog.cancel();
                } else {
                    perguntar(dialog);
                }
            }
        });
    }

    private static void perguntar(AlertDialog formulario) {
        AlertDialog pergunta = new AlertDialog.Builder(formulario.getContext())
                .setTitle("Descartar?")
                .setMessage("O que você digitou será perdido.")
                .setPositiveButton("Descartar", (d, w) -> formulario.cancel())
                .setNegativeButton("Continuar editando", null)
                .show();
        Button descartar = pergunta.getButton(AlertDialog.BUTTON_POSITIVE);
        if (descartar != null) {
            descartar.setTextColor(ContextCompat.getColor(formulario.getContext(), R.color.color_error));
        }
    }

    /** Textos, marcações e assinatura, na ordem da tela. */
    private static String conteudo(View view) {
        StringBuilder tudo = new StringBuilder();
        juntar(view, tudo);
        return tudo.toString();
    }

    private static void juntar(View view, StringBuilder tudo) {
        if (view instanceof EditText) {
            tudo.append(((EditText) view).getText()).append('\n');
        } else if (view instanceof CompoundButton) {
            tudo.append(((CompoundButton) view).isChecked()).append('\n');
        } else if (view instanceof SignatureView) {
            tudo.append(((SignatureView) view).tracos()).append('\n');
        } else if (view instanceof ViewGroup) {
            ViewGroup grupo = (ViewGroup) view;
            for (int i = 0; i < grupo.getChildCount(); i++) {
                juntar(grupo.getChildAt(i), tudo);
            }
        }
    }
}
