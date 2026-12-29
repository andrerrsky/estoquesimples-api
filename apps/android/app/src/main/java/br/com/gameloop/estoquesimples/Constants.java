package br.com.gameloop.estoquesimples;

public class Constants {
    /** Compra única antiga. Não é mais oferecida; só valida direitos já adquiridos. */
    public static String PRODUCT_ID_PRO = "pro";

    /** Assinatura mensal: premium e sincronização em nuvem. */
    public static final String SUBSCRIPTION_PRODUCT_ID = "assinatura";
    /** Base plan auto-renovável do produto acima, sem teste grátis. */
    public static final String SUBSCRIPTION_BASE_PLAN_ID = "plano-basico";
    /**
     * O mesmo plano pago por ano. O app só mostra a escolha quando a Play
     * devolve este plano básico; a API o reconhece pelo sufixo (play-price.ts).
     */
    public static final String SUBSCRIPTION_BASE_PLAN_ANNUAL_ID = "plano-basico-anual";
}
