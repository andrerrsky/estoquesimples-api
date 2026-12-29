package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.junit.Test;

import java.util.Locale;

/** Uso interno (#1025): nenhuma palavra de venda escapa, e desligado nada muda. */
public class PalavrasTest {

    @Test
    public void usoInternoFalaEmFuncionarioERetirada() {
        Palavras p = new Palavras(true);
        assertEquals("Funcionários", p.Varios);
        assertEquals("retirada", p.venda);
        assertEquals("b", p.ou("a", "b"));
        String todas = String.join(" ", p.um, p.varios, p.Um, p.Varios, p.saida, p.saidas, p.Saidas,
                p.venda, p.vendas, p.Vendas).toLowerCase(Locale.ROOT);
        assertFalse(todas.contains("client"));
        assertFalse(todas.contains("compra"));
        assertFalse(todas.contains("vend"));
    }

    @Test
    public void desligadoContinuaIgual() {
        Palavras p = new Palavras(false);
        assertEquals("Clientes", p.Varios);
        assertEquals("compras", p.saidas);
        assertEquals("venda", p.venda);
        assertEquals("a", p.ou("a", "b"));
    }
}
