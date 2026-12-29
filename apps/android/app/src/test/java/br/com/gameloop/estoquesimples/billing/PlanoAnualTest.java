package br.com.gameloop.estoquesimples.billing;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class PlanoAnualTest {

    @Test
    public void economiaArredondadaParaBaixo() {
        assertEquals(33, PlanoAnual.economia(24_990_000L, 199_900_000L));
        assertEquals(0, PlanoAnual.economia(10_000_000L, 120_000_000L));
        assertEquals(0, PlanoAnual.economia(10_000_000L, 130_000_000L));
        assertEquals(0, PlanoAnual.economia(0L, 199_900_000L));
    }

    @Test
    public void valorPorMesArredondadoParaCima() {
        assertEquals("R$ 16,66", PlanoAnual.porMes(199_900_000L, "BRL"));
        assertEquals("R$ 10,00", PlanoAnual.porMes(120_000_000L, "BRL"));
        assertNull(PlanoAnual.porMes(40_000_000L, "USD"));
    }
}
