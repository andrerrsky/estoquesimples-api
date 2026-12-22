package br.com.gameloop.estoquesimples.data;

import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

import br.com.gameloop.estoquesimples.CurrencyHelper;

/**
 * Regras de peso e de carga, sem banco e sem tela.
 *
 * São as mesmas da API (units.ts e vehicles.service.ts): a web e o app olham
 * para o mesmo caminhão e precisam dar o mesmo número.
 */
public final class VehicleLoad {

    /** Uma saída em cima do caminhão. */
    public static final class Item {
        public final String productName;
        public final String unit;
        public final String customerName;
        public final double quantity;
        /** Nulo = peso não informado. */
        public final Double weightKg;
        public final long when;

        public Item(String productName, String unit, String customerName, double quantity,
                    Double weightKg, long when) {
            this.productName = productName;
            this.unit = unit;
            this.customerName = customerName;
            this.quantity = Math.abs(quantity);
            this.weightKg = weightKg;
            this.when = when;
        }
    }

    public final int items;
    public final double weightKg;
    /** Saídas sem peso: com alguma, o total é "pelo menos". */
    public final int withoutWeight;

    public VehicleLoad(int items, double weightKg, int withoutWeight) {
        this.items = items;
        this.weightKg = weightKg;
        this.withoutWeight = withoutWeight;
    }

    public static VehicleLoad of(List<Item> itens) {
        double total = 0d;
        int sem = 0;
        for (Item i : itens) {
            if (i.weightKg == null) sem++;
            else total += i.weightKg;
        }
        return new VehicleLoad(itens.size(), arredondar(total), sem);
    }

    /**
     * Começo da carga em aberto: o último "Começar nova carga" ou a meia-noite
     * de hoje, o que for mais recente. Quem esquece de fechar não carrega o
     * peso de ontem.
     */
    public static long startOf(long loadStartedAt, long agora, TimeZone fuso) {
        Calendar cal = Calendar.getInstance(fuso);
        cal.setTimeInMillis(agora);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return Math.max(loadStartedAt, cal.getTimeInMillis());
    }

    /** Quanto pesa uma unidade, em kg; nulo quando não dá para saber. */
    public static Double unitWeight(String unidade, Double informado) {
        String u = unidade == null ? "" : unidade.trim().toLowerCase(Locale.ROOT).replace(".", "");
        if ("kg".equals(u)) return 1d;
        if ("g".equals(u)) return 0.001d;
        return informado != null && informado > 0 ? informado : null;
    }

    public static boolean soldByWeight(String unidade) {
        return unitWeight(unidade, null) != null;
    }

    /** Peso de uma quantidade; nulo continua nulo (não vira zero). */
    public static Double weightOf(Double porUnidade, double quantidade) {
        return porUnidade == null ? null : arredondar(porUnidade * Math.abs(quantidade));
    }

    /** Quanto passa do limite; zero quando cabe ou não há limite. */
    public static double overBy(Double maximo, double carga) {
        return maximo == null ? 0d : Math.max(0d, Math.round((carga - maximo) * 100d) / 100d);
    }

    private static double arredondar(double v) {
        return Math.round(v * 10_000d) / 10_000d;
    }

    /**
     * Peso digitado. "8.000" aqui é oito mil: quem informa o peso de um
     * caminhão usa ponto de milhar, e a regra geral do app (ponto sozinho é
     * decimal) transformaria 8 toneladas em 8 kg, com aviso em toda saída.
     */
    public static double parseKg(String texto, double padrao) {
        String t = texto == null ? "" : texto.trim();
        if (t.matches("[1-9]\\d{0,2}(\\.\\d{3})+")) t = t.replace(".", "");
        return CurrencyHelper.parseCurrency(t, padrao);
    }

    /** Número para um campo editável: sem ponto de milhar, que seria relido como decimal. */
    public static String editable(double valor) {
        return Quantities.forStorage(valor).replace('.', ',');
    }

    public static String kg(double valor) {
        return CurrencyHelper.formatQuantity(Math.round(valor * 100d) / 100d) + "\u00a0kg";
    }
}
