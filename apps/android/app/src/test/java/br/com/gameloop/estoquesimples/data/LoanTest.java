package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public class LoanTest {

    private static final String HOJE = "2026-12-22";

    private static Loan loan(String id, String quem, String prazo, long quando, double qtd,
                             double voltou, long volta) {
        return new Loan(id, "Furadeira", "un", quem, prazo, quando, null, qtd, voltou, volta, true);
    }

    @Test
    public void pendenteDescontaDevolucoesENuncaFicaNegativo() {
        assertEquals(3d, Loan.pending(5, 2), 0);
        assertEquals("saída vinda da nuvem chega negativa", 3d, Loan.pending(-5, 2), 0);
        assertEquals("duas devoluções offline não geram saldo negativo", 0d, Loan.pending(5, 7), 0);
        assertEquals("sem ruído de ponto flutuante", 0d, Loan.pending(0.3, 0.1 + 0.2), 0);
    }

    @Test
    public void atrasoPrecisaDePrazoEPendencia() {
        assertTrue(loan("a", "João", "2026-12-21", 1, 1, 0, 0).overdue(HOJE));
        assertFalse("hoje ainda está no prazo", loan("a", "João", HOJE, 1, 1, 0, 0).overdue(HOJE));
        assertFalse(loan("a", "João", null, 1, 1, 0, 0).overdue(HOJE));
        assertFalse(loan("a", "João", "2026-12-01", 1, 1, 1, 9).overdue(HOJE));
    }

    @Test
    public void prazoEmPalavras() {
        assertEquals("Atrasado 1 dia", loan("a", "J", "2026-12-21", 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Atrasado 12 dias", loan("a", "J", "2026-12-10", 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Volta hoje", loan("a", "J", HOJE, 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Volta amanhã", loan("a", "J", "2026-12-23", 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Faltam 10 dias", loan("a", "J", "2027-01-01", 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Sem prazo", loan("a", "J", null, 1, 1, 0, 0).dueLabel(HOJE));
        assertEquals("Devolvido", loan("a", "J", "2026-12-10", 1, 1, 1, 5).dueLabel(HOJE));
    }

    @Test
    public void listaOrdenaPeloPrazoEFiltra() {
        List<Loan> todos = Arrays.asList(
                loan("sem", "Ana", null, 1, 1, 0, 0),
                loan("depois", "José", "2027-01-10", 2, 1, 0, 0),
                loan("atrasado", "joao", "2026-12-01", 3, 2, 1, 4),
                loan("voltou1", "João", null, 1, 1, 1, 10),
                loan("voltou2", "João", null, 1, 1, 1, 20));
        assertEquals("atrasado depois sem", ids(Loan.filter(todos, Loan.OPEN, "", HOJE)));
        assertEquals("atrasado", ids(Loan.filter(todos, Loan.OVERDUE, null, HOJE)));
        assertEquals("voltou2 voltou1", ids(Loan.filter(todos, Loan.CLOSED, "", HOJE)));
        assertEquals("busca sem acento", "depois", ids(Loan.filter(todos, Loan.OPEN, "jose", HOJE)));
        assertEquals("busca pelo item", 3, Loan.filter(todos, Loan.OPEN, "FURA", HOJE).size());
    }

    @Test
    public void pessoasNaoRepetemPorGrafia() {
        assertEquals(1, Loan.people(Arrays.asList(
                loan("a", "João ", null, 1, 1, 0, 0), loan("b", "joao", null, 1, 1, 0, 0))));
    }

    @Test
    public void linhaDoHistorico() {
        assertNull(Loan.historyLine("saida", null, null, null));
        assertEquals("Emprestado para João", Loan.historyLine("saida", "João", null, null));
        assertEquals("Emprestado para João · até 20/01/2027",
                Loan.historyLine("saida", "João", null, "2027-01-20"));
        assertEquals("Devolvido por João", Loan.historyLine("entrada", "João", "x", null));
        assertEquals("Empréstimo para João estornado",
                Loan.historyLine("cancelamento", "João", null, "2027-01-20"));
        assertEquals("Devolução de João estornada",
                Loan.historyLine("cancelamento", "João", "x", null));
    }

    private static String ids(List<Loan> lista) {
        StringBuilder sb = new StringBuilder();
        for (Loan l : lista) sb.append(sb.length() == 0 ? "" : " ").append(l.uuid);
        return sb.toString();
    }
}
