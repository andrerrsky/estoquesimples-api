package br.com.gameloop.estoquesimples;

import android.app.Activity;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * O que toda tela com trabalho em segundo plano precisa conferir.
 *
 * {@code isFinishing()} sozinho não basta: ao girar o aparelho a tela é
 * destruída sem estar "terminando". A resposta da rede chegava, abria um
 * diálogo numa tela morta e derrubava o app.
 */
public final class Tela {

    private Tela() {
    }

    /** A tela ainda pode mostrar diálogos e receber o resultado de uma tarefa. */
    public static boolean viva(Activity activity) {
        return activity != null && !activity.isFinishing() && !activity.isDestroyed();
    }

    /**
     * Uma thread para as tarefas da tela. Depois do {@code shutdown()} do
     * onDestroy, tarefas novas são ignoradas em vez de lançarem
     * RejectedExecutionException: já não há tela para mostrar o resultado.
     */
    public static ExecutorService executor() {
        return new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS,
                new LinkedBlockingQueue<>(), new ThreadPoolExecutor.DiscardPolicy());
    }
}
