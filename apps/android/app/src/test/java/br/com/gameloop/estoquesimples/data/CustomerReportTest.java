package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class CustomerReportTest {

    private static CustomerReport.Sale venda(String cliente, String produto, double un, double valor, long quando) {
        return new CustomerReport.Sale(cliente, produto, produto, un, valor, quando);
    }

    @Test
    public void rankingPorValorEDesempateEstavel() {
        Map<String, String> clientes = new HashMap<>();
        clientes.put("a", "Ana");
        clientes.put("b", "Bruno");
        clientes.put("c", "Carla");
        List<CustomerReport.Sale> vendas = new ArrayList<>();
        vendas.add(venda("a", "p1", 2, 20, 10));
        vendas.add(venda("b", "p1", 1, 50, 20));
        vendas.add(venda("a", "p2", 1, 40, 30));
        vendas.add(venda(null, "p1", 5, 10, 40));
        vendas.add(venda("excluido", "p1", 1, 99, 50));
        vendas.add(venda("c", "p1", 1, 0, 60));

        CustomerReport r = CustomerReport.build(vendas, clientes);

        assertEquals(6, r.sales);
        assertEquals(5, r.salesWithCustomer);
        assertEquals(219d, r.value, 0.001);
        assertEquals(3, r.buyingCustomers());
        assertEquals("Ana", r.ranking.get(0).name);
        assertEquals(2, r.ranking.get(0).purchases);
        assertEquals(60d, r.ranking.get(0).value, 0.001);
        assertEquals(30L, r.ranking.get(0).lastPurchaseAt);
        assertEquals("Bruno", r.ranking.get(1).name);
        assertEquals("Carla", r.ranking.get(2).name);
        // 209 de valor com cliente em 5 vendas
        assertEquals(209d / 5, r.averageTicket(), 0.001);
    }

    @Test
    public void quemCompraMenosSoComListaMaiorQueOTop() {
        Map<String, String> clientes = new HashMap<>();
        List<CustomerReport.Sale> vendas = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            clientes.put("c" + i, "Cliente " + i);
            vendas.add(venda("c" + i, "p", 1, 100 - i, i));
        }
        CustomerReport r = CustomerReport.build(vendas, clientes);
        assertEquals(10, r.top(10).size());
        List<CustomerReport.Row> fim = r.bottom(5, 10);
        assertEquals(2, fim.size());
        assertEquals("Cliente 11", fim.get(0).name);

        CustomerReport pequeno = CustomerReport.build(vendas.subList(0, 4), clientes);
        assertTrue(pequeno.bottom(5, 10).isEmpty());
    }

    @Test
    public void produtosMaisLevadosPorUnidades() {
        List<CustomerReport.Sale> vendas = new ArrayList<>();
        vendas.add(venda("a", "cimento", 2, 70, 1));
        vendas.add(venda("a", "areia", 5, 25, 2));
        vendas.add(venda("a", "cimento", 4, 140, 3));
        List<CustomerReport.ProductRow> top = CustomerReport.topProducts(vendas, 5);
        assertEquals("cimento", top.get(0).name);
        assertEquals(6d, top.get(0).units, 0.001);
        assertEquals(2, top.get(0).purchases);
        assertEquals("areia", top.get(1).name);
    }

    @Test
    public void sumidosSaoQuemComprouAntesENadaNoIntervalo() {
        Map<String, String> clientes = new HashMap<>();
        clientes.put("a", "Ana");
        clientes.put("b", "Bruno");
        clientes.put("c", "Carla");
        clientes.put("d", "Davi");
        List<CustomerReport.Sale> vendas = new ArrayList<>();
        vendas.add(venda("a", "p", 1, 10, 50));   // antes
        vendas.add(venda("a", "p", 1, 10, 150));  // dentro: não sumiu
        vendas.add(venda("b", "p", 1, 10, 40));   // só antes: sumiu
        vendas.add(venda("b", "p", 1, 10, 80));
        vendas.add(venda("c", "p", 1, 10, 250));  // só depois do intervalo: não comprou antes
        vendas.add(venda("d", "p", 1, 10, 90));   // antes e depois, nada dentro: sumiu no período
        vendas.add(venda("d", "p", 1, 10, 300));
        vendas.add(venda("excluido", "p", 1, 10, 10));
        vendas.add(venda(null, "p", 1, 10, 10));

        List<CustomerReport.Row> sumidos = CustomerReport.inactive(vendas, clientes, 100, 200, 5);
        assertEquals(2, sumidos.size());
        assertEquals("Davi", sumidos.get(0).name);
        assertEquals(90L, sumidos.get(0).lastPurchaseAt);
        assertEquals("Bruno", sumidos.get(1).name);
        assertEquals(2, sumidos.get(1).purchases);

        assertEquals(1, CustomerReport.inactive(vendas, clientes, 100, 200, 1).size());
        assertTrue(CustomerReport.inactive(vendas, clientes, 0, Periodo.SEM_FIM, 5).isEmpty());
    }

    @Test
    public void iniciais() {
        assertEquals("MO", Customer.initials("Maria  Obras"));
        assertEquals("J", Customer.initials("joão"));
        assertEquals("?", Customer.initials("  "));
    }
}
