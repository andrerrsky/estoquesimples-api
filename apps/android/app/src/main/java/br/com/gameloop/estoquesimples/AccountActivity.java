package br.com.gameloop.estoquesimples;

import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.Log;
import android.view.LayoutInflater;
import android.view.MenuItem;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;

import br.com.gameloop.estoquesimples.data.Diagnostics;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.data.OutboxRepository;
import br.com.gameloop.estoquesimples.data.SyncMeta;
import br.com.gameloop.estoquesimples.billing.PendingPurchase;
import br.com.gameloop.estoquesimples.sync.AccountService;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;
import br.com.gameloop.estoquesimples.sync.PasswordPolicy;
import br.com.gameloop.estoquesimples.sync.RemoteConfig;
import br.com.gameloop.estoquesimples.sync.RememberedLogin;
import br.com.gameloop.estoquesimples.sync.SessionManager;
import br.com.gameloop.estoquesimples.sync.SyncBootstrap;
import br.com.gameloop.estoquesimples.sync.SyncScheduler;
import br.com.gameloop.estoquesimples.sync.SyncStatus;
import br.com.gameloop.estoquesimples.sync.TeamClient;
import br.com.gameloop.estoquesimples.sync.WorkspaceSwitch;

/**
 * Conta e estado da sincronização.
 *
 * Toda operação de rede sai da thread principal e volta pelo handler. A tela é
 * escrita para ser honesta sobre o que está acontecendo: se algo não pode ser
 * sincronizado, o motivo aparece aqui, junto com a garantia de que os dados
 * continuam no aparelho.
 */
public class AccountActivity extends BaseActivity {

    private static final String TAG = "AccountActivity";

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private LinearLayout signedInSection;
    private LinearLayout signedOutSection;
    private TextView accountEmail;
    private TextView accountWorkspace;
    private TextView accountRole;
    private TextView accountSubscription;
    private TextView accountLastSync;
    private TextView accountPending;
    private TextView syncStatus;
    /** O aviso da primeira sincronização apareceu nesta visita: some ao sair. */
    private boolean avisoMesclaVisto;

    /**
     * Aberta pelo paywall ("Criar conta e assinar"): ao terminar de entrar,
     * volta para a assinatura em vez de deixar a pessoa na tela de conta. Era
     * onde a intenção de compra se perdia — 189 das 426 aberturas do paywall
     * em 30 dias foram de quem ainda não tinha conta (02/12/2026).
     */
    public static final String EXTRA_RETURN_TO_PAYWALL = "br.com.gameloop.estoquesimples.RETURN_TO_PAYWALL";
    /** Abre a tela já na escolha de outra empresa (atalho do menu da tela inicial). */
    public static final String EXTRA_SWITCH_WORKSPACE = "br.com.gameloop.estoquesimples.SWITCH_WORKSPACE";
    /** Abre a tela já mostrando os convites de equipe desta conta (aviso da tela inicial). */
    public static final String EXTRA_MY_INVITES = "br.com.gameloop.estoquesimples.MY_INVITES";
    /** Abre em "Criar conta": quem tocou num convite de cadastro ainda não tem uma. */
    private static final String EXTRA_CREATE_ACCOUNT = "br.com.gameloop.estoquesimples.CREATE_ACCOUNT";
    /** De onde a pessoa veio; vira `origin` nos eventos do cadastro. */
    private static final String EXTRA_ORIGEM = "br.com.gameloop.estoquesimples.ACCOUNT_ORIGIN";
    private static final String STATE_REGISTER_MODE = "registerMode";

    /**
     * A tela já do lado de "Criar conta".
     *
     * Todos os convites abriam em "Entrar", e quem tocava em "Salvar na
     * nuvem" encontrava um pedido de senha que não tinha: só 44% de quem tocou
     * chegou a criar a conta (122 de 277, medição de 29/12/2026).
     */
    public static Intent criarConta(android.content.Context context, String origem) {
        return new Intent(context, AccountActivity.class)
                .putExtra(EXTRA_CREATE_ACCOUNT, true)
                .putExtra(EXTRA_ORIGEM, origem);
    }

    /** O cadastro começou a ser digitado nesta visita: o evento sai uma vez. */
    private boolean cadastroIniciado;
    private TextView messageView;
    private ProgressBar progress;
    private TextInputLayout nameLayout;
    private TextInputLayout emailLayout;
    private TextInputLayout passwordLayout;
    private EditText nameField;
    private EditText emailField;
    private EditText passwordField;
    private ScrollView scrollView;
    private View passwordRules;
    private TextView ruleLength;
    private TextView ruleCommon;
    private TextView ruleRepeated;
    private TextView ruleEmail;
    private Button primaryButton;
    private Button forgotPasswordButton;
    private Button toggleModeButton;
    private CheckBox rememberLogin;
    private TextView legalNotice;

    /** Evita apagar o login lembrado ao marcar a caixa na hora de preencher. */
    private boolean ajustandoLembrar;
    private boolean rememberRestored;
    private boolean wasSignedIn;

    private SessionManager session;
    private AccountService accounts;

    /** Cadastro exige nome; entrada, não. */
    private boolean registerMode;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_account);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Conta e nuvem");
        }

        session = SessionManager.get(this);
        accounts = new AccountService(this);

        bindViews();
        // Quem já guardou e-mail e senha neste aparelho tem conta: para essa
        // pessoa o certo continua sendo Entrar.
        boolean cadastro = savedInstanceState != null
                ? savedInstanceState.getBoolean(STATE_REGISTER_MODE, false)
                : getIntent().getBooleanExtra(EXTRA_CREATE_ACCOUNT, false) && !RememberedLogin.hasSaved(this);
        if (cadastro && !session.isSignedIn()) {
            toggleMode();
        }
        if (savedInstanceState == null && !session.isSignedIn()) {
            Analytics.track(this, "account_form.viewed", Analytics.props(
                    "mode", registerMode ? "criar" : "entrar", "origin", origem()));
        }
        if (savedInstanceState == null && getIntent().getBooleanExtra(EXTRA_SWITCH_WORKSPACE, false)
                && session.isSignedIn()) {
            main.post(this::startSwitch);
        }
        if (savedInstanceState == null && getIntent().getBooleanExtra(EXTRA_MY_INVITES, false)
                && session.isSignedIn()) {
            main.post(() -> checkMyInvites(() -> { }));
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(STATE_REGISTER_MODE, registerMode);
    }

    private String origem() {
        String origem = getIntent().getStringExtra(EXTRA_ORIGEM);
        return origem == null ? "outro" : origem;
    }

    private void cadastroFalhou(String motivo) {
        Analytics.track(this, "signup.failed", Analytics.props("reason", motivo, "origin", origem()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
        refreshEntitlementIfSignedIn();
        SyncStatus.addListener(syncListener);
        if (SyncStatus.current().running) {
            showSyncRunning(true);
        }
    }

    @Override
    protected void onPause() {
        SyncStatus.removeListener(syncListener);
        super.onPause();
    }

    private void bindViews() {
        signedInSection = findViewById(R.id.signedInSection);
        signedOutSection = findViewById(R.id.signedOutSection);
        accountEmail = findViewById(R.id.accountEmail);
        accountWorkspace = findViewById(R.id.accountWorkspace);
        accountRole = findViewById(R.id.accountRole);
        accountSubscription = findViewById(R.id.accountSubscription);
        accountLastSync = findViewById(R.id.accountLastSync);
        accountPending = findViewById(R.id.accountPending);
        syncStatus = findViewById(R.id.syncStatus);
        messageView = findViewById(R.id.messageView);
        progress = findViewById(R.id.progress);
        nameLayout = findViewById(R.id.nameLayout);
        emailLayout = findViewById(R.id.emailLayout);
        passwordLayout = findViewById(R.id.passwordLayout);
        nameField = findViewById(R.id.nameField);
        emailField = findViewById(R.id.emailField);
        passwordField = findViewById(R.id.passwordField);
        scrollView = findViewById(R.id.accountScrollView);
        passwordRules = findViewById(R.id.passwordRules);
        ruleLength = findViewById(R.id.ruleLength);
        ruleCommon = findViewById(R.id.ruleCommon);
        ruleRepeated = findViewById(R.id.ruleRepeated);
        ruleEmail = findViewById(R.id.ruleEmail);
        primaryButton = findViewById(R.id.primaryButton);
        toggleModeButton = findViewById(R.id.toggleModeButton);
        rememberLogin = findViewById(R.id.rememberLogin);
        legalNotice = findViewById(R.id.legalNotice);
        LegalDocuments.bindCadastroNotice(legalNotice);

        primaryButton.setOnClickListener(v -> submitCredentials());
        toggleModeButton.setOnClickListener(v -> toggleMode());
        forgotPasswordButton = findViewById(R.id.forgotPasswordButton);
        forgotPasswordButton.setOnClickListener(v -> promptForgotPassword());
        rememberLogin.setOnCheckedChangeListener((button, checked) -> {
            if (ajustandoLembrar || checked) {
                return;
            }
            RememberedLogin.clear(this);
        });
        TextWatcher regrasAoDigitar = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) {
                refreshPasswordRules();
                if (registerMode && !cadastroIniciado && s.length() > 0) {
                    cadastroIniciado = true;
                    Analytics.track(AccountActivity.this, "signup.started",
                            Analytics.props("page", "app", "origin", origem()));
                }
            }
        };
        nameField.addTextChangedListener(regrasAoDigitar);
        passwordField.addTextChangedListener(regrasAoDigitar);
        emailField.addTextChangedListener(regrasAoDigitar);

        findViewById(R.id.syncNowButton).setOnClickListener(v -> syncNow());
        Button openWeb = findViewById(R.id.openWebButton);
        openWeb.setOnClickListener(v -> br.com.gameloop.estoquesimples.sync.WebHandoff.open(
                this, "/app", busy -> {
                    openWeb.setEnabled(!busy);
                    openWeb.setText(busy ? "Abrindo…" : getString(R.string.open_web_version));
                }));
        findViewById(R.id.conflictsButton).setOnClickListener(v ->
                startActivity(new Intent(this, ConflictsActivity.class)));
        findViewById(R.id.teamButton).setOnClickListener(v ->
                startActivity(new Intent(this, TeamActivity.class)));
        findViewById(R.id.subscriptionButton).setOnClickListener(v ->
                SubscriptionActivity.open(this, "account"));
        findViewById(R.id.inviteCodeButton).setOnClickListener(v -> promptInviteCode());
        findViewById(R.id.diagnosticsButton).setOnClickListener(v -> showDiagnostics());
        findViewById(R.id.logoutButton).setOnClickListener(v -> confirmLogout());
        findViewById(R.id.switchWorkspaceButton).setOnClickListener(v -> startSwitch());
        findViewById(R.id.verifyEmailButton).setOnClickListener(v ->
                EmailVerificationUi.prompt(this, accounts, executor, main, this::render));
    }

    // -------------------------------------------------------------------------
    // Estado da tela
    // -------------------------------------------------------------------------

    private void render() {
        boolean signedIn = session.isSignedIn();
        signedInSection.setVisibility(signedIn ? View.VISIBLE : View.GONE);
        signedOutSection.setVisibility(signedIn ? View.GONE : View.VISIBLE);
        if (!signedIn && (wasSignedIn || !rememberRestored)) {
            restoreRememberedLogin();
            rememberRestored = true;
        }
        wasSignedIn = signedIn;

        if (signedIn) {
            accountEmail.setText(session.userEmail());
            String workspace = session.workspaceName();
            if (workspace != null) {
                accountWorkspace.setText(workspace);
                accountRole.setText("Você é " + TeamClient.papelLegivel(session.role()).toLowerCase(Locale.getDefault()));
            } else {
                accountWorkspace.setText("Nenhuma empresa selecionada");
                accountRole.setText("");
            }
            renderSyncDetails();
            renderPlanCard();

            // O botão só aparece quando há decisão a tomar. Um botão sempre
            // presente convida a abrir uma tela vazia e ensina a ignorá-lo,
            // justo o oposto do que se quer quando um conflito surgir.
            long pendentes = new SyncMeta(LocalDb.open(this))
                    .getLong(SyncMeta.CONFLITOS_PENDENTES, 0L);
            Button conflitos = findViewById(R.id.conflictsButton);
            conflitos.setVisibility(pendentes > 0 ? View.VISIBLE : View.GONE);
            conflitos.setText(pendentes == 1
                    ? "Resolver 1 conflito"
                    : "Resolver " + pendentes + " conflitos");

            // Sem empresa escolhida não há plano nem equipe para gerenciar.
            boolean temEmpresa = session.workspaceId() != null;
            findViewById(R.id.planCard).setVisibility(temEmpresa ? View.VISIBLE : View.GONE);
            // Sem empresa, este botão é a única saída da tela: some a escolha
            // (rotação, erro do servidor) e a conta ficava presa.
            Button trocar = findViewById(R.id.switchWorkspaceButton);
            trocar.setVisibility(View.VISIBLE);
            trocar.setText(temEmpresa ? "Trocar de empresa" : "Escolher ou criar empresa");
            findViewById(R.id.verifyEmailButton).setVisibility(
                    session.needsEmailVerification() ? View.VISIBLE : View.GONE);
            if (!session.isEmailVerified()) {
                refreshEmailStatus();
            }
        }
    }

    /**
     * Botões para as alterações que não foram aceitas.
     *
     * O aviso existia desde sempre; a saída, não — a pessoa lia "algumas
     * alterações não foram aceitas" e não tinha o que fazer, nem para tentar
     * de novo nem para parar de ver aquilo. A maioria dessas falhas é de
     * momento (a sessão caiu no meio do envio), então "tentar de novo" é o
     * caminho principal; descartar é a saída, e pergunta antes.
     */
    private void mostrarSaidaParaFalhas(int falhas) {
        Button tentar = findViewById(R.id.retryFailedButton);
        Button descartar = findViewById(R.id.discardFailedButton);
        if (tentar == null || descartar == null) {
            return;
        }
        if (falhas <= 0) {
            tentar.setVisibility(View.GONE);
            descartar.setVisibility(View.GONE);
            return;
        }

        tentar.setVisibility(View.VISIBLE);
        descartar.setVisibility(View.VISIBLE);
        tentar.setText(falhas == 1 ? "Tentar enviar de novo" : "Tentar enviar as " + falhas + " de novo");
        tentar.setOnClickListener(v -> {
            int voltaram;
            synchronized (MainActivity.DB_LOCK) {
                voltaram = new OutboxRepository(LocalDb.open(this)).retryFailed();
            }
            Analytics.track(this, "sync.failures_retried", Analytics.props("count", voltaram));
            Toast.makeText(this,
                    voltaram == 0 ? "Nada para reenviar." : "Reenviando na próxima sincronização.",
                    Toast.LENGTH_SHORT).show();
            // Sincroniza na hora: esperar a próxima rodada faria o botão
            // parecer que não fez nada.
            SyncScheduler.syncNow(this);
            render();
        });

        descartar.setOnClickListener(v -> new androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle(falhas == 1 ? "Descartar a alteração?" : "Descartar as " + falhas + " alterações?")
                .setMessage("Elas param de tentar subir para a nuvem. O que está no aparelho continua "
                        + "como está: o que se perde é só o envio.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Descartar", (dialog, which) -> {
                    int removidas;
                    synchronized (MainActivity.DB_LOCK) {
                        removidas = new OutboxRepository(LocalDb.open(this)).discardFailed();
                    }
                    Analytics.track(this, "sync.failures_discarded", Analytics.props("count", removidas));
                    new SyncMeta(LocalDb.open(this)).remove(SyncMeta.ULTIMO_ERRO);
                    Toast.makeText(this, "Pronto, o aviso saiu.", Toast.LENGTH_SHORT).show();
                    render();
                })
                .show());
    }

    private void refreshEmailStatus() {
        executor.execute(() -> {
            try {
                accounts.refreshProfile();
                main.post(() -> {
                    if (!Tela.viva(this) || !session.isSignedIn()) {
                        return;
                    }
                    findViewById(R.id.verifyEmailButton).setVisibility(
                            session.needsEmailVerification() ? View.VISIBLE : View.GONE);
                });
            } catch (ApiException ignored) {
                // Sem o perfil a tela continua útil; o convite confirma no servidor.
            }
        });
    }

    /**
     * Atualiza o retrato da assinatura ao abrir a tela.
     *
     * Sem isso, quem nunca abriu Assinatura ficava com o cache vazio e o botão
     * de sincronizar fingia ter funcionado: o worker nem chegava a rodar.
     */
    private void refreshEntitlementIfSignedIn() {
        if (!session.isSignedIn() || session.workspaceId() == null) {
            return;
        }
        executor.execute(() -> {
            try {
                new EntitlementManager(this).refresh();
                main.post(() -> {
                    if (!Tela.viva(this) || !session.isSignedIn()) {
                        return;
                    }
                    render();
                });
            } catch (ApiException ignored) {
                // O retrato local continua na tela; a próxima tentativa atualiza.
            }
        });
    }

    /**
     * Preenche assinatura, última sincronização e fila em linhas separadas.
     *
     * Avisos que não cabem num valor curto (sincronização desligada, relógio
     * fora do horário, erro da última tentativa) ficam no texto de apoio.
     */
    private void renderSyncDetails() {
        StringBuilder notas = new StringBuilder();

        RemoteConfig config = new RemoteConfig(this);
        if (!config.isSyncEnabled()) {
            appendNote(notas, "A sincronização está temporariamente desativada. "
                    + "O app continua funcionando normalmente neste aparelho.");
        } else if (!config.isProtocolSupported()) {
            appendNote(notas, "Atualize o app pela Play Store para voltar a sincronizar.");
        }

        EntitlementManager entitlements = new EntitlementManager(this);
        TextView badge = findViewById(R.id.cloudBadge);
        TextView usage = findViewById(R.id.planUsage);
        ProgressBar barra = findViewById(R.id.planProgress);
        boolean proprietario = "proprietario".equals(session.role());
        if (session.workspaceId() == null) {
            badge.setText("Sem empresa");
            badge.setBackgroundResource(R.drawable.bg_chip);
            badge.setTextColor(getColor(R.color.color_text_muted));
            accountSubscription.setText("Escolha ou crie uma empresa para guardar seu estoque na nuvem.");
            usage.setVisibility(View.GONE);
            barra.setVisibility(View.GONE);
        } else if (entitlements.isStale() || !entitlements.hasSnapshot()) {
            badge.setText("A confirmar");
            badge.setBackgroundResource(R.drawable.bg_chip);
            badge.setTextColor(getColor(R.color.color_text_muted));
            accountSubscription.setText(entitlements.hasSnapshot()
                    ? "Não foi possível confirmar sua conta na nuvem recentemente. "
                            + "Conecte à internet e toque em Sincronizar agora."
                    : "Confirmando sua conta na nuvem…");
            usage.setVisibility(View.GONE);
            barra.setVisibility(View.GONE);
        } else if (!entitlements.canSync()) {
            badge.setText("Pausada");
            badge.setBackgroundResource(R.drawable.bg_badge_warning);
            badge.setTextColor(getColor(R.color.color_text_on_brand));
            accountSubscription.setText("A sincronização em nuvem não está disponível para esta "
                    + "empresa no momento. Os dados seguem neste aparelho.");
            usage.setVisibility(View.GONE);
            barra.setVisibility(View.GONE);
        } else if (!proprietario && !entitlements.teamEnabled()) {
            badge.setText("Pausada");
            badge.setBackgroundResource(R.drawable.bg_badge_warning);
            badge.setTextColor(getColor(R.color.color_text_on_brand));
            accountSubscription.setText("Esta empresa está no plano gratuito, que sincroniza só "
                    + "para o proprietário. Peça a ele para assinar o plano Equipe. "
                    + "Nada foi apagado deste aparelho.");
            usage.setVisibility(View.GONE);
            barra.setVisibility(View.GONE);
        } else {
            badge.setText("Ativa");
            badge.setBackgroundResource(R.drawable.bg_type_badge);
            badge.setTextColor(getColor(R.color.color_text_on_brand));
            accountSubscription.setText(entitlements.isPaid()
                    ? "Seus produtos e movimentações ficam na nuvem, em todos os aparelhos da equipe."
                    : "Seus produtos e movimentações ficam na nuvem, em todos os seus aparelhos.");
            int limite = entitlements.productLimit();
            int usados = entitlements.productsUsed();
            if (limite == EntitlementManager.SEM_LIMITE) {
                usage.setText(usados == 1 ? "1 produto na nuvem · sem limite" : usados + " produtos na nuvem · sem limite");
                usage.setVisibility(View.VISIBLE);
                barra.setVisibility(View.GONE);
            } else {
                usage.setText(usados + " de " + limite + " produtos na nuvem");
                usage.setVisibility(View.VISIBLE);
                barra.setProgress(limite == 0 ? 100 : Math.min(100, (int) Math.round(100.0 * usados / limite)));
                barra.setVisibility(View.VISIBLE);
                if (usados >= limite) {
                    appendNote(notas, "Você chegou ao teto do plano gratuito. Produtos novos "
                            + "continuam neste aparelho, mas só sobem para a nuvem com o plano "
                            + "Equipe ou se você reduzir o estoque.");
                } else if (usados >= limite * 0.8) {
                    appendNote(notas, "Faltam " + (limite - usados) + " produtos para o teto do "
                            + "plano gratuito.");
                }
            }
        }

        try {
            SyncMeta meta = new SyncMeta(LocalDb.open(this));
            long ultima = meta.getLong(SyncMeta.ULTIMA_SINCRONIZACAO, 0L);
            accountLastSync.setText(ultima > 0 ? formatDate(ultima) : "Ainda não sincronizado");

            OutboxRepository outbox = new OutboxRepository(LocalDb.open(this));
            int pendentes = outbox.pendingCount();
            int falhas = outbox.failedCount();
            String envio = pendentes + (pendentes == 1 ? " alteração" : " alterações");
            if (falhas > 0) {
                envio += "\nCom erro: " + falhas
                        + " — nada foi descartado, os dados seguem no aparelho.";
            }
            accountPending.setText(envio);
            mostrarSaidaParaFalhas(falhas);

            String erro = meta.get(SyncMeta.ULTIMO_ERRO);
            if (erro != null) {
                appendNote(notas, erro);
            }
            String avisoMescla = meta.get(SyncMeta.AVISO_MESCLA);
            if (avisoMescla != null) {
                appendNote(notas, avisoMescla);
                avisoMesclaVisto = true;
            }
            String avisoFotos = meta.get(SyncMeta.FOTOS_AVISO);
            if (avisoFotos != null) {
                appendNote(notas, avisoFotos);
            }

            long desvio = meta.getLong(SyncMeta.DESVIO_RELOGIO, 0L);
            if (Math.abs(desvio) > 5 * 60 * 1000L) {
                appendNote(notas, "O relógio deste aparelho está "
                        + (Math.abs(desvio) / 60000L)
                        + " minutos fora do horário real. "
                        + "As datas do histórico podem parecer erradas.");
            }
        } catch (Exception e) {
            accountLastSync.setText("-");
            accountPending.setText("-");
            appendNote(notas, "Não foi possível ler o estado da sincronização.");
        }

        if (notas.length() == 0) {
            syncStatus.setVisibility(View.GONE);
        } else {
            syncStatus.setText(notas.toString());
            syncStatus.setVisibility(View.VISIBLE);
        }
    }

    /**
     * Cartão do plano: o que a empresa tem hoje e o próximo passo. Para o
     * proprietário no gratuito, o convite ao plano Equipe; para quem já
     * assina, o atalho de gerenciar; para membros, só a informação.
     */
    private void renderPlanCard() {
        if (session.workspaceId() == null) {
            return;
        }
        EntitlementManager entitlements = new EntitlementManager(this);
        TextView titulo = findViewById(R.id.planTitle);
        TextView descricao = findViewById(R.id.planDescription);
        Button plano = findViewById(R.id.subscriptionButton);
        Button equipe = findViewById(R.id.teamButton);
        boolean proprietario = "proprietario".equals(session.role());
        boolean pago = entitlements.isPaid();

        titulo.setText(entitlements.planLegivel());
        if (pago) {
            String origem = entitlements.origemLegivel();
            descricao.setText(entitlements.stateLegivel()
                    + " Equipe, produtos sem limite e Análise Avançada liberados."
                    + (origem != null ? "\n" + origem : ""));
            plano.setText("Gerenciar assinatura");
        } else {
            String estado = entitlements.state();
            boolean mudou = estado != null && !estado.isEmpty() && !"sem_assinatura".equals(estado);
            int limite = entitlements.productLimit();
            String base = "Nuvem para você, em todos os seus aparelhos"
                    + (limite == EntitlementManager.SEM_LIMITE ? "." : ", com até " + limite + " produtos.")
                    + " Com o plano Equipe, sua equipe trabalha no mesmo estoque, sem limite de "
                    + "produtos e com a Análise Avançada.";
            descricao.setText(mudou ? entitlements.stateLegivel() + "\n\n" + base : base);
            plano.setText(proprietario ? "Conhecer o plano Equipe" : "Ver plano Equipe");
        }
        equipe.setText(entitlements.teamEnabled() || pago ? "Equipe" : "Equipe (plano Equipe)");
        equipe.setVisibility(View.VISIBLE);
    }

    private static void appendNote(StringBuilder notas, String linha) {
        if (notas.length() > 0) {
            notas.append("\n\n");
        }
        notas.append(linha);
    }

    private void restoreRememberedLogin() {
        if (rememberLogin == null || registerMode || !RememberedLogin.hasSaved(this)) {
            return;
        }
        ajustandoLembrar = true;
        rememberLogin.setChecked(true);
        ajustandoLembrar = false;
        emailField.setText(RememberedLogin.email(this));
        passwordField.setText(RememberedLogin.password(this));
    }

    private void toggleMode() {
        registerMode = !registerMode;
        nameLayout.setVisibility(registerMode ? View.VISIBLE : View.GONE);
        passwordRules.setVisibility(registerMode ? View.VISIBLE : View.GONE);
        primaryButton.setText(rotuloPrincipal());
        toggleModeButton.setText(registerMode ? "Já tenho conta" : "Ainda não tenho conta");
        legalNotice.setVisibility(registerMode ? View.VISIBLE : View.GONE);
        rememberLogin.setVisibility(registerMode ? View.GONE : View.VISIBLE);
        forgotPasswordButton.setVisibility(registerMode ? View.GONE : View.VISIBLE);
        showMessage(null);
        nameLayout.setError(null);
        emailLayout.setError(null);
        passwordLayout.setError(null);
        if (registerMode) {
            refreshPasswordRules();
        }
    }

    private void refreshPasswordRules() {
        if (!registerMode || passwordRules.getVisibility() != View.VISIBLE) {
            return;
        }
        String senha = passwordField.getText() == null ? "" : passwordField.getText().toString();
        String email = emailField.getText() == null ? "" : emailField.getText().toString().trim();
        PasswordPolicy.render(ruleLength, ruleCommon, ruleRepeated, ruleEmail,
                PasswordPolicy.check(senha, email), !senha.isEmpty());
    }

    // -------------------------------------------------------------------------
    // Ações
    // -------------------------------------------------------------------------

    private void submitCredentials() {
        String nome = nameField.getText().toString().trim();
        String email = emailField.getText().toString().trim();
        String senha = passwordField.getText().toString();

        boolean emailOk = FormValidation.required(emailLayout, "Informe seu e-mail.");
        boolean senhaOk = FormValidation.required(passwordLayout, "Informe sua senha.");
        boolean nomeOk = registerMode
                ? FormValidation.required(nameLayout, "Informe seu nome.")
                : FormValidation.check(nameLayout, false, null);

        boolean politicaOk = true;
        if (registerMode && senhaOk) {
            PasswordPolicy.Result regras = PasswordPolicy.check(senha, email);
            refreshPasswordRules();
            politicaOk = FormValidation.check(passwordLayout, !regras.isValid(),
                    regras.problems.isEmpty() ? "Senha inválida." : regras.problems.get(0));
        }

        if (registerMode) {
            Analytics.track(this, "signup.submitted", Analytics.props("origin", origem()));
        }
        if (!emailOk || !senhaOk || !nomeOk || !politicaOk) {
            if (registerMode) {
                cadastroFalhou(!nomeOk ? "nome" : !emailOk ? "email" : "senha");
            }
            FormValidation.focusFirstError(scrollView, nameLayout, emailLayout, passwordLayout);
            return;
        }

        autenticando = true;
        setBusy(true);
        executor.execute(() -> {
            try {
                if (registerMode) {
                    cadastrar(nome, email, senha);
                } else {
                    accounts.login(email, senha);
                }
                // Cadastro e login no GA4 do app (eventos recomendados sign_up / login).
                br.com.gameloop.estoquesimples.analytics.FirebaseMirror.log(this,
                        registerMode ? "signup.completed" : "auth.login",
                        br.com.gameloop.estoquesimples.analytics.Analytics.props("method", "email"));
                List<AccountService.Workspace> workspaces = accounts.listWorkspaces();

                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (!registerMode) {
                        if (rememberLogin.isChecked()) {
                            RememberedLogin.save(this, email, senha);
                        } else {
                            RememberedLogin.clear(this);
                        }
                    }
                    // A senha não fica em memória depois do uso: a tela pode
                    // permanecer aberta em segundo plano por muito tempo.
                    passwordField.setText("");
                    showMessage(null);
                    onSignedIn(workspaces);
                });

            } catch (ApiException e) {
                Log.w(TAG, "autenticação recusada: " + e.getCode(), e);
                boolean entrou = session.isSignedIn();
                if (registerMode && !entrou) {
                    cadastroFalhou(e.getCode());
                }
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (entrou) {
                        entrouSemListar();
                        return;
                    }
                    if (!ConnectivityPrompt.report(this, e, this::submitCredentials)) {
                        // 401 ao entrar significa credencial recusada, não sessão
                        // expirada: ninguém estava conectado ainda.
                        showMessage(e.getStatusCode() == 401 && !registerMode && !e.isAccountBlocked()
                                ? "E-mail ou senha incorretos. Confira ou toque em \u201cEsqueci minha senha\u201d."
                                : e.actionMessage());
                    }
                });
            } catch (Exception e) {
                // Sem este catch o executor morre em silêncio, o spinner fica
                // para sempre e o logcat filtrado pelo pacote não mostra nada.
                Log.e(TAG, "falha inesperada ao autenticar", e);
                boolean entrou = session.isSignedIn();
                if (registerMode && !entrou) {
                    cadastroFalhou("inesperado");
                }
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (entrou) {
                        entrouSemListar();
                        return;
                    }
                    showMessage("Não foi possível falar com o servidor. Tente de novo.");
                });
            }
        });
    }

    /**
     * A conta entrou e só a lista de empresas falhou. Repetir o cadastro daqui
     * responderia "e-mail já existe"; o que falta é escolher a empresa.
     */
    private void entrouSemListar() {
        passwordField.setText("");
        render();
        showMessage("Você já entrou, mas não foi possível ver suas empresas. "
                + "Toque em \u201cEscolher ou criar empresa\u201d.");
    }

    /** E-mail do cadastro que ficou sem resposta: a conta pode ter sido criada. */
    private String cadastroSemResposta;

    /**
     * Cria a conta. Se a tentativa anterior ficou sem resposta e agora o
     * servidor diz que o e-mail já existe, a conta é a desta pessoa: entra com
     * a mesma senha em vez de acusar um erro que não houve.
     */
    private void cadastrar(String nome, String email, String senha) throws ApiException {
        try {
            accounts.register(nome, email, senha);
        } catch (ApiException e) {
            if (ConnectivityPrompt.isOffline(e)) {
                cadastroSemResposta = email;
                throw e;
            }
            if (!"AUTH_EMAIL_IN_USE".equals(e.getCode()) || !email.equals(cadastroSemResposta)) {
                throw e;
            }
            try {
                accounts.login(email, senha);
            } catch (ApiException outra) {
                // Senha diferente: a conta era de antes. Vale o aviso original.
                throw ConnectivityPrompt.isOffline(outra) ? outra : e;
            }
        }
        cadastroSemResposta = null;
    }

    /**
     * Depois de entrar, é preciso saber com qual empresa este aparelho trabalha.
     *
     * Quem acabou de se cadastrar não tem nenhuma e cria a primeira; quem
     * participa de várias escolhe. Sem essa decisão, não há para onde enviar os
     * dados — por isso a tela não fica utilizável até que ela seja tomada.
     */
    private void onSignedIn(List<AccountService.Workspace> workspaces) {
        checkMyInvites(() -> escolherEmpresa(workspaces));
    }

    /**
     * Convite de equipe em aberto para o e-mail desta conta.
     *
     * Vem antes de "Criar empresa" porque era ali que o convidado se perdia:
     * sem o link em mãos, criava uma empresa própria e via um estoque vazio
     * (chamado #1026, 23/12/2026). {@code seguir} é o caminho de quem não tem
     * convite ou preferiu deixar para depois; falha de rede também cai nele,
     * porque a consulta é uma ajuda e não pode impedir a entrada.
     */
    private void checkMyInvites(Runnable seguir) {
        setBusy(true);
        executor.execute(() -> {
            TeamClient.MyInvites meus = null;
            try {
                meus = new TeamClient(this).myInvites();
            } catch (Exception e) {
                Log.w(TAG, "não deu para consultar os convites da conta", e);
            }
            final TeamClient.MyInvites convites = meus;
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                setBusy(false);
                if (convites == null || convites.isEmpty()) {
                    seguir.run();
                } else if (convites.convites.isEmpty()) {
                    confirmarEmailParaVerConvite(seguir);
                } else {
                    mostrarMeuConvite(convites.convites.get(0), seguir);
                }
            });
        });
    }

    private void confirmarEmailParaVerConvite(Runnable seguir) {
        EmailVerificationUi.prompt(this, accounts, executor, main,
                "Há um convite de equipe para este e-mail: confirme para ver e entrar "
                        + "na empresa que convidou você.",
                () -> checkMyInvites(seguir), seguir);
    }

    private void mostrarMeuConvite(TeamClient.MyInvite convite, Runnable seguir) {
        new AlertDialog.Builder(this)
                .setTitle("Você foi convidado")
                .setMessage("Empresa: " + convite.empresa
                        + "\nSeu papel: " + TeamClient.papelLegivel(convite.papel)
                        + "\n\nAo aceitar, você passa a ver o estoque dessa empresa.")
                .setCancelable(false)
                .setNegativeButton("Agora não", (d, w) -> seguir.run())
                .setPositiveButton("Aceitar convite", (d, w) -> aceitar(
                        umaVez(new String[1], () -> new TeamClient(this).acceptMyInvite(convite.id)), null))
                .show();
    }

    private void escolherEmpresa(List<AccountService.Workspace> workspaces) {
        if (workspaces.isEmpty()) {
            promptCreateWorkspace(false);
            return;
        }
        if (workspaces.size() == 1) {
            selectWorkspace(workspaces.get(0));
            return;
        }

        List<String> nomes = new ArrayList<>();
        for (AccountService.Workspace workspace : workspaces) {
            nomes.add(workspace.name + " (" + TeamClient.papelLegivel(workspace.role) + ")");
        }

        new AlertDialog.Builder(this)
                .setTitle("Escolha a empresa")
                .setCancelable(false)
                .setItems(nomes.toArray(new String[0]),
                        (dialog, which) -> selectWorkspace(workspaces.get(which)))
                .show();
    }

    /** {@code fromSwitch}: veio de "Trocar de empresa", então dá para desistir. */
    private void promptCreateWorkspace(boolean fromSwitch) {
        // O setView do AlertDialog cola o conteúdo nas bordas; o título e a
        // mensagem já vêm com recuo. Sem este padding a linha do input atravessa
        // a caixa inteira.
        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        int margem = (int) (24 * getResources().getDisplayMetrics().density);
        caixa.setPadding(margem, margem / 2, margem, 0);

        TextInputLayout campoLayout = FormValidation.addField(caixa, "Nome da empresa", 0);

        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle("Criar empresa")
                .setMessage(fromSwitch
                        ? "Criar outra empresa é grátis. Ela tem estoque e plano próprios."
                        : "Seu estoque será guardado nesta empresa. "
                                + "Depois você pode convidar outras pessoas para acessá-la.")
                .setView(caixa)
                .setPositiveButton("Criar", null)
                // Desistir é seguro: "Escolher ou criar empresa" fica na tela.
                .setNegativeButton(fromSwitch ? "Cancelar" : "Agora não", null);
        AlertDialog dialog = builder.show();

        DialogoEnvio[] envio = new DialogoEnvio[1];
        envio[0] = new DialogoEnvio(dialog, caixa, () -> {
            if (FormValidation.required(campoLayout, "Informe o nome da empresa.")) {
                createWorkspace(campoLayout.getEditText().getText().toString().trim(), envio[0]);
            }
        });
    }

    /** Nome da criação que ficou sem resposta: o servidor pode ter criado. */
    private String criacaoSemResposta;

    /** Se a tentativa anterior chegou ao servidor, usa a empresa que ela criou em vez de criar outra. */
    private AccountService.Workspace empresaJaCriada(String nome) throws ApiException {
        if (!nome.equals(criacaoSemResposta)) {
            return null;
        }
        String atual = session.workspaceId();
        for (AccountService.Workspace workspace : accounts.listWorkspaces()) {
            if (workspace.isOwner && nome.equals(workspace.name)
                    && workspace.id != null && !workspace.id.equals(atual)) {
                return workspace;
            }
        }
        return null;
    }

    private void createWorkspace(String nome, DialogoEnvio envio) {
        setBusy(true);
        envio.enviando("Criando…");
        executor.execute(() -> {
            try {
                AccountService.Workspace existente = empresaJaCriada(nome);
                AccountService.Workspace workspace =
                        existente != null ? existente : accounts.createWorkspace(nome);
                criacaoSemResposta = null;
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (!envio.aberto() && session.workspaceId() != null) {
                        // Desistiu durante a espera, mas o pedido já tinha
                        // chegado: a empresa existe, e trocar é escolha da pessoa.
                        showMessage("A empresa " + workspace.name + " foi criada. Para usá-la, "
                                + "toque em \u201cTrocar de empresa\u201d.");
                        return;
                    }
                    envio.fechar();
                    selectWorkspace(workspace);
                });
            } catch (ApiException e) {
                Log.w(TAG, "falha ao criar empresa: " + e.getCode(), e);
                if (ConnectivityPrompt.isOffline(e)) {
                    criacaoSemResposta = nome;
                }
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    falhouNoDialogo(envio, e);
                });
            } catch (Exception e) {
                Log.e(TAG, "falha inesperada ao criar empresa", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.falhou("Não foi possível criar a empresa. Tente de novo.");
                });
            }
        });
    }

    /**
     * Passa a trabalhar com {@code workspace}. Se os dados deste aparelho são de
     * outra empresa, eles são copiados e o banco é esvaziado antes (ver
     * {@link WorkspaceSwitch}): sem isso, o estoque da anterior subiria para esta.
     */
    private void selectWorkspace(AccountService.Workspace workspace) {
        selectWorkspace(workspace, false);
    }

    /**
     * @param apesarDoPendente a pessoa já viu que há alterações da empresa
     *        anterior sem enviar e escolheu trocar assim mesmo (ficam na cópia)
     */
    private void selectWorkspace(AccountService.Workspace workspace, boolean apesarDoPendente) {
        setBusy(true);
        executor.execute(() -> {
            boolean limpou = false;
            String pendente = null;
            try {
                android.database.sqlite.SQLiteDatabase db = LocalDb.open(this);
                synchronized (MainActivity.DB_LOCK) {
                    boolean precisaLimpar = WorkspaceSwitch.needsClear(this, db, workspace.id);
                    // Desde a v52 sair da conta mantém a fila. Entrar em outra
                    // empresa esvaziava o banco sem olhar para ela: o que a
                    // anterior ainda não tinha recebido sumia em silêncio.
                    if (precisaLimpar && !apesarDoPendente) {
                        pendente = WorkspaceSwitch.blockReason(db);
                    }
                    if (precisaLimpar && pendente == null) {
                        SyncScheduler.cancelAll(this);
                        WorkspaceSwitch.clearLocalData(this, db);
                        limpou = true;
                    }
                }
                WorkspaceSwitch.rememberOwner(this, workspace.id);
            } catch (Exception e) {
                Log.e(TAG, "falha ao preparar o aparelho para outra empresa", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível trocar de empresa agora. Nada foi apagado; tente de novo.");
                });
                return;
            }
            if (pendente != null) {
                final String motivo = pendente;
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    avisarPendenteDaAnterior(workspace, motivo);
                });
                return;
            }
            final boolean trocou = limpou;
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                if (trocou) {
                    Analytics.track(this, "workspace.switched");
                }
                activateWorkspace(workspace);
            });
        });
    }

    /**
     * Os dados do aparelho são de outra empresa e parte deles ainda não subiu.
     * Trocar esvazia o banco (com cópia de segurança); o pendente só chega à
     * nuvem se alguém entrar na empresa anterior antes.
     */
    private void avisarPendenteDaAnterior(AccountService.Workspace nova, String motivo) {
        Analytics.track(this, "workspace.switch_blocked_pending");
        new AlertDialog.Builder(this)
                .setTitle("Há alterações de outra empresa")
                .setMessage(motivo + " Isso pertence à empresa que usava este aparelho antes de "
                        + nova.name + ".\n\nPara enviá-las, entre com uma conta dessa empresa. "
                        + "Se trocar agora, o estoque daqui é guardado numa cópia de segurança, "
                        + "mas essas alterações não vão para a nuvem.")
                .setNegativeButton("Agora não", (d, w) -> render())
                .setNeutralButton("Trocar mesmo assim", (d, w) -> selectWorkspace(nova, true))
                .setCancelable(false)
                .show();
    }

    private void activateWorkspace(AccountService.Workspace workspace) {
        accounts.selectWorkspace(workspace);
        render();
        setBusy(true);
        executor.execute(() -> {
            boolean podeSincronizar = false;
            try {
                try {
                    podeSincronizar = new EntitlementManager(this).refresh();
                } catch (ApiException ignored) {
                    podeSincronizar = new EntitlementManager(this).canSync();
                }
                final boolean syncLiberada = podeSincronizar;
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    // Reavalia o SyncGate (assinatura, protocolo, sessão) e só então agenda.
                    // Chamar syncNow com o portão fechado adiava a primeira sincronização
                    // em até 15 minutos.
                    SyncBootstrap.start(this);
                    render();
                    Toast.makeText(this, mensagemAposEntrar(syncLiberada), Toast.LENGTH_LONG).show();
                    if (getIntent().getBooleanExtra(EXTRA_RETURN_TO_PAYWALL, false)) {
                        // Um instante para a pessoa ver que entrou; a assinatura
                        // reabre por cima (onResume recarrega o plano).
                        main.postDelayed(() -> {
                            if (Tela.viva(this)) {
                                finish();
                            }
                        }, 900);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao escolher a empresa", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                });
            }
        });
    }

    private String mensagemAposEntrar(boolean syncLiberada) {
        StringBuilder texto = new StringBuilder("Conta conectada.");
        if (session.needsEmailVerification()) {
            texto.append(" Confirme o e-mail com o código que enviamos para convidar pessoas.");
        }
        if (syncLiberada) {
            texto.append(" A primeira sincronização vai começar.");
        } else {
            texto.append(" A sincronização ainda não pôde ser confirmada; tente em instantes.");
        }
        return texto.toString();
    }

    // -------------------------------------------------------------------------
    // Convites
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Esqueci minha senha
    // -------------------------------------------------------------------------

    /*
     * Até a v52 o app não tinha como recuperar a senha: a tela só dizia
     * "E-mail ou senha incorretos" e a pessoa ficava presa (chamado #1021,
     * 11/12/2026: assinante tentando entrar num celular novo). O servidor já
     * mandava um e-mail com código e link; aqui o app pede o e-mail e deixa
     * terminar de qualquer um dos dois jeitos: tocando no link ou digitando o
     * código.
     */
    private void promptForgotPassword() {
        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        int margem = (int) (24 * getResources().getDisplayMetrics().density);
        caixa.setPadding(margem, margem / 2, margem, 0);
        TextInputLayout emailLayoutDialog = FormValidation.addField(caixa, "E-mail da conta",
                android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        String digitado = emailField.getText() == null ? "" : emailField.getText().toString().trim();
        emailLayoutDialog.getEditText().setText(digitado);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Esqueci minha senha")
                .setMessage("Vamos mandar para o seu e-mail um código para você criar uma senha nova.")
                .setView(caixa)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Enviar", null)
                .show();
        DialogoEnvio[] envio = new DialogoEnvio[1];
        envio[0] = new DialogoEnvio(dialog, caixa, () -> {
            String email = emailLayoutDialog.getEditText().getText().toString().trim();
            if (!FormValidation.check(emailLayoutDialog, !email.contains("@") || email.length() < 5,
                    "Informe o e-mail da sua conta.")) {
                return;
            }
            emailField.setText(email);
            sendPasswordReset(email, envio[0]);
        });
    }

    private void sendPasswordReset(String email, DialogoEnvio envio) {
        setBusy(true);
        envio.enviando("Enviando…");
        executor.execute(() -> {
            try {
                accounts.requestPasswordReset(email);
                br.com.gameloop.estoquesimples.analytics.Analytics.track(this, "auth.password_reset_requested");
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.fechar();
                    promptResetCode(email);
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.falhou(e);
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao pedir redefinição de senha", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.falhou("Não foi possível falar com o servidor. Tente de novo.");
                });
            }
        });
    }

    private void promptResetCode(String email) {
        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        int margem = (int) (24 * getResources().getDisplayMetrics().density);
        caixa.setPadding(margem, margem / 2, margem, 0);
        // Sem sugestões nem correção: o teclado "corrigia" o código colado.
        TextInputLayout codigoLayout = FormValidation.addField(caixa, "Código do e-mail",
                android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                        | android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        TextInputLayout senhaLayout = FormValidation.addField(caixa, "Senha nova",
                android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        senhaLayout.setEndIconMode(TextInputLayout.END_ICON_PASSWORD_TOGGLE);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Confira seu e-mail")
                .setMessage("Se " + email + " tiver conta, chegou um e-mail com um código. "
                        + "Cole o código aqui e crie a senha nova. Também dá para tocar no link do e-mail. "
                        + "Não chegou? Veja a pasta de spam.")
                .setView(caixa)
                .setNegativeButton("Fechar", null)
                .setPositiveButton("Trocar senha", null)
                .setCancelable(false)
                .show();
        DialogoEnvio[] envio = new DialogoEnvio[1];
        envio[0] = new DialogoEnvio(dialog, caixa, () -> {
            String codigo = codigoLayout.getEditText().getText().toString().trim();
            String senha = senhaLayout.getEditText().getText().toString();
            boolean codigoOk = FormValidation.required(codigoLayout, "Cole o código do e-mail.");
            PasswordPolicy.Result regras = PasswordPolicy.check(senha, email);
            boolean senhaOk = FormValidation.check(senhaLayout, !regras.isValid(),
                    regras.problems.isEmpty() ? "Informe a senha nova." : regras.problems.get(0));
            if (!codigoOk || !senhaOk) {
                return;
            }
            confirmPasswordReset(email, codigo, senha, codigoLayout, envio[0]);
        });
    }

    private void confirmPasswordReset(String email, String codigo, String senha,
                                      TextInputLayout codigoLayout, DialogoEnvio envio) {
        setBusy(true);
        envio.enviando("Trocando…");
        executor.execute(() -> {
            try {
                accounts.resetPassword(codigo, senha);
                br.com.gameloop.estoquesimples.analytics.Analytics.track(this, "auth.password_reset_completed");
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.fechar();
                    // A senha lembrada era a antiga: deixá-la levaria a um
                    // "senha incorreta" logo na próxima abertura.
                    RememberedLogin.clear(this);
                    emailField.setText(email);
                    passwordField.setText(senha);
                    showMessage(null);
                    Feedback.show(this, "Senha nova criada. Entrando…");
                    submitCredentials();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if ("AUTH_TOKEN_INVALID".equals(e.getCode())) {
                        // O problema é do código, então o erro fica nele.
                        envio.falhou((String) null);
                        FormValidation.check(codigoLayout, true, "Código inválido ou vencido (vale "
                                + "30 minutos). Peça outro em \u201cEsqueci minha senha\u201d.");
                        codigoLayout.requestFocus();
                    } else {
                        envio.falhou(e);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao redefinir senha", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.falhou("Não foi possível falar com o servidor. Tente de novo.");
                });
            }
        });
    }

    /**
     * Entrada pelo código recebido por e-mail.
     *
     * O código é consultado antes de qualquer coisa para que a pessoa veja em
     * qual empresa está entrando e com qual papel. Aceitar às cegas um convite
     * dá a estranhos acesso ao estoque de quem convidou.
     */
    private void promptInviteCode() {
        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        int margem = (int) (24 * getResources().getDisplayMetrics().density);
        caixa.setPadding(margem, margem / 2, margem, 0);

        TextInputLayout campoLayout = FormValidation.addField(caixa, "Código do convite", 0);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Recebi um convite")
                .setMessage("Cole aqui o código do e-mail ou o link que você recebeu.")
                .setView(caixa)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Continuar", null)
                .show();

        DialogoEnvio[] envio = new DialogoEnvio[1];
        envio[0] = new DialogoEnvio(dialog, caixa, () -> {
            if (FormValidation.required(campoLayout, "Cole o código do convite.")) {
                previewInvite(InviteShare.codigo(campoLayout.getEditText().getText().toString()),
                        campoLayout, envio[0]);
            }
        });
    }

    private void previewInvite(String codigo, TextInputLayout campoLayout, DialogoEnvio envio) {
        setBusy(true);
        envio.enviando("Conferindo…");
        executor.execute(() -> {
            try {
                TeamClient.Preview preview = new TeamClient(this).previewInvite(codigo);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (!envio.aberto()) {
                        return; // desistiu enquanto conferia
                    }
                    envio.fechar();
                    confirmInvite(codigo, preview);
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (ConnectivityPrompt.isOffline(e) || e.isTransient()) {
                        envio.falhou(e);
                    } else {
                        // O servidor respondeu: o que não serve é o código.
                        envio.falhou((String) null);
                        FormValidation.check(campoLayout, true, e.actionMessage());
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao consultar convite", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    envio.falhou("Não foi possível falar com o servidor. Tente de novo.");
                });
            }
        });
    }

    private void confirmInvite(String codigo, TeamClient.Preview preview) {
        String resumo = "Empresa: " + preview.empresa
                + "\nSeu papel: " + TeamClient.papelLegivel(preview.papel)
                + "\nConvite enviado para: " + preview.email;

        // Quem já tem conta precisa provar que é dono dela. Sem isso, qualquer
        // pessoa com o código entraria usando o e-mail de outra.
        if (preview.temConta && !session.isSignedIn()) {
            new AlertDialog.Builder(this)
                    .setTitle("Entre na sua conta")
                    .setMessage(resumo + "\n\nJá existe uma conta com esse e-mail. "
                            + "Entre nela e toque em \"Recebi um convite\" de novo.")
                    .setPositiveButton("OK", null)
                    .show();
            return;
        }

        if (session.isSignedIn()) {
            new AlertDialog.Builder(this)
                    .setTitle("Entrar na empresa")
                    .setMessage(resumo)
                    .setNegativeButton("Agora não", null)
                    .setPositiveButton("Aceitar convite",
                            (dialog, which) -> acceptInvite(codigo, null, null))
                    .show();
            return;
        }

        promptInviteAccount(codigo, preview, resumo);
    }

    /** Convidado sem conta: nome e senha são criados aqui mesmo. */
    private void promptInviteAccount(String codigo, TeamClient.Preview preview, String resumo) {
        View caixa = LayoutInflater.from(this).inflate(R.layout.dialog_invite_account, null);
        TextInputLayout nomeLayout = caixa.findViewById(R.id.inviteNameLayout);
        TextInputLayout senhaLayout = caixa.findViewById(R.id.invitePasswordLayout);
        EditText nome = caixa.findViewById(R.id.inviteNameField);
        EditText senha = caixa.findViewById(R.id.invitePasswordField);
        View regras = caixa.findViewById(R.id.invitePasswordRules);
        if (regras == null) {
            regras = caixa.findViewById(R.id.passwordRules);
        }
        regras.setVisibility(View.VISIBLE);
        TextView legalConvite = caixa.findViewById(R.id.inviteLegalNotice);
        if (legalConvite != null) {
            LegalDocuments.bindInviteNotice(legalConvite);
        }
        TextView ruleLengthInvite = caixa.findViewById(R.id.ruleLength);
        TextView ruleCommonInvite = caixa.findViewById(R.id.ruleCommon);
        TextView ruleRepeatedInvite = caixa.findViewById(R.id.ruleRepeated);
        TextView ruleEmailInvite = caixa.findViewById(R.id.ruleEmail);
        String emailConvite = preview.email != null ? preview.email : "";

        TextWatcher watcher = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) {
                String digitada = senha.getText() == null ? "" : senha.getText().toString();
                PasswordPolicy.render(ruleLengthInvite, ruleCommonInvite, ruleRepeatedInvite,
                        ruleEmailInvite, PasswordPolicy.check(digitada, emailConvite),
                        !digitada.isEmpty());
            }
        };
        senha.addTextChangedListener(watcher);
        PasswordPolicy.render(ruleLengthInvite, ruleCommonInvite, ruleRepeatedInvite,
                ruleEmailInvite, PasswordPolicy.check("", emailConvite), false);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Criar sua conta")
                .setMessage(resumo + (InviteShare.confirmaEmail(codigo)
                        ? "\n\nO e-mail do convite já fica confirmado."
                        : "\n\nVamos mandar um código para confirmar este e-mail."))
                .setView(caixa)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Entrar na empresa", null)
                .create();
        DialogoEnvio[] envio = new DialogoEnvio[1];
        String[] entrou = new String[1];
        dialog.setOnShowListener(shown -> {
            envio[0] = new DialogoEnvio(dialog, (LinearLayout) caixa, () -> {
                String texto = nome.getText() == null ? "" : nome.getText().toString().trim();
                String segredo = senha.getText() == null ? "" : senha.getText().toString();

                boolean nomeOk = FormValidation.required(nomeLayout, "Informe seu nome.");
                boolean senhaOk = FormValidation.required(senhaLayout, "Crie uma senha.");

                if (nomeOk && senhaOk) {
                    PasswordPolicy.Result resultado = PasswordPolicy.check(segredo, emailConvite);
                    PasswordPolicy.render(ruleLengthInvite, ruleCommonInvite, ruleRepeatedInvite,
                            ruleEmailInvite, resultado, true);
                    senhaOk = FormValidation.check(senhaLayout, !resultado.isValid(),
                            resultado.problems.isEmpty() ? "Senha inválida." : resultado.problems.get(0));
                }

                if (!nomeOk || !senhaOk) {
                    return;
                }
                aceitar(umaVez(entrou, () -> new TeamClient(this).acceptInvite(codigo, texto, segredo)),
                        envio[0]);
            });
        });
        dialog.show();

        if (preview.email != null) {
            emailField.setText(preview.email);
        }
    }

    private interface Aceite {
        /** @return o id da empresa em que a pessoa entrou. */
        String run() throws ApiException;
    }

    private void acceptInvite(String codigo, String nome, String senha) {
        aceitar(umaVez(new String[1], () -> new TeamClient(this).acceptInvite(codigo, nome, senha)), null);
    }

    /**
     * Aceitar vale uma vez só. Se o aceite passou e foi a lista de empresas que
     * falhou, tentar de novo continua dali em vez de ouvir "convite já usado".
     */
    private static Aceite umaVez(String[] entrou, Aceite aceite) {
        return () -> {
            if (entrou[0] == null) {
                entrou[0] = aceite.run();
            }
            return entrou[0];
        };
    }

    /** {@code envio} é o formulário aberto do convidado sem conta, ou nulo. */
    private void aceitar(Aceite aceite, DialogoEnvio envio) {
        setBusy(true);
        if (envio != null) {
            envio.enviando("Entrando…");
        }
        executor.execute(() -> {
            try {
                String workspaceId = aceite.run();
                MainActivity.esquecerConvites();
                List<AccountService.Workspace> workspaces = accounts.listWorkspaces();

                AccountService.Workspace escolhida = null;
                for (AccountService.Workspace workspace : workspaces) {
                    if (workspace.id != null && workspace.id.equals(workspaceId)) {
                        escolhida = workspace;
                    }
                }
                final AccountService.Workspace destino = escolhida;

                String atual = session.workspaceId();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (envio != null) {
                        envio.fechar();
                    }
                    if (destino == null) {
                        escolherEmpresa(workspaces);
                    } else if (atual == null || atual.equals(destino.id)) {
                        selectWorkspace(destino);
                    } else {
                        avisarEmpresaAdicional(destino);
                    }
                });

            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (envio != null) {
                        falhouNoDialogo(envio, e);
                    } else if (!ConnectivityPrompt.report(this, e, () -> aceitar(aceite, null))) {
                        showError(e);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao aceitar convite", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    String motivo = "Não foi possível falar com o servidor. Tente de novo.";
                    if (envio != null) {
                        envio.falhou(motivo);
                    } else {
                        showMessage(motivo);
                    }
                });
            }
        });
    }

    /**
     * Entrou numa segunda empresa sem trocar a deste aparelho.
     *
     * Trocar a empresa aqui misturaria o estoque das duas: o que está na fila
     * de envio foi registrado pensando na empresa atual, e subiria para a
     * errada. "Trocar agora" passa pela mesma conferência de pendências.
     */
    private void avisarEmpresaAdicional(AccountService.Workspace nova) {
        new AlertDialog.Builder(this)
                .setTitle("Você entrou em " + nova.name)
                .setMessage("Este aparelho ainda mostra o estoque de "
                        + session.workspaceName() + ". Troque agora para ver o de "
                        + nova.name + ". O outro continua guardado na nuvem, e dá para "
                        + "voltar em Trocar de empresa.")
                .setNegativeButton("Agora não", null)
                .setPositiveButton("Trocar agora", (d, w) -> startSwitch(nova))
                .show();
        render();
    }

    // -------------------------------------------------------------------------
    // Troca de empresa
    // -------------------------------------------------------------------------

    /**
     * Escolher outra empresa sem sair da conta.
     *
     * Só é oferecida quando tudo deste aparelho já está na nuvem: a troca
     * esvazia o banco local e traz o estoque da empresa escolhida.
     */
    private void startSwitch() {
        startSwitch(null);
    }

    /** {@code destino} nulo: a pessoa escolhe numa lista. */
    private void startSwitch(AccountService.Workspace destino) {
        if (SyncStatus.current().running) {
            showMessage("Aguarde a sincronização terminar para trocar de empresa.");
            return;
        }
        String bloqueio = null;
        // Sem empresa não há para onde sincronizar antes: exigir isso fechava a
        // única saída. O que pertence a outra empresa é conferido na escolha.
        if (session.workspaceId() != null) {
            synchronized (MainActivity.DB_LOCK) {
                bloqueio = WorkspaceSwitch.blockReason(LocalDb.open(this));
            }
        }
        if (bloqueio != null) {
            new AlertDialog.Builder(this)
                    .setTitle("Sincronize antes de trocar")
                    .setMessage(bloqueio + " Sincronize primeiro para não perder nada; depois é só trocar.")
                    .setNegativeButton("Voltar", null)
                    .setPositiveButton("Sincronizar agora", (d, w) -> syncNow())
                    .show();
            return;
        }
        if (destino != null) {
            selectWorkspace(destino);
            return;
        }
        setBusy(true);
        executor.execute(() -> {
            try {
                List<AccountService.Workspace> todas = accounts.listWorkspaces();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    chooseWorkspace(todas);
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (!ConnectivityPrompt.report(this, e, this::startSwitch)) {
                        showError(e);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao listar as empresas", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível falar com o servidor. Tente de novo.");
                });
            }
        });
    }

    private void chooseWorkspace(List<AccountService.Workspace> todas) {
        String atual = session.workspaceId();
        if (atual == null && todas.isEmpty()) {
            promptCreateWorkspace(false);
            return;
        }
        List<AccountService.Workspace> outras = new ArrayList<>();
        List<String> nomes = new ArrayList<>();
        for (AccountService.Workspace workspace : todas) {
            if (workspace.id != null && !workspace.id.equals(atual)) {
                outras.add(workspace);
                nomes.add(workspace.name + " (" + TeamClient.papelLegivel(workspace.role) + ")");
            }
        }
        nomes.add(atual == null ? "+ Criar empresa" : "+ Criar outra empresa");
        new AlertDialog.Builder(this)
                .setTitle(atual == null ? "Escolha a empresa" : "Trocar de empresa")
                .setItems(nomes.toArray(new String[0]), (dialog, which) -> {
                    boolean criar = which == outras.size();
                    if (atual == null) {
                        // Primeira escolha: não há empresa anterior para explicar.
                        if (criar) {
                            promptCreateWorkspace(false);
                        } else {
                            selectWorkspace(outras.get(which));
                        }
                    } else if (criar) {
                        confirmSwitch(null);
                    } else {
                        confirmSwitch(outras.get(which));
                    }
                })
                .setNegativeButton("Cancelar", null)
                .show();
    }

    /** {@code destino} nulo: criar uma empresa nova e passar a usá-la. */
    private void confirmSwitch(AccountService.Workspace destino) {
        String atual = session.workspaceName() != null ? session.workspaceName() : "a empresa atual";
        String nova = destino != null ? destino.name : "a nova empresa";
        new AlertDialog.Builder(this)
                .setTitle(destino != null ? "Usar " + destino.name + "?" : "Criar outra empresa?")
                .setMessage("Este aparelho passa a mostrar o estoque de " + nova + ". O estoque de "
                        + atual + " continua guardado na nuvem e volta quando você trocar de novo. "
                        + (destino == null ? "A empresa nova começa vazia, no plano gratuito. " : "")
                        + "Uma cópia de segurança fica neste aparelho.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton(destino != null ? "Trocar" : "Continuar", (d, w) -> {
                    if (destino != null) {
                        selectWorkspace(destino);
                    } else {
                        promptCreateWorkspace(true);
                    }
                })
                .show();
    }

    private void syncNow() {
        if (session.workspaceId() == null) {
            startSwitch();
            return;
        }

        RemoteConfig config = new RemoteConfig(this);
        if (!config.isSyncEnabled()) {
            Toast.makeText(this,
                    "A sincronização está temporariamente desativada. Os dados seguem neste aparelho.",
                    Toast.LENGTH_LONG).show();
            return;
        }
        if (!config.isProtocolSupported()) {
            Toast.makeText(this,
                    "Atualize o app pela Play Store para voltar a sincronizar.",
                    Toast.LENGTH_LONG).show();
            return;
        }

        EntitlementManager entitlements = new EntitlementManager(this);
        if (entitlements.canSync()) {
            solicitarSincronizacao();
            return;
        }

        setBusy(true);
        executor.execute(() -> {
            ApiException falha = null;
            try {
                entitlements.refresh();
            } catch (ApiException e) {
                falha = e;
            } catch (Exception e) {
                Log.e(TAG, "falha ao confirmar a assinatura antes de sincronizar", e);
                falha = ApiException.network(e);
            }
            final ApiException erro = falha;
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                setBusy(false);
                if (entitlements.canSync()) {
                    solicitarSincronizacao();
                } else if (erro != null && ConnectivityPrompt.report(this, erro, this::syncNow)) {
                    render();
                } else if (entitlements.isStale()) {
                    Toast.makeText(AccountActivity.this,
                            "Não foi possível confirmar sua conta na nuvem. Tente de novo com internet. "
                                    + "Os dados seguem neste aparelho.",
                            Toast.LENGTH_LONG).show();
                    render();
                } else {
                    informarAssinaturaObrigatoria();
                }
            });
        });
    }

    private void solicitarSincronizacao() {
        if (!isDeviceOnline()) {
            ConnectivityPrompt.show(this, this::syncNow);
            return;
        }
        // O bootstrap reavalia o interruptor (sessão + assinatura). Sem isso,
        // um toque logo após o login encontrava o portão ainda fechado e o
        // toast de "solicitada" não correspondia a trabalho nenhum.
        // Ele mesmo dispara a rodada quando tudo está pronto.
        SyncStatus.markRequestedByUser();
        aguardandoSync = true;
        showSyncRunning(true);
        SyncBootstrap.start(this);
        // Rodada que não começa logo (sem rede de verdade, sistema segurando o
        // trabalho): o botão volta e a pessoa sabe que ela sai sozinha depois.
        main.postDelayed(() -> {
            if (aguardandoSync && !SyncStatus.current().running && Tela.viva(this)) {
                aguardandoSync = false;
                showSyncRunning(false);
                Feedback.showExplanation(this, br.com.gameloop.estoquesimples.sync.SyncHold.message(this));
            }
        }, 15_000);
    }

    /** Uma rodada pedida aqui ainda não terminou. */
    private boolean aguardandoSync;

    private final SyncStatus.Listener syncListener = snapshot -> {
        if (!Tela.viva(this)) {
            return;
        }
        if (snapshot.running) {
            showSyncRunning(true);
            return;
        }
        if (aguardandoSync || snapshot.requestedByUser) {
            aguardandoSync = false;
            showSyncRunning(false);
            render();
            Feedback.show(this, SyncStatus.summary(snapshot));
        } else {
            showSyncRunning(false);
            render();
        }
    };

    /** Botão "Sincronizar agora" vira "Sincronizando…", com o indicador ao lado. */
    private void showSyncRunning(boolean running) {
        Button button = findViewById(R.id.syncNowButton);
        if (button != null) {
            button.setEnabled(!running);
            button.setText(running ? "Sincronizando…" : "Sincronizar agora");
        }
        progress.setVisibility(running ? View.VISIBLE : View.GONE);
    }

    /**
     * O botão continua visível de propósito: escondê-lo faria a pessoa achar
     * que a nuvem não existe. O diálogo diz o que falta e leva à assinatura.
     */
    private void informarAssinaturaObrigatoria() {
        EntitlementManager entitlements = new EntitlementManager(this);
        boolean proprietario = "proprietario".equals(session.role());
        if (!proprietario && !entitlements.teamEnabled()) {
            new AlertDialog.Builder(this)
                    .setTitle("Equipe é do plano Equipe")
                    .setMessage("Esta empresa está no plano gratuito, que sincroniza só para o "
                            + "proprietário. Peça a ele para assinar o plano Equipe. "
                            + "Nada foi enviado nem apagado deste aparelho.")
                    .setNegativeButton("Entendi", null)
                    .setPositiveButton("Ver plano", (dialog, which) ->
                            SubscriptionActivity.open(this, "account"))
                    .show();
        } else {
            new AlertDialog.Builder(this)
                    .setTitle("Nuvem indisponível")
                    .setMessage("A sincronização em nuvem não está disponível para esta empresa "
                            + "agora. Os dados continuam neste aparelho; tente de novo mais tarde "
                            + "ou fale com o suporte em Ajuda e suporte.")
                    .setPositiveButton("Entendi", null)
                    .show();
        }
        render();
    }

    private void showDiagnostics() {
        setBusy(true);
        executor.execute(() -> {
            try {
                Diagnostics.Report report = new Diagnostics(LocalDb.open(this)).run();
                List<OutboxRepository.Operation> recusadas =
                        new OutboxRepository(LocalDb.open(this)).failures();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    new AlertDialog.Builder(this)
                            .setTitle("Dados deste aparelho")
                            .setMessage(describe(report) + describeRecusadas(recusadas))
                            .setPositiveButton("OK", null)
                            .show();
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao ler os dados do aparelho", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível ler os dados deste aparelho.");
                });
            }
        });
    }

    /**
     * Lista o que a nuvem recusou em definitivo.
     *
     * Essas alterações não voltam a ser tentadas, então precisam estar visíveis
     * em algum lugar. Descobrir semanas depois que faltam registros na nuvem é
     * bem pior do que ler aqui que um nome já estava em uso.
     */
    private String describeRecusadas(List<OutboxRepository.Operation> recusadas) {
        if (recusadas.isEmpty()) {
            return "";
        }

        StringBuilder texto = new StringBuilder("\n\nAlterações não aceitas pela nuvem:\n");
        for (OutboxRepository.Operation operacao : recusadas) {
            texto.append("• ").append(operacao.entityType).append(": ")
                    .append(operacao.lastError == null ? "recusada" : operacao.lastError)
                    .append("\n");
        }
        texto.append("Os dados continuam neste aparelho.");
        return texto.toString();
    }

    private String describe(Diagnostics.Report report) {
        StringBuilder texto = new StringBuilder();
        texto.append("Produtos: ").append(report.produtos).append("\n");
        if (report.produtosExcluidos > 0) {
            texto.append("Produtos excluídos (mantidos no histórico): ")
                    .append(report.produtosExcluidos).append("\n");
        }
        texto.append("Movimentações: ").append(report.movimentacoes).append("\n");
        texto.append("Arquivo íntegro: ").append(report.integridadeOk ? "sim" : "NÃO").append("\n");

        if (report.movimentacoesOrfas > 0) {
            texto.append("\n").append(report.movimentacoesOrfas)
                    .append(" movimentação(ões) sem produto correspondente. ")
                    .append("São de produtos renomeados ou excluídos antes desta versão; ")
                    .append("continuam guardadas.\n");
        }
        if (report.quantidadesInvalidas > 0) {
            texto.append("\n").append(report.quantidadesInvalidas)
                    .append(" produto(s) com quantidade que não é número.\n");
        }
        if (!report.nomesDuplicados.isEmpty()) {
            texto.append("\nNomes repetidos:\n");
            for (String nome : report.nomesDuplicados) {
                texto.append("• ").append(nome).append("\n");
            }
        }
        if (!report.saldosDivergentes.isEmpty()) {
            texto.append("\nSaldos que não batem com o histórico:\n");
            for (String linha : report.saldosDivergentes) {
                texto.append("• ").append(linha).append("\n");
            }
            texto.append("Isso é esperado em estoques ajustados antes desta versão. ")
                    .append("O saldo mostrado na lista continua sendo o válido.\n");
        }
        if (report.isClean()) {
            texto.append("\nNenhum problema encontrado.");
        }
        return texto.toString();
    }

    /**
     * Sair limpa a fila de envio (senão a próxima conta herdaria operações da
     * empresa anterior). Com alterações ainda na fila, isso significa que elas
     * nunca chegam à nuvem — e sair e entrar de novo é justamente o que a
     * pessoa tenta quando a sincronização trava (chamado #1018: os lançamentos
     * presos no tablet se perderam assim). Por isso, com fila, o caminho
     * principal é sincronizar; sair fica como escolha explícita.
     */
    private void confirmLogout() {
        int naFila = 0;
        int recusadas = 0;
        try {
            OutboxRepository outbox = new OutboxRepository(LocalDb.open(this));
            recusadas = outbox.failedCount();
            naFila = outbox.pendingCount() + recusadas;
        } catch (Exception e) {
            Log.w(TAG, "não foi possível contar as alterações pendentes", e);
        }
        final boolean temRecusadas = recusadas > 0;
        if (naFila > 0) {
            String quantas = naFila == 1
                    ? "1 alteração deste aparelho ainda não foi"
                    : naFila + " alterações deste aparelho ainda não foram";
            new AlertDialog.Builder(this)
                    .setTitle("Há alterações sem enviar")
                    .setMessage(quantas + " para a nuvem. Se você sair, elas ficam guardadas "
                            + "neste aparelho e sobem quando você entrar de novo nesta empresa.\n\n"
                            + "Para mandar agora, sincronize antes de sair.")
                    // A sincronização comum não reenvia o que o servidor já
                    // recusou: sem devolver essas operações à fila, o aviso
                    // voltava igual e a pessoa acabava em "Sair mesmo assim".
                    .setPositiveButton("Sincronizar agora", (dialog, which) -> {
                        if (temRecusadas) {
                            synchronized (MainActivity.DB_LOCK) {
                                new OutboxRepository(LocalDb.open(this)).retryFailed();
                            }
                        }
                        syncNow();
                    })
                    .setNegativeButton("Voltar", null)
                    .setNeutralButton("Sair mesmo assim", (dialog, which) -> logout())
                    .show();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Sair da conta")
                .setMessage("Seus produtos e movimentações continuam neste aparelho.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Sair", (dialog, which) -> logout())
                .show();
    }

    private void logout() {
        setBusy(true);
        executor.execute(() -> {
            try {
                accounts.revokeRemote();
                discardLocalSession();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    onLoggedOut();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (ConnectivityPrompt.isOffline(e)) {
                        ConnectivityPrompt.showLogout(this, this::logout, this::leaveAnyway);
                    } else {
                        leaveAnyway();
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao sair da conta", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível sair da conta. Tente de novo.");
                });
            }
        });
    }

    /** Sai no aparelho mesmo sem conseguir falar com o servidor. */
    private void leaveAnyway() {
        setBusy(true);
        executor.execute(() -> {
            try {
                discardLocalSession();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    onLoggedOut();
                });
            } catch (Exception e) {
                Log.e(TAG, "falha ao encerrar a sessão local", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível sair da conta. Tente de novo.");
                });
            }
        });
    }

    /**
     * Descarta a sessão mantendo fila e cursor: entrar em outra empresa passa
     * pela troca (WorkspaceSwitch), que esvazia o banco com cópia e só depois
     * de perguntar, se houver algo pendente.
     */
    private void discardLocalSession() {
        android.database.sqlite.SQLiteDatabase db = LocalDb.open(this);
        // Sair limpa o sync_meta; a empresa dona destes dados precisa ficar
        // guardada, senão entrar em outra mandaria este estoque para ela.
        String dono = new SyncMeta(db).get(SyncMeta.WORKSPACE_ID);
        WorkspaceSwitch.rememberOwner(this, dono != null ? dono : session.workspaceId());
        // Fila e sync_meta ficam (decisão de 11/12/2026). Apagá-los perdia, para
        // sempre, o que ainda não tinha subido: quem saía e entrava para
        // "destravar" a sincronização ficava sem esses lançamentos na nuvem
        // (chamado #1018). Entrar de novo na mesma empresa envia tudo; entrar em
        // outra passa pela troca (WorkspaceSwitch), que não deixa perder o
        // pendente sem perguntar. Custo aceito: se outra pessoa da mesma empresa
        // entrar aqui, o pendente sobe com a autoria dela.
        accounts.logoutLocal();
        session.markManualSignOut();
        new EntitlementManager(this).clear();
        new PendingPurchase(this).clear();
        SyncScheduler.cancelAll(this);
        br.com.gameloop.estoquesimples.data.SyncGate.setActive(
                SyncBootstrap.queueActive(this, new RemoteConfig(this), session));
    }

    private void onLoggedOut() {
        setBusy(false);
        render();
        Toast.makeText(this, "Você saiu da conta.", Toast.LENGTH_SHORT).show();
    }

    // -------------------------------------------------------------------------
    // Apoio
    // -------------------------------------------------------------------------

    /** O que está em curso é a entrada ou o cadastro: o botão diz isso. */
    private boolean autenticando;

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        if (!busy) {
            autenticando = false;
        }
        primaryButton.setText(rotuloPrincipal());
        // O indicador fica no fim da tela; sem travar tudo, um segundo toque
        // repetia a ação enquanto a primeira ainda esperava resposta.
        for (int id : new int[]{R.id.primaryButton, R.id.toggleModeButton, R.id.forgotPasswordButton,
                R.id.syncNowButton, R.id.switchWorkspaceButton, R.id.verifyEmailButton,
                R.id.inviteCodeButton, R.id.diagnosticsButton, R.id.logoutButton}) {
            View botao = findViewById(id);
            if (botao != null) {
                botao.setEnabled(!busy);
            }
        }
    }

    private String rotuloPrincipal() {
        if (autenticando) {
            return registerMode ? "Criando conta…" : "Entrando…";
        }
        return registerMode ? "Criar conta" : "Entrar";
    }

    private void showMessage(String mensagem) {
        if (mensagem == null) {
            messageView.setVisibility(View.GONE);
            return;
        }
        messageView.setText(mensagem);
        messageView.setVisibility(View.VISIBLE);
        // A mensagem fica no topo e os botões, no pé: sem rolar até ela, tocar
        // em "Entrar" com a senha errada parecia não fazer nada.
        hideKeyboard();
        scrollView.post(() -> scrollView.smoothScrollTo(0, 0));
    }

    /** Erro de uma ação de quem já estava conectado. */
    private void showError(ApiException e) {
        if (e.needsReauth()) {
            // A sessão acabou de ser encerrada: a tela passa a mostrar a entrada.
            render();
        }
        showMessage(e.actionMessage());
    }

    /** Sessão encerrada não se resolve no diálogo: ele dá lugar à tela de entrada. */
    private void falhouNoDialogo(DialogoEnvio envio, ApiException e) {
        if (e.needsReauth() && !session.isSignedIn()) {
            envio.fechar();
            showError(e);
        } else if (envio.aberto()) {
            envio.falhou(e);
        } else {
            showMessage(e.actionMessage());
        }
    }

    private boolean isDeviceOnline() {
        try {
            ConnectivityManager manager =
                    (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (manager == null) {
                return false;
            }
            Network network = manager.getActiveNetwork();
            if (network == null) {
                return false;
            }
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            return capabilities != null
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Exception ex) {
            // Não sabemos dizer: preserva o comportamento de sempre ("sem conexão").
            return false;
        }
    }

    private String formatDate(long millis) {
        return new SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault())
                .format(new Date(millis));
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            finish();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (avisoMesclaVisto) {
            avisoMesclaVisto = false;
            try {
                new SyncMeta(LocalDb.open(this)).remove(SyncMeta.AVISO_MESCLA);
            } catch (Exception ignored) {
                // aparece de novo na próxima visita; nada se perde
            }
        }
    }

    @Override
    protected void onDestroy() {
        executor.shutdown();
        super.onDestroy();
    }
}
