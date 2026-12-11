package br.com.gameloop.estoquesimples.sync;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SyncHoldTest {

    @Test
    public void nuncaCulpaAConexao() {
        assertFalse(SyncHold.text(false).contains("tiver conexão"));
        assertFalse(SyncHold.text(true).contains("tiver conexão"));
    }

    @Test
    public void economiaDeBateriaEhNomeada() {
        assertTrue(SyncHold.text(true).startsWith("A economia de bateria"));
    }

    @Test
    public void semEconomiaApontaARestricaoDoApp() {
        assertTrue(SyncHold.text(false).contains("Sem restrições"));
    }

    @Test
    public void sempreTranquilizaSobreOsDados() {
        assertTrue(SyncHold.text(false).endsWith("Nada do que você lançou se perde."));
        assertTrue(SyncHold.text(true).endsWith("Nada do que você lançou se perde."));
    }
}
