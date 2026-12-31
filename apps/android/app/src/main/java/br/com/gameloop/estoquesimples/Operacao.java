package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Trabalho que muda dados ou gera arquivo e precisa terminar mesmo que a tela
 * gire ou seja recriada: trocar o banco, importar, gerar PDF, alterar em massa.
 *
 * <p>Roda numa fila do processo, que ninguém interrompe. Enquanto roda, a tela
 * mostra "aguarde" e não aceita outro toque; se for recriada, a nova tela
 * retoma o aviso e recebe o resultado. Guarde a instância num campo
 * {@code static} e chame {@link #acompanhar} no fim do {@code onCreate}.
 */
public final class Operacao<T> {

    private static final String TAG = "Operacao";
    private static final ExecutorService FILA =
            Executors.newSingleThreadExecutor(t -> new Thread(t, "operacao"));
    /** Criado no primeiro uso: os testes de unidade carregam as telas sem ter Looper. */
    private static final class Ui {
        static final Handler FILA = new Handler(Looper.getMainLooper());
    }

    // Tudo abaixo é lido e escrito só na thread da tela.
    private String mensagem;
    private T resultado;
    private boolean temResultado;
    private Activity tela;
    private Consumer<T> aoTerminar;
    private AlertDialog aviso;
    private boolean esquecida;

    /**
     * Liga a tela atual à operação.
     *
     * @param aoTerminar recebe o resultado, ou {@code null} se deu erro
     */
    public void acompanhar(Activity activity, Consumer<T> aoTerminar) {
        fecharAviso();
        this.tela = activity;
        this.aoTerminar = aoTerminar;
        if (mensagem != null && !esquecida) {
            mostrarAviso();
        } else {
            entregar();
        }
    }

    /** Chamar no {@code onDestroy}: a operação continua, sem segurar a tela. */
    public void largar(Activity activity) {
        if (tela == activity) {
            fecharAviso();
            tela = null;
            aoTerminar = null;
        }
    }

    /**
     * A tela fechou por escolha da pessoa: o que estiver em andamento termina,
     * mas o resultado não vai para a próxima tela do mesmo tipo.
     */
    public void esquecer() {
        if (mensagem != null) {
            esquecida = true;
            fecharAviso();
            tela = null;
            aoTerminar = null;
        }
    }

    public boolean emAndamento() {
        return mensagem != null;
    }

    /**
     * @param tarefa roda fora da tela
     * @param sempre roda na thread da tela ao terminar, exista tela ou não
     *               (ex.: renovar a conexão do banco); pode ser nulo
     * @return {@code false} se já havia uma em andamento (toque repetido)
     */
    public boolean iniciar(String mensagem, Callable<T> tarefa, Consumer<T> sempre) {
        if (this.mensagem != null) {
            return false;
        }
        this.mensagem = mensagem;
        temResultado = false;
        mostrarAviso();
        FILA.execute(() -> {
            T feito = null;
            try {
                feito = tarefa.call();
            } catch (Exception e) {
                Log.e(TAG, "falhou: " + mensagem, e);
            }
            final T pronto = feito;
            Ui.FILA.post(() -> {
                this.mensagem = null;
                fecharAviso();
                if (sempre != null) {
                    sempre.accept(pronto);
                }
                if (esquecida) {
                    esquecida = false;
                    return;
                }
                resultado = pronto;
                temResultado = true;
                entregar();
            });
        });
        return true;
    }

    private void entregar() {
        if (!temResultado || aoTerminar == null || !Tela.viva(tela)) {
            return;
        }
        T pronto = resultado;
        temResultado = false;
        resultado = null;
        aoTerminar.accept(pronto);
    }

    /** Quase sempre termina antes disto; um aviso que pisca só assusta. */
    private static final long ESPERA_DO_AVISO_MS = 200;
    private final Runnable avisar = this::mostrarAgora;

    private void mostrarAviso() {
        Ui.FILA.removeCallbacks(avisar);
        Ui.FILA.postDelayed(avisar, ESPERA_DO_AVISO_MS);
    }

    private void mostrarAgora() {
        if (mensagem == null || aviso != null || !Tela.viva(tela)) {
            return;
        }
        float d = tela.getResources().getDisplayMetrics().density;
        LinearLayout linha = new LinearLayout(tela);
        linha.setGravity(Gravity.CENTER_VERTICAL);
        int p = Math.round(24 * d);
        linha.setPadding(p, p, p, p);
        linha.addView(new ProgressBar(tela), Math.round(40 * d), Math.round(40 * d));
        TextView texto = new TextView(tela);
        texto.setText(mensagem);
        texto.setTextAppearance(R.style.TextAppearance_Estoque_Body);
        texto.setPadding(p * 2 / 3, 0, 0, 0);
        linha.addView(texto);
        aviso = new AlertDialog.Builder(tela).setView(linha).setCancelable(false).create();
        aviso.show();
    }

    private void fecharAviso() {
        Ui.FILA.removeCallbacks(avisar);
        if (aviso != null) {
            try {
                aviso.dismiss();
            } catch (IllegalArgumentException jaSemJanela) {
                // A janela da tela antiga já se foi junto com ela.
            }
        }
        aviso = null;
    }
}
