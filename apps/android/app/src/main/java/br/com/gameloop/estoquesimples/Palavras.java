package br.com.gameloop.estoquesimples;

import android.content.Context;

import br.com.gameloop.estoquesimples.sync.CompanyOptions;

/**
 * Como a empresa chama quem leva o produto: cliente e compra ou, no "Uso
 * interno", funcionário e retirada (solicitação #1025).
 *
 * <p>Muda só o texto. O cadastro, o histórico e os totais são os mesmos, então
 * ligar ou desligar a opção não converte nem perde nada. Todas as palavras
 * trocadas têm o mesmo gênero, para as frases em volta não mudarem. A web tem
 * o mesmo vocabulário em {@code apps/web/src/lib/people-words.ts}.
 */
final class Palavras {

    final boolean interno;
    /** "cliente" / "funcionário". */
    final String um;
    final String varios;
    final String Um;
    final String Varios;
    /** "compra" / "retirada": a saída vista do lado de quem leva. */
    final String saida;
    final String saidas;
    final String Saidas;
    /** "venda" / "retirada": a saída vista do lado de quem entrega. */
    final String venda;
    final String vendas;
    final String Vendas;

    Palavras(boolean interno) {
        this.interno = interno;
        um = interno ? "funcionário" : "cliente";
        varios = interno ? "funcionários" : "clientes";
        Um = interno ? "Funcionário" : "Cliente";
        Varios = interno ? "Funcionários" : "Clientes";
        saida = interno ? "retirada" : "compra";
        saidas = interno ? "retiradas" : "compras";
        Saidas = interno ? "Retiradas" : "Compras";
        venda = interno ? "retirada" : "venda";
        vendas = interno ? "retiradas" : "vendas";
        Vendas = interno ? "Retiradas" : "Vendas";
    }

    static Palavras de(Context context) {
        return new Palavras(CompanyOptions.internalUse(context));
    }

    /** A frase de venda ou, no uso interno, a outra. */
    String ou(String venda, String uso) {
        return interno ? uso : venda;
    }
}
