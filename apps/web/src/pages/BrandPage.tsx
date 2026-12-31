import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { api, ApiError, errorMessage, uploadBinary } from '../api/client';
import type { BrandConfig, BrandTheme, BrandingView } from '../api/types';
import { Icon } from '../components/Icon';
import { copyText } from '../lib/clipboard';
import { focusFirstError } from '../lib/form-errors';
import { Badge, Card, ConfirmDialog, Field, Notice, PageHeader, QueryState, UnsavedGuard, useToast } from '../components/ui';
import { track } from '../lib/analytics';
import { previewBrand } from '../lib/brand';
import { IMAGE_ACCEPT, ImageError, prepareImage } from '../lib/image';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-company.css';

interface BrandResponse {
  eligible: boolean;
  config: BrandConfig;
  effective: BrandingView;
  suggestedSlug: string;
}

interface Problem {
  field: 'primary' | 'accent' | 'text';
  message: string;
  suggestion?: string;
}

interface PreviewResponse {
  valid: boolean;
  problems: Problem[];
  theme: BrandTheme | null;
}

type ColorKey = 'primaryColor' | 'accentColor' | 'textColor';
type Draft = { slug: string; primaryColor: string | null; accentColor: string | null; textColor: string | null; font: 'default' | 'serif'; loginTitle: string; loginSubtitle: string };

/** Mesmo padrão da página de entrada (AuthPages.tsx) quando os campos ficam vazios. */
const DEFAULT_LOGIN_SUBTITLE = 'Painel de controle de estoque';

const COLORS: Array<{ key: ColorKey; field: Problem['field']; label: string; hint: string; fallback: string }> = [
  { key: 'primaryColor', field: 'primary', label: 'Cor principal', hint: 'Barras, botões e destaques. Pode ser clara ou escura: o texto por cima fica branco ou escuro, o que tiver mais contraste.', fallback: '#1c679d' },
  { key: 'accentColor', field: 'accent', label: 'Cor de destaque', hint: 'Links e números em evidência. Sem escolher, usa a cor principal.', fallback: '#1c679d' },
  { key: 'textColor', field: 'text', label: 'Cor do texto', hint: 'Textos de leitura. Precisa de alto contraste com o fundo.', fallback: '#1a2330' },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const slugify = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 32);

const toDraft = (data: BrandResponse): Draft => ({
  slug: data.config.slug ?? data.suggestedSlug,
  primaryColor: data.config.primaryColor,
  accentColor: data.config.accentColor,
  textColor: data.config.textColor,
  font: data.config.font,
  loginTitle: data.config.loginTitle ?? '',
  loginSubtitle: data.config.loginSubtitle ?? '',
});

/**
 * Identidade visual da empresa. A tela só EDITA os poucos tokens permitidos;
 * quem valida contraste e deriva a paleta é a API (rota de pré-visualização),
 * e quem decide se a marca vale é o plano em vigor.
 */
export function BrandPage() {
  const { workspaceId, workspace, can, refresh } = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const toast = useToast();
  const base = `/v1/workspaces/${workspaceId}/branding`;
  const query = useQuery({ queryKey: ['brand-config', workspaceId], queryFn: () => api.get<BrandResponse>(base) });
  const data = query.data;

  const [draft, setDraft] = useState<Draft | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmReset, setConfirmReset] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [confirmLogo, setConfirmLogo] = useState(false);
  const [logoBusy, setLogoBusy] = useState<number | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (data && !draft) setDraft(toDraft(data));
  }, [data, draft]);

  const eligible = data?.eligible ?? false;
  const editable = eligible && can('marca.gerenciar');
  const logoUrl = data?.config.logo?.url ?? null;

  // Pré-visualização: a paleta vem da API; a interface inteira já aparece com ela.
  useEffect(() => {
    if (!draft || !editable) return;
    let undo: (() => void) | null = null;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .post<PreviewResponse>(`${base}/preview`, { primaryColor: draft.primaryColor, accentColor: draft.accentColor, textColor: draft.textColor, font: draft.font })
        .then((result) => {
          if (cancelled) return;
          setPreviewFailed(false);
          setProblems(result.problems);
          if (result.theme && (draft.primaryColor || draft.accentColor || draft.textColor || draft.font !== 'default' || logoUrl)) undo = previewBrand(result.theme, logoUrl, draft.slug || 'previa');
        })
        .catch(() => {
          if (!cancelled) setPreviewFailed(true);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      undo?.();
    };
  }, [draft, editable, base, logoUrl]);

  const save = useMutation({
    mutationFn: (value: Draft) => api.put<BrandConfig>(base, { ...value, loginTitle: value.loginTitle.trim() || null, loginSubtitle: value.loginSubtitle.trim() || null }),
    onSuccess: async () => {
      setFieldErrors({});
      toast.push('Identidade visual salva.', { tone: 'success' });
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['brand-config'] }), refresh()]);
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        const mapped: Record<string, string> = {};
        for (const item of error.details) if (item.field) mapped[item.field] = item.message;
        setFieldErrors(mapped);
        if (Object.keys(mapped).length > 0) focusFirstError();
      }
      toast.push(errorMessage(error), { tone: 'error' });
    },
  });

  const reset = useMutation({
    mutationFn: () => api.delete<BrandConfig>(base),
    onSuccess: async () => {
      // Primeiro os dados novos, depois o rascunho: limpando o rascunho antes, ele
      // era recriado na hora com a configuração antiga ainda em cache e a prévia
      // voltava a pintar as cores anteriores até recarregar a página.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['brand-config'] }), refresh()]);
      setDraft(null);
      setProblems([]);
      toast.push('Voltamos ao visual padrão do Estoque Simples.', { tone: 'success' });
    },
    onError: (error) => toast.push(errorMessage(error), { tone: 'error' }),
  });

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    setLogoBusy(0);
    try {
      const prepared = await prepareImage(file, { maxEdge: 640, targetBytes: 200 * 1024, keepAlpha: true });
      try {
        await uploadBinary(`${base}/logo`, prepared.blob, setLogoBusy);
      } finally {
        URL.revokeObjectURL(prepared.previewUrl);
      }
      track('brand.logo_picked');
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['brand-config'] }), refresh()]);
      toast.push('Logotipo atualizado.', { tone: 'success' });
    } catch (error) {
      setLogoError(error instanceof ImageError ? error.message : errorMessage(error));
    } finally {
      setLogoBusy(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const removeLogo = useMutation({
    mutationFn: () => api.delete<BrandConfig>(`${base}/logo`),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['brand-config'] }), refresh()]);
      toast.push('Logotipo removido.', { tone: 'success' });
    },
    onError: (error) => toast.push(errorMessage(error), { tone: 'error' }),
  });

  const loginUrl = data?.config.slug ? `${window.location.origin}/${data.config.slug}/entrar` : null;
  const problemOf = (field: Problem['field']) => problems.find((problem) => problem.field === field);
  const dirty = !!data && !!draft && JSON.stringify(draft) !== JSON.stringify(toDraft(data));

  return (
    <div className="page stack">
      <PageHeader
        title="Identidade visual"
        subtitle="Cores, fonte e logotipo da sua empresa sobre o mesmo Estoque Simples. Vale no app Android e na web."
        actions={data?.effective.active ? <Badge tone="success">Aplicada</Badge> : <Badge>Visual padrão</Badge>}
      />
      <UnsavedGuard when={dirty && editable} />
      {(query.isLoading || (query.error && !query.data)) && <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />}
      {data && draft && (
          <>
            {!eligible && (
              <Notice tone="info" title="Recurso do plano Equipe">
                A identidade visual personalizada está disponível enquanto a assinatura do plano Equipe estiver ativa. {data.config.slug ? 'O que você configurou fica guardado e volta a valer quando a empresa assinar de novo.' : ''}{' '}
                <Link to="/app/plano?origem=marca">Ver plano</Link>
              </Notice>
            )}
            {data.config.blocked && (
              <Notice tone="warning" title="Identidade visual bloqueada pelo suporte">
                {data.config.blockedReason ?? 'Fale com o suporte para entender o motivo.'}
              </Notice>
            )}
            {eligible && !can('marca.gerenciar') && <Notice tone="warning">Só o proprietário e os administradores podem alterar a identidade visual.</Notice>}

            <div className="grid grid--2">
              <Card title="Endereço de entrada" subtitle="Uma página de login com a sua marca, usando a mesma conta do Estoque Simples">
                <div className="stack">
                  <Field label="Identificador da empresa" error={fieldErrors.slug} hint="De 3 a 32 letras minúsculas, números e hífen. Ao trocar, o endereço antigo fica reservado para você por 90 dias.">
                    <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <span className="muted" style={{ whiteSpace: 'nowrap' }}>{window.location.host}/</span>
                      <input className="input" value={draft.slug} disabled={!editable} maxLength={32} onChange={(event) => setDraft({ ...draft, slug: slugify(event.target.value) })} aria-label="Identificador" />
                      <span className="muted">/entrar</span>
                    </div>
                  </Field>
                  <Field label="Título da página de entrada" optional error={fieldErrors.loginTitle} hint="Vazio: o nome da empresa.">
                    <input className="input" value={draft.loginTitle} disabled={!editable} maxLength={60} placeholder={workspace?.name ?? 'Nome da empresa'} onChange={(event) => setDraft({ ...draft, loginTitle: event.target.value })} />
                  </Field>
                  <Field label="Subtítulo" optional error={fieldErrors.loginSubtitle} hint={`Vazio: "${DEFAULT_LOGIN_SUBTITLE}".`}>
                    <input className="input" value={draft.loginSubtitle} disabled={!editable} maxLength={120} placeholder={DEFAULT_LOGIN_SUBTITLE} onChange={(event) => setDraft({ ...draft, loginSubtitle: event.target.value })} />
                  </Field>
                  {dirty && editable && (
                    <div className="row">
                      <button type="button" className="btn btn--primary btn--sm" disabled={save.isPending || problems.length > 0 || draft.slug.length < 3} onClick={() => save.mutate(draft)}>
                        {save.isPending ? 'Salvando…' : 'Salvar'}
                      </button>
                    </div>
                  )}
                  {loginUrl && (
                    <div className="stack stack--tight">
                      <span className="caption">Endereço para a equipe entrar</span>
                      <LinkBox url={loginUrl} />
                    </div>
                  )}
                </div>
              </Card>

              <Card title="Logotipo" subtitle="Aparece no lugar do símbolo do Estoque Simples, no canto das telas e na página de entrada">
                <div className="stack">
                  {logoUrl ? <img src={logoUrl} alt="Logotipo atual" style={{ maxWidth: 220, maxHeight: 96, objectFit: 'contain', background: '#fff', border: '1px solid var(--border)', borderRadius: 'var(--radius-control)', padding: 8 }} /> : <p className="muted">Nenhum logotipo enviado.</p>}
                  <div className="row" style={{ gap: 8 }}>
                    <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} hidden onChange={(event) => void pickLogo(event.target.files?.[0])} />
                    <button type="button" className="btn btn--sm" disabled={!editable || logoBusy !== null || !data.config.slug} onClick={() => fileInput.current?.click()}>
                      {logoBusy !== null ? `Enviando… ${Math.round(logoBusy * 100)}%` : logoUrl ? 'Trocar logotipo' : 'Enviar logotipo'}
                    </button>
                    {logoUrl && <button type="button" className="btn btn--sm" disabled={!editable || removeLogo.isPending} onClick={() => setConfirmLogo(true)}>Remover</button>}
                  </div>
                  {!data.config.slug && <p className="field__hint">Salve o identificador antes de enviar o logotipo.</p>}
                  <p className="field__hint">PNG, JPEG ou WebP. Reduzimos para até 640 px e preservamos a transparência.</p>
                  {logoError && <Notice tone="error">{logoError}</Notice>}
                </div>
              </Card>
            </div>

            <Card title="Cores e fonte" subtitle="A estrutura, o menu e os fluxos continuam exatamente os mesmos">
              <div className="stack">
                {COLORS.map(({ key, field, label, hint, fallback }) => {
                  const value = draft[key];
                  const problem = problemOf(field);
                  return (
                    <Field key={key} label={label} hint={hint} error={problem?.message ?? fieldErrors[field]}>
                      <div className="row" style={{ gap: 8 }}>
                        {/* O campo de código vem antes no HTML (o <label> do campo foca ele, e não abre a
                            paleta, quando se toca no título ou na dica) e o círculo aparece antes pela ordem do CSS.
                            O seletor nativo fica invisível por cima do círculo: o toque abre a paleta do
                            sistema, mas o que se vê é só a cor (o desenho do <input type="color"> varia muito
                            entre navegadores e no iPhone vira um anel colorido). */}
                        <input className="input" style={{ maxWidth: 130 }} aria-label={`${label} (código)`} disabled={!editable} value={value ?? ''} placeholder="Padrão" maxLength={7} onChange={(event) => setDraft({ ...draft, [key]: event.target.value.trim() === '' ? null : event.target.value.trim() })} />
                        <span className={`color-swatch color-swatch--first ${editable ? '' : 'is-disabled'}`} style={{ background: HEX_COLOR.test(value ?? '') ? (value as string) : fallback }} title={`Escolher ${label.toLowerCase()}`}>
                          <input type="color" aria-label={`${label}: abrir o seletor de cores`} disabled={!editable} value={HEX_COLOR.test(value ?? '') ? (value as string).toLowerCase() : fallback} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
                        </span>
                        {/* preventDefault: o campo inteiro é um <label>; sem isso, o clique (o botão some em
                            seguida) "cai" no label e abre o seletor de cores. */}
                        {value && (
                          <button
                            type="button"
                            className="btn btn--sm"
                            disabled={!editable}
                            onClick={(event) => {
                              event.preventDefault();
                              setDraft({ ...draft, [key]: null });
                            }}
                          >
                            Usar padrão
                          </button>
                        )}
                        {problem?.suggestion && (
                          <button
                            type="button"
                            className="btn btn--sm"
                            disabled={!editable}
                            onClick={(event) => {
                              event.preventDefault();
                              setDraft({ ...draft, [key]: problem.suggestion ?? null });
                            }}
                          >
                            Usar {problem.suggestion}
                          </button>
                        )}
                      </div>
                    </Field>
                  );
                })}
                <Field label="Fonte" hint="Usamos fontes já instaladas no aparelho, sem baixar nada de terceiros.">
                  <select className="select" disabled={!editable} value={draft.font} onChange={(event) => setDraft({ ...draft, font: event.target.value as Draft['font'] })} style={{ maxWidth: 260 }}>
                    <option value="default">Padrão do Estoque Simples</option>
                    <option value="serif">Com serifa</option>
                  </select>
                </Field>
                <div className="brand-actions">
                  <button type="button" className="btn btn--primary" disabled={!editable || save.isPending || problems.length > 0 || draft.slug.length < 3 || (!dirty && !!data.config.slug)} onClick={() => save.mutate(draft)}>
                    {save.isPending ? 'Salvando…' : 'Salvar identidade visual'}
                  </button>
                  <button type="button" className="btn btn--secondary" disabled={!can('marca.gerenciar') || reset.isPending || !data.config.slug} onClick={() => setConfirmReset(true)}>Voltar ao visual padrão</button>
                </div>
                {editable && draft.slug.length < 3 && <p className="field__error">Para salvar, informe um identificador com pelo menos 3 letras ou números.</p>}
                {editable && problems.length > 0 && <p className="field__error">Para salvar, ajuste as cores marcadas acima.</p>}
                {editable && previewFailed && <p className="field__hint">Não deu para mostrar a prévia agora. As cores são conferidas ao salvar.</p>}
                {editable && <p className="field__hint">O que você vê agora nesta tela já é a prévia. Só vale para todos depois de salvar.</p>}
              </div>
            </Card>
          </>
      )}
      <ConfirmDialog
        open={confirmLogo}
        onClose={() => setConfirmLogo(false)}
        title="Remover o logotipo?"
        description="Ele sai das telas e da página de entrada. Para voltar a usar, será preciso enviar a imagem de novo."
        confirmLabel="Remover"
        danger
        onConfirm={async () => {
          await removeLogo.mutateAsync();
        }}
      />
      <ConfirmDialog open={confirmReset} onClose={() => setConfirmReset(false)} title="Voltar ao visual padrão" description="Cores, fonte e logotipo da empresa serão apagados. O identificador da página de entrada é mantido." confirmLabel="Voltar ao padrão" onConfirm={() => reset.mutateAsync().then(() => undefined)} />
    </div>
  );
}

/**
 * O endereço de entrada pronto para usar: abrir para conferir e copiar para
 * mandar à equipe, num toque cada. Mostra o endereço salvo (não o que está
 * sendo digitado), que é o que funciona de verdade.
 */
function LinkBox({ url }: { url: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_800);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      toast.push('Endereço copiado. É só colar para a equipe.', { tone: 'success' });
    } else {
      toast.push('Não deu para copiar. Selecione o endereço e copie à mão.', { tone: 'error' });
    }
  };

  return (
    <div className="link-box">
      <a className="link-box__url" href={url} target="_blank" rel="noopener noreferrer" title={url}>
        {url.replace(/^https?:\/\//, '')}
      </a>
      <a className="icon-btn link-box__btn" href={url} target="_blank" rel="noopener noreferrer" aria-label="Abrir em nova aba" title="Abrir em nova aba">
        <Icon name="external" size={18} />
      </a>
      <button type="button" className={`icon-btn link-box__btn ${copied ? 'is-done' : ''}`} onClick={() => void copy()} aria-label={copied ? 'Copiado' : 'Copiar endereço'} title={copied ? 'Copiado' : 'Copiar endereço'}>
        <Icon name={copied ? 'check' : 'copy'} size={18} />
      </button>
    </div>
  );
}
