package br.com.gameloop.estoquesimples.data;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Um empréstimo: a saída que vai voltar e o que já voltou dela.
 *
 * Não existe cadastro de empréstimo. O que falta devolver é conta sobre o
 * histórico (saída menos devoluções), a mesma da API; assim duas devoluções
 * feitas sem internet em aparelhos diferentes se resolvem sozinhas.
 */
public final class Loan {

    public static final String OPEN = "open";
    public static final String OVERDUE = "overdue";
    public static final String CLOSED = "closed";

    public final String uuid;
    public final String productName;
    public final String unit;
    public final String loanTo;
    public final String dueOn;
    public final long when;
    public final String note;
    public final double quantity;
    public final double returned;
    public final long lastReturnAt;
    /** O produto ainda existe, então a devolução tem para onde voltar. */
    public final boolean productAlive;
    /** Quem levou assinou. */
    public final boolean signed;

    public Loan(String uuid, String productName, String unit, String loanTo, String dueOn,
                long when, String note, double quantity, double returned, long lastReturnAt,
                boolean productAlive) {
        this(uuid, productName, unit, loanTo, dueOn, when, note, quantity, returned,
                lastReturnAt, productAlive, false);
    }

    public Loan(String uuid, String productName, String unit, String loanTo, String dueOn,
                long when, String note, double quantity, double returned, long lastReturnAt,
                boolean productAlive, boolean signed) {
        this.uuid = uuid;
        this.productName = productName;
        this.unit = unit;
        this.loanTo = loanTo;
        this.dueOn = dueOn;
        this.when = when;
        this.note = note;
        this.quantity = Math.abs(quantity);
        this.returned = returned;
        this.lastReturnAt = lastReturnAt;
        this.productAlive = productAlive;
        this.signed = signed;
    }

    /** Falta devolver, sem o ruído do ponto flutuante e nunca abaixo de zero. */
    public double pending() {
        return pending(quantity, returned);
    }

    public static double pending(double quantity, double returned) {
        double falta = Math.round((Math.abs(quantity) - returned) * 10_000d) / 10_000d;
        return Math.max(0d, falta);
    }

    public boolean canReturn() {
        return productAlive && pending() > 0;
    }

    /** Dias até a data combinada; negativo = atrasado; nulo = sem data. */
    public Integer daysLeft(String hoje) {
        return dueOn == null ? null : Dias.entre(hoje, dueOn);
    }

    public boolean overdue(String hoje) {
        Integer dias = daysLeft(hoje);
        return pending() > 0 && dias != null && dias < 0;
    }

    /** O prazo em palavras, igual à versão web. */
    public String dueLabel(String hoje) {
        if (pending() <= 0) return "Devolvido";
        Integer dias = daysLeft(hoje);
        if (dias == null) return "Sem prazo";
        if (dias < 0) return dias == -1 ? "Atrasado 1 dia" : "Atrasado " + (-dias) + " dias";
        if (dias == 0) return "Volta hoje";
        if (dias == 1) return "Volta amanhã";
        return "Faltam " + dias + " dias";
    }

    /** Recorte e ordem da tela: em aberto, o prazo que vence antes vem na frente. */
    public static List<Loan> filter(List<Loan> todos, String filtro, String busca, String hoje) {
        String termo = CustomerRepository.fold(busca == null ? "" : busca.trim());
        List<Loan> lista = new ArrayList<>();
        for (Loan l : todos) {
            boolean entra = CLOSED.equals(filtro) ? l.pending() <= 0
                    : OVERDUE.equals(filtro) ? l.overdue(hoje) : l.pending() > 0;
            if (entra && (termo.isEmpty() || CustomerRepository.fold(l.loanTo).contains(termo)
                    || CustomerRepository.fold(l.productName).contains(termo))) {
                lista.add(l);
            }
        }
        if (CLOSED.equals(filtro)) {
            Collections.sort(lista, (a, b) -> Long.compare(b.lastReturnAt, a.lastReturnAt));
        } else {
            Collections.sort(lista, (a, b) -> {
                if (a.dueOn == null || b.dueOn == null) {
                    if (a.dueOn != null) return -1;
                    if (b.dueOn != null) return 1;
                    return Long.compare(a.when, b.when);
                }
                int v = a.dueOn.compareTo(b.dueOn);
                return v != 0 ? v : Long.compare(a.when, b.when);
            });
        }
        return lista;
    }

    /** Com quantas pessoas diferentes há algo em aberto ("João" e "joao" são a mesma). */
    public static int people(List<Loan> emAberto) {
        Set<String> nomes = new HashSet<>();
        for (Loan l : emAberto) {
            nomes.add(CustomerRepository.fold(l.loanTo.trim()));
        }
        return nomes.size();
    }

    /**
     * Linha do histórico. O estorno copia quem levou, mas dizer "Emprestado
     * para" nele contaria um empréstimo que foi desfeito.
     */
    public static String historyLine(String tipo, String loanTo, String loanMovementUuid,
                                     String dueOn) {
        if (loanTo == null || loanTo.isEmpty()) return null;
        boolean devolucao = loanMovementUuid != null;
        if (MovementRepository.CANCELAMENTO.equalsIgnoreCase(tipo)) {
            return (devolucao ? "Devolução de " : "Empréstimo para ") + loanTo
                    + (devolucao ? " estornada" : " estornado");
        }
        if (devolucao) return "Devolvido por " + loanTo;
        return "Emprestado para " + loanTo
                + (dueOn == null ? "" : " · até " + Dias.legivel(dueOn));
    }
}
