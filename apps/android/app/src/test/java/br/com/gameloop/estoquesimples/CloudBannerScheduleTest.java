package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CloudBannerScheduleTest {

    private static final long DIA = 24L * 60 * 60 * 1000;
    private static final long AGORA = 1_800_000_000_000L;

    @Test
    public void nuncaFechadoAparece() {
        assertTrue(CloudBannerSchedule.podeMostrar(AGORA, 0L, 0));
    }

    @Test
    public void silencioCresceACadaFechamento() {
        assertEquals(0L, CloudBannerSchedule.silencioMs(0));
        assertEquals(3 * DIA, CloudBannerSchedule.silencioMs(1));
        assertEquals(7 * DIA, CloudBannerSchedule.silencioMs(2));
        assertEquals(15 * DIA, CloudBannerSchedule.silencioMs(3));
        assertEquals(30 * DIA, CloudBannerSchedule.silencioMs(4));
        assertEquals(30 * DIA, CloudBannerSchedule.silencioMs(12));
    }

    @Test
    public void primeiroFechamentoVoltaEmTresDias() {
        assertFalse(CloudBannerSchedule.podeMostrar(AGORA, AGORA - 2 * DIA, 1));
        assertTrue(CloudBannerSchedule.podeMostrar(AGORA, AGORA - 3 * DIA, 1));
    }

    @Test
    public void terceiroFechamentoEsperaQuinzeDias() {
        assertFalse(CloudBannerSchedule.podeMostrar(AGORA, AGORA - 14 * DIA, 3));
        assertTrue(CloudBannerSchedule.podeMostrar(AGORA, AGORA - 15 * DIA, 3));
    }

    @Test
    public void fechadoEmVersaoAntigaSemContagemValeComoUm() {
        assertFalse(CloudBannerSchedule.podeMostrar(AGORA, AGORA - DIA, 0));
        assertTrue(CloudBannerSchedule.podeMostrar(AGORA, AGORA - 3 * DIA, 0));
    }

    @Test
    public void relogioAdiantadoNaoEscondeOAviso() {
        assertTrue(CloudBannerSchedule.podeMostrar(AGORA, AGORA + 40 * DIA, 2));
    }
}
