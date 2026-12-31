package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;

import java.util.function.Consumer;

import br.com.gameloop.estoquesimples.sync.RemoteConfig;
import br.com.gameloop.estoquesimples.sync.SessionManager;

/**
 * Qual cadastro o "Novo" abre: o rápido (nome e quantidade, um atrás do
 * outro) ou o formulário completo.
 *
 * Quem cadastra 10 ou mais produtos no primeiro dia volta na segunda semana
 * em 52% dos casos, contra 15% de quem cadastra até dois — e só 10% chegam lá
 * (medição de 29/12/2026). O formulário completo tem 13 campos e fecha a cada
 * produto; o rápido fica aberto para o próximo. Ele é uma segunda porta: o
 * formulário completo continua igual, a um toque.
 *
 * Experimento: entra uma fatia da base, sorteada por aparelho, desligável
 * pelo servidor (bloco {@code experiments.quickAdd} de {@code /v1/config}).
 */
public final class CadastroRapido {

    /** Até quantos produtos o rápido é a porta padrão, sem escolha da pessoa. */
    static final int PRODUTOS_COMECO = 10;

    static final String MODO_RAPIDO = "rapido";
    static final String MODO_COMPLETO = "completo";

    /**
     * O sorteio leva um sufixo próprio: com o mesmo identificador puro, os dois
     * experimentos do app cairiam sempre nos mesmos aparelhos e não daria para
     * dizer qual dos dois mudou o número.
     */
    private static final String SAL = ":cadastro_rapido";

    private static final String PREFS = "cadastro_rapido";
    private static final String MODO = "modo";

    private CadastroRapido() {
    }

    static boolean noGrupo(String installId, boolean ativo, int percentual) {
        if (!ativo) {
            return false;
        }
        boolean semId = installId == null || installId.isEmpty();
        return AccountPrompt.noExperimento(semId ? installId : installId + SAL, percentual);
    }

    /**
     * @param noGrupo   o aparelho vê o cadastro rápido
     * @param escolhido o último modo que a pessoa escolheu, ou null
     * @param produtos  quantos produtos a lista tem
     */
    static boolean abreRapido(boolean noGrupo, String escolhido, int produtos) {
        if (!noGrupo) {
            return false;
        }
        // A escolha da pessoa vale mais que a régua: trocar de tela sozinho no
        // décimo produto pareceria defeito.
        if (MODO_RAPIDO.equals(escolhido)) {
            return true;
        }
        if (MODO_COMPLETO.equals(escolhido)) {
            return false;
        }
        return produtos < PRODUTOS_COMECO;
    }

    static boolean noGrupo(Context context) {
        RemoteConfig config = new RemoteConfig(context);
        return noGrupo(SessionManager.get(context).deviceId(),
                config.quickAddEnabled(), config.quickAddPercent());
    }

    static void escolher(Context context, String modo) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(MODO, modo).apply();
    }

    /**
     * O mesmo, sem travar a tela: o sorteio usa o identificador da sessão, que
     * na abertura fria do app ainda pode estar esperando o Keystore.
     *
     * @param produtos quantos a lista tem; negativo manda contar no banco
     */
    static void abrir(Carga carga, Context context, int produtos, String origem, Consumer<Intent> abrir) {
        if (produtos >= 0 && SessionManager.peek() != null) {
            abrir.accept(abrir(context, produtos, origem));
            return;
        }
        Context app = context.getApplicationContext();
        carga.pedir(() -> {
            SessionManager.get(app);
            return abrir(app, produtos >= 0 ? produtos : MainActivity.produtosAtivos(app), origem);
        }, abrir, () -> abrir.accept(new Intent(context, AddActivity.class)
                .putExtra(AddActivity.EXTRA_ORIGEM, origem)));
    }

    /** A tela que o "Novo" deve abrir agora. */
    static Intent abrir(Context context, int produtos, String origem) {
        String escolhido = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(MODO, null);
        boolean rapido = abreRapido(noGrupo(context), escolhido, produtos);
        return new Intent(context, rapido ? QuickAddActivity.class : AddActivity.class)
                .putExtra(AddActivity.EXTRA_ORIGEM, origem);
    }
}
