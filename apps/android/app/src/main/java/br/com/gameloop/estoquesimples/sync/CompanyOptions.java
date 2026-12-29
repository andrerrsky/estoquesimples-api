package br.com.gameloop.estoquesimples.sync;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Opções da empresa que o app respeita: lote e validade, empréstimos,
 * caminhões, assinatura na retirada e uso interno.
 *
 * Fica guardada no aparelho para a tela funcionar offline, mas a verdade é a
 * empresa na nuvem: quem liga na web vê os campos no app, e vice-versa. Sem
 * conta, vale só o que está aqui — o app tem de servir a quem nunca criou
 * conta nenhuma.
 */
public final class CompanyOptions {

    private static final String TAG = "CompanyOptions";
    private static final String ARQUIVO = "estoque_opcoes";
    /** Marca a escolha feita aqui que a nuvem ainda não recebeu. */
    private static final String PENDENTE = "pendente_";

    /** Ler e gravar ao mesmo tempo (tela e rodada de sincronização) perderia uma das escolhas. */
    private static final Object TRAVA = new Object();

    /** Cada controle opcional: chave no aparelho e em {@code settings} da empresa. */
    public enum Option {
        BATCHES("lotes", "trackBatches", "options.batches"),
        LOANS("emprestimos", "trackLoans", "options.loans"),
        VEHICLES("caminhoes", "trackVehicles", "options.vehicles"),
        SIGNATURES("assinaturas", "trackSignatures", "options.signatures"),
        INTERNAL_USE("uso_interno", "internalUse", "options.internal_use");

        final String local;
        final String cloud;
        public final String event;

        Option(String local, String cloud, String event) {
            this.local = local;
            this.cloud = cloud;
            this.event = event;
        }
    }

    private final Context appContext;
    private final SharedPreferences prefs;
    private final SessionManager session;
    private final ApiClient api = new ApiClient();

    public CompanyOptions(Context context) {
        this.appContext = context.getApplicationContext();
        this.prefs = appContext.getSharedPreferences(ARQUIVO, Context.MODE_PRIVATE);
        this.session = SessionManager.get(appContext);
    }

    /** Atalho para as telas, que só querem saber se mostram os campos. */
    public static boolean batchesEnabled(Context context) {
        return new CompanyOptions(context).enabled(Option.BATCHES);
    }

    /** Opção ligada: menu e tela aparecem, mesmo que a assinatura tenha acabado. */
    public static boolean loansEnabled(Context context) {
        return new CompanyOptions(context).enabled(Option.LOANS);
    }

    public static boolean vehiclesEnabled(Context context) {
        return new CompanyOptions(context).enabled(Option.VEHICLES);
    }

    /** Opção ligada e no plano: dá para registrar empréstimos novos. */
    public static boolean canLend(Context context) {
        return loansEnabled(context) && new EntitlementManager(context).loansEnabled();
    }

    /** Opção ligada e no plano: caminhão na saída e peso no produto. */
    public static boolean canUseVehicles(Context context) {
        return vehiclesEnabled(context) && new EntitlementManager(context).vehiclesEnabled();
    }

    /** Opção ligada e no plano: nome e assinatura de quem retira, na saída. */
    public static boolean canSign(Context context) {
        return new CompanyOptions(context).enabled(Option.SIGNATURES)
                && new EntitlementManager(context).signaturesEnabled();
    }

    /** Uso interno: "funcionário" e "retirada" nos textos. Vale nos dois planos. */
    public static boolean internalUse(Context context) {
        return new CompanyOptions(context).enabled(Option.INTERNAL_USE);
    }

    /**
     * Opções que existem sem conta e nos dois planos: a escolha do aparelho
     * vale até a nuvem ter a dela.
     */
    private static boolean worksWithoutAccount(Option option) {
        return option == Option.BATCHES || option == Option.INTERNAL_USE;
    }

    public boolean enabled(Option option) {
        return prefs.getBoolean(option.local, false);
    }

    /** Guarda a escolha no aparelho; a nuvem é avisada por {@link #push()}. */
    public void choose(Option option, boolean enabled) {
        prefs.edit().putBoolean(option.local, enabled).putBoolean(PENDENTE + option.local, true).apply();
    }

    /**
     * Lê as opções da empresa na nuvem. Faz rede; nunca na thread principal.
     *
     * Falha em silêncio de propósito: opção é preferência, não direito. Se a
     * leitura não for possível, o app segue com o que já sabia em vez de
     * esconder campos que a pessoa acabou de ligar.
     */
    public void refresh() {
        synchronized (TRAVA) {
            if (hasPending()) {
                // Escolha feita sem internet: vai para a nuvem antes, senão a
                // leitura a desfaria.
                push();
                return;
            }
            String workspaceId = session.workspaceId();
            if (workspaceId == null || !session.isSignedIn()) {
                return;
            }
            try {
                adopt(read(workspaceId), false);
            } catch (ApiException e) {
                Log.i(TAG, "opções da empresa não lidas agora: " + e.getMessage());
            }
        }
    }

    /**
     * Manda para a nuvem o que foi escolhido aqui, preservando o resto de
     * `settings` (o servidor substitui o objeto inteiro: mandar só a nossa
     * chave apagaria, por exemplo, o símbolo de moeda escolhido na web).
     *
     * Sem rede, a escolha continua valendo e vai na próxima rodada. Recusada
     * (a pessoa não pode mexer nas opções da empresa), volta ao que a nuvem
     * tem: um interruptor ligado só neste aparelho enganaria.
     *
     * @return falso apenas quando a nuvem recusou a mudança.
     */
    public boolean push() {
        synchronized (TRAVA) {
            String workspaceId = session.workspaceId();
            if (workspaceId == null || !session.isSignedIn()) {
                return true;
            }
            JSONObject settings = null;
            try {
                settings = read(workspaceId);
                JSONObject novo = new JSONObject(settings.toString());
                Boolean[] enviado = new Boolean[Option.values().length];
                for (Option option : Option.values()) {
                    if (prefs.getBoolean(PENDENTE + option.local, false)) {
                        enviado[option.ordinal()] = enabled(option);
                        novo.put(option.cloud, enabled(option));
                    }
                }
                JSONObject corpo = new JSONObject();
                corpo.put("settings", novo);
                // PUT, e não PATCH: HttpURLConnection não implementa PATCH, e a
                // rota aceita os dois.
                api.put("/v1/workspaces/" + workspaceId, corpo, session.accessToken());
                SharedPreferences.Editor editor = prefs.edit();
                for (Option option : Option.values()) {
                    // Mudou de novo enquanto a gravação ia: continua pendente.
                    Boolean foi = enviado[option.ordinal()];
                    if (foi != null && enabled(option) == foi) {
                        editor.remove(PENDENTE + option.local);
                    }
                }
                editor.apply();
                adopt(novo, false);
                return true;
            } catch (ApiException e) {
                Log.w(TAG, "não foi possível salvar a opção na nuvem", e);
                if (settings != null && !e.isTransient() && e.getStatusCode() != 401) {
                    adopt(settings, true);
                    return false;
                }
                return true;
            } catch (JSONException e) {
                Log.w(TAG, "opções da empresa em formato inesperado", e);
                return true;
            }
        }
    }

    private JSONObject read(String workspaceId) throws ApiException {
        ApiClient.Response response = api.get("/v1/workspaces/" + workspaceId, session.accessToken());
        JSONObject settings = response.body == null ? null : response.body.optJSONObject("settings");
        return settings == null ? new JSONObject() : settings;
    }

    /** @param mesmoPendente a nuvem recusou a escolha daqui: vale o que ela tem. */
    private void adopt(JSONObject settings, boolean mesmoPendente) {
        SharedPreferences.Editor editor = prefs.edit();
        for (Option option : Option.values()) {
            if (prefs.getBoolean(PENDENTE + option.local, false)) {
                if (!mesmoPendente) continue;
                editor.remove(PENDENTE + option.local);
            }
            // Lote e uso interno podem ter sido ligados antes de existir conta:
            // sem a chave na nuvem, vale o aparelho. Os outros são do plano e
            // só existem com conta, então ausente é desligado.
            if (settings.has(option.cloud) || !worksWithoutAccount(option) || mesmoPendente) {
                editor.putBoolean(option.local, settings.optBoolean(option.cloud, false));
            }
        }
        editor.apply();
    }

    private boolean hasPending() {
        for (Option option : Option.values()) {
            if (prefs.getBoolean(PENDENTE + option.local, false)) return true;
        }
        return false;
    }

    /** Ao trocar de empresa: as escolhas da anterior não podem vazar para a nova. */
    static void forgetCompany(Context context) {
        SharedPreferences.Editor editor = context.getApplicationContext()
                .getSharedPreferences(ARQUIVO, Context.MODE_PRIVATE).edit();
        for (Option option : Option.values()) {
            editor.remove(PENDENTE + option.local);
            if (option != Option.BATCHES) editor.remove(option.local);
        }
        editor.apply();
    }
}
