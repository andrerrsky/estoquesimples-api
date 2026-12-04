package br.com.gameloop.estoquesimples.billing;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlayBillingOwnerTest {

    @Test
    public void compraDeOutraEmpresaEhDeOutra() {
        assertTrue(PlayBilling.belongsToOtherWorkspace("hash-a", "hash-b"));
    }

    @Test
    public void compraDestaEmpresaNaoEhDeOutra() {
        assertFalse(PlayBilling.belongsToOtherWorkspace("hash-a", "hash-a"));
    }

    @Test
    public void compraSemMarcaNaoContaComoDeOutra() {
        // Compras antigas, sem obfuscatedAccountId, podem ser desta empresa.
        assertFalse(PlayBilling.belongsToOtherWorkspace(null, "hash-a"));
        assertFalse(PlayBilling.belongsToOtherWorkspace("", "hash-a"));
    }
}
