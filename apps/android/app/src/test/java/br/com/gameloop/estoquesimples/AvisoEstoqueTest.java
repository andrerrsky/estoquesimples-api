package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AvisoEstoqueTest {

    private static final long DIA = 24L * 3_600_000L;

    @Test
    public void convidaUmaVezQuemEstaSemPermissao() {
        assertTrue(AvisoEstoque.deveConvidar(true, false, true, 0, 0, DIA));
        assertFalse(AvisoEstoque.deveConvidar(true, true, true, 0, 0, DIA));
        assertFalse(AvisoEstoque.deveConvidar(false, false, true, 0, 0, DIA));
    }

    @Test
    public void quemDesligouOAvisoNaoEhConvidado() {
        assertFalse(AvisoEstoque.deveConvidar(true, false, false, 0, 0, DIA));
    }

    @Test
    public void segundoConviteSoDepoisDeTrintaDiasENuncaUmTerceiro() {
        assertFalse(AvisoEstoque.deveConvidar(true, false, true, 1, 10 * DIA, 39 * DIA));
        assertTrue(AvisoEstoque.deveConvidar(true, false, true, 1, 10 * DIA, 40 * DIA));
        assertFalse(AvisoEstoque.deveConvidar(true, false, true, 2, 0, 400 * DIA));
    }
}
