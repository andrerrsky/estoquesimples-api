package br.com.gameloop.estoquesimples.data;

/**
 * Cliente da loja, com o que ele já comprou.
 *
 * "Compra" é cada saída ligada ao cliente que não foi estornada. Os totais
 * vêm calculados do histórico do aparelho — não existe saldo de cliente
 * guardado, para não haver duas verdades sobre o mesmo fato.
 */
public final class Customer {

    public final String uuid;
    public final String name;
    public final String phone;
    public final String email;
    public final String document;
    public final String note;

    /** Saídas (não estornadas) para este cliente. */
    public final int purchases;
    /** Unidades levadas, somando todas as saídas. */
    public final double units;
    /** Valor das compras, pelo preço guardado em cada saída. */
    public final double value;
    /** Data da última compra (millis), ou 0 se nunca comprou. */
    public final long lastPurchaseAt;

    public Customer(String uuid, String name, String phone, String email, String document,
                    String note, int purchases, double units, double value, long lastPurchaseAt) {
        this.uuid = uuid;
        this.name = name;
        this.phone = phone;
        this.email = email;
        this.document = document;
        this.note = note;
        this.purchases = purchases;
        this.units = units;
        this.value = value;
        this.lastPurchaseAt = lastPurchaseAt;
    }

    /** Só os dados de cadastro, para criar ou editar. */
    public static Customer draft(String uuid, String name, String phone, String email,
                                 String document, String note) {
        return new Customer(uuid, name, phone, email, document, note, 0, 0d, 0d, 0L);
    }

    /** Valor médio por compra; zero quando ainda não comprou. */
    public double averageTicket() {
        return purchases > 0 ? value / purchases : 0d;
    }

    /** Iniciais para o avatar da lista ("Maria Obras" → "MO"). */
    public static String initials(String name) {
        if (name == null) {
            return "?";
        }
        String[] partes = name.trim().split("\\s+");
        if (partes.length == 0 || partes[0].isEmpty()) {
            return "?";
        }
        StringBuilder sb = new StringBuilder();
        sb.append(Character.toUpperCase(partes[0].charAt(0)));
        if (partes.length > 1 && !partes[partes.length - 1].isEmpty()) {
            sb.append(Character.toUpperCase(partes[partes.length - 1].charAt(0)));
        }
        return sb.toString();
    }
}
