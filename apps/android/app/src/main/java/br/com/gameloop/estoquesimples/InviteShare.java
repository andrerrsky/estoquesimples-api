package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.sync.TeamClient;

/**
 * Mandar o convite por fora do e-mail.
 *
 * Quando o e-mail se perde, a pessoa convidada costuma baixar o app e criar
 * uma conta própria, e cai num estoque vazio (chamado #1026, 23/12/2026). Com
 * o link em mãos, quem convidou resolve na hora pelo WhatsApp.
 */
final class InviteShare {

    /** Prefixo do link copiável; o do e-mail não tem. */
    private static final String PREFIXO_COPIAVEL = "esinv_";

    private InviteShare() {}

    static void copiar(Activity activity, TeamClient.Invite convite, String origem) {
        ClipboardManager area = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
        if (area == null) {
            return;
        }
        area.setPrimaryClip(ClipData.newPlainText("Convite", convite.link));
        Feedback.show(activity, "Link copiado. Mande só para quem foi convidado.");
        medir(activity, "copiar", origem);
    }

    static void whatsapp(Activity activity, TeamClient.Invite convite, String empresa, String origem) {
        Uri destino = Uri.parse("https://wa.me/?text=" + Uri.encode(mensagem(empresa, convite.link, convite.expiraEm)));
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, destino));
            medir(activity, "whatsapp", origem);
        } catch (android.content.ActivityNotFoundException e) {
            Feedback.show(activity, "Não deu para abrir o WhatsApp. Use \"Copiar link\".");
        }
    }

    /** O mesmo texto da web (apps/web/src/lib/invites.ts). */
    static String mensagem(String empresa, String link, String expiraEm) {
        String validade = data(expiraEm);
        return "Oi! Este é o seu convite para entrar no estoque de "
                + (empresa == null || empresa.isEmpty() ? "nossa empresa" : empresa)
                + " no Estoque Simples. Abra o link e toque em \"Aceitar convite\":\n" + link
                + "\n\nO link é só seu" + (validade.isEmpty() ? "." : " e vale até " + validade + ".");
    }

    /** Data de um instante ISO em dd/MM/yyyy, no fuso do aparelho; vazio se não der para ler. */
    static String data(String iso) {
        if (iso == null || iso.length() < 19) {
            return "";
        }
        try {
            java.text.SimpleDateFormat entrada =
                    new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US);
            entrada.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            java.util.Date quando = entrada.parse(iso.substring(0, 19));
            return new java.text.SimpleDateFormat("dd/MM/yyyy", java.util.Locale.US).format(quando);
        } catch (java.text.ParseException e) {
            return "";
        }
    }

    /**
     * O código de um convite, tenha a pessoa colado só ele, o link inteiro ou a
     * mensagem do WhatsApp com o link no meio.
     */
    static String codigo(String colado) {
        String texto = colado == null ? "" : colado.trim();
        java.util.regex.Matcher link =
                java.util.regex.Pattern.compile("/convite/([A-Za-z0-9_-]+)").matcher(texto);
        return link.find() ? link.group(1) : texto;
    }

    /** Só o link que chegou por e-mail prova que o endereço é da pessoa. */
    static boolean confirmaEmail(String codigo) {
        return !codigo.startsWith(PREFIXO_COPIAVEL);
    }

    private static void medir(Context context, String metodo, String origem) {
        Analytics.track(context, "invite.link_shared", Analytics.props("method", metodo, "origin", origem));
    }
}
