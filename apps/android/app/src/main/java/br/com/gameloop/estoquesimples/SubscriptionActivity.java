package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.analytics.Analytics;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.AbsoluteSizeSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.util.Log;
import android.util.TypedValue;
import android.view.MenuItem;
import android.view.View;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.Purchase;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import br.com.gameloop.estoquesimples.billing.LegacyProBilling;
import br.com.gameloop.estoquesimples.billing.LinkPurchaseWorker;
import br.com.gameloop.estoquesimples.billing.PendingPurchase;
import br.com.gameloop.estoquesimples.billing.PlanoAnual;
import br.com.gameloop.estoquesimples.billing.PlayBilling;
import br.com.gameloop.estoquesimples.billing.PromoAvailability;
import br.com.gameloop.estoquesimples.billing.PromoRules;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;
import br.com.gameloop.estoquesimples.sync.SessionManager;
import br.com.gameloop.estoquesimples.sync.SubscriptionClient;
import br.com.gameloop.estoquesimples.sync.SyncBootstrap;
import br.com.gameloop.estoquesimples.sync.WebHandoff;

/**
 * Única tela de contratação paga: a assinatura recorrente.
 *
 * A compra única antiga não é oferecida aqui. O rodapé só recupera direitos
 * já adquiridos. Só o proprietário compra ({@code assinatura.gerenciar});
 * o direito local só muda a partir do entitlement da API.
 */
public class SubscriptionActivity extends BaseActivity {

    private static final String PLAY_MANAGE_URL =
            "https://play.google.com/store/account/subscriptions"
                    + "?sku=" + Constants.SUBSCRIPTION_PRODUCT_ID
                    + "&package=br.com.gameloop.estoquesimples";

    /** Tempo para a loja reconectar antes de acusar falha na tela. */
    private static final long PLAY_CONNECT_TIMEOUT_MS = 12_000L;

    /** Separa o prefixo (símbolo/código da moeda) do valor numérico formatado pela Play Store. */
    private static final Pattern PRICE_PATTERN = Pattern.compile("^([^0-9]*)([0-9][0-9.,]*)(.*)$");

    private final ExecutorService executor = Tela.executor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private SessionManager session;
    private EntitlementManager entitlements;
    private PendingPurchase pending;
    private PremiumManager premiumManager;
    private PlayBilling playBilling;
    /** A oferta do ciclo escolhido na tela: é ela que a compra abre. */
    private PlayBilling.Offer currentOffer;
    /** A oferta mensal, com a anual dentro quando a Play a devolve. */
    @Nullable
    private PlayBilling.Offer monthlyOffer;
    private RadioGroup cycleGroup;
    private RadioButton cycleMonthly;
    private RadioButton cycleAnnual;
    private TextView priceLabelView;
    private boolean offerLoadFailed;
    private boolean legacyQueryInFlight;
    private boolean linkingInFlight;

    private TextView heroTitle;
    private TextView heroSubtitle;
    private TextView stateView;
    private View priceView;
    private TextView priceAmountView;
    private TextView promoBadgeView;
    private TextView promoDetailView;
    /** Tag da oferta com que a compra desta visita foi aberta; vai no evento de compra. */
    @Nullable
    private String purchaseOfferTag;
    /** Ciclo da compra aberta: MONTHLY ou YEARLY, como na web. */
    @Nullable
    private String purchaseCycle;
    private TextView noticeView;
    private TextView messageView;
    private TextView legacyProTitle;
    private TextView legacyProMessage;
    private TextView restoreLegacyProButton;
    private ProgressBar progress;
    private Button subscribeButton;
    private Button restoreButton;
    private Button manageButton;
    private Button goAccountButton;
    private Button retryButton;
    private Button webButton;
    /** A conferência silenciosa com a Google Play já rodou nesta visita. */
    private boolean playChecked;
    /**
     * Esta conta Google já assina pela Play para outra empresa. A Play não
     * vende a segunda assinatura do mesmo produto; esta empresa assina pela web.
     */
    private boolean playOwnedByOtherWorkspace;

    private static final String TAG = "SubscriptionActivity";
    private static final String SEM_PLAY =
            "Não conseguimos falar com a Play Store. Confira a internet e toque em “Tentar de novo”.";

    private final Runnable playConnectTimeout = () -> {
        if (!Tela.viva(this) || (playBilling != null && playBilling.isReady())) {
            return;
        }
        showMessage(SEM_PLAY);
        retryButton.setVisibility(View.VISIBLE);
        setBusy(false);
    };

    /** De onde a pessoa chegou à tela de assinatura; vira `trigger` no evento. */
    private static final String EXTRA_ORIGEM = "br.com.gameloop.estoquesimples.PAYWALL_ORIGIN";

    public static void open(Context context) {
        open(context, "unknown");
    }

    /** Oferta promocional pedida por quem abriu a tela (ex.: cartão de Black Friday). */
    private static final String EXTRA_OFERTA = "br.com.gameloop.estoquesimples.PAYWALL_OFFER_TAG";

    public static void open(Context context, String origin) {
        context.startActivity(new Intent(context, SubscriptionActivity.class)
                .putExtra(EXTRA_ORIGEM, origin));
    }

    /** Abre a tela já preferindo a oferta com a tag dada, se a Play a devolver. */
    public static void openWithOffer(Context context, String origin, String offerTag) {
        context.startActivity(new Intent(context, SubscriptionActivity.class)
                .putExtra(EXTRA_ORIGEM, origin)
                .putExtra(EXTRA_OFERTA, offerTag));
    }

    /**
     * Oferta a preferir: a pedida no Intent ou, sem pedido, a de Black Friday.
     * Fora da vigência a Play não devolve a oferta e vale a de sempre.
     */
    private String preferredOfferTag() {
        String pedida = getIntent() != null ? getIntent().getStringExtra(EXTRA_OFERTA) : null;
        return pedida != null && !pedida.isEmpty() ? pedida : PromoRules.TAG_BF2026;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_subscription);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle(R.string.subscription_title);
        }

        session = SessionManager.get(this);
        entitlements = new EntitlementManager(this);
        pending = new PendingPurchase(this);
        premiumManager = PremiumManager.getInstance(this);

        bindViews();
        renderFromLocal();
        connectPlay();
        recognizeLegacyProQuietly();

        Analytics.track(this, "paywall.viewed", Analytics.props(
                "trigger", getIntent() != null ? getIntent().getStringExtra(EXTRA_ORIGEM) : null));
    }

    @Override
    protected void onResume() {
        super.onResume();
        session = SessionManager.get(this);
        renderFromLocal();
        if (session.isSignedIn() && session.workspaceId() != null) {
            refreshEntitlementInBackground();
            maybeResumePending();
        }
    }

    private void bindViews() {
        heroTitle = findViewById(R.id.heroTitle);
        heroSubtitle = findViewById(R.id.heroSubtitle);
        stateView = findViewById(R.id.subscriptionState);
        priceView = findViewById(R.id.subscriptionPrice);
        priceAmountView = findViewById(R.id.subscriptionPriceAmount);
        priceLabelView = findViewById(R.id.subscriptionPriceLabel);
        cycleGroup = findViewById(R.id.subscriptionCycle);
        cycleMonthly = findViewById(R.id.subscriptionCycleMonthly);
        cycleAnnual = findViewById(R.id.subscriptionCycleAnnual);
        cycleGroup.setOnCheckedChangeListener((group, id) -> showSelectedOffer());
        promoBadgeView = findViewById(R.id.subscriptionPromoBadge);
        promoDetailView = findViewById(R.id.subscriptionPromoDetail);
        noticeView = findViewById(R.id.subscriptionNotice);
        messageView = findViewById(R.id.messageView);
        progress = findViewById(R.id.progress);
        subscribeButton = findViewById(R.id.subscribeButton);
        restoreButton = findViewById(R.id.restoreButton);
        manageButton = findViewById(R.id.manageButton);
        goAccountButton = findViewById(R.id.goAccountButton);
        retryButton = findViewById(R.id.retryButton);
        webButton = findViewById(R.id.webButton);
        legacyProTitle = findViewById(R.id.legacyProTitle);
        legacyProMessage = findViewById(R.id.legacyProMessage);
        restoreLegacyProButton = findViewById(R.id.restoreLegacyProButton);
        LegalDocuments.bindFooterLinks(findViewById(R.id.legalFooter));

        subscribeButton.setOnClickListener(v -> initiateSubscribe());
        restoreButton.setOnClickListener(v -> restorePurchase());
        manageButton.setOnClickListener(v -> {
            if (entitlements.managedOnWeb()) {
                // Assinatura da web: abre a tela do plano lá, já conectado.
                WebHandoff.open(this, "/app/plano", this::setBusy);
            } else {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PLAY_MANAGE_URL)));
                } catch (ActivityNotFoundException e) {
                    showMessage("Não foi possível abrir a Play Store neste aparelho. Abra a Play "
                            + "Store, toque na sua foto e em “Pagamentos e assinaturas”.");
                }
            }
        });
        webButton.setOnClickListener(v -> WebHandoff.open(this, "/app", this::setBusy));
        goAccountButton.setOnClickListener(v -> openAccountAndReturn());
        retryButton.setOnClickListener(v -> retry());
        restoreLegacyProButton.setOnClickListener(v -> restoreLegacyPro());
    }

    private void connectPlay() {
        if (playBilling != null) {
            playBilling.endConnection();
        }
        playBilling = new PlayBilling(this);
        playBilling.setPurchaseUpdateListener(this::onPurchasesUpdated);
        main.removeCallbacks(playConnectTimeout);
        main.postDelayed(playConnectTimeout, PLAY_CONNECT_TIMEOUT_MS);
        playBilling.start(new PlayBilling.ConnectionListener() {
            @Override
            public void onReady() {
                main.post(() -> {
                    main.removeCallbacks(playConnectTimeout);
                    if (!Tela.viva(SubscriptionActivity.this)) {
                        return;
                    }
                    showMessage(null);
                    loadOffer();
                    maybeResumePending();
                    syncWithPlayQuietly();
                });
            }

            @Override
            public void onError(String message) {
                main.post(() -> {
                    main.removeCallbacks(playConnectTimeout);
                    if (!Tela.viva(SubscriptionActivity.this)) {
                        return;
                    }
                    offerLoadFailed = true;
                    Log.w(TAG, "Play Store indisponível: " + message);
                    showMessage(SEM_PLAY);
                    retryButton.setVisibility(View.VISIBLE);
                    setBusy(false);
                });
            }
        });
    }

    private void recognizeLegacyProQuietly() {
        if (premiumManager.isPro() || legacyQueryInFlight) {
            return;
        }
        legacyQueryInFlight = true;
        LegacyProBilling.runQuery(this, false, (result, message) -> {
            legacyQueryInFlight = false;
            if (!Tela.viva(this)) {
                return;
            }
            if (result == LegacyProBilling.Result.RECOGNIZED) {
                renderFromLocal();
            }
        });
    }

    private void retry() {
        showMessage(null);
        retryButton.setVisibility(View.GONE);
        offerLoadFailed = false;
        setBusy(false);
        connectPlay();
        if (session.isSignedIn() && session.workspaceId() != null) {
            refreshEntitlementInBackground();
        }
        recognizeLegacyProQuietly();
    }

    private void renderFromLocal() {
        boolean ativa = entitlements.isPaid();
        boolean isPro = premiumManager.isPro();

        if (ativa) {
            heroTitle.setText(R.string.subscription_hero_title_active);
            heroSubtitle.setText(R.string.subscription_hero_subtitle_active);
        } else if (isPro) {
            heroTitle.setText(R.string.subscription_hero_title_legacy_pro);
            heroSubtitle.setText(R.string.subscription_hero_subtitle_legacy_pro);
        } else if ("product_limit".equals(origem())) {
            // Chegou pelo teto: falar do problema que a pessoa acabou de ter.
            heroTitle.setText(R.string.subscription_hero_title_limit);
            heroSubtitle.setText(R.string.subscription_hero_subtitle_limit);
        } else if (origem() != null && origem().startsWith("analysis")) {
            heroTitle.setText(R.string.subscription_hero_title_analysis);
            heroSubtitle.setText(R.string.subscription_hero_subtitle_analysis);
        } else {
            heroTitle.setText(R.string.subscription_hero_title);
            heroSubtitle.setText(R.string.subscription_hero_subtitle);
        }

        // "Sem assinatura" não soma nada numa tela cujo objetivo é vender a
        // assinatura — para quem nunca assinou, o estado fica implícito.
        // Os outros estados (ativa, em carência, cancelada mas ainda ativa...)
        // são informação real que a pessoa precisa ver.
        String estado = entitlements.state();
        boolean semAssinatura = estado == null || estado.isEmpty() || "sem_assinatura".equals(estado);
        if (semAssinatura) {
            stateView.setVisibility(View.GONE);
        } else {
            stateView.setVisibility(View.VISIBLE);
            String origem = entitlements.origemLegivel();
            stateView.setText(origem == null
                    ? entitlements.stateLegivel()
                    : entitlements.stateLegivel() + "\n" + origem);
        }
        if (ativa) {
            priceView.setVisibility(View.GONE);
        } else if (currentOffer != null && currentOffer.formattedPrice != null
                && !currentOffer.formattedPrice.isEmpty()) {
            priceView.setVisibility(View.VISIBLE);
        }
        updatePendingNotice();
        updateActionVisibility();
        updateLegacyFooter();
        renderFreeSummary();
    }

    private void updatePendingNotice() {
        if (pending.isPermanentError() && pending.lastError() != null) {
            noticeView.setVisibility(View.VISIBLE);
            noticeView.setText(pending.lastError());
        } else if (pending.hasToken()) {
            noticeView.setVisibility(View.VISIBLE);
            noticeView.setText("Confirmando a compra junto ao servidor…");
        } else {
            noticeView.setVisibility(View.GONE);
        }
    }

    private void updateActionVisibility() {
        boolean signedInWithWorkspace =
                session.isSignedIn() && session.workspaceId() != null;
        boolean proprietario = "proprietario".equals(session.role());
        boolean ativa = entitlements.isPaid();

        retryButton.setVisibility(offerLoadFailed && !ativa ? View.VISIBLE : View.GONE);

        // Só para quem já assina: na tela de compra, um atalho para a web
        // (onde o preço é outro) seria levar ao pagamento fora da Play.
        webButton.setVisibility(signedInWithWorkspace && ativa ? View.VISIBLE : View.GONE);
        View goAccountHint = findViewById(R.id.goAccountHint);
        if (goAccountHint != null) {
            goAccountHint.setVisibility(signedInWithWorkspace ? View.GONE : View.VISIBLE);
        }

        if (!signedInWithWorkspace) {
            goAccountButton.setVisibility(View.VISIBLE);
            subscribeButton.setVisibility(View.GONE);
            restoreButton.setVisibility(View.GONE);
            manageButton.setVisibility(View.GONE);
            return;
        }

        goAccountButton.setVisibility(View.GONE);
        manageButton.setVisibility(View.VISIBLE);
        // Assinatura feita pela web não aparece na Google Play: o botão leva
        // para onde ela de fato é gerenciada.
        manageButton.setText(entitlements.managedOnWeb()
                ? R.string.subscription_manage_web
                : R.string.subscription_manage);

        if (!proprietario) {
            subscribeButton.setVisibility(View.GONE);
            restoreButton.setVisibility(View.GONE);
            noticeView.setVisibility(View.VISIBLE);
            if (!pending.hasToken() && !pending.isPermanentError()) {
                noticeView.setText("Peça ao proprietário da empresa para assinar.");
            }
            return;
        }

        subscribeButton.setVisibility(ativa ? View.GONE : View.VISIBLE);
        // Restaurar procura compras da Google Play: não faz sentido com a
        // assinatura paga pela web.
        restoreButton.setVisibility(entitlements.managedOnWeb() ? View.GONE : View.VISIBLE);
    }

    /**
     * Mantém a tela de acordo com a Google Play sem a pessoa tocar em nada:
     * se esta conta Google tem uma assinatura ativa que a empresa ainda não
     * reconhece (compra feita e app fechado antes de confirmar, reinstalação),
     * ela é vinculada aqui mesmo. A assinatura da web vem da API em
     * {@link #refreshEntitlementInBackground()}.
     */
    private void syncWithPlayQuietly() {
        if (playChecked || playBilling == null || !playBilling.isReady()
                || !session.isSignedIn() || session.workspaceId() == null
                || !"proprietario".equals(session.role())
                || entitlements.isPaid() || pending.hasToken() || linkingInFlight) {
            return;
        }
        playChecked = true;
        playBilling.queryPurchases((purchases, error) -> main.post(() -> {
            if (!Tela.viva(this) || error != null || entitlements.isPaid() || linkingInFlight) {
                return;
            }
            // A assinatura desta conta Google é de outra empresa: vincular
            // aqui só daria "token em uso". Guarda para a hora de assinar.
            if (PlayBilling.findSubscriptionOfOtherWorkspace(purchases, session.workspaceId()) != null) {
                playOwnedByOtherWorkspace = true;
                return;
            }
            Purchase found = PlayBilling.findPurchasedSubscription(purchases);
            if (found != null) {
                pending.save(found.getPurchaseToken());
                updatePendingNotice();
                linkToken(found.getPurchaseToken(), true);
            }
        }));
    }

    /** Os limites do plano gratuito (o que o Equipe tira), com o teto real da empresa. */
    private void renderFreeSummary() {
        TextView resumo = findViewById(R.id.freePlanSummary);
        if (resumo == null) {
            return;
        }
        // Com o plano pago, falar do que o gratuito oferece só confunde.
        resumo.setVisibility(entitlements.isPaid() ? View.GONE : View.VISIBLE);
        int limite = entitlements.productLimit();
        // Sem retrato do plano ainda, o texto genérico: o teto varia por empresa
        // (30 nas novas, 50 nas de antes de 02/12/2026) e a API é quem sabe.
        if (!session.isSignedIn()) {
            resumo.setText(R.string.subscription_free_summary_signed_out);
            return;
        }
        if (limite == EntitlementManager.SEM_LIMITE || !entitlements.hasSnapshot()) {
            resumo.setText(R.string.subscription_free_summary);
            return;
        }
        // Os limites que o plano Equipe tira, curtos. O de clientes também vem
        // do retrato; sem ele, o padrão do gratuito.
        int clientes = entitlements.customerLimit();
        if (clientes == EntitlementManager.SEM_LIMITE) {
            clientes = EntitlementManager.CLIENTES_GRATUITO;
        }
        String texto = getString(R.string.subscription_free_summary_limits,
                Texto.plural(limite, "produto", "produtos"),
                Texto.plural(clientes, "cliente", "clientes"));
        int usados = entitlements.productsUsed();
        if (usados > 0) {
            texto += " " + getString(R.string.subscription_free_summary_used,
                    String.valueOf(Math.min(usados, limite)), String.valueOf(limite));
        }
        resumo.setText(texto);
    }

    private void updateLegacyFooter() {
        if (premiumManager.isPro()) {
            legacyProTitle.setText(R.string.subscription_legacy_title);
            legacyProMessage.setText(R.string.subscription_legacy_active);
            restoreLegacyProButton.setText(R.string.subscription_legacy_restore);
        } else {
            legacyProTitle.setText(R.string.subscription_legacy_title);
            legacyProMessage.setText(R.string.subscription_legacy_body);
            restoreLegacyProButton.setText(R.string.subscription_legacy_restore);
        }
    }

    private void loadOffer() {
        if (playBilling == null) {
            return;
        }
        playBilling.queryOffer(preferredOfferTag(), (offer, error) -> main.post(() -> {
            if (!Tela.viva(this)) {
                return;
            }
            if (error != null) {
                offerLoadFailed = true;
                currentOffer = null;
                monthlyOffer = null;
                showMessage(error);
                retryButton.setVisibility(View.VISIBLE);
                return;
            }
            offerLoadFailed = false;
            showMessage(null);
            retryButton.setVisibility(View.GONE);
            monthlyOffer = offer;
            renderCycles();
            showSelectedOffer();
        }));
    }

    /** O mensal continua o escolhido de saída; o anual é uma opção à vista. */
    private void renderCycles() {
        PlayBilling.Offer anual = monthlyOffer != null ? monthlyOffer.annual : null;
        boolean temAnual = anual != null && anual.formattedPrice != null && !anual.formattedPrice.isEmpty();
        cycleGroup.setVisibility(temAnual ? View.VISIBLE : View.GONE);
        if (!temAnual) {
            return;
        }
        int economia = PlanoAnual.economia(monthlyOffer.recurringMicros, anual.recurringMicros);
        cycleAnnual.setText(economia > 0
                ? getString(R.string.subscription_cycle_annual_saving, economia)
                : getString(R.string.subscription_cycle_annual));
    }

    private boolean annualSelected() {
        return monthlyOffer != null && monthlyOffer.annual != null && cycleAnnual.isChecked();
    }

    private void showSelectedOffer() {
        boolean anual = annualSelected();
        PlayBilling.Offer offer = anual ? monthlyOffer.annual : monthlyOffer;
        currentOffer = offer;
        priceLabelView.setText(anual ? R.string.subscription_price_label_annual : R.string.subscription_price_label);
        if (offer != null && offer.formattedPrice != null && !offer.formattedPrice.isEmpty()) {
            priceView.setVisibility(entitlements.isPaid() ? View.GONE : View.VISIBLE);
            priceAmountView.setText(buildPriceDisplay(offer.formattedPrice, getString(anual
                    ? R.string.subscription_price_suffix_annual : R.string.subscription_price_suffix)));
            // Na oferta de entrada o preço muda depois dos primeiros meses:
            // o botão não repete um valor que não é o de sempre (o preço e o
            // "Depois, R$ X/mês" estão logo acima).
            boolean promo = offer.promoTag != null && offer.promoSummary != null;
            subscribeButton.setText(promo
                    ? getString(R.string.subscription_cta_promo)
                    : getString(anual ? R.string.subscription_cta_with_price_annual
                                    : R.string.subscription_cta_with_price,
                            PromoRules.normalizePrice(offer.formattedPrice)));
        }
        renderPromo(offer);
        if (anual) {
            String porMes = PlanoAnual.porMes(offer.recurringMicros, offer.currency);
            promoDetailView.setVisibility(View.VISIBLE);
            promoDetailView.setText(porMes == null
                    ? getString(R.string.subscription_annual_detail)
                    : getString(R.string.subscription_annual_detail_month, porMes));
        }
    }

    /** Selo e "nos N primeiros meses. Depois, R$ X/mês." quando a oferta é promocional. */
    private void renderPromo(@Nullable PlayBilling.Offer offer) {
        String tag = offer != null ? offer.promoTag : null;
        PromoRules.Summary resumo = offer != null ? offer.promoSummary : null;
        boolean promo = tag != null && resumo != null;
        promoBadgeView.setVisibility(promo ? View.VISIBLE : View.GONE);
        promoDetailView.setVisibility(promo ? View.VISIBLE : View.GONE);
        if (promo) {
            promoDetailView.setText(resumo.detailText());
        }
    }

    /**
     * Destaca o valor: símbolo e "/ mês" pequenos, número grande — do jeito
     * que uma vitrine de preço se lê primeiro, em vez de tudo do mesmo
     * tamanho. O preço em si (`offer.formattedPrice`) vem pronto e localizado
     * da Play Store, então não recriamos o formato — só separamos o prefixo
     * não numérico (símbolo da moeda) do valor via regex; se o formato fugir
     * do esperado, cai de volta no texto plano, sem quebrar a tela.
     */
    private CharSequence buildPriceDisplay(String formattedPrice, String periodSuffix) {
        // A Play Store devolve o preço no idioma do aparelho; num aparelho em
        // inglês vem "R$19.99". Para real, o formato é sempre "R$ 19,99".
        String trimmed = PromoRules.normalizePrice(formattedPrice);
        Matcher matcher = PRICE_PATTERN.matcher(trimmed);
        String prefix = "";
        String amount = trimmed;
        if (matcher.matches()) {
            prefix = matcher.group(1);
            amount = matcher.group(2) + matcher.group(3);
        }
        String suffix = " " + periodSuffix;

        SpannableStringBuilder text = new SpannableStringBuilder();
        int prefixStart = text.length();
        text.append(prefix);
        int prefixEnd = text.length();

        int amountStart = text.length();
        text.append(amount);
        int amountEnd = text.length();

        int suffixStart = text.length();
        text.append(suffix);
        int suffixEnd = text.length();

        int prefixColor = ContextCompat.getColor(this, R.color.color_text_muted);
        int amountColor = BrandStore.color(this, R.color.color_accent);

        applySpan(text, prefixStart, prefixEnd, 18, prefixColor, false);
        applySpan(text, amountStart, amountEnd, 42, amountColor, true);
        applySpan(text, suffixStart, suffixEnd, 15, prefixColor, false);

        return text;
    }

    private void applySpan(SpannableStringBuilder text, int start, int end, int sizeSp, int color, boolean bold) {
        if (start >= end) {
            return;
        }
        int sizePx = Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_SP, sizeSp, getResources().getDisplayMetrics()));
        text.setSpan(new AbsoluteSizeSpan(sizePx), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        text.setSpan(new ForegroundColorSpan(color), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (bold) {
            text.setSpan(new StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
    }

    private void refreshEntitlementInBackground() {
        setBusy(true);
        executor.execute(() -> {
            try {
                entitlements.refresh();
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    renderFromLocal();
                    showMessage(null);
                    syncWithPlayQuietly();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    renderFromLocal();
                    if (!ConnectivityPrompt.report(this, e, this::refreshEntitlementInBackground)) {
                        showMessage(e.actionMessage());
                        retryButton.setVisibility(View.VISIBLE);
                    }
                });
            } catch (Exception e) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível falar com o servidor. Tente de novo.");
                    retryButton.setVisibility(View.VISIBLE);
                });
            }
        });
    }

    private void maybeResumePending() {
        if (pending.hasToken() && !pending.isPermanentError()
                && session.isSignedIn() && session.workspaceId() != null) {
            linkToken(pending.token(), true);
        }
    }

    private String origem() {
        return getIntent() != null ? getIntent().getStringExtra(EXTRA_ORIGEM) : null;
    }

    /** Conta (entrar ou criar) a partir daqui volta para esta tela ao terminar. */
    private void openAccountAndReturn() {
        Analytics.track(this, "paywall.account_opened", Analytics.props("trigger", origem()));
        startActivity(AccountActivity.criarConta(this, "paywall")
                .putExtra(AccountActivity.EXTRA_RETURN_TO_PAYWALL, true));
    }

    private void initiateSubscribe() {
        if (!session.isSignedIn() || session.workspaceId() == null) {
            openAccountAndReturn();
            return;
        }
        if (!"proprietario".equals(session.role())) {
            Toast.makeText(this, "Só o proprietário pode assinar.", Toast.LENGTH_LONG).show();
            return;
        }
        if (entitlements.isPaid()) {
            Toast.makeText(this, "Sua assinatura já está ativa.", Toast.LENGTH_SHORT).show();
            return;
        }
        if (currentOffer == null || playBilling == null || !playBilling.isReady()) {
            Toast.makeText(this, "Aguarde, carregando o preço da assinatura…",
                    Toast.LENGTH_SHORT).show();
            offerLoadFailed = true;
            retryButton.setVisibility(View.VISIBLE);
            loadOffer();
            return;
        }

        if (playOwnedByOtherWorkspace) {
            showSubscribeOnWeb("already_owned");
            return;
        }
        // Confere antes de abrir a compra: se esta conta Google já assina
        // para outra empresa, a Play responderia só "erro 5".
        setBusy(true);
        playBilling.queryPurchases((purchases, error) -> main.post(() -> {
            if (!Tela.viva(this)) {
                return;
            }
            setBusy(false);
            if (error == null
                    && PlayBilling.findSubscriptionOfOtherWorkspace(purchases, session.workspaceId()) != null) {
                playOwnedByOtherWorkspace = true;
                showSubscribeOnWeb("already_owned");
                return;
            }
            launchPlaySubscribe();
        }));
    }

    private void launchPlaySubscribe() {
        if (currentOffer == null || playBilling == null || !playBilling.isReady()) {
            // A Play caiu entre o toque e a conferência: em silêncio, o botão
            // de assinar parecia quebrado.
            offerLoadFailed = true;
            showMessage(SEM_PLAY);
            retryButton.setVisibility(View.VISIBLE);
            return;
        }
        String obfuscated = PlayBilling.obfuscatedAccountId(session.workspaceId());
        BillingResult result = playBilling.launchSubscribe(this, currentOffer, obfuscated);
        if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
            Analytics.track(this, "purchase.failed",
                    Analytics.props("reason", "launch", "code", result.getResponseCode()));
            // O texto da Play vem em inglês e técnico: fica no registro.
            Log.w(TAG, "compra não abriu: " + result.getResponseCode() + " " + result.getDebugMessage());
            showMessage("Não foi possível abrir a compra. Nada foi cobrado. Tente de novo.");
            retryButton.setVisibility(View.VISIBLE);
        } else {
            // A oferta da compra vai junto nos eventos (`offer` = bf2026).
            purchaseOfferTag = currentOffer.promoTag;
            purchaseCycle = annualSelected() ? "YEARLY" : "MONTHLY";
            Analytics.track(this, "purchase.started", offerProps());
        }
    }

    /** `cycle` da compra e `offer`, quando ela foi aberta com uma oferta promocional. */
    @NonNull
    private java.util.Map<String, Object> offerProps(Object... extras) {
        java.util.Map<String, Object> props = Analytics.props(extras);
        if (purchaseOfferTag != null) {
            props.put("offer", purchaseOfferTag);
        }
        if (purchaseCycle != null) {
            props.put("cycle", purchaseCycle);
        }
        return props;
    }

    private void onPurchasesUpdated(@NonNull BillingResult billingResult,
                                    @Nullable List<Purchase> purchases) {
        if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED) {
            Analytics.track(this, "purchase.failed", Analytics.props("reason", "user_canceled"));
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                setBusy(false);
                Toast.makeText(this, "Compra cancelada.", Toast.LENGTH_SHORT).show();
            });
            return;
        }
        int code = billingResult.getResponseCode();
        if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED
                || code == BillingClient.BillingResponseCode.DEVELOPER_ERROR) {
            // É o que a Play responde quando esta conta Google já assina o
            // produto (para outra empresa). A conferência antes da compra
            // pega quase sempre; isto cobre a corrida.
            Analytics.track(this, "purchase.failed",
                    Analytics.props("reason", "already_owned", "code", code));
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                setBusy(false);
                playOwnedByOtherWorkspace = true;
                showSubscribeOnWeb(null);
            });
            return;
        }
        if (code != BillingClient.BillingResponseCode.OK
                || purchases == null) {
            Analytics.track(this, "purchase.failed",
                    Analytics.props("reason", "billing_error", "code", billingResult.getResponseCode()));
            main.post(() -> {
                if (!Tela.viva(this)) {
                    return;
                }
                setBusy(false);
                Log.w(TAG, "compra com erro: " + code + " " + billingResult.getDebugMessage());
                showMessage("A compra não foi concluída. Confira a forma de pagamento na Play Store "
                        + "e tente de novo.");
                retryButton.setVisibility(View.VISIBLE);
            });
            return;
        }

        for (Purchase purchase : purchases) {
            if (!purchase.getProducts().contains(Constants.SUBSCRIPTION_PRODUCT_ID)) {
                continue;
            }
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                main.post(() -> {
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    noticeView.setVisibility(View.VISIBLE);
                    noticeView.setText("Pagamento em processamento. Assim que o Google confirmar, "
                            + "a sincronização liga sozinha.");
                    Toast.makeText(this,
                            "Pagamento em processamento. A sincronização liga quando o Google confirmar.",
                            Toast.LENGTH_LONG).show();
                });
                return;
            }
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                pending.save(purchase.getPurchaseToken());
                main.post(() -> {
                    // Sem tela, o comprovante guardado é retomado na próxima abertura.
                    if (Tela.viva(this)) {
                        updatePendingNotice();
                        linkToken(purchase.getPurchaseToken(), true);
                    }
                });
                return;
            }
        }
    }

    private void restorePurchase() {
        if (!session.isSignedIn() || session.workspaceId() == null) {
            startActivity(new Intent(this, AccountActivity.class));
            return;
        }
        if (playBilling == null || !playBilling.isReady()) {
            Toast.makeText(this, "Aguarde a conexão com a Play Store.", Toast.LENGTH_SHORT).show();
            retryButton.setVisibility(View.VISIBLE);
            return;
        }
        setBusy(true);
        playBilling.queryPurchases((purchases, error) -> main.post(() -> {
            if (!Tela.viva(this)) {
                return;
            }
            if (error != null) {
                setBusy(false);
                showMessage(error);
                retryButton.setVisibility(View.VISIBLE);
                return;
            }
            Purchase found = PlayBilling.findPurchasedSubscription(purchases);
            if (found == null) {
                setBusy(false);
                Toast.makeText(this, "Nenhuma assinatura encontrada nesta conta Google.",
                        Toast.LENGTH_LONG).show();
                return;
            }
            if (found == PlayBilling.findSubscriptionOfOtherWorkspace(purchases, session.workspaceId())) {
                setBusy(false);
                playOwnedByOtherWorkspace = true;
                showSubscribeOnWeb(null);
                return;
            }
            pending.save(found.getPurchaseToken());
            updatePendingNotice();
            linkToken(found.getPurchaseToken(), true);
        }));
    }

    private void restoreLegacyPro() {
        if (legacyQueryInFlight) {
            Toast.makeText(this, getString(R.string.pro_restoring), Toast.LENGTH_SHORT).show();
            return;
        }
        legacyQueryInFlight = true;
        setBusy(true);
        showMessage(getString(R.string.pro_restoring));
        LegacyProBilling.runQuery(this, true, (result, message) -> {
            if (!Tela.viva(this)) {
                return;
            }
            legacyQueryInFlight = false;
            setBusy(false);
            showMessage(null);
            switch (result) {
                case RECOGNIZED:
                    renderFromLocal();
                    Toast.makeText(this, getString(R.string.subscription_legacy_recognized),
                            Toast.LENGTH_LONG).show();
                    break;
                case PENDING:
                    Toast.makeText(this,
                            message != null ? message : getString(R.string.pro_purchase_pending),
                            Toast.LENGTH_LONG).show();
                    break;
                case NOT_FOUND:
                    Toast.makeText(this,
                            message != null ? message : getString(R.string.pro_no_purchase_found),
                            Toast.LENGTH_LONG).show();
                    break;
                case STORE_NOT_READY:
                    Toast.makeText(this, getString(R.string.pro_store_not_connected),
                            Toast.LENGTH_SHORT).show();
                    retryButton.setVisibility(View.VISIBLE);
                    break;
                case ERROR:
                default:
                    Toast.makeText(this,
                            message != null ? message : getString(R.string.pro_restore_error),
                            Toast.LENGTH_LONG).show();
                    retryButton.setVisibility(View.VISIBLE);
                    break;
            }
        });
    }

    private void linkToken(String purchaseToken, boolean enqueueOnTransient) {
        if (linkingInFlight) {
            return;
        }
        linkingInFlight = true;
        setBusy(true);
        executor.execute(() -> {
            try {
                JSONObject entitlement = new SubscriptionClient(this).link(purchaseToken);
                entitlements.apply(entitlement);
                pending.clear();
                // A faixa "Sincronização pausada: limite do plano" só saía na
                // próxima sincronização bem-sucedida. Se ela falhasse por outro
                // motivo, quem acabou de pagar continuava vendo o aviso de
                // limite e achava que a compra não tinha valido.
                SyncBlock.clearPlanBlock(this);
                Analytics.track(this, "purchase.completed", offerProps("source", "app"));
                PromoAvailability.invalidate(this);
                SyncBootstrap.start(this);

                main.post(() -> {
                    linkingInFlight = false;
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage(null);
                    renderFromLocal();
                    Toast.makeText(this, "Assinatura confirmada. A sincronização vai ligar.",
                            Toast.LENGTH_LONG).show();
                });
            } catch (ApiException e) {
                main.post(() -> {
                    linkingInFlight = false;
                    if (!Tela.viva(this)) {
                        return;
                    }
                    handleLinkFailure(e, purchaseToken, enqueueOnTransient);
                });
            } catch (Exception e) {
                main.post(() -> {
                    linkingInFlight = false;
                    if (!Tela.viva(this)) {
                        return;
                    }
                    setBusy(false);
                    showMessage("Não foi possível confirmar a assinatura. Tente de novo.");
                    retryButton.setVisibility(View.VISIBLE);
                });
            }
        });
    }

    private void handleLinkFailure(ApiException e, String purchaseToken, boolean enqueueOnTransient) {
        setBusy(false);
        String message = e.actionMessage();
        if (isPermanentLinkError(e)) {
            pending.recordPermanentError(message);
            showMessage(message);
            updatePendingNotice();
            retryButton.setVisibility(View.VISIBLE);
            return;
        }
        pending.recordTransientError(message);
        updatePendingNotice();
        if (ConnectivityPrompt.isOffline(e)) {
            ConnectivityPrompt.show(this, () -> linkToken(purchaseToken, enqueueOnTransient));
            return;
        }
        showMessage(message);
        retryButton.setVisibility(View.VISIBLE);
        if (enqueueOnTransient) {
            LinkPurchaseWorker.enqueue(this);
        }
    }

    private static boolean isPermanentLinkError(ApiException e) {
        String code = e.getCode();
        if (ApiException.TOKEN_EM_USO.equals(code)
                || ApiException.TOKEN_INVALIDO.equals(code)) {
            return true;
        }
        return e.getStatusCode() == 403 && !e.isTransient();
    }

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        subscribeButton.setEnabled(!busy);
        restoreButton.setEnabled(!busy);
        goAccountButton.setEnabled(true);
        restoreLegacyProButton.setEnabled(!legacyQueryInFlight);
        retryButton.setEnabled(true);
        manageButton.setEnabled(!busy);
        if (webButton != null) webButton.setEnabled(!busy);
    }

    /**
     * Explica que a Play aceita uma assinatura por conta Google e leva à web,
     * já nesta empresa (o {@link WebHandoff} leva a empresa junto). É o mesmo
     * plano Equipe e vale no app.
     *
     * @param trackReason motivo do {@code purchase.failed}, ou null se já foi registrado
     */
    private void showSubscribeOnWeb(@Nullable String trackReason) {
        if (trackReason != null) {
            Analytics.track(this, "purchase.failed", Analytics.props("reason", trackReason));
        }
        String empresa = session.workspaceName();
        new androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("Assine esta empresa pela web")
                .setMessage("Esta conta do Google já tem uma assinatura do Estoque Simples, "
                        + "usada por outra empresa. A Google Play aceita só uma assinatura por conta."
                        + "\n\nPara assinar " + (empresa != null && !empresa.isEmpty() ? empresa : "esta empresa")
                        + ", use a versão web: é o mesmo plano Equipe e vale no aplicativo.")
                .setPositiveButton("Assinar pela web", (d, w) -> {
                    Analytics.track(this, "paywall.web_opened", Analytics.props("reason", "already_owned"));
                    WebHandoff.open(this, "/app/plano", this::setBusy);
                })
                .setNegativeButton("Agora não", null)
                .show();
    }

    private void showMessage(String mensagem) {
        if (mensagem == null || mensagem.isEmpty()) {
            messageView.setVisibility(View.GONE);
            return;
        }
        messageView.setText(mensagem);
        messageView.setVisibility(View.VISIBLE);
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacks(playConnectTimeout);
        if (playBilling != null) {
            playBilling.endConnection();
        }
        executor.shutdown();
        super.onDestroy();
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            finish();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
