package br.com.gameloop.estoquesimples;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.MenuItem;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;

import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.SyncMeta;
import br.com.gameloop.estoquesimples.sync.ApiClient;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.ConflictsClient;
import br.com.gameloop.estoquesimples.sync.SessionManager;

/**
 * Decisões que só uma pessoa pode tomar.
 *
 * A tela existe porque a alternativa é pior. Quando dois aparelhos mudam o
 * preço do mesmo produto, escolher automaticamente significa que alguém vai
 * vender pelo valor errado sem nunca saber que sua alteração foi descartada.
 * Aqui os dois valores aparecem lado a lado e a escolha é explícita.
 */
public final class ConflictsActivity extends BaseActivity {

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<ConflictsClient.Conflict> conflitos = new ArrayList<>();

    private ConflictsClient client;
    private AvisoDeTela aviso;
    private boolean ocupado;
    private ListView listView;
    private TextView emptyView;
    private ProgressBar progress;
    private ArrayAdapter<String> adapter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_conflicts);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Conflitos");
        }

        listView = findViewById(R.id.conflictList);
        emptyView = findViewById(R.id.emptyView);
        progress = findViewById(R.id.progress);
        aviso = new AvisoDeTela(this, findViewById(R.id.messageView), findViewById(R.id.retryButton));

        adapter = new ArrayAdapter<>(this, R.layout.item_simple_text, new ArrayList<>());
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> {
            if (!ocupado && position < conflitos.size()) {
                perguntar(conflitos.get(position));
            }
        });

        carregar();
    }

    /**
     * Criado na primeira chamada, já fora da thread principal: abrir a sessão
     * usa o Keystore, que em alguns aparelhos leva segundos.
     */
    private ConflictsClient client() {
        if (client == null) {
            client = new ConflictsClient(new ApiClient(), SessionManager.get(this));
        }
        return client;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (aviso.voltouDeEntrar()) {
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

    private void carregar() {
        aviso.limpar();
        setBusy(true);
        executor.execute(() -> {
            try {
                List<ConflictsClient.Conflict> pendentes = client().pending();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    mostrar(pendentes);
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
                android.util.Log.e("ConflictsActivity", "falha ao carregar conflitos", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.mostrar("Não foi possível falar com o servidor. Tente de novo.", this::carregar);
                });
            }
        });
    }

    private void mostrar(List<ConflictsClient.Conflict> pendentes) {
        // A contagem que a tela de conta exibe vem daqui: esta é a informação
        // mais recente que o aparelho tem sobre o assunto.
        try {
            new SyncMeta(LocalDb.open(this))
                    .put(SyncMeta.CONFLITOS_PENDENTES, pendentes.size());
        } catch (Exception ignored) {
            // Só afeta o rótulo do botão na outra tela.
        }

        conflitos.clear();
        conflitos.addAll(pendentes);

        adapter.clear();
        for (ConflictsClient.Conflict conflito : pendentes) {
            adapter.add(descrever(conflito));
        }
        adapter.notifyDataSetChanged();

        boolean vazio = pendentes.isEmpty();
        emptyView.setVisibility(vazio ? View.VISIBLE : View.GONE);
        listView.setVisibility(vazio ? View.GONE : View.VISIBLE);
    }

    private String descrever(ConflictsClient.Conflict conflito) {
        if (conflito.isExclusao()) {
            return conflito.produto + "\nExcluído em outro aparelho enquanto era editado aqui.";
        }
        return conflito.produto + " — " + conflito.campoLegivel()
                + "\nNeste aparelho: " + conflito.valorLocal
                + "\nNa nuvem: " + conflito.valorNuvem;
    }

    private void perguntar(ConflictsClient.Conflict conflito) {
        if (conflito.isExclusao()) {
            new AlertDialog.Builder(this)
                    .setTitle(conflito.produto)
                    .setMessage("Este produto foi excluído em outro aparelho, mas havia uma "
                            + "edição pendente aqui. O histórico dele continua guardado nos "
                            + "dois casos.")
                    .setPositiveButton("Restaurar produto",
                            (dialog, which) -> resolver(conflito, ConflictsClient.ESCOLHA_RESTAURAR))
                    .setNegativeButton("Manter excluído",
                            (dialog, which) -> resolver(conflito, ConflictsClient.ESCOLHA_SERVIDOR))
                    .setNeutralButton("Decidir depois", null)
                    .show();
            return;
        }

        new AlertDialog.Builder(this)
                .setTitle(conflito.produto + " — " + conflito.campoLegivel())
                .setMessage("Neste aparelho: " + conflito.valorLocal
                        + "\nNa nuvem: " + conflito.valorNuvem)
                .setPositiveButton("Usar o deste aparelho",
                        (dialog, which) -> resolver(conflito, ConflictsClient.ESCOLHA_MINHA))
                .setNegativeButton("Usar o da nuvem",
                        (dialog, which) -> resolver(conflito, ConflictsClient.ESCOLHA_SERVIDOR))
                .setNeutralButton("Decidir depois", null)
                .show();
    }

    private void resolver(ConflictsClient.Conflict conflito, String escolha) {
        aviso.limpar();
        setBusy(true);
        executor.execute(() -> {
            try {
                client().resolve(conflito.id, escolha);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    Toast.makeText(this, "Decisão registrada.", Toast.LENGTH_SHORT).show();
                    // A lista é recarregada do servidor em vez de apenas
                    // remover o item: a decisão pode ter resolvido outros
                    // conflitos do mesmo produto.
                    carregar();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    if (e.getStatusCode() == 404 || e.getStatusCode() == 409) {
                        // Já decidido, aqui (a resposta se perdeu) ou em outro
                        // aparelho: repetir não resolve, a lista atual sim.
                        carregar();
                        return;
                    }
                    aviso.erro(e, () -> resolver(conflito, escolha));
                });
            } catch (Exception e) {
                android.util.Log.e("ConflictsActivity", "falha ao resolver conflito", e);
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    aviso.mostrar("Não foi possível falar com o servidor. Tente de novo.", () -> resolver(conflito, escolha));
                });
            }
        });
    }

    private void setBusy(boolean busy) {
        ocupado = busy;
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
    }
}
