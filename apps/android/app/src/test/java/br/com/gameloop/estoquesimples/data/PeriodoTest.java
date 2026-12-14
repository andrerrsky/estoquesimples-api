package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

public class PeriodoTest {

    private static final TimeZone SP = TimeZone.getTimeZone("America/Sao_Paulo");

    private static long em(int ano, int mes, int dia, int hora, int min) {
        Calendar c = Calendar.getInstance(SP);
        c.clear();
        c.set(ano, mes - 1, dia, hora, min, 0);
        return c.getTimeInMillis();
    }

    private static final long AGORA = em(2026, 12, 14, 15, 30);

    @Test
    public void seteDiasContaHojeEComecaAMeiaNoite() {
        Periodo p = Periodo.atalho(Periodo.DIAS_7, AGORA, SP);
        assertEquals(em(2026, 12, 8, 0, 0), p.desde);
        assertEquals(Periodo.SEM_FIM, p.ate);
        assertTrue(p.contem(em(2026, 12, 8, 0, 0)));
        assertFalse(p.contem(em(2026, 12, 7, 23, 59)));
        assertEquals("7 dias", p.rotulo(AGORA, SP));
        assertEquals("nos últimos 7 dias", p.trecho(AGORA, SP));
    }

    @Test
    public void esteAnoEAnoPassado() {
        Periodo este = Periodo.atalho(Periodo.ESTE_ANO, AGORA, SP);
        assertEquals(em(2026, 1, 1, 0, 0), este.desde);
        assertEquals("em 2026", este.trecho(AGORA, SP));

        Periodo passado = Periodo.atalho(Periodo.ANO_PASSADO, AGORA, SP);
        assertEquals(em(2025, 1, 1, 0, 0), passado.desde);
        assertEquals(em(2026, 1, 1, 0, 0) - 1, passado.ate);
        assertTrue(passado.contem(em(2025, 12, 31, 23, 59)));
        assertFalse(passado.contem(em(2026, 1, 1, 0, 0)));
        assertEquals("em 2025", passado.trecho(AGORA, SP));
    }

    @Test
    public void tudo() {
        Periodo p = Periodo.atalho(Periodo.TUDO, AGORA, SP);
        assertTrue(p.tudo());
        assertTrue(p.contem(1L));
    }

    @Test
    public void datasIncluemODiaFinalInteiroEDesviramTrocadas() {
        Periodo p = Periodo.datas(2026, 4, 15, 2026, 3, 1, SP);
        assertEquals(em(2026, 3, 1, 0, 0), p.desde);
        assertTrue(p.contem(em(2026, 4, 15, 23, 59)));
        assertFalse(p.contem(em(2026, 4, 16, 0, 0)));
        assertEquals("01/03 – 15/04", p.rotulo(AGORA, SP));
        assertEquals("de 01/03 a 15/04", p.trecho(AGORA, SP));

        Periodo outroAno = Periodo.datas(2025, 11, 1, 2025, 11, 30, SP);
        assertEquals("01/11/2025 – 30/11/2025", outroAno.rotulo(AGORA, SP));

        Periodo umDia = Periodo.datas(2026, 12, 10, 2026, 12, 10, SP);
        assertEquals("10/12", umDia.rotulo(AGORA, SP));
        assertEquals("em 10/12", umDia.trecho(AGORA, SP));
    }
}
