package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.content.Intent;
import android.view.MenuItem;

/**
 * Tratamento único dos itens do menu ⋮ que existem em mais de uma tela.
 * Cada Activity só cuida do que é dela (ex.: "Edição em Massa" na Início)
 * e delega o resto para cá.
 */
public final class AppMenu {

    private AppMenu() {
    }

    /**
     * Validades, Empréstimos e Caminhões só aparecem para quem ligou cada um
     * em Opções: o menu de quem vende parafuso não precisa dos itens.
     */
    public static void prepare(Activity activity, android.view.Menu menu) {
        MenuItem validades = menu.findItem(R.id.menu_expiry);
        if (validades != null) {
            validades.setVisible(
                    br.com.gameloop.estoquesimples.sync.CompanyOptions.batchesEnabled(activity));
        }
        MenuItem emprestimos = menu.findItem(R.id.menu_loans);
        if (emprestimos != null) {
            emprestimos.setVisible(
                    br.com.gameloop.estoquesimples.sync.CompanyOptions.loansEnabled(activity));
        }
        MenuItem caminhoes = menu.findItem(R.id.menu_vehicles);
        if (caminhoes != null) {
            caminhoes.setVisible(
                    br.com.gameloop.estoquesimples.sync.CompanyOptions.vehiclesEnabled(activity));
        }
        MenuItem pessoas = menu.findItem(R.id.menu_customers);
        if (pessoas != null) {
            pessoas.setTitle(Palavras.de(activity).Varios);
        }
        MenuItem trocar = menu.findItem(R.id.menu_switch_workspace);
        if (trocar != null) {
            // peek: o menu é montado na abertura, e criar a sessão aqui prendia
            // a tela. Ele é conferido de novo cada vez que se abre.
            br.com.gameloop.estoquesimples.sync.SessionManager session =
                    br.com.gameloop.estoquesimples.sync.SessionManager.peek();
            boolean entrou = session != null && session.isSignedIn();
            trocar.setVisible(entrou);
            if (entrou && session.workspaceId() == null) {
                // Conta sem empresa: sem este caminho ela não tinha saída.
                trocar.setTitle("Escolher ou criar empresa");
            } else if (entrou) {
                trocar.setTitle(session.workspaceName() == null ? "Trocar de empresa"
                        : "Trocar de empresa (" + session.workspaceName() + ")");
            }
        }
    }

    public static boolean handle(Activity activity, MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.menu_customers) {
            CustomersActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_reorder) {
            ReorderActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_conference) {
            ConferenceActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_expiry) {
            ExpiryActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_loans) {
            LoansActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_vehicles) {
            VehiclesActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_analytics) {
            activity.startActivity(new Intent(activity, AnalyticsActivity.class));
            return true;
        } else if (id == R.id.menu_account) {
            activity.startActivity(new Intent(activity, AccountActivity.class));
            return true;
        } else if (id == R.id.menu_switch_workspace) {
            activity.startActivity(new Intent(activity, AccountActivity.class)
                    .putExtra(AccountActivity.EXTRA_SWITCH_WORKSPACE, true));
            return true;
        } else if (id == R.id.menu_subscription) {
            SubscriptionActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_settings) {
            activity.startActivity(new Intent(activity, SettingsActivity.class));
            return true;
        } else if (id == R.id.menu_whats_new) {
            WhatsNewActivity.open(activity, "menu");
            return true;
        } else if (id == R.id.menu_blog) {
            br.com.gameloop.estoquesimples.blog.BlogActivity.open(activity);
            return true;
        } else if (id == R.id.menu_support) {
            // "Ajuda e suporte" começa pelas perguntas frequentes; falar com
            // o suporte fica a um toque, no fim daquela tela.
            HelpActivity.open(activity);
            return true;
        } else if (id == R.id.menu_about) {
            activity.startActivity(new Intent(activity, AboutActivity.class));
            return true;
        }
        return false;
    }
}
