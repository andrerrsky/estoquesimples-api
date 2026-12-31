package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.os.Handler;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import java.util.concurrent.Executor;

import br.com.gameloop.estoquesimples.sync.AccountService;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.SessionManager;

/**
 * Confirmação do e-mail da conta.
 *
 * Convidar alguém envia mensagem em nome da empresa; o servidor só autoriza
 * depois que o próprio endereço foi confirmado. Esta caixa é o caminho para
 * colar o código do e-mail sem sair da tela em que a pessoa estava.
 */
final class EmailVerificationUi {

    interface OnVerified {
        void run();
    }

    private EmailVerificationUi() {}

    static void prompt(
            Activity activity,
            AccountService accounts,
            Executor executor,
            Handler main,
            OnVerified onVerified) {
        prompt(activity, accounts, executor, main, "Sem essa confirmação "
                + "não é possível convidar outras pessoas, mesmo sendo o "
                + "proprietário da empresa.", onVerified, null);
    }

    /** {@code onSkipped}: a pessoa deixou para depois e o fluxo precisa seguir por outro lado. */
    static void prompt(
            Activity activity,
            AccountService accounts,
            Executor executor,
            Handler main,
            String motivo,
            OnVerified onVerified,
            Runnable onSkipped) {
        String email = SessionManager.get(activity).userEmail();
        View caixa = LayoutInflater.from(activity).inflate(R.layout.dialog_verify_email, null);
        TextInputLayout campoLayout = caixa.findViewById(R.id.verifyEmailCodeLayout);
        EditText campo = caixa.findViewById(R.id.verifyEmailCodeField);

        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("Confirme seu e-mail")
                .setMessage("Enviamos um código para " + (email != null ? email : "sua conta")
                        + ". Cole o código inteiro da mensagem. " + motivo)
                .setView(caixa)
                .setCancelable(onSkipped == null)
                .setNegativeButton("Agora não", (d, w) -> {
                    if (onSkipped != null) {
                        onSkipped.run();
                    }
                })
                .setNeutralButton("Reenviar", null)
                .setPositiveButton("Confirmar", null)
                .create();

        dialog.setOnShowListener(shown -> {
            DialogoEnvio[] envio = new DialogoEnvio[1];
            envio[0] = new DialogoEnvio(dialog, (ViewGroup) caixa, () -> {
                String codigo = campo.getText() != null ? campo.getText().toString().trim() : "";
                if (FormValidation.check(campoLayout, codigo.length() < 20,
                        "Cole o código inteiro que chegou no e-mail.")) {
                    confirmar(activity, accounts, executor, main, campoLayout, envio[0], codigo, onVerified);
                }
            });
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v ->
                    reenviar(activity, accounts, executor, main, dialog, envio[0]));
        });
        dialog.show();
    }

    private static void confirmar(
            Activity activity,
            AccountService accounts,
            Executor executor,
            Handler main,
            TextInputLayout campoLayout,
            DialogoEnvio envio,
            String codigo,
            OnVerified onVerified) {
        envio.enviando("Confirmando…");
        executor.execute(() -> {
            try {
                accounts.confirmEmail(codigo);
                main.post(() -> {
                    if (!Tela.viva(activity)) {
                        return;
                    }
                    boolean esperava = envio.aberto();
                    envio.fechar();
                    Toast.makeText(activity, "E-mail confirmado.", Toast.LENGTH_SHORT).show();
                    // Quem tocou em "Agora não" já seguiu por outro caminho.
                    if (esperava && onVerified != null) {
                        onVerified.run();
                    }
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(activity) || !envio.aberto()) {
                        return;
                    }
                    if (e.isTransient() || ConnectivityPrompt.isOffline(e)
                            || !"AUTH_TOKEN_INVALID".equals(e.getCode())) {
                        envio.falhou(e);
                    } else {
                        envio.falhou((String) null);
                        FormValidation.check(campoLayout, true,
                                "Código inválido ou vencido. Toque em “Reenviar” para receber outro.");
                    }
                });
            } catch (Exception e) {
                main.post(() -> {
                    if (Tela.viva(activity) && envio.aberto()) {
                        envio.falhou("Não foi possível falar com o servidor. Tente de novo.");
                    }
                });
            }
        });
    }

    private static void reenviar(
            Activity activity,
            AccountService accounts,
            Executor executor,
            Handler main,
            AlertDialog dialog,
            DialogoEnvio envio) {
        android.widget.Button botao = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        botao.setEnabled(false);
        botao.setText("Reenviando…");
        executor.execute(() -> {
            String falha = null;
            try {
                accounts.resendVerification();
            } catch (ApiException e) {
                falha = e.actionMessage();
            } catch (Exception e) {
                falha = "Não foi possível falar com o servidor. Tente de novo.";
            }
            String motivo = falha;
            main.post(() -> {
                if (!Tela.viva(activity) || !envio.aberto()) {
                    return;
                }
                botao.setEnabled(true);
                botao.setText("Reenviar");
                if (motivo != null) {
                    envio.falhou(motivo);
                    return;
                }
                Toast.makeText(activity, "Código reenviado. Confira sua caixa de entrada.",
                        Toast.LENGTH_LONG).show();
            });
        });
    }
}
