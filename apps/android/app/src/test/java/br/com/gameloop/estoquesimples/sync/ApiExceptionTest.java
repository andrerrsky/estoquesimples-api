package br.com.gameloop.estoquesimples.sync;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ApiExceptionTest {

    @Test
    public void contaBloqueadaNoLoginExplicaEPedeSuporte() {
        ApiException e = new ApiException(403, ApiException.CONTA_BLOQUEADA, "Conta suspensa.", null);
        assertTrue(e.isAccountBlocked());
        assertFalse(e.needsReauth());
        assertTrue(e.userMessage().contains("bloqueada"));
        assertTrue(e.userMessage().contains("suporte"));
    }

    @Test
    public void contaBloqueadaComSessaoAbertaEncerraASessao() {
        ApiException e = new ApiException(401, ApiException.CONTA_BLOQUEADA, "Conta suspensa.", null);
        assertTrue(e.needsReauth());
        assertTrue(e.userMessage().contains("bloqueada"));
    }

    @Test
    public void sessaoExpiradaContinuaComAMensagemDeSempre() {
        ApiException e = new ApiException(401, "AUTH_SESSION_REVOKED", "Sessão encerrada.", null);
        assertFalse(e.isAccountBlocked());
        assertTrue(e.userMessage().contains("sessão expirou"));
    }

    @Test
    public void acaoManualNaoPrometeTentarSozinha() {
        for (ApiException e : new ApiException[]{
                new ApiException(503, "INTERNAL", "x", null),
                new ApiException(0, ApiException.SEM_REDE, "x", null)}) {
            assertFalse(e.actionMessage().contains("automaticamente"));
            assertFalse(e.actionMessage().contains("salvas"));
            assertTrue(e.actionMessage().contains("ente de novo"));
        }
    }

    @Test
    public void sessaoEncerradaNaAcaoManualPedeParaEntrar() {
        ApiException e = new ApiException(401, "AUTH_SESSION_REVOKED", "Sessão encerrada.", null);
        assertTrue(e.actionMessage().contains("Entre de novo"));
    }

    @Test
    public void contaBloqueadaNaAcaoManualContinuaFalandoEmBloqueio() {
        ApiException e = new ApiException(401, ApiException.CONTA_BLOQUEADA, "Conta suspensa.", null);
        assertTrue(e.actionMessage().contains("bloqueada"));
    }
}
