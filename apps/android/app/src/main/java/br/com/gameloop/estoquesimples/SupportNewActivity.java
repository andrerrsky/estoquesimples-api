package br.com.gameloop.estoquesimples;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Patterns;
import android.view.MenuItem;
import android.view.View;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.android.material.textfield.TextInputLayout;

import java.util.concurrent.ExecutorService;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.ChaveDeEnvio;
import br.com.gameloop.estoquesimples.sync.SessionManager;
import br.com.gameloop.estoquesimples.sync.SupportClient;

/**
 * Nova solicitação de suporte. Com conta, a identificação vem da sessão;
 * sem conta, a pessoa pode deixar nome e e-mail (opcionais) — a resposta
 * chega de qualquer jeito por notificação neste aparelho.
 */
public class SupportNewActivity extends BaseActivity {

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private ScrollView scrollView;
    private TextView messageView;
    private TextInputLayout subjectLayout;
    private TextInputLayout messageLayout;
    private TextInputLayout emailLayout;
    private TextInputLayout nameLayout;
    private Button sendButton;
    private ProgressBar progress;
    private TextView[] chips;
    private String category = SupportClient.CATEGORY_QUESTION;
    /** Repetir o envio com a mesma chave não abre duas solicitações. */
    private ChaveDeEnvio chave = new ChaveDeEnvio();
    private DiscardGuard guard;
    private boolean enviando;

    /** Sem a permissão a solicitação funciona igual; só a resposta não vira aviso. */
    private final androidx.activity.result.ActivityResultLauncher<String> notificationPermission =
            registerForActivityResult(new androidx.activity.result.contract.ActivityResultContracts.RequestPermission(), granted -> { });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_support_new);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Nova solicitação");
        }

        scrollView = findViewById(R.id.scrollView);
        messageView = findViewById(R.id.messageView);
        subjectLayout = findViewById(R.id.subjectLayout);
        messageLayout = findViewById(R.id.messageLayout);
        emailLayout = findViewById(R.id.emailLayout);
        nameLayout = findViewById(R.id.nameLayout);
        sendButton = findViewById(R.id.sendButton);
        progress = findViewById(R.id.progress);

        guard = new DiscardGuard(this, "Descartar esta solicitação?");
        if (savedInstanceState != null) {
            category = savedInstanceState.getString("categoria", category);
            chave = new ChaveDeEnvio(savedInstanceState.getString("envio"),
                    savedInstanceState.getString("envio_conteudo"));
        }

        boolean signedIn = SessionManager.get(this).isSignedIn();
        findViewById(R.id.contactGroup).setVisibility(signedIn ? View.GONE : View.VISIBLE);

        // A resposta chega por notificação: no Android 13+ ela só aparece
        // com a permissão, que até aqui só era pedida em Configurações.
        // Só na abertura: recriar a tela não pergunta outra vez.
        if (savedInstanceState == null
                && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU
                && !new NotificationHelper(this).hasNotificationPermission()) {
            notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS);
        }

        chips = new TextView[] {
                findViewById(R.id.chipQuestion),
                findViewById(R.id.chipProblem),
                findViewById(R.id.chipSuggestion),
                findViewById(R.id.chipBilling),
                findViewById(R.id.chipAccount),
                findViewById(R.id.chipOther),
        };
        String[] keys = {
                SupportClient.CATEGORY_QUESTION,
                SupportClient.CATEGORY_PROBLEM,
                SupportClient.CATEGORY_SUGGESTION,
                SupportClient.CATEGORY_BILLING,
                SupportClient.CATEGORY_ACCOUNT,
                SupportClient.CATEGORY_OTHER,
        };
        for (int i = 0; i < chips.length; i++) {
            final String key = keys[i];
            chips[i].setOnClickListener(v -> selecionarCategoria(key));
        }
        selecionarCategoria(category);

        sendButton.setOnClickListener(v -> enviar());
    }

    @Override
    protected void onPostCreate(android.os.Bundle savedInstanceState) {
        super.onPostCreate(savedInstanceState);
        // Só agora os campos já têm o texto restaurado; ligado antes, o
        // preenchimento automático contaria como digitação.
        guard.watch(subjectLayout.getEditText(), messageLayout.getEditText(),
                emailLayout.getEditText(), nameLayout.getEditText());
        if (!(texto(subjectLayout) + texto(messageLayout) + texto(emailLayout) + texto(nameLayout)).isEmpty()) {
            guard.markDirty();
        }
    }

    @Override
    protected void onSaveInstanceState(@androidx.annotation.NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString("categoria", category);
        outState.putString("envio", chave.id());
        outState.putString("envio_conteudo", chave.conteudo());
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        executor.shutdownNow();
    }

    private void selecionarCategoria(String key) {
        category = key;
        String[] keys = {
                SupportClient.CATEGORY_QUESTION,
                SupportClient.CATEGORY_PROBLEM,
                SupportClient.CATEGORY_SUGGESTION,
                SupportClient.CATEGORY_BILLING,
                SupportClient.CATEGORY_ACCOUNT,
                SupportClient.CATEGORY_OTHER,
        };
        for (int i = 0; i < chips.length; i++) {
            chips[i].setSelected(keys[i].equals(key));
        }
    }

    private static String texto(TextInputLayout layout) {
        return layout.getEditText() == null || layout.getEditText().getText() == null
                ? ""
                : layout.getEditText().getText().toString().trim();
    }

    private void enviar() {
        if (enviando) {
            return;
        }
        showMessage(null);
        boolean assuntoOk = FormValidation.required(subjectLayout, "Diga em poucas palavras do que se trata.");
        boolean mensagemOk = FormValidation.required(messageLayout, "Conte o que aconteceu.");
        String email = texto(emailLayout);
        boolean emailOk = FormValidation.check(emailLayout,
                !email.isEmpty() && !Patterns.EMAIL_ADDRESS.matcher(email).matches(),
                "Informe um e-mail válido ou deixe em branco.");
        if (!assuntoOk || !mensagemOk || !emailOk) {
            FormValidation.focusFirstError(scrollView, subjectLayout, messageLayout, emailLayout);
            return;
        }

        final String assunto = texto(subjectLayout);
        final String mensagem = texto(messageLayout);
        final String nome = texto(nameLayout);
        final String contato = email.toLowerCase();

        final String categoria = category;
        final String envioId = chave.para(String.join("\n", categoria, assunto, mensagem, contato, nome));
        setBusy(true);
        executor.execute(() -> {
            try {
                SupportClient.Ticket ticket = new SupportClient(this).create(
                        envioId, assunto, mensagem, categoria, contato, nome);
                chave.concluido(envioId);
                Analytics.track(this, "support.ticket_submitted", Analytics.props("category", categoria));
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    Toast.makeText(this, "Solicitação #" + ticket.number + " enviada. Avisamos quando responder.", Toast.LENGTH_LONG).show();
                    startActivity(SupportTicketActivity.intent(this, ticket.id));
                    finish();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (!ConnectivityPrompt.report(this, e, this::enviar)) {
                        showMessage(e.actionMessage());
                    }
                });
            } catch (Exception e) {
                android.util.Log.e("SupportNewActivity", "falha ao abrir solicitação", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível enviar agora. Tente de novo.");
                });
            }
        });
    }

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        enviando = busy;
        sendButton.setEnabled(!busy);
        sendButton.setText(busy ? "Enviando…" : "Enviar solicitação");
    }

    private void showMessage(String message) {
        if (message == null) {
            messageView.setVisibility(View.GONE);
            return;
        }
        messageView.setText(message);
        messageView.setVisibility(View.VISIBLE);
        scrollView.smoothScrollTo(0, 0);
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            guard.confirmLeave();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
