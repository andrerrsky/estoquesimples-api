package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.UUID;

public class CadastroRapidoTest {

    @Test
    public void foraDoGrupoSempreAbreOFormularioCompleto() {
        assertFalse(CadastroRapido.abreRapido(false, null, 0));
        assertFalse(CadastroRapido.abreRapido(false, CadastroRapido.MODO_RAPIDO, 0));
    }

    @Test
    public void semEscolhaORapidoValeAteDezProdutos() {
        assertTrue(CadastroRapido.abreRapido(true, null, 0));
        assertTrue(CadastroRapido.abreRapido(true, null, 9));
        assertFalse(CadastroRapido.abreRapido(true, null, 10));
    }

    @Test
    public void aEscolhaDaPessoaValeMaisQueAQuantidade() {
        assertTrue(CadastroRapido.abreRapido(true, CadastroRapido.MODO_RAPIDO, 200));
        assertFalse(CadastroRapido.abreRapido(true, CadastroRapido.MODO_COMPLETO, 0));
    }

    @Test
    public void servidorDesligaParaTodos() {
        assertFalse(CadastroRapido.noGrupo("aparelho", false, 100));
        assertFalse(CadastroRapido.noGrupo("aparelho", true, 0));
        assertTrue(CadastroRapido.noGrupo("aparelho", true, 100));
        assertFalse(CadastroRapido.noGrupo(null, true, 50));
    }

    /** Os dois experimentos não podem cair sempre nos mesmos aparelhos. */
    @Test
    public void sorteioIndependenteDoConviteDeConta() {
        int rapido = 0;
        int ambos = 0;
        int total = 20_000;
        for (int i = 0; i < total; i++) {
            String id = UUID.nameUUIDFromBytes(("aparelho" + i).getBytes()).toString();
            boolean r = CadastroRapido.noGrupo(id, true, 50);
            if (r) rapido++;
            if (r && AccountPrompt.noExperimento(id, 50)) ambos++;
        }
        assertEquals(0.50, rapido / (double) total, 0.02);
        assertEquals(0.25, ambos / (double) total, 0.02);
    }
}
