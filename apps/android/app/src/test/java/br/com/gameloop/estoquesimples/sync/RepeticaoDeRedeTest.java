package br.com.gameloop.estoquesimples.sync;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RepeticaoDeRedeTest {

    @Test
    public void postQueSaiuDoAparelhoNaoSeRepeteSozinho() {
        assertFalse(RepeticaoDeRede.podeRepetir("POST", "/v1/workspaces", false, true));
        assertFalse(RepeticaoDeRede.podeRepetir("POST", "/v1/auth/register", false, true));
    }

    @Test
    public void postQueNemConectouPodeRepetir() {
        assertTrue(RepeticaoDeRede.podeRepetir("POST", "/v1/workspaces", false, false));
    }

    @Test
    public void oQueOServidorReconheceContinuaRepetindo() {
        assertTrue(RepeticaoDeRede.podeRepetir("POST", "/v1/workspaces/w1/sync/push", false, true));
        assertTrue(RepeticaoDeRede.podeRepetir("POST", "/v1/auth/refresh", false, true));
        assertTrue(RepeticaoDeRede.podeRepetir("POST", "/v1/support/tickets", true, true));
    }

    @Test
    public void leituraEAlteracaoSemEfeitoDobradoRepetem() {
        for (String metodo : new String[]{"GET", "PUT", "DELETE"}) {
            assertTrue(RepeticaoDeRede.podeRepetir(metodo, "/v1/x", false, true));
        }
    }

    @Test
    public void chaveDeEnvioValeEnquantoOTextoForOMesmo() {
        ChaveDeEnvio chave = new ChaveDeEnvio();
        String primeira = chave.para("oi");
        assertEquals(primeira, chave.para("oi"));
        assertEquals(primeira, new ChaveDeEnvio(chave.id(), chave.conteudo()).para("oi"));
        assertNotEquals(primeira, chave.para("oi, corrigido"));
        String segunda = chave.para("oi, corrigido");
        chave.concluido(chave.id());
        assertNotEquals(segunda, chave.para("oi, corrigido"));
    }
}
