package br.com.gameloop.estoquesimples;

import android.text.Editable;
import android.text.TextWatcher;

/** {@link TextWatcher} para quem só quer saber que o texto mudou. */
final class CampoMudou implements TextWatcher {

    private final Runnable acao;

    CampoMudou(Runnable acao) {
        this.acao = acao;
    }

    @Override
    public void beforeTextChanged(CharSequence s, int start, int count, int after) {
    }

    @Override
    public void onTextChanged(CharSequence s, int start, int before, int count) {
    }

    @Override
    public void afterTextChanged(Editable s) {
        acao.run();
    }
}
