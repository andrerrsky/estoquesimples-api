package br.com.gameloop.estoquesimples.data;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Contas do relatório de clientes, separadas do banco para poderem ser
 * testadas: quem compra mais, quem compra menos, quanto das saídas tem
 * cliente e o valor médio por compra.
 *
 * <p>Recebe as saídas do período já filtradas (sem as estornadas). O valor de
 * cada uma é a quantidade vezes o preço guardado na própria saída; nas
 * antigas, sem esse retrato, o preço atual do produto.
 */
public final class CustomerReport {

    /** Uma saída, do jeito que o relatório precisa. */
    public static final class Sale {
        public final String customerUuid;
        public final String productUuid;
        public final String productName;
        public final double units;
        public final double value;
        public final long when;

        public Sale(String customerUuid, String productUuid, String productName, double units,
                    double value, long when) {
            this.customerUuid = customerUuid;
            this.productUuid = productUuid;
            this.productName = productName;
            this.units = units;
            this.value = value;
            this.when = when;
        }
    }

    /** Uma linha do ranking. */
    public static final class Row {
        public final String uuid;
        public final String name;
        public int purchases;
        public double units;
        public double value;
        public long lastPurchaseAt;

        Row(String uuid, String name) {
            this.uuid = uuid;
            this.name = name;
        }
    }

    /** Produto mais levado por um cliente. */
    public static final class ProductRow {
        public final String name;
        public int purchases;
        public double units;
        public double value;

        ProductRow(String name) {
            this.name = name;
        }
    }

    public int sales;
    public double units;
    public double value;
    public int salesWithCustomer;
    public double valueWithCustomer;
    /** Clientes cadastrados que compraram no período, do que mais gastou ao que menos gastou. */
    public final List<Row> ranking = new ArrayList<>();

    private CustomerReport() {
    }

    /**
     * @param customers uuid → nome dos clientes ativos. Venda de cliente que
     *                  não está aqui (excluído) conta no total, mas não entra
     *                  no ranking.
     */
    public static CustomerReport build(List<Sale> sales, Map<String, String> customers) {
        CustomerReport report = new CustomerReport();
        Map<String, Row> porCliente = new HashMap<>();
        for (Sale sale : sales) {
            report.sales++;
            report.units += sale.units;
            report.value += sale.value;
            if (sale.customerUuid == null) {
                continue;
            }
            report.salesWithCustomer++;
            report.valueWithCustomer += sale.value;
            String nome = customers.get(sale.customerUuid);
            if (nome == null) {
                continue;
            }
            Row row = porCliente.get(sale.customerUuid);
            if (row == null) {
                row = new Row(sale.customerUuid, nome);
                porCliente.put(sale.customerUuid, row);
            }
            row.purchases++;
            row.units += sale.units;
            row.value += sale.value;
            row.lastPurchaseAt = Math.max(row.lastPurchaseAt, sale.when);
        }
        report.ranking.addAll(porCliente.values());
        // Valor primeiro; empate (loja sem preço cadastrado) decide por
        // unidades, e depois pelo nome, para a ordem não mudar a cada abertura.
        Collections.sort(report.ranking, (a, b) -> {
            int porValor = Double.compare(b.value, a.value);
            if (porValor != 0) return porValor;
            int porUnidades = Double.compare(b.units, a.units);
            if (porUnidades != 0) return porUnidades;
            return a.name.compareToIgnoreCase(b.name);
        });
        return report;
    }

    /** Os que mais compraram (até {@code max}). */
    public List<Row> top(int max) {
        return new ArrayList<>(ranking.subList(0, Math.min(max, ranking.size())));
    }

    /**
     * Os que menos compraram, do menor para o maior. Só faz sentido quando a
     * lista é maior que o "top": com poucos clientes, seriam os mesmos nomes.
     */
    public List<Row> bottom(int max, int topSize) {
        if (ranking.size() <= topSize) {
            return new ArrayList<>();
        }
        List<Row> fim = new ArrayList<>(ranking.subList(Math.max(topSize, ranking.size() - max),
                ranking.size()));
        Collections.reverse(fim);
        return fim;
    }

    /** Clientes distintos que compraram no período. */
    public int buyingCustomers() {
        return ranking.size();
    }

    /** Valor médio por compra com cliente. */
    public double averageTicket() {
        return salesWithCustomer > 0 ? valueWithCustomer / salesWithCustomer : 0d;
    }

    /** Fração das saídas que tiveram cliente (0 a 1). */
    public double shareWithCustomer() {
        return sales > 0 ? (double) salesWithCustomer / sales : 0d;
    }

    /**
     * Quem comprou antes de {@code desde} e nada dentro de [desde, ate]: a
     * lista de quem vale chamar de volta. Do sumiço mais recente ao mais
     * antigo. Com {@code desde <= 0} (período "Tudo") não há ninguém.
     *
     * @param todas     todas as compras, de sempre
     * @param customers uuid → nome dos clientes ativos
     */
    public static List<Row> inactive(List<Sale> todas, Map<String, String> customers,
                                     long desde, long ate, int max) {
        List<Row> lista = new ArrayList<>();
        if (desde <= 0) {
            return lista;
        }
        Map<String, Row> antes = new HashMap<>();
        java.util.Set<String> noPeriodo = new java.util.HashSet<>();
        for (Sale sale : todas) {
            if (sale.customerUuid == null || !customers.containsKey(sale.customerUuid)) {
                continue;
            }
            if (sale.when >= desde && sale.when <= ate) {
                noPeriodo.add(sale.customerUuid);
            } else if (sale.when < desde) {
                Row row = antes.get(sale.customerUuid);
                if (row == null) {
                    row = new Row(sale.customerUuid, customers.get(sale.customerUuid));
                    antes.put(sale.customerUuid, row);
                }
                row.purchases++;
                row.units += sale.units;
                row.value += sale.value;
                row.lastPurchaseAt = Math.max(row.lastPurchaseAt, sale.when);
            }
        }
        for (Row row : antes.values()) {
            if (!noPeriodo.contains(row.uuid)) {
                lista.add(row);
            }
        }
        Collections.sort(lista, (a, b) -> Long.compare(b.lastPurchaseAt, a.lastPurchaseAt));
        return new ArrayList<>(lista.subList(0, Math.min(max, lista.size())));
    }

    /** Produtos que um cliente mais leva, por unidades. */
    public static List<ProductRow> topProducts(List<Sale> salesOfCustomer, int max) {
        Map<String, ProductRow> porProduto = new LinkedHashMap<>();
        for (Sale sale : salesOfCustomer) {
            String chave = sale.productUuid != null ? sale.productUuid : "nome:" + sale.productName;
            ProductRow row = porProduto.get(chave);
            if (row == null) {
                row = new ProductRow(sale.productName == null ? "(produto removido)" : sale.productName);
                porProduto.put(chave, row);
            }
            row.purchases++;
            row.units += sale.units;
            row.value += sale.value;
        }
        List<ProductRow> lista = new ArrayList<>(porProduto.values());
        Collections.sort(lista, (a, b) -> Double.compare(b.units, a.units));
        return lista.subList(0, Math.min(max, lista.size()));
    }
}
