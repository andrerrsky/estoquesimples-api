package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;

import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.ChaveDeEnvio;
import br.com.gameloop.estoquesimples.sync.SupportClient;

/**
 * Conversa de uma solicitação: mensagens da pessoa à esquerda, da equipe à
 * direita, avisos do sistema ao centro. Escrever numa solicitação resolvida
 * a reabre. Abrir a tela marca as respostas como lidas.
 */
public class SupportTicketActivity extends BaseActivity {

    public static final String EXTRA_TICKET_ID = "br.com.gameloop.estoquesimples.SUPPORT_TICKET_ID";

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private SupportClient client;
    private String ticketId;
    private SupportClient.Ticket ticket;
    private final List<SupportClient.Message> messages = new ArrayList<>();
    private MessageAdapter adapter;
    /** Repetir o envio com a mesma chave não grava a mensagem duas vezes. */
    private ChaveDeEnvio chave = new ChaveDeEnvio();
    private boolean enviando;

    private TextView subjectView;
    private TextView metaView;
    private AvisoDeTela aviso;
    private TextView resolvedView;
    private ProgressBar progress;
    private ListView listView;
    private TextInputLayout replyLayout;
    private Button sendButton;
    private Button resolveButton;

    public static Intent intent(Context context, String ticketId) {
        return new Intent(context, SupportTicketActivity.class).putExtra(EXTRA_TICKET_ID, ticketId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_support_ticket);

        ticketId = getIntent().getStringExtra(EXTRA_TICKET_ID);
        if (ticketId == null || ticketId.isEmpty()) {
            finish();
            return;
        }

        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Solicitação");
        }

        client = new SupportClient(this);
        subjectView = findViewById(R.id.subject);
        metaView = findViewById(R.id.meta);
        aviso = new AvisoDeTela(this, findViewById(R.id.messageView), findViewById(R.id.retryButton));
        resolvedView = findViewById(R.id.resolvedView);
        progress = findViewById(R.id.progress);
        listView = findViewById(R.id.messageList);
        replyLayout = findViewById(R.id.replyLayout);
        sendButton = findViewById(R.id.sendButton);
        resolveButton = findViewById(R.id.resolveButton);

        adapter = new MessageAdapter(this, messages);
        listView.setAdapter(adapter);

        sendButton.setOnClickListener(v -> enviar());
        resolveButton.setOnClickListener(v -> confirmarResolver());
        if (savedInstanceState != null) {
            ticketId = savedInstanceState.getString("chamado", ticketId);
            chave = new ChaveDeEnvio(savedInstanceState.getString("envio"),
                    savedInstanceState.getString("envio_conteudo"));
        }
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString("chamado", ticketId);
        outState.putString("envio", chave.id());
        outState.putString("envio_conteudo", chave.conteudo());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String outro = intent.getStringExtra(EXTRA_TICKET_ID);
        if (outro != null && !outro.equals(ticketId)) {
            setIntent(intent);
            ticketId = outro;
            ticket = null;
            messages.clear();
            adapter.notifyDataSetChanged();
            // O rascunho era da outra conversa: enviado aqui, iria para o
            // chamado errado.
            limparResposta();
            setEnviando(false);
            subjectView.setText("");
            metaView.setText("");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        carregar();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        executor.shutdownNow();
    }

    /** A conversa mudou enquanto a resposta vinha: ela não vale mais para esta tela. */
    private boolean valeAinda(String id) {
        return Tela.viva(this) && id.equals(ticketId);
    }

    private void limparResposta() {
        if (replyLayout.getEditText() != null) {
            replyLayout.getEditText().setText("");
        }
    }

    private void carregar() {
        final String id = ticketId;
        aviso.limpar();
        setBusy(messages.isEmpty());
        executor.execute(() -> {
            try {
                SupportClient.Thread thread = client.get(id);
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setBusy(false);
                    mostrar(thread);
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setBusy(false);
                    aviso.erro(e, this::carregar);
                });
            } catch (Exception e) {
                android.util.Log.e("SupportTicketActivity", "falha ao carregar a conversa", e);
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setBusy(false);
                    aviso.mostrar("Não foi possível falar com o servidor. Tente de novo.", this::carregar);
                });
            }
        });
    }

    private void mostrar(SupportClient.Thread thread) {
        ticket = thread.ticket;
        messages.clear();
        messages.addAll(thread.messages);
        adapter.notifyDataSetChanged();
        if (!messages.isEmpty()) {
            listView.setSelection(messages.size() - 1);
        }

        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle("Solicitação #" + ticket.number);
        }
        subjectView.setText(ticket.subject);
        metaView.setText(ticket.categoryLabel + " · " + ticket.statusLabel()
                + " · aberta " + SupportClient.relative(ticket.createdAt));

        boolean resolvida = ticket.isResolved();
        resolvedView.setVisibility(resolvida ? View.VISIBLE : View.GONE);
        resolveButton.setVisibility(resolvida ? View.GONE : View.VISIBLE);
        replyLayout.setHint(resolvida ? "Escreva para reabrir" : "Escreva sua mensagem");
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
        final String id = ticketId;
        final String mensagem = texto(replyLayout);
        if (!FormValidation.required(replyLayout, "Escreva a mensagem antes de enviar.")) {
            return;
        }
        final String envioId = chave.para(id + "\n" + mensagem);
        aviso.limpar();
        setEnviando(true);
        executor.execute(() -> {
            try {
                client.reply(envioId, id, mensagem);
                chave.concluido(envioId);
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    limparResposta();
                    carregar();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    aviso.erro(e, this::enviar);
                });
            } catch (Exception e) {
                android.util.Log.e("SupportTicketActivity", "falha ao enviar mensagem", e);
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    aviso.mostrar("Não foi possível enviar agora. Tente de novo.", this::enviar);
                });
            }
        });
    }

    private void confirmarResolver() {
        new AlertDialog.Builder(this)
                .setTitle("Marcar como resolvida?")
                .setMessage("Se precisar de novo, é só escrever nesta conversa que ela reabre.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Resolver", (dialog, which) -> resolver())
                .show();
    }

    private void resolver() {
        if (enviando) {
            return;
        }
        final String id = ticketId;
        aviso.limpar();
        setEnviando(true);
        sendButton.setText("Enviar");
        executor.execute(() -> {
            try {
                client.resolve(id);
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    Toast.makeText(this, "Solicitação resolvida. Obrigado!", Toast.LENGTH_SHORT).show();
                    carregar();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    aviso.erro(e, this::resolver);
                });
            } catch (Exception e) {
                main.post(() -> {
                    if (!valeAinda(id)) {
                        return;
                    }
                    setEnviando(false);
                    aviso.mostrar("Não foi possível falar com o servidor. Tente de novo.", this::resolver);
                });
            }
        });
    }

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
    }

    /** Trava campo e botões até a resposta: mudar o texto no meio do envio o apagava depois. */
    private void setEnviando(boolean sim) {
        enviando = sim;
        setBusy(sim);
        sendButton.setEnabled(!sim);
        sendButton.setText(sim ? "Enviando…" : "Enviar");
        resolveButton.setEnabled(!sim);
        replyLayout.setEnabled(!sim);
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            finish();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private static final class MessageAdapter extends ArrayAdapter<SupportClient.Message> {

        MessageAdapter(Context context, List<SupportClient.Message> items) {
            super(context, R.layout.item_support_message, items);
        }

        @NonNull
        @Override
        public View getView(int position, View convertView, @NonNull ViewGroup parent) {
            View view = convertView != null
                    ? convertView
                    : LayoutInflater.from(getContext()).inflate(R.layout.item_support_message, parent, false);
            SupportClient.Message message = getItem(position);
            if (message == null) {
                return view;
            }
            LinearLayout bubble = view.findViewById(R.id.bubble);
            TextView author = view.findViewById(R.id.author);
            TextView body = view.findViewById(R.id.body);
            TextView time = view.findViewById(R.id.time);

            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) bubble.getLayoutParams();
            int afastamento = (int) (40 * getContext().getResources().getDisplayMetrics().density);
            body.setText(message.body);
            time.setText(SupportClient.relative(message.createdAt));

            if ("system".equals(message.author)) {
                params.gravity = Gravity.CENTER_HORIZONTAL;
                params.setMarginStart(0);
                params.setMarginEnd(0);
                bubble.setBackground(null);
                author.setVisibility(View.GONE);
                body.setTextAppearance(R.style.TextAppearance_Estoque_Caption);
                body.setGravity(Gravity.CENTER_HORIZONTAL);
                time.setVisibility(View.GONE);
            } else if ("support".equals(message.author)) {
                params.gravity = Gravity.END;
                params.setMarginStart(afastamento);
                params.setMarginEnd(0);
                bubble.setBackgroundResource(R.drawable.bg_surface);
                author.setVisibility(View.VISIBLE);
                author.setText(message.authorName == null || message.authorName.isEmpty()
                        ? "Equipe Estoque Simples"
                        : message.authorName + " · Estoque Simples");
                body.setTextAppearance(R.style.TextAppearance_Estoque_Body);
                body.setTextColor(getContext().getColor(R.color.color_text));
                body.setGravity(Gravity.START);
                time.setVisibility(View.VISIBLE);
            } else {
                params.gravity = Gravity.START;
                params.setMarginStart(0);
                params.setMarginEnd(afastamento);
                bubble.setBackgroundResource(R.drawable.bg_surface_muted);
                author.setVisibility(View.VISIBLE);
                author.setText("Você");
                body.setTextAppearance(R.style.TextAppearance_Estoque_Body);
                body.setTextColor(getContext().getColor(R.color.color_text));
                body.setGravity(Gravity.START);
                time.setVisibility(View.VISIBLE);
            }
            bubble.setLayoutParams(params);
            return view;
        }
    }
}
