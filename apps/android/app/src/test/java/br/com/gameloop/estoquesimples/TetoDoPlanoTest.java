package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class TetoDoPlanoTest {

    @Test
    public void degrausComOTetoDeCadaEmpresa() {
        assertEquals(0, TetoDoPlano.degrau(23, 30));
        assertEquals(80, TetoDoPlano.degrau(24, 30));
        assertEquals(90, TetoDoPlano.degrau(27, 30));
        assertEquals(100, TetoDoPlano.degrau(30, 30));
        assertEquals(100, TetoDoPlano.degrau(34, 30));
        assertEquals(0, TetoDoPlano.degrau(39, 50));
        assertEquals(80, TetoDoPlano.degrau(40, 50));
    }

    @Test
    public void semLimiteNaoAvisa() {
        assertEquals(0, TetoDoPlano.degrau(500, -1));
        assertEquals(0, TetoDoPlano.degrau(0, 30));
    }

    @Test
    public void fechadoSoVoltaNoDegrauSeguinte() {
        assertTrue(TetoDoPlano.deveAvisar(80, 0));
        assertFalse(TetoDoPlano.deveAvisar(80, 80));
        assertTrue(TetoDoPlano.deveAvisar(90, 80));
        assertFalse(TetoDoPlano.deveAvisar(0, 0));
    }

    @Test
    public void textoComONumeroReal() {
        assertEquals("Você usa 27 dos 30 produtos do plano grátis na nuvem", TetoDoPlano.texto(27, 30));
        assertEquals("Você chegou aos 50 produtos do plano grátis na nuvem", TetoDoPlano.texto(50, 50));
    }
}
