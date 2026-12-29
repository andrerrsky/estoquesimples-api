package br.com.gameloop.estoquesimples;

/**
 * Aviso de que o teto de produtos do plano gratuito está chegando.
 *
 * Até a v59 a pessoa só descobria o teto quando a nuvem já tinha parado. Aqui
 * o aviso vem antes, em três degraus (80%, 90% e 100%); fechado num degrau, só
 * volta no seguinte. O teto é o da empresa (30 ou 50), que chega da API.
 *
 * Classe pura para ser testada: o projeto não tem Robolectric.
 */
final class TetoDoPlano {

    private TetoDoPlano() {
    }

    /** O degrau atual (80, 90 ou 100), ou 0 quando não há o que avisar. */
    static int degrau(int usados, int limite) {
        if (limite <= 0 || usados <= 0) {
            return 0;
        }
        long pontos = usados * 100L;
        if (pontos >= limite * 100L) {
            return 100;
        }
        if (pontos >= limite * 90L) {
            return 90;
        }
        return pontos >= limite * 80L ? 80 : 0;
    }

    static boolean deveAvisar(int degrau, int fechadoNoDegrau) {
        return degrau > 0 && degrau > fechadoNoDegrau;
    }

    static String texto(int usados, int limite) {
        if (usados >= limite) {
            return "Você chegou aos " + limite + " produtos do plano grátis na nuvem";
        }
        return "Você usa " + usados + " dos " + limite + " produtos do plano grátis na nuvem";
    }
}
