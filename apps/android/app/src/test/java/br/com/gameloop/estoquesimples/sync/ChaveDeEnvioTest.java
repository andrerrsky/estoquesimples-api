package br.com.gameloop.estoquesimples.sync;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.junit.Test;

public class ChaveDeEnvioTest {

    @Test
    public void mesmoTextoRepeteAChaveETextoNovoTroca() {
        ChaveDeEnvio chave = new ChaveDeEnvio();
        String primeira = chave.para("oi");
        assertEquals(primeira, chave.para("oi"));
        assertNotEquals(primeira, chave.para("oi, corrigido"));
    }

    @Test
    public void depoisDeConfirmadoOMesmoTextoEOutroEnvio() {
        ChaveDeEnvio chave = new ChaveDeEnvio();
        String primeira = chave.para("oi");
        chave.concluido(primeira);
        assertNotEquals(primeira, chave.para("oi"));
    }

    @Test
    public void envioAntigoQueTerminaNaoApagaAChaveDoNovo() {
        ChaveDeEnvio chave = new ChaveDeEnvio();
        String antiga = chave.para("conversa A");
        String nova = chave.para("conversa B");
        chave.concluido(antiga);
        assertEquals(nova, chave.para("conversa B"));
    }
}
