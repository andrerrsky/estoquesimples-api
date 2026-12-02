package br.com.gameloop.estoquesimples.sync;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Quando entrar numa empresa precisa esvaziar o banco do aparelho.
 *
 * O erro que isto evita: sair da conta e entrar em outra empresa mandava o
 * estoque da primeira para a segunda.
 */
public class WorkspaceSwitchTest {

    @Test
    public void outraEmpresaComDadosEsvazia() {
        assertTrue(WorkspaceSwitch.shouldClear("empresa-a", "empresa-b", true));
    }

    @Test
    public void mesmaEmpresaNaoEsvazia() {
        assertFalse(WorkspaceSwitch.shouldClear("empresa-a", "empresa-a", true));
    }

    @Test
    public void aparelhoQueNuncaSincronizouLevaOQueTemParaANuvem() {
        // Sem dono conhecido, o que existe foi cadastrado aqui antes da conta.
        assertFalse(WorkspaceSwitch.shouldClear(null, "empresa-b", true));
    }

    @Test
    public void bancoVazioNaoPrecisaDeNada() {
        assertFalse(WorkspaceSwitch.shouldClear("empresa-a", "empresa-b", false));
    }
}
