package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class InviteShareTest {

    private static final String LINK = "https://estoquesimples.com.br/convite/esinv_Ab-9_xyz";

    @Test
    public void codigoAceitaCodigoLinkOuMensagemInteira() {
        assertEquals("abc-123_X", InviteShare.codigo("  abc-123_X \n"));
        assertEquals("esinv_Ab-9_xyz", InviteShare.codigo(LINK));
        assertEquals("esinv_Ab-9_xyz",
                InviteShare.codigo(InviteShare.mensagem("Clínica", LINK, "2026-12-30T18:34:38.818Z")));
        assertEquals("", InviteShare.codigo(null));
    }

    @Test
    public void mensagemDizEmpresaEValidade() {
        String texto = InviteShare.mensagem("Clínica", LINK, "2026-12-30T18:34:38.818Z");
        assertTrue(texto.contains("estoque de Clínica no Estoque Simples"));
        assertTrue(texto.contains(LINK));
        assertTrue(texto.endsWith("vale até 30/12/2026."));
        assertTrue(InviteShare.mensagem(null, LINK, "").endsWith("O link é só seu."));
    }

    @Test
    public void soOLinkDoEmailConfirmaOEndereco() {
        assertTrue(InviteShare.confirmaEmail("abc-123"));
        assertFalse(InviteShare.confirmaEmail("esinv_abc"));
    }
}
