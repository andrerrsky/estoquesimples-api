package br.com.gameloop.estoquesimples.data;

import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Período de um relatório: um intervalo fechado [desde, ate] em millis, no
 * fuso do aparelho. Os mesmos atalhos da web — 7, 30 e 90 dias, este ano, ano
 * passado, tudo — e um intervalo de datas escolhido a dedo.
 *
 * <p>Sem dependência de Android, para poder ser testado.
 */
public final class Periodo {

    public static final String DIAS_7 = "7d";
    public static final String DIAS_30 = "30d";
    public static final String DIAS_90 = "90d";
    public static final String ESTE_ANO = "ano";
    public static final String ANO_PASSADO = "ano_passado";
    public static final String TUDO = "tudo";
    public static final String DATAS = "datas";

    /** Atalhos, na ordem dos chips (o intervalo livre vem por último, à parte). */
    public static final String[] ATALHOS = {DIAS_7, DIAS_30, DIAS_90, ESTE_ANO, ANO_PASSADO, TUDO};

    /** Sem limite superior. */
    public static final long SEM_FIM = Long.MAX_VALUE;

    public final String chave;
    /** Início, inclusive (0 = desde sempre). */
    public final long desde;
    /** Fim, inclusive ({@link #SEM_FIM} = até agora e depois). */
    public final long ate;

    private Periodo(String chave, long desde, long ate) {
        this.chave = chave;
        this.desde = desde;
        this.ate = ate;
    }

    public boolean tudo() {
        return desde <= 0 && ate == SEM_FIM;
    }

    public boolean contem(long quando) {
        return quando >= desde && quando <= ate;
    }

    /** Um dos {@link #ATALHOS}, calculado a partir de {@code agora}. */
    public static Periodo atalho(String chave, long agora, TimeZone fuso) {
        Calendar c = inicioDoDia(agora, fuso);
        switch (chave) {
            case DIAS_7:
            case DIAS_30:
            case DIAS_90:
                int dias = DIAS_7.equals(chave) ? 7 : DIAS_30.equals(chave) ? 30 : 90;
                // Hoje conta como um dos dias: "7 dias" = hoje e os 6 anteriores.
                c.add(Calendar.DAY_OF_YEAR, -(dias - 1));
                return new Periodo(chave, c.getTimeInMillis(), SEM_FIM);
            case ESTE_ANO:
                c.set(Calendar.DAY_OF_YEAR, 1);
                return new Periodo(chave, c.getTimeInMillis(), SEM_FIM);
            case ANO_PASSADO:
                c.set(Calendar.DAY_OF_YEAR, 1);
                long fim = c.getTimeInMillis() - 1;
                c.add(Calendar.YEAR, -1);
                return new Periodo(chave, c.getTimeInMillis(), fim);
            default:
                return new Periodo(TUDO, 0L, SEM_FIM);
        }
    }

    /**
     * Intervalo escolhido no calendário, do começo do primeiro dia ao fim do
     * último. Datas trocadas são desviradas; mês de 1 a 12.
     */
    public static Periodo datas(int ano1, int mes1, int dia1, int ano2, int mes2, int dia2, TimeZone fuso) {
        Calendar a = dia(ano1, mes1, dia1, fuso);
        Calendar b = dia(ano2, mes2, dia2, fuso);
        if (a.after(b)) {
            Calendar t = a;
            a = b;
            b = t;
        }
        b.add(Calendar.DAY_OF_YEAR, 1);
        return new Periodo(DATAS, a.getTimeInMillis(), b.getTimeInMillis() - 1);
    }

    /** Rótulo do chip: o nome do atalho, ou o intervalo curto ("01/03 – 15/04"). */
    public String rotulo(long agora, TimeZone fuso) {
        switch (chave) {
            case DIAS_7: return "7 dias";
            case DIAS_30: return "30 dias";
            case DIAS_90: return "90 dias";
            case ESTE_ANO: return "Este ano";
            case ANO_PASSADO: return "Ano passado";
            case TUDO: return "Tudo";
            default:
                int anoAtual = campo(agora, fuso, Calendar.YEAR);
                boolean comAno = campo(desde, fuso, Calendar.YEAR) != anoAtual
                        || campo(ate, fuso, Calendar.YEAR) != anoAtual;
                String a = curta(desde, fuso, comAno);
                String b = curta(ate, fuso, comAno);
                return a.equals(b) ? a : a + " – " + b;
        }
    }

    /** Para frases: "nos últimos 30 dias", "em 2025", "de 01/03 a 15/04". */
    public String trecho(long agora, TimeZone fuso) {
        switch (chave) {
            case DIAS_7: return "nos últimos 7 dias";
            case DIAS_30: return "nos últimos 30 dias";
            case DIAS_90: return "nos últimos 90 dias";
            case ESTE_ANO: return "em " + campo(agora, fuso, Calendar.YEAR);
            case ANO_PASSADO: return "em " + campo(desde, fuso, Calendar.YEAR);
            case TUDO: return "desde o início";
            default:
                String r = rotulo(agora, fuso);
                return r.contains(" – ") ? "de " + r.replace(" – ", " a ") : "em " + r;
        }
    }

    private static String curta(long millis, TimeZone fuso, boolean comAno) {
        Calendar c = Calendar.getInstance(fuso);
        c.setTimeInMillis(millis);
        String s = String.format(Locale.ROOT, "%02d/%02d", c.get(Calendar.DAY_OF_MONTH),
                c.get(Calendar.MONTH) + 1);
        return comAno ? s + "/" + c.get(Calendar.YEAR) : s;
    }

    private static int campo(long millis, TimeZone fuso, int campo) {
        Calendar c = Calendar.getInstance(fuso);
        c.setTimeInMillis(millis);
        return c.get(campo);
    }

    private static Calendar inicioDoDia(long millis, TimeZone fuso) {
        Calendar c = Calendar.getInstance(fuso);
        c.setTimeInMillis(millis);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c;
    }

    private static Calendar dia(int ano, int mes, int dia, TimeZone fuso) {
        Calendar c = Calendar.getInstance(fuso);
        c.clear();
        c.set(ano, mes - 1, dia, 0, 0, 0);
        return c;
    }
}
