package br.com.gameloop.estoquesimples;

import android.graphics.Typeface;
import android.view.View;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.util.Pair;

import com.google.android.material.datepicker.CalendarConstraints;
import com.google.android.material.datepicker.DateValidatorPointBackward;
import com.google.android.material.datepicker.MaterialDatePicker;

import java.util.Calendar;
import java.util.TimeZone;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Periodo;

/**
 * Faixa de chips de período (7, 30 e 90 dias, este ano, ano passado, tudo e
 * "Datas…"), rolável na horizontal e encostada nas bordas da tela. "Datas…"
 * abre o calendário de intervalo; escolhido, o chip passa a mostrar as datas.
 *
 * <p>Usada na ficha do cliente e no relatório de clientes.
 */
public final class PeriodChips {

    public interface Listener {
        void onPeriodo(Periodo periodo);
    }

    private PeriodChips() {
    }

    /**
     * @param tela nome da tela para o evento de uso ({@code customer_detail}, {@code customer_report})
     */
    public static View build(AppCompatActivity activity, Periodo atual, String tela, Listener listener) {
        HorizontalScrollView scroll = new HorizontalScrollView(activity);
        scroll.setHorizontalScrollBarEnabled(false);
        int borda = activity.getResources().getDimensionPixelSize(R.dimen.screen_padding_horizontal);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        // Sangra até a borda da tela: o chip que não cabe aparece cortado no
        // canto, o que avisa que dá para rolar.
        sp.leftMargin = -borda;
        sp.rightMargin = -borda;
        scroll.setLayoutParams(sp);

        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        // O recuo fica na faixa (não na rolagem), para o último chip parar
        // alinhado à margem da tela ao rolar até o fim; o último chip já
        // traz 8 dp de margem à direita.
        row.setPadding(borda, 0, Math.max(0, borda - CustomerUi.dp(activity, 8)), 0);
        scroll.addView(row);

        religarCalendario(activity, tela, listener);

        long agora = System.currentTimeMillis();
        TimeZone fuso = TimeZone.getDefault();
        TextView selecionado = null;
        for (String chave : Periodo.ATALHOS) {
            Periodo p = Periodo.atalho(chave, agora, fuso);
            TextView chip = chip(activity, p.rotulo(agora, fuso), chave.equals(atual.chave));
            chip.setOnClickListener(v -> {
                Analytics.track(activity, "customer.period",
                        Analytics.props("screen", tela, "period", chave));
                listener.onPeriodo(Periodo.atalho(chave, System.currentTimeMillis(), TimeZone.getDefault()));
            });
            row.addView(chip);
            if (chave.equals(atual.chave)) selecionado = chip;
        }
        boolean datas = Periodo.DATAS.equals(atual.chave);
        TextView livre = chip(activity, datas ? atual.rotulo(agora, fuso) : "Datas…", datas);
        livre.setOnClickListener(v -> escolherDatas(activity, atual, tela, listener));
        row.addView(livre);
        if (datas) selecionado = livre;

        final TextView alvo = selecionado;
        if (alvo != null) {
            // Mantém à vista o chip escolhido (ex.: "Ano passado" ou as datas).
            scroll.post(() -> {
                int x = alvo.getLeft() - borda;
                if (alvo.getRight() + borda > scroll.getWidth()) {
                    scroll.scrollTo(Math.max(0, x), 0);
                }
            });
        }
        return scroll;
    }

    private static TextView chip(AppCompatActivity activity, String rotulo, boolean ativo) {
        TextView chip = new TextView(activity);
        chip.setText(rotulo);
        chip.setBackgroundResource(R.drawable.bg_chip_toggle_touch);
        int h = CustomerUi.dp(activity, 14);
        chip.setPadding(h, 0, h, 0);
        chip.setMinHeight(CustomerUi.dp(activity, 48));
        chip.setGravity(android.view.Gravity.CENTER);
        chip.setTypeface(null, Typeface.BOLD);
        chip.setSelected(ativo);
        chip.setTextColor(BrandStore.color(activity, ativo ? R.color.color_text_on_brand : R.color.color_text));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.rightMargin = CustomerUi.dp(activity, 8);
        chip.setLayoutParams(lp);
        return chip;
    }

    private static void escolherDatas(AppCompatActivity activity, Periodo atual, String tela, Listener listener) {
        MaterialDatePicker.Builder<Pair<Long, Long>> builder = MaterialDatePicker.Builder.dateRangePicker()
                // O tema do app (…Bridge) não traz o atributo do calendário em
                // tela cheia; sem isto o seletor derruba o app ao abrir.
                .setTheme(com.google.android.material.R.style.ThemeOverlay_MaterialComponents_MaterialCalendar_Fullscreen)
                .setTitleText("Escolha o período")
                // Só até hoje: o calendário termina no mês atual e abre nele.
                .setCalendarConstraints(new CalendarConstraints.Builder()
                        .setEnd(MaterialDatePicker.todayInUtcMilliseconds())
                        .setOpenAt(MaterialDatePicker.todayInUtcMilliseconds())
                        .setValidator(DateValidatorPointBackward.now())
                        .build());
        if (Periodo.DATAS.equals(atual.chave)) {
            builder.setSelection(new Pair<>(utc(atual.desde), utc(atual.ate)));
        }
        MaterialDatePicker<Pair<Long, Long>> picker = builder.build();
        aoEscolher(picker, activity, tela, listener);
        picker.show(activity.getSupportFragmentManager(), CALENDARIO);
    }

    private static final String CALENDARIO = "periodo";

    /**
     * Girar recria o calendário aberto, mas sem quem o escutava: o OK fechava
     * sem mudar nada. A nova tela assume a escolha.
     */
    @SuppressWarnings("unchecked")
    private static void religarCalendario(AppCompatActivity activity, String tela, Listener listener) {
        androidx.fragment.app.Fragment aberto =
                activity.getSupportFragmentManager().findFragmentByTag(CALENDARIO);
        if (aberto instanceof MaterialDatePicker) {
            MaterialDatePicker<Pair<Long, Long>> picker = (MaterialDatePicker<Pair<Long, Long>>) aberto;
            picker.clearOnPositiveButtonClickListeners();
            aoEscolher(picker, activity, tela, listener);
        }
    }

    private static void aoEscolher(MaterialDatePicker<Pair<Long, Long>> picker, AppCompatActivity activity,
                                   String tela, Listener listener) {
        picker.addOnPositiveButtonClickListener(sel -> {
            if (sel == null || sel.first == null || sel.second == null) return;
            Calendar a = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
            a.setTimeInMillis(sel.first);
            Calendar b = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
            b.setTimeInMillis(sel.second);
            Analytics.track(activity, "customer.period", Analytics.props("screen", tela, "period", Periodo.DATAS));
            listener.onPeriodo(Periodo.datas(
                    a.get(Calendar.YEAR), a.get(Calendar.MONTH) + 1, a.get(Calendar.DAY_OF_MONTH),
                    b.get(Calendar.YEAR), b.get(Calendar.MONTH) + 1, b.get(Calendar.DAY_OF_MONTH),
                    TimeZone.getDefault()));
        });
    }

    /** O calendário trabalha com meia-noite UTC do dia; converte o dia local. */
    private static long utc(long localMillis) {
        Calendar local = Calendar.getInstance();
        local.setTimeInMillis(localMillis);
        Calendar u = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        u.clear();
        u.set(local.get(Calendar.YEAR), local.get(Calendar.MONTH), local.get(Calendar.DAY_OF_MONTH));
        return u.getTimeInMillis();
    }
}
