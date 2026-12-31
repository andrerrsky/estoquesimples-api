package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Leitura do banco fora da thread da tela, com os três estados que toda tela
 * precisa: carregando, pronto e erro com "Tentar de novo".
 *
 * <p>Um pedido novo invalida o anterior, então uma leitura antiga e lenta nunca
 * cai por cima da mais recente; e o resultado de uma tela já destruída (girou,
 * voltou) é descartado.
 *
 * <p>Falha de leitura não pode parecer lista vazia: "nenhum produto" para quem
 * tem três mil é um susto.
 */
public final class Carga {

    private static final String TAG = "Carga";

    /** Do processo, e não da tela: nada aqui é interrompido ao girar. */
    private static final ExecutorService LEITURAS = Executors.newFixedThreadPool(3, tarefa -> {
        Thread t = new Thread(tarefa, "leitura-da-tela");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    /** Criado no primeiro uso: os testes de unidade carregam as telas sem ter Looper. */
    private static final class Ui {
        static final Handler FILA = new Handler(Looper.getMainLooper());
    }

    private final Activity activity;
    /** O que fica escondido enquanto carrega; pode ser nulo. */
    private final View conteudo;
    private final LinearLayout estado;
    private final ProgressBar girando;
    private final TextView texto;
    private final Button deNovo;
    private volatile int pedido;
    /** Já mostrou alguma coisa: recarregar não apaga a tela. */
    private boolean mostrou;
    /** O pedido em curso troca o assunto da tela (ver {@link #trocar}). */
    private boolean trocando;
    /** Recarregar costuma levar décimos de segundo: sem isto a tela piscava. */
    private final Runnable carregandoDepois = this::carregando;

    /** Sem estado visível, para leituras secundárias (contagens, avisos). */
    public Carga(Activity activity) {
        this(activity, null);
    }

    /** @param conteudo trocado pelo indicador ou pelo erro, no mesmo lugar da tela. */
    public Carga(Activity activity, View conteudo) {
        this.activity = activity;
        // Um ScrollView só aceita um filho: o estado entra no lugar dele.
        while (conteudo != null && conteudo.getParent() instanceof ScrollView) {
            conteudo = (View) conteudo.getParent();
        }
        this.conteudo = conteudo;
        if (conteudo == null) {
            estado = null;
            girando = null;
            texto = null;
            deNovo = null;
            return;
        }
        float densidade = activity.getResources().getDisplayMetrics().density;
        int espaco = Math.round(24 * densidade);
        estado = new LinearLayout(activity);
        estado.setOrientation(LinearLayout.VERTICAL);
        estado.setGravity(Gravity.CENTER);
        estado.setPadding(espaco, espaco, espaco, espaco);
        estado.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        girando = new ProgressBar(activity);
        estado.addView(girando, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        texto = new TextView(activity);
        texto.setTextAppearance(R.style.TextAppearance_Estoque_Supporting);
        texto.setGravity(Gravity.CENTER);
        texto.setPadding(0, espaco / 2, 0, espaco / 2);
        estado.addView(texto, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        deNovo = new Button(activity, null, 0, R.style.Widget_Estoque_Button_Secondary);
        deNovo.setText("Tentar de novo");
        deNovo.setAllCaps(false);
        estado.addView(deNovo, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        estado.setVisibility(View.GONE);
        ViewGroup pai = (ViewGroup) conteudo.getParent();
        pai.addView(estado, pai.indexOfChild(conteudo) + 1, conteudo.getLayoutParams());
    }

    /**
     * @param ler     roda fora da tela; uma exceção vira o estado de erro
     * @param mostrar recebe o resultado na tela, se ela ainda existir
     */
    public <T> void pedir(Callable<T> ler, Consumer<T> mostrar) {
        pedir(ler, mostrar, null);
    }

    /** @param aoFalhar chamado além do estado de erro; pode ser nulo */
    public <T> void pedir(Callable<T> ler, Consumer<T> mostrar, Runnable aoFalhar) {
        final int este = ++pedido;
        Ui.FILA.removeCallbacks(carregandoDepois);
        if (trocando) {
            Ui.FILA.postDelayed(carregandoDepois, 200);
        } else if (!mostrou) {
            carregando();
        }
        LEITURAS.execute(() -> {
            if (este != pedido) {
                return;
            }
            T resultado = null;
            boolean falhou = false;
            try {
                resultado = ler.call();
            } catch (Exception e) {
                Log.e(TAG, "falha ao ler", e);
                falhou = true;
            }
            final T pronto = resultado;
            final boolean erro = falhou;
            Ui.FILA.post(() -> {
                if (este != pedido || !Tela.viva(activity)) {
                    return;
                }
                if (erro) {
                    Runnable tentar = () -> pedir(ler, mostrar, aoFalhar);
                    Ui.FILA.removeCallbacks(carregandoDepois);
                    if (mostrou && !trocando && conteudo != null) {
                        // Os dados da tela continuam valendo; só não são os
                        // mais novos. Trocar tudo por um erro seria pior.
                        Feedback.showAction(activity, "Não foi possível atualizar os dados.",
                                "Tentar de novo", tentar);
                    } else {
                        erro(tentar);
                    }
                    if (aoFalhar != null) aoFalhar.run();
                    return;
                }
                mostrou = true;
                trocando = false;
                Ui.FILA.removeCallbacks(carregandoDepois);
                alternar(false);
                mostrar.accept(pronto);
            });
        });
    }

    /**
     * O próximo pedido é de outra coisa (outro período, outro filtro): o que
     * está na tela deixa de valer, e uma falha não pode deixá-lo ali.
     */
    public Carga trocar() {
        trocando = mostrou;
        return this;
    }

    public boolean pronta() {
        return mostrou;
    }

    /** Tarefa curta sem resultado na tela (agendamentos, avisos). */
    static void fora(Runnable tarefa) {
        LEITURAS.execute(() -> {
            try {
                tarefa.run();
            } catch (RuntimeException e) {
                Log.e(TAG, "falha em segundo plano", e);
            }
        });
    }

    /** A última leitura pedida deixa de valer. */
    public void cancelar() {
        pedido++;
    }

    private void carregando() {
        if (estado == null) return;
        girando.setVisibility(View.VISIBLE);
        texto.setText("Carregando…");
        deNovo.setVisibility(View.GONE);
        alternar(true);
    }

    private void erro(Runnable tentar) {
        if (estado == null) return;
        mostrou = false;
        trocando = false;
        girando.setVisibility(View.GONE);
        texto.setText("Não foi possível carregar os dados.");
        deNovo.setVisibility(View.VISIBLE);
        deNovo.setOnClickListener(v -> tentar.run());
        alternar(true);
    }

    private void alternar(boolean mostrarEstado) {
        if (estado == null) return;
        estado.setVisibility(mostrarEstado ? View.VISIBLE : View.GONE);
        conteudo.setVisibility(mostrarEstado ? View.GONE : View.VISIBLE);
    }
}
