package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

import java.lang.reflect.Field;

public class SyncGateTest {

    @Before
    public void processoNovo() throws Exception {
        for (String campo : new String[]{"active", "decidido"}) {
            Field f = SyncGate.class.getDeclaredField(campo);
            f.setAccessible(true);
            f.setBoolean(null, false);
        }
        SyncGate.setDecisor(null);
    }

    @Test
    public void primeiraGravacaoPerguntaSeNinguemDecidiu() {
        int[] vezes = {0};
        SyncGate.setDecisor(() -> {
            vezes[0]++;
            return true;
        });
        assertTrue(SyncGate.shouldEnqueue());
        assertTrue(SyncGate.shouldEnqueue());
        assertEquals(1, vezes[0]);
    }

    @Test
    public void oQueJaFoiDecididoVale() {
        SyncGate.setActive(false);
        SyncGate.setDecisor(() -> true);
        assertFalse(SyncGate.shouldEnqueue());
    }

    @Test
    public void falhaAoPerguntarNaoFechaAFila() {
        SyncGate.setDecisor(() -> {
            throw new IllegalStateException("sessão ilegível");
        });
        assertFalse(SyncGate.shouldEnqueue());
        SyncGate.setDecisor(() -> true);
        assertTrue(SyncGate.shouldEnqueue());
    }

    @Test
    public void oQueVeioDaNuvemNaoVolta() {
        SyncGate.setActive(true);
        SyncGate.suppressForRemoteApply(true);
        try {
            assertFalse(SyncGate.shouldEnqueue());
        } finally {
            SyncGate.suppressForRemoteApply(false);
        }
    }
}
