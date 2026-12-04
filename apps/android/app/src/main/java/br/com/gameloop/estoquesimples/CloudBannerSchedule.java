package br.com.gameloop.estoquesimples;

/**
 * Quando o aviso "seu estoque está só neste aparelho" volta depois de fechado.
 *
 * Até a v46 o silêncio era fixo em 7 dias. A medição de novembro mostrou que
 * o aviso na lista funciona (31% dos aparelhos que o veem tocam nele, contra
 * quase nenhuma abertura dos pushes com a mesma mensagem), então a régua passa
 * a crescer com a insistência da pessoa: fechar uma vez é "agora não", fechar
 * várias é "já entendi". Volta cedo na primeira, espaça depois e nunca some
 * de vez, porque o risco de perder o estoque continua existindo.
 *
 * Classe pura para ser testada: o projeto não tem Robolectric.
 */
public final class CloudBannerSchedule {

    private CloudBannerSchedule() {
    }

    private static final long DIA_MS = 24L * 60 * 60 * 1000;

    /** Silêncio depois do n-ésimo fechamento: 3, 7, 15 e então 30 dias. */
    private static final int[] SILENCIO_DIAS = {3, 7, 15, 30};

    /** Quanto tempo o aviso fica escondido depois de {@code fechamentos} fechamentos. */
    public static long silencioMs(int fechamentos) {
        if (fechamentos <= 0) {
            return 0L;
        }
        int indice = Math.min(fechamentos, SILENCIO_DIAS.length) - 1;
        return SILENCIO_DIAS[indice] * DIA_MS;
    }

    /**
     * O aviso pode aparecer agora?
     *
     * @param fechadoEm   quando foi fechado pela última vez (0 = nunca)
     * @param fechamentos quantas vezes já foi fechado. Quem fechou numa versão
     *                    antiga tem {@code fechadoEm} sem contagem: conta como 1.
     */
    public static boolean podeMostrar(long agora, long fechadoEm, int fechamentos) {
        if (fechadoEm <= 0L) {
            return true;
        }
        long desdeQueFechou = agora - fechadoEm;
        // Carimbo no futuro é relógio errado, não silêncio: sem isso um
        // aparelho adiantado na hora de fechar esconderia o aviso por meses.
        if (desdeQueFechou < 0) {
            return true;
        }
        return desdeQueFechou >= silencioMs(Math.max(fechamentos, 1));
    }
}
