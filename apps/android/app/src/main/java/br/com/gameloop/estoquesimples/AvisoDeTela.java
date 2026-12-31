package br.com.gameloop.estoquesimples;

import android.content.Intent;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;

import br.com.gameloop.estoquesimples.sync.ApiException;

/**
 * Mensagem de erro da tela com a saída ao lado: "Tentar de novo" ou, quando a
 * sessão terminou, "Entrar". Só o texto deixava a pessoa sem o que fazer.
 */
final class AvisoDeTela {

    private final BaseActivity activity;
    private final TextView texto;
    private final Button botao;
    /** A pessoa foi entrar: ao voltar, a tela carrega sozinha. */
    private boolean foiEntrar;

    AvisoDeTela(BaseActivity activity, TextView texto, Button botao) {
        this.activity = activity;
        this.texto = texto;
        this.botao = botao;
    }

    void limpar() {
        texto.setVisibility(View.GONE);
        botao.setVisibility(View.GONE);
    }

    /** {@code repetir} nulo: sem botão. */
    void mostrar(String mensagem, Runnable repetir) {
        texto.setText(mensagem);
        texto.setVisibility(View.VISIBLE);
        botao.setVisibility(repetir == null ? View.GONE : View.VISIBLE);
        botao.setText("Tentar de novo");
        botao.setOnClickListener(v -> {
            limpar();
            repetir.run();
        });
    }

    void erro(ApiException e, Runnable repetir) {
        mostrar(e.actionMessage(), repetir);
        if (e.needsReauth() && !e.isAccountBlocked()) {
            botao.setVisibility(View.VISIBLE);
            botao.setText("Entrar");
            botao.setOnClickListener(v -> {
                foiEntrar = true;
                activity.startActivity(new Intent(activity, AccountActivity.class)
                        .putExtra(AccountActivity.EXTRA_RETURN_TO_PAYWALL, true));
            });
        }
    }

    /** Chamar no onResume: verdadeiro uma vez, depois de a pessoa passar pela tela de entrar. */
    boolean voltouDeEntrar() {
        boolean voltou = foiEntrar;
        foiEntrar = false;
        return voltou;
    }
}
