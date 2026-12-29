package br.com.gameloop.estoquesimples.billing;

import java.util.Locale;

/**
 * Contas do plano anual na tela de assinatura.
 *
 * Tudo sai dos preços que a própria Play devolve, e sempre arredondado contra
 * nós (economia para baixo, valor por mês para cima): a tela não pode prometer
 * um centavo a mais do que a pessoa vai ver na cobrança. Classe pura, com
 * testes.
 */
public final class PlanoAnual {

    private PlanoAnual() {
    }

    /** Quanto o ano sai mais barato que 12 meses do mensal, em %; 0 se não sair. */
    public static int economia(long mensalMicros, long anualMicros) {
        long dozeMeses = mensalMicros * 12L;
        if (mensalMicros <= 0 || anualMicros <= 0 || anualMicros >= dozeMeses) {
            return 0;
        }
        return (int) ((dozeMeses - anualMicros) * 100L / dozeMeses);
    }

    /** "R$ 16,66", o valor do ano dividido por 12; null fora do real. */
    public static String porMes(long anualMicros, String moeda) {
        if (anualMicros <= 0 || !"BRL".equals(moeda)) {
            return null;
        }
        long centavos = (anualMicros + 119_999L) / 120_000L;
        return String.format(Locale.ROOT, "R$ %d,%02d", centavos / 100, centavos % 100);
    }
}
