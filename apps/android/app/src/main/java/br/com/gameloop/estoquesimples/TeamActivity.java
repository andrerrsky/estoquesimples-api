package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.MenuItem;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;

import br.com.gameloop.estoquesimples.sync.AccountService;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;
import br.com.gameloop.estoquesimples.sync.SessionManager;
import br.com.gameloop.estoquesimples.sync.TeamClient;

/**
 * Quem tem acesso ao estoque da empresa.
 *
 * A lista mistura membros e convites pendentes de propósito: para quem
 * administra, um convite em aberto é acesso concedido esperando ser usado, e
 * separá-lo em outra aba faria convites esquecidos passarem despercebidos.
 */
public final class TeamActivity extends BaseActivity {

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private final List<TeamClient.Member> membros = new ArrayList<>();
    private final List<TeamClient.Invite> convites = new ArrayList<>();

    private TeamClient client;
    private AccountService accounts;
    private SessionManager session;
    private ListView listView;
    private ProgressBar progress;
    private AvisoDeTela aviso;
    private boolean ocupado;
    private TextView verifyEmailNotice;
    private ArrayAdapter<String> adapter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_team);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Equipe");
        }

        session = SessionManager.get(this);
        client = new TeamClient(this);
        accounts = new AccountService(this);

        listView = findViewById(R.id.teamList);
        progress = findViewById(R.id.progress);
        aviso = new AvisoDeTela(this, findViewById(R.id.messageView), findViewById(R.id.retryButton));
        verifyEmailNotice = findViewById(R.id.verifyEmailNotice);

        Button convidar = findViewById(R.id.inviteButton);
        convidar.setOnClickListener(v -> promptConvite());
        verifyEmailNotice.setOnClickListener(v ->
                EmailVerificationUi.prompt(this, accounts, executor, main, this::atualizarAvisoDeEmail));

        adapter = new ArrayAdapter<>(this, R.layout.item_simple_text, new ArrayList<>());
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> {
            if (!ocupado) {
                abrirAcoes(position);
            }
        });

        carregar();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (aviso.voltouDeEntrar() && session.isSignedIn()) {
            carregar();
        }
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
    protected void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    // -------------------------------------------------------------------------
    // Carga
    // -------------------------------------------------------------------------

    private void carregar() {
        aviso.limpar();
        setBusy(true);
        executor.execute(() -> {
            try {
                try {
                    accounts.refreshProfile();
                } catch (ApiException ignored) {
                    // A lista da equipe ainda pode ser mostrada; a confirmação
                    // de e-mail é exigida de novo na hora do convite.
                }
                List<TeamClient.Member> lista = client.members();
                List<TeamClient.Invite> pendentes = new ArrayList<>();
                for (TeamClient.Invite convite : client.invites()) {
                    if (convite.isPendente()) {
                        pendentes.add(convite);
                    }
                }
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    mostrar(lista, pendentes);
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.erro(e, this::carregar);
                });
            } catch (Exception e) {
                android.util.Log.e("TeamActivity", "falha ao carregar a equipe", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.mostrar(SEM_RESPOSTA, this::carregar);
                });
            }
        });
    }

    private void mostrar(List<TeamClient.Member> lista, List<TeamClient.Invite> pendentes) {
        aviso.limpar();
        membros.clear();
        membros.addAll(lista);
        convites.clear();
        convites.addAll(pendentes);

        adapter.clear();
        for (TeamClient.Member membro : membros) {
            String linha = membro.name + "\n" + membro.email
                    + " · " + TeamClient.papelLegivel(membro.role);
            if (membro.isSuspenso()) {
                linha += " · acesso suspenso";
            }
            adapter.add(linha);
        }
        for (TeamClient.Invite convite : convites) {
            adapter.add("Convite pendente\n" + convite.email
                    + " · " + TeamClient.papelLegivel(convite.role)
                    + (convite.link != null ? "\nToque para mandar o link" : ""));
        }
        adapter.notifyDataSetChanged();
        atualizarAvisoDeEmail();
    }

    private void atualizarAvisoDeEmail() {
        verifyEmailNotice.setVisibility(
                session.needsEmailVerification() ? View.VISIBLE : View.GONE);
    }

    // -------------------------------------------------------------------------
    // Convidar
    // -------------------------------------------------------------------------

    /**
     * Equipe é recurso do plano Equipe. O proprietário vai direto para a
     * assinatura; quem não é proprietário só pode pedir a ele.
     */
    private void oferecerPlanoEquipe(String mensagemServidor) {
        boolean proprietario = "proprietario".equals(session.role());
        String mensagem = mensagemServidor != null
                ? mensagemServidor
                : "Convidar pessoas faz parte do plano Equipe. Com ele, funcionários e sócios "
                        + "trabalham no mesmo estoque, cada um com o próprio papel.";
        AlertDialog.Builder dialogo = new AlertDialog.Builder(this)
                .setTitle("Equipe é do plano Equipe")
                .setMessage(proprietario
                        ? mensagem
                        : mensagem + "\n\nSó o proprietário da empresa pode assinar.")
                .setNegativeButton("Agora não", null);
        if (proprietario) {
            dialogo.setPositiveButton("Conhecer o plano", (d, w) ->
                    SubscriptionActivity.open(this, "team"));
        }
        dialogo.show();
    }

    private void promptConvite() {
        EntitlementManager direitos = new EntitlementManager(this);
        if (direitos.hasSnapshot() && !direitos.teamEnabled()) {
            oferecerPlanoEquipe(null);
            return;
        }
        if (session.needsEmailVerification()) {
            EmailVerificationUi.prompt(this, accounts, executor, main, () -> {
                atualizarAvisoDeEmail();
                promptConvite();
            });
            return;
        }

        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        int margem = (int) (20 * getResources().getDisplayMetrics().density);
        caixa.setPadding(margem, margem / 2, margem, 0);

        TextInputLayout emailLayout = FormValidation.addField(caixa, "E-mail de quem vai receber",
                android.text.InputType.TYPE_CLASS_TEXT
                        | android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);

        final int[] escolhido = { 2 };
        String[] rotulos = new String[TeamClient.PAPEIS.length];
        for (int i = 0; i < TeamClient.PAPEIS.length; i++) {
            rotulos[i] = TeamClient.papelLegivel(TeamClient.PAPEIS[i]);
        }

        Button papel = new Button(this);
        papel.setText("Papel: " + rotulos[escolhido[0]]);
        papel.setBackgroundResource(R.drawable.bg_button_secondary);
        papel.setTextColor(BrandStore.color(this, R.color.color_accent));
        papel.setAllCaps(false);
        papel.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Papel na empresa")
                .setItems(rotulos, (dialog, which) -> {
                    escolhido[0] = which;
                    papel.setText("Papel: " + rotulos[which]);
                })
                .show());
        caixa.addView(papel);

        TextView ajuda = new TextView(this);
        ajuda.setText("O que cada papel pode fazer?");
        ajuda.setTextColor(BrandStore.color(this, R.color.color_accent));
        ajuda.setTextSize(14);
        ajuda.setMinHeight((int) (48 * getResources().getDisplayMetrics().density));
        ajuda.setGravity(android.view.Gravity.CENTER_VERTICAL);
        ajuda.setPaintFlags(ajuda.getPaintFlags() | android.graphics.Paint.UNDERLINE_TEXT_FLAG);
        ajuda.setOnClickListener(v -> mostrarAjudaPapeis());
        caixa.addView(ajuda);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Convidar pessoa")
                .setMessage("Ela recebe um código por e-mail, cria a própria senha e "
                        + "passa a ver o estoque desta empresa.")
                .setView(caixa)
                .setNegativeButton("Cancelar", null)
                // Listener sobrescrito depois do show(): assim o clique não fecha
                // o diálogo sozinho quando o e-mail está vazio.
                .setPositiveButton("Enviar convite", null)
                .show();

        DialogoEnvio[] envio = new DialogoEnvio[1];
        envio[0] = new DialogoEnvio(dialog, caixa, () -> {
            String destino = emailLayout.getEditText().getText().toString().trim();
            boolean valido = FormValidation.required(emailLayout, "Informe o e-mail de quem você quer convidar.")
                    && FormValidation.check(emailLayout,
                            !android.util.Patterns.EMAIL_ADDRESS.matcher(destino).matches(),
                            "Confira o e-mail. Exemplo: nome@empresa.com.br");
            if (valido) {
                convidar(destino, TeamClient.PAPEIS[escolhido[0]], envio[0]);
            }
        });
    }

    private void mostrarAjudaPapeis() {
        new AlertDialog.Builder(this)
                .setTitle("Papéis na equipe")
                .setMessage(TeamClient.textoAjudaPapeis())
                .setPositiveButton("Entendi", null)
                .show();
    }

    /** {@code envio} é o formulário aberto, ou nulo ao reenviar um convite da lista. */
    private void convidar(String email, String papel, DialogoEnvio envio) {
        setBusy(true);
        if (envio != null) {
            envio.enviando("Enviando…");
        }
        executor.execute(() -> {
            try {
                TeamClient.Invite enviado = client.invite(email, papel);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    if (envio != null) {
                        envio.fechar();
                    }
                    if (enviado.link != null) {
                        mostrarConviteEnviado(enviado);
                    } else {
                        Toast.makeText(this, "Convite enviado para " + email, Toast.LENGTH_LONG).show();
                    }
                    carregar();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (e.isPlanBlocked()) {
                        if (envio != null) {
                            envio.fechar();
                        }
                        oferecerPlanoEquipe(e.userMessage());
                        return;
                    }
                    if (e.isEmailUnverified()) {
                        if (envio != null) {
                            envio.falhou((String) null);
                        }
                        session.setEmailVerified(false);
                        atualizarAvisoDeEmail();
                        EmailVerificationUi.prompt(this, accounts, executor, main,
                                () -> convidar(email, papel, envio));
                        return;
                    }
                    if (envio != null && envio.aberto() && !e.needsReauth()) {
                        envio.falhou(e);
                        return;
                    }
                    if (envio != null) {
                        envio.fechar();
                    }
                    aviso.erro(e, () -> convidar(email, papel, null));
                });
            } catch (Exception e) {
                android.util.Log.e("TeamActivity", "falha ao convidar", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (envio != null && envio.aberto()) {
                        envio.falhou(SEM_RESPOSTA);
                    } else {
                        aviso.mostrar(SEM_RESPOSTA, () -> convidar(email, papel, null));
                    }
                });
            }
        });
    }

    private void mostrarConviteEnviado(TeamClient.Invite convite) {
        new AlertDialog.Builder(this)
                .setTitle("Convite enviado")
                .setMessage("Mandamos o convite para " + convite.email + ".\n\nA pessoa só entra na "
                        + "equipe depois de abrir o link e tocar em \"Aceitar convite\". Criar uma "
                        + "conta por fora não basta.\n\nPara agilizar, mande o link você mesmo.")
                .setPositiveButton("WhatsApp", (d, w) ->
                        InviteShare.whatsapp(this, convite, session.workspaceName(), "envio"))
                .setNegativeButton("Copiar link", (d, w) -> InviteShare.copiar(this, convite, "envio"))
                .setNeutralButton("Fechar", null)
                .show();
    }

    // -------------------------------------------------------------------------
    // Ações sobre um item
    // -------------------------------------------------------------------------

    private void abrirAcoes(int position) {
        if (position < membros.size()) {
            acoesDoMembro(membros.get(position));
            return;
        }
        int indice = position - membros.size();
        if (indice < convites.size()) {
            acoesDoConvite(convites.get(indice));
        }
    }

    private void acoesDoMembro(TeamClient.Member membro) {
        // O proprietário não aparece com ações porque nenhuma delas se aplica:
        // rebaixar ou remover quem é dono exige transferir a empresa antes.
        if ("proprietario".equals(membro.role)) {
            new AlertDialog.Builder(this)
                    .setTitle(membro.name)
                    .setMessage("Proprietário da empresa. Para mudar isso é preciso "
                            + "transferir a propriedade primeiro.")
                    .setPositiveButton("OK", null)
                    .show();
            return;
        }

        String suspender = membro.isSuspenso() ? "Reativar acesso" : "Suspender acesso";
        String[] opcoes = { "Alterar papel", suspender, "Remover da empresa" };

        new AlertDialog.Builder(this)
                .setTitle(membro.name + "\n" + membro.email)
                .setItems(opcoes, (dialog, which) -> {
                    if (which == 0) {
                        promptPapel(membro);
                    } else if (which == 1) {
                        confirmarSuspensao(membro);
                    } else {
                        confirmarRemocao(membro);
                    }
                })
                .show();
    }

    private void promptPapel(TeamClient.Member membro) {
        String[] rotulos = new String[TeamClient.PAPEIS.length];
        for (int i = 0; i < TeamClient.PAPEIS.length; i++) {
            rotulos[i] = TeamClient.papelLegivel(TeamClient.PAPEIS[i]);
        }

        new AlertDialog.Builder(this)
                .setTitle("Papel de " + membro.name)
                .setItems(rotulos, (dialog, which) -> executar(
                        () -> client.changeRole(membro.userId, TeamClient.PAPEIS[which]),
                        "Papel atualizado."))
                .show();
    }

    private void confirmarSuspensao(TeamClient.Member membro) {
        boolean suspender = !membro.isSuspenso();
        new AlertDialog.Builder(this)
                .setTitle(suspender ? "Suspender acesso" : "Reativar acesso")
                .setMessage(suspender
                        ? membro.name + " deixa de ver e alterar o estoque agora, "
                            + "mas continua na equipe e pode ser reativado."
                        : membro.name + " volta a ter acesso com o mesmo papel de antes.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton(suspender ? "Suspender" : "Reativar",
                        (dialog, which) -> executar(
                                () -> client.setSuspended(membro.userId, suspender),
                                suspender ? "Acesso suspenso." : "Acesso reativado."))
                .show();
    }

    private void confirmarRemocao(TeamClient.Member membro) {
        new AlertDialog.Builder(this)
                .setTitle("Remover da empresa")
                .setMessage(membro.name + " perde o acesso imediatamente, em todos os "
                        + "aparelhos. O que essa pessoa registrou continua no histórico "
                        + "da empresa.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Remover", (dialog, which) -> executar(
                        () -> client.remove(membro.userId),
                        "Pessoa removida da empresa."))
                .show();
    }

    private void acoesDoConvite(TeamClient.Invite convite) {
        List<String> rotulos = new ArrayList<>();
        List<Runnable> acoes = new ArrayList<>();
        if (convite.link != null) {
            rotulos.add("Mandar pelo WhatsApp");
            acoes.add(() -> InviteShare.whatsapp(this, convite, session.workspaceName(), "lista"));
            rotulos.add("Copiar link");
            acoes.add(() -> InviteShare.copiar(this, convite, "lista"));
        }
        rotulos.add("Enviar o e-mail de novo");
        acoes.add(() -> confirmarReenvio(convite));
        rotulos.add("Cancelar convite");
        acoes.add(() -> confirmarCancelamento(convite));

        new AlertDialog.Builder(this)
                .setTitle("Convite para " + convite.email)
                .setItems(rotulos.toArray(new String[0]), (dialog, which) -> acoes.get(which).run())
                .setNegativeButton("Voltar", null)
                .show();
    }

    private void confirmarCancelamento(TeamClient.Invite convite) {
        new AlertDialog.Builder(this)
                .setTitle("Cancelar o convite?")
                .setMessage("O link e o código enviados para " + convite.email
                        + " deixam de valer. Você pode convidar de novo quando quiser.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Cancelar convite", (dialog, which) -> executar(
                        () -> client.cancelInvite(convite.id), "Convite cancelado."))
                .show();
    }

    private void confirmarReenvio(TeamClient.Invite convite) {
        new AlertDialog.Builder(this)
                .setTitle("Enviar o e-mail de novo?")
                .setMessage("O convite é renovado. O link que você já mandou para "
                        + convite.email + " deixa de valer.")
                .setNegativeButton("Voltar", null)
                .setPositiveButton("Enviar", (dialog, which) -> convidar(convite.email, convite.role, null))
                .show();
    }

    // -------------------------------------------------------------------------
    // Apoio
    // -------------------------------------------------------------------------

    /** Executa uma chamada de rede e recarrega a lista com o resultado real. */
    private void executar(Acao acao, String sucesso) {
        aviso.limpar();
        setBusy(true);
        executor.execute(() -> {
            try {
                acao.run();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    Toast.makeText(this, sucesso, Toast.LENGTH_SHORT).show();
                    carregar();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.erro(e, () -> executar(acao, sucesso));
                });
            } catch (Exception e) {
                android.util.Log.e("TeamActivity", "falha na ação da equipe", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.mostrar(SEM_RESPOSTA, () -> executar(acao, sucesso));
                });
            }
        });
    }

    private interface Acao {
        void run() throws ApiException;
    }

    private static final String SEM_RESPOSTA =
            "Não foi possível falar com o servidor. Tente de novo.";

    private void setBusy(boolean busy) {
        // Durante o envio a lista não abre outra ação: dois toques em
        // "Remover" viravam dois pedidos.
        ocupado = busy;
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        findViewById(R.id.inviteButton).setEnabled(!busy);
    }
}
