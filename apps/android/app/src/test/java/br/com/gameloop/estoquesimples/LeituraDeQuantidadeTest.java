package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import br.com.gameloop.estoquesimples.data.VehicleLoad;

/** O que a pessoa digita com vírgula é o que o app guarda e devolve ao campo. */
public class LeituraDeQuantidadeTest {

    @Test
    public void virgulaEhDecimal() {
        assertEquals(1.5, CurrencyHelper.parseCurrency("1,5", -1), 0);
        assertEquals(0.25, CurrencyHelper.parseCurrency("0,25", -1), 0);
        assertEquals(1234.56, CurrencyHelper.parseCurrency("1.234,56", -1), 0);
    }

    /** Antes de a moeda ser lida, o formato é o do Brasil, e não o americano. */
    @Test
    public void formatoPadraoTemVirgula() {
        assertEquals("73.509,5", CurrencyHelper.formatQuantity(73509.5));
        assertEquals("1,5", CurrencyHelper.formatQuantity(1.5));
    }

    @Test
    public void textoQueNaoEhNumeroUsaOPadrao() {
        assertEquals(-1, CurrencyHelper.parseCurrency("", -1), 0);
        assertEquals(-1, CurrencyHelper.parseCurrency("abc", -1), 0);
    }

    @Test
    public void oValorDoCampoVoltaIgual() {
        for (double valor : new double[]{0, 1.5, 0.25, 8950, 12000.75}) {
            assertEquals(valor, CurrencyHelper.parseCurrency(VehicleLoad.editable(valor), -1), 0);
        }
    }
}
