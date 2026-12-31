package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.widget.ScrollView;

import java.util.function.IntConsumer;

/**
 * Monta uma lista comprida de views aos poucos, sem prender a tela.
 *
 * <p>Para telas com campos em cada linha dentro de uma rolagem: a primeira
 * fatia enche a tela e o resto entra conforme a pessoa rola. Montar tudo de uma
 * vez travava a abertura, e deixar tudo montado travava ao girar o aparelho,
 * quando o Android mede cada linha de novo.
 */
final class EmPartes {

    /** Tempo por vez na thread da tela; menos que um quadro, exceto na abertura. */
    private static final long PRIMEIRA_FATIA_MS = 48;
    private static final long FATIA_MS = 10;
    /** Quantas alturas de tela ficam prontas abaixo do que se vê. */
    private static final int TELAS_ADIANTE = 2;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Activity activity;
    private final ScrollView rolagem;
    private int rodada;
    /** O que falta montar, à espera de a pessoa chegar perto do fim. */
    private Runnable resto;
    /** Conferência da altura, à espera de o Android posicionar as linhas. */
    private Runnable medicao;
    /** Onde a rolagem estava antes de a tela ser recriada; -1 = nada a fazer. */
    private int destino = -1;

    EmPartes(Activity activity, ScrollView rolagem) {
        this.activity = activity;
        this.rolagem = rolagem;
        rolagem.getViewTreeObserver().addOnScrollChangedListener(this::continuar);
        // Dispara com as linhas novas posicionadas e também ao girar, quando
        // cabe mais na tela.
        rolagem.getChildAt(0).addOnLayoutChangeListener((v, a, b, c, d, e, f, g, h) -> ui.post(() -> {
            if (medicao != null) {
                Runnable agora = medicao;
                medicao = null;
                agora.run();
            } else {
                continuar();
            }
        }));
    }

    /** Uma montagem nova cancela a anterior. */
    void montar(int total, IntConsumer cada, Runnable fim) {
        resto = null;
        medicao = null;
        fatia(++rodada, 0, total, cada, fim, PRIMEIRA_FATIA_MS);
    }

    /** Volta a esta altura assim que houver linhas suficientes. */
    void rolarPara(int y) {
        destino = y > 0 ? y : -1;
    }

    /** A altura a guardar no estado, mesmo que ainda não tenha chegado lá. */
    int altura() {
        return destino >= 0 ? destino : rolagem.getScrollY();
    }

    void cancelar() {
        rodada++;
        resto = null;
        medicao = null;
    }

    private void continuar() {
        if (resto != null && !bastante()) {
            Runnable agora = resto;
            resto = null;
            agora.run();
        }
    }

    private boolean bastante() {
        View conteudo = rolagem.getChildAt(0);
        int y = Math.max(destino, rolagem.getScrollY());
        return conteudo.getHeight() > y + rolagem.getHeight() * (1 + TELAS_ADIANTE);
    }

    private void fatia(int esta, int de, int total, IntConsumer cada, Runnable fim, long orcamento) {
        if (esta != rodada || !Tela.viva(activity)) {
            return;
        }
        long inicio = SystemClock.uptimeMillis();
        int i = de;
        while (i < total && (i == de || SystemClock.uptimeMillis() - inicio < orcamento)) {
            cada.accept(i++);
        }
        final int proximo = i;
        // Um respiro entre as fatias, para o quadro ser desenhado e o toque ser
        // atendido antes da próxima.
        ui.postDelayed(() -> medir(esta, proximo, total, cada, fim), 6);
        if (i >= total && fim != null) {
            fim.run();
        }
    }

    /** A altura só vale depois que o Android posiciona as linhas novas. */
    private void medir(int esta, int de, int total, IntConsumer cada, Runnable fim) {
        if (esta != rodada || !Tela.viva(activity)) {
            return;
        }
        if (rolagem.getChildAt(0).isLayoutRequested()) {
            medicao = () -> medir(esta, de, total, cada, fim);
            return;
        }
        if (destino >= 0 && (de >= total || bastante())) {
            rolagem.scrollTo(0, destino);
            destino = -1;
        }
        if (de < total) {
            resto = () -> fatia(esta, de, total, cada, fim, FATIA_MS);
            continuar();
        }
    }
}
