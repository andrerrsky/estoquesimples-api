package br.com.gameloop.estoquesimples;

import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import br.com.gameloop.estoquesimples.sync.ApiException;

/**
 * Diálogo com formulário que fala com o servidor.
 *
 * Fica aberto até a resposta: antes ele fechava no toque, e uma falha levava
 * junto o código, a senha ou o e-mail digitados. Enquanto envia, o botão diz o
 * que está fazendo e não aceita outro toque; se falhar, o motivo aparece aqui
 * dentro e o mesmo botão tenta de novo.
 */
final class DialogoEnvio {

    private final AlertDialog dialog;
    private final TextView aviso;
    private final CharSequence rotulo;
    private boolean enviando;

    /** @param caixa onde estão os campos; o aviso de erro entra no fim dela. O diálogo já deve estar na tela. */
    DialogoEnvio(AlertDialog dialog, ViewGroup caixa, Runnable aoConfirmar) {
        this.dialog = dialog;
        FormularioEmDialogo.proteger(dialog);
        aviso = new TextView(caixa.getContext());
        aviso.setTextAppearance(R.style.TextAppearance_Estoque_Error);
        int margem = Math.round(8 * caixa.getResources().getDisplayMetrics().density);
        aviso.setPadding(0, margem, 0, 0);
        aviso.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        aviso.setVisibility(View.GONE);
        caixa.addView(aviso);
        Button confirmar = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        rotulo = confirmar.getText();
        confirmar.setOnClickListener(v -> {
            if (!enviando) {
                aoConfirmar.run();
            }
        });
    }

    void enviando(String texto) {
        enviando = true;
        aviso.setVisibility(View.GONE);
        Button confirmar = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        confirmar.setEnabled(false);
        confirmar.setText(texto);
        Button neutro = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        if (neutro != null) {
            neutro.setEnabled(false);
        }
    }

    /** Terminou sem fechar; {@code mensagem} nula quando o erro já está num campo. */
    void falhou(String mensagem) {
        enviando = false;
        Button confirmar = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        confirmar.setEnabled(true);
        confirmar.setText(rotulo);
        Button neutro = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        if (neutro != null) {
            neutro.setEnabled(true);
        }
        aviso.setText(mensagem);
        aviso.setVisibility(mensagem == null ? View.GONE : View.VISIBLE);
        if (mensagem != null) {
            // Com o teclado aberto o aviso nascia fora da área visível.
            aviso.post(() -> aviso.requestRectangleOnScreen(
                    new android.graphics.Rect(0, 0, aviso.getWidth(), aviso.getHeight())));
        }
    }

    void falhou(ApiException e) {
        falhou(e.actionMessage());
    }

    boolean aberto() {
        return dialog.isShowing();
    }

    void fechar() {
        enviando = false;
        if (dialog.isShowing()) {
            dialog.dismiss();
        }
    }
}
