import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { api } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Badge, Card, Chips, ConfirmDialog, errorMessage, Field, fieldError, isNotFound, Notice, PageHeader, QueryError, Skeleton, Time, useToast } from '../components/ui';
import { fmtDuration } from '../lib/format';
import { useUnsavedChanges, withListSearch } from '../lib/hooks';
import type { BlogMeta, BlogPostRow } from './BlogPage';

interface Draft {
  title: string;
  seoTitle: string;
  slug: string;
  excerpt: string;
  contentMd: string;
  category: string;
  tags: string;
  faq: Array<{ question: string; answer: string }>;
  coverAlt: string;
  authorName: string;
  membersOnly: boolean;
}

const EMPTY: Draft = { title: '', seoTitle: '', slug: '', excerpt: '', contentMd: '', category: 'controle-de-estoque', tags: '', faq: [], coverAlt: '', authorName: 'Equipe Estoque Simples', membersOnly: false };

function fromPost(post: BlogPostRow): Draft {
  return {
    title: post.title,
    seoTitle: post.seoTitle ?? '',
    slug: post.slug,
    excerpt: post.excerpt,
    contentMd: post.contentMd ?? '',
    category: post.category.slug,
    tags: post.tags.join(', '),
    faq: post.faq,
    coverAlt: post.coverAlt ?? '',
    authorName: post.authorName,
    membersOnly: post.membersOnly,
  };
}

function slugify(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
}

/** Editor de post: Markdown com prévia, SEO, FAQ e capa. */
export function BlogEditorPage() {
  const { postId } = useParams();
  const creating = !postId || postId === 'novo';
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [notify, setNotify] = useState(true);
  const [dialog, setDialog] = useState<null | 'publish' | 'unpublish' | 'cover' | 'delete'>(null);
  /** O que o servidor tem; diferente disso é texto não salvo. */
  const [baseline, setBaseline] = useState<Draft>(EMPTY);
  /** Erro do último salvamento, para mostrar no campo certo. */
  const [saveError, setSaveError] = useState<unknown>(null);
  /** Post já criado por esta tela: repetir depois de uma falha não cria outro. */
  const createdId = useRef<string | null>(null);
  const release = useUnsavedChanges(can('support') && JSON.stringify(draft) !== JSON.stringify(baseline));
  const [coverBusy, setCoverBusy] = useState(false);

  const meta = useQuery({ queryKey: ['blog', 'meta'], queryFn: () => api.get<BlogMeta>('/blog/meta') });
  const post = useQuery({ queryKey: ['blog', 'post', postId], queryFn: () => api.get<BlogPostRow>(`/blog/posts/${postId}`), enabled: !creating });

  // Ao recarregar o post (depois de salvar, ou quando a IA grava a capa), só
  // os campos que a pessoa não mexeu na tela pegam o valor novo: nada que
  // ainda não foi salvo se perde.
  const serverDraft = useRef<{ id: string; draft: Draft } | null>(null);
  useEffect(() => {
    if (!post.data) return;
    const incoming = fromPost(post.data);
    const previous = serverDraft.current;
    if (!previous || previous.id !== post.data.id) {
      setDraft(incoming);
    } else {
      setDraft((current) => {
        const merged = { ...current };
        for (const key of Object.keys(incoming) as Array<keyof Draft>) {
          if (JSON.stringify(current[key]) === JSON.stringify(previous.draft[key])) (merged as Record<string, unknown>)[key] = incoming[key];
        }
        return merged;
      });
    }
    serverDraft.current = { id: post.data.id, draft: incoming };
    setBaseline(incoming);
    setSlugTouched(true);
  }, [post.data]);
  // "Voltar" do navegador de um post para o "novo": a tela é a mesma, o texto não pode ser.
  const wasCreating = useRef(creating);
  useEffect(() => {
    if (creating && !wasCreating.current) {
      serverDraft.current = null;
      createdId.current = null;
      setDraft(EMPTY);
      setBaseline(EMPTY);
      setSlugTouched(false);
    }
    wasCreating.current = creating;
  }, [creating]);
  useEffect(() => {
    if (meta.data?.settings) setNotify(meta.data.settings.notifyOnPublish);
    // Só quando a configuração muda: uma atualização não pode desfazer a escolha feita aqui.
  }, [meta.data?.settings]);

  const field = (key: keyof Draft) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setDraft((current) => ({ ...current, [key]: value, ...(key === 'title' && !slugTouched ? { slug: slugify(value) } : {}) }));
  };

  const payload = useMemo(
    () => ({
      title: draft.title.trim(),
      seoTitle: draft.seoTitle.trim() || null,
      ...(draft.slug.trim() ? { slug: draft.slug.trim() } : {}),
      excerpt: draft.excerpt.trim(),
      contentMd: draft.contentMd,
      category: draft.category,
      tags: draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      faq: draft.faq.filter((item) => item.question.trim() && item.answer.trim()),
      coverAlt: draft.coverAlt.trim() || null,
      authorName: draft.authorName.trim() || 'Equipe Estoque Simples',
      membersOnly: draft.membersOnly,
    }),
    [draft],
  );

  const preview = useQuery({
    queryKey: ['blog', 'preview', draft.contentMd],
    queryFn: () => api.post<{ html: string; words: number; readingMinutes: number }>('/blog/preview', { contentMd: draft.contentMd }),
    enabled: showPreview && draft.contentMd.length > 0,
    staleTime: 60_000,
  });

  /** Grava o que está na tela: cria na primeira vez e, daí em diante, atualiza o mesmo post. */
  const persist = async (): Promise<BlogPostRow> => {
    const id = creating ? createdId.current : postId;
    const sent = draft;
    setSaveError(null);
    try {
      const saved = id ? await api.put<BlogPostRow>(`/blog/posts/${id}`, payload) : await api.post<BlogPostRow>('/blog/posts', payload);
      createdId.current = saved.id;
      // O que foi enviado passa a ser a base; a resposta normalizada (espaços,
      // endereço) entra na próxima leitura sem parecer edição pendente.
      serverDraft.current = { id: saved.id, draft: sent };
      setBaseline(sent);
      return saved;
    } catch (error) {
      setSaveError(error);
      throw error;
    }
  };

  const openSaved = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['blog'] });
    if (!creating) return;
    release();
    navigate(`/blog/${id}`, { replace: true });
  };

  const save = useMutation({
    mutationFn: persist,
    onSuccess: (saved) => {
      toast.push(creating ? 'Rascunho criado.' : 'Post salvo.', 'success');
      openSaved(saved.id);
    },
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  const publish = async () => {
    // Salva o que está na tela antes de publicar: o que a pessoa vê é o que sai.
    const saved = await persist();
    let published: BlogPostRow;
    try {
      published = await api.post<BlogPostRow>(`/blog/posts/${saved.id}/publish`, { notify });
    } catch (error) {
      throw new Error(`O texto foi salvo, mas a publicação não foi confirmada. ${errorMessage(error)}`);
    }
    toast.push(published.notifiedAt || !notify ? 'Post publicado.' : 'Post publicado. O aviso sai em instantes.', 'success');
    openSaved(published.id);
  };

  const unpublish = async () => {
    await api.post<BlogPostRow>(`/blog/posts/${postId}/unpublish`);
    toast.push('Post voltou a rascunho.', 'success');
    void queryClient.invalidateQueries({ queryKey: ['blog'] });
  };

  const remove = async () => {
    await api.delete(`/blog/posts/${postId}`);
    toast.push('Post apagado.', 'success');
    release();
    navigate('/blog');
    queryClient.removeQueries({ queryKey: ['blog', 'post', postId] });
    void queryClient.invalidateQueries({ queryKey: ['blog'] });
  };

  const uploadCover = async (file: File | undefined) => {
    if (!file || !postId) return;
    setCoverBusy(true);
    try {
      await api.upload(`/blog/posts/${postId}/cover`, file);
      toast.push('Capa enviada.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['blog', 'post', postId] });
    } catch (error) {
      toast.push(errorMessage(error), 'error');
    } finally {
      setCoverBusy(false);
    }
  };

  const removeCover = async () => {
    await api.delete(`/blog/posts/${postId}/cover`);
    toast.push('Capa removida.', 'success');
    void queryClient.invalidateQueries({ queryKey: ['blog', 'post', postId] });
  };

  if (!creating && post.isLoading) return <div className="page"><Skeleton lines={8} /></div>;
  if (!creating && !post.data) {
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Blog', to: '/blog' }]} title="Post" />
        {isNotFound(post.error) ? <Notice tone="error">Post não encontrado.</Notice> : <QueryError query={post} title="Não foi possível carregar o post" />}
      </div>
    );
  }

  const current = post.data;
  const editable = can('support');
  const busy = save.isPending;
  const willNotify = notify && !current?.notifiedAt;
  const titleLength = draft.title.length;
  const seoLength = (draft.seoTitle || draft.title).length;

  return (
    <div className="page">
      <PageHeader
        title={creating ? 'Novo post' : current?.title ?? 'Post'}
        subtitle={
          current ? (
            <span className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {current.status === 'published' ? <Badge tone="success">publicado</Badge> : <Badge tone="warning">rascunho</Badge>}
              {current.aiGenerated && <Badge tone="info"><Icon name="sparkle" size={12} /> gerado por IA{current.aiModel ? ` · ${current.aiModel}` : ''}</Badge>}
              {current.membersOnly && <Badge plain><Icon name="lock" size={12} /> exclusivo para quem tem conta</Badge>}
              {current.publishedAt && <span className="muted">publicado <Time value={current.publishedAt} /></span>}
              {current.notifiedAt && <span className="muted">· push enviado <Time value={current.notifiedAt} /></span>}
              {current.status === 'published' && <a href={current.url} target="_blank" rel="noopener noreferrer">ver no site</a>}
            </span>
          ) : (
            'Escreva em Markdown. O título é o H1 da página; use "##" para as seções.'
          )
        }
        actions={<Link to={withListSearch('/blog')} className="btn btn--ghost">Voltar</Link>}
      />

      <QueryError query={[post, meta]} title="Não foi possível carregar as categorias" />
      {current?.aiGenerated && current.status === 'draft' && <Notice tone="info">Este rascunho foi escrito pela IA (pauta: {current.aiTopic}). Revise o texto, ajuste o que precisar e publique.</Notice>}

      <div className="grid grid--2-1">
        <div className="stack">
          <Card title="Conteúdo">
            <div className="stack stack--tight">
              <Field label="Título" error={fieldError(saveError, 'title')} hint={`${titleLength}/120 · o Google mostra até ~60; use o título para SEO abaixo se precisar de um mais curto.`}>
                <input className="input" value={draft.title} onChange={field('title')} maxLength={120} disabled={!editable} placeholder="Ex.: Estoque mínimo: como definir para nunca faltar produto" />
              </Field>
              <Field
                label="Resumo (meta description e lista do blog)"
                error={fieldError(saveError, 'excerpt')}
                hint={<span style={{ color: draft.excerpt.length > 160 ? 'var(--warning)' : undefined }}>{draft.excerpt.length}/200 · ideal entre 120 e 160 caracteres.</span>}
              >
                <textarea className="textarea" rows={2} value={draft.excerpt} onChange={field('excerpt')} maxLength={200} disabled={!editable} placeholder="Uma ou duas frases que respondem por que ler este post." />
              </Field>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="field__label">Texto (Markdown)</span>
                <Chips
                  label="Modo do texto"
                  value={showPreview ? 'previa' : 'editar'}
                  onChange={(mode) => setShowPreview(mode === 'previa')}
                  items={[
                    { key: 'editar', label: 'Editar' },
                    { key: 'previa', label: 'Prévia' },
                  ]}
                />
              </div>
              {showPreview ? (
                <div className="blog-preview">
                  <QueryError query={preview} title="Não foi possível montar a prévia" />
                  {preview.isLoading ? <Skeleton /> : preview.data ? <><div className="muted small" style={{ marginBottom: 8 }}>{preview.data.words} palavras · {preview.data.readingMinutes} min de leitura</div><div className="blog-preview__content" dangerouslySetInnerHTML={{ __html: preview.data.html }} /></> : !preview.error && <span className="muted">Nada para mostrar.</span>}
                </div>
              ) : (
                <textarea className="textarea mono" aria-label="Texto do post em Markdown" aria-invalid={fieldError(saveError, 'contentMd') ? true : undefined} rows={22} value={draft.contentMd} onChange={field('contentMd')} disabled={!editable} placeholder={'Primeiro parágrafo respondendo a dúvida.\n\n## Primeira seção\n\nTexto, **negrito**, [link](/criar-conta).\n\n- item\n- item\n\n## Resumo\n\n- ponto 1'} />
              )}
              {fieldError(saveError, 'contentMd') && <span className="field__error" role="alert">{fieldError(saveError, 'contentMd')}</span>}
              <span className="field__hint">Títulos com "##" e "###", listas com "-" ou "1.", negrito com **, citação com &gt;, links [texto](/caminho). Links externos abrem em nova aba.</span>
            </div>
          </Card>

          <Card title="Perguntas frequentes" subtitle="Aparecem no fim do post e viram FAQ no Google (rich result).">
            <div className="stack stack--tight">
              {draft.faq.map((item, index) => (
                <div key={index} className="form-grid" style={{ alignItems: 'start' }}>
                  <label className="field">
                    <span className="field__label">Pergunta</span>
                    <input className="input" value={item.question} maxLength={200} disabled={!editable} onChange={(event) => setDraft((d) => ({ ...d, faq: d.faq.map((f, i) => (i === index ? { ...f, question: event.target.value } : f)) }))} />
                  </label>
                  <label className="field">
                    <span className="field__label">Resposta</span>
                    <textarea className="textarea" rows={2} value={item.answer} maxLength={1000} disabled={!editable} onChange={(event) => setDraft((d) => ({ ...d, faq: d.faq.map((f, i) => (i === index ? { ...f, answer: event.target.value } : f)) }))} />
                  </label>
                  {editable && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft((d) => ({ ...d, faq: d.faq.filter((_, i) => i !== index) }))} aria-label="Remover pergunta"><Icon name="trash" size={14} /></button>}
                </div>
              ))}
              {editable && draft.faq.length < 6 && (
                <div><button type="button" className="btn btn--secondary btn--sm" onClick={() => setDraft((d) => ({ ...d, faq: [...d.faq, { question: '', answer: '' }] }))}><Icon name="plus" size={14} /> Adicionar pergunta</button></div>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card title="Publicação">
            <div className="stack stack--tight">
              {editable && (
                <>
                  <button type="button" className="btn btn--secondary" onClick={() => save.mutate()} disabled={busy || !draft.title || !draft.contentMd}>{save.isPending ? 'Salvando…' : creating ? 'Salvar rascunho' : 'Salvar'}</button>
                  {current?.status !== 'published' ? (
                    <>
                      <label className="checkbox">
                        <input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} disabled={Boolean(current?.notifiedAt)} />
                        {current?.notifiedAt ? 'Push já enviado para este post' : 'Avisar todo mundo (push e caixa de notificações)'}
                      </label>
                      <button type="button" className="btn btn--primary" onClick={() => setDialog('publish')} disabled={busy || !draft.title || !draft.contentMd || !draft.excerpt}>Publicar</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn--secondary" onClick={() => setDialog('unpublish')} disabled={busy}>Despublicar (volta a rascunho)</button>
                  )}
                  {!creating && <button type="button" className="btn btn--danger" onClick={() => setDialog('delete')} disabled={busy}><Icon name="trash" size={14} /> Apagar</button>}
                </>
              )}
              {!editable && <span className="muted">Seu papel só permite ler.</span>}
            </div>
          </Card>

          <Card title="Categoria e assuntos">
            <div className="stack stack--tight">
              <label className="field">
                <span className="field__label">Categoria</span>
                <select className="select" value={draft.category} onChange={field('category')} disabled={!editable}>
                  {meta.data?.categories.map((category) => <option key={category.slug} value={category.slug}>{category.label}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Tags (separadas por vírgula)</span>
                <input className="input" value={draft.tags} onChange={field('tags')} disabled={!editable} placeholder="estoque mínimo, reposição" />
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={draft.membersOnly} onChange={(event) => setDraft((d) => ({ ...d, membersOnly: event.target.checked }))} disabled={!editable} />
                Exclusivo para quem tem conta (no site público aparece só o começo, com cadeado e convite para se cadastrar)
              </label>
              <label className="field">
                <span className="field__label">Autor</span>
                <input className="input" value={draft.authorName} onChange={field('authorName')} maxLength={80} disabled={!editable} />
              </label>
            </div>
          </Card>

          <Card title="SEO">
            <div className="stack stack--tight">
              <Field
                label="Título para o Google (opcional)"
                error={fieldError(saveError, 'seoTitle')}
                hint={<span style={{ color: seoLength > 60 ? 'var(--warning)' : undefined }}>{seoLength}/60 · aparece como "{(draft.seoTitle || draft.title || 'Título')} · Blog do Estoque Simples".</span>}
              >
                <input className="input" value={draft.seoTitle} onChange={field('seoTitle')} maxLength={70} disabled={!editable} placeholder={draft.title} />
              </Field>
              <Field
                label="Endereço"
                error={fieldError(saveError, 'slug')}
                hint={`estoquesimples.com.br/blog/${draft.slug || '…'}${current?.status === 'published' ? ' · fixo depois de publicado (links já compartilhados)' : ''}`}
              >
                <input className="input mono" value={draft.slug} onChange={(event) => { setSlugTouched(true); setDraft((d) => ({ ...d, slug: slugify(event.target.value) })); }} disabled={!editable || current?.status === 'published'} />
              </Field>
            </div>
          </Card>

          <Card title="Capa" subtitle="JPEG, PNG ou WebP; ideal 1200×630. Sem imagem, o site gera uma capa com o título e a categoria.">
            <div className="stack stack--tight">
              {current?.coverUrl && !current.coverAuto ? (
                <>
                  <img src={current.coverUrl} alt={current.coverAlt ?? ''} style={{ width: '100%', borderRadius: 10, display: 'block' }} />
                  {editable && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDialog('cover')}>Remover capa (volta à gerada)</button>}
                </>
              ) : (
                <span className="muted">{creating ? 'Salve o rascunho para enviar a capa.' : 'Sem imagem enviada: o site gera uma capa com o título e a categoria do post.'}</span>
              )}
              {editable && !creating && postId && (
                <CoverAi postId={postId} openAiConfigured={meta.data?.openAiConfigured ?? false} hasCover={Boolean(current?.coverUrl && !current.coverAuto)} />
              )}
              {editable && !creating && (
                <label className="btn btn--secondary btn--sm file-button" style={{ cursor: coverBusy ? 'wait' : 'pointer' }}>
                  <Icon name="download" size={14} /> {coverBusy ? 'Enviando…' : current?.coverUrl && !current.coverAuto ? 'Trocar por um arquivo' : 'Enviar um arquivo'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={coverBusy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      // Zera a escolha: sem isto, escolher o mesmo arquivo de novo não avisa a tela.
                      event.target.value = '';
                      void uploadCover(file);
                    }}
                  />
                </label>
              )}
              <label className="field">
                <span className="field__label">Texto alternativo da capa</span>
                <input className="input" value={draft.coverAlt} onChange={field('coverAlt')} maxLength={200} disabled={!editable} placeholder="O que a imagem mostra" />
              </label>
            </div>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={dialog === 'publish'}
        onClose={() => setDialog(null)}
        title={willNotify ? 'Publicar e avisar todo mundo?' : 'Publicar este post?'}
        description={
          willNotify
            ? 'O post entra no site agora e todos os clientes recebem o aviso (push e caixa de notificações). O aviso não pode ser desfeito.'
            : 'O post entra no site agora. Ninguém recebe aviso.'
        }
        confirmLabel={willNotify ? 'Publicar e avisar' : 'Publicar'}
        requireReason={false}
        onConfirm={publish}
      />
      <ConfirmDialog open={dialog === 'unpublish'} onClose={() => setDialog(null)} title="Despublicar este post?" description="O post sai do site e volta a rascunho. Links já compartilhados deixam de abrir até publicar de novo." confirmLabel="Despublicar" requireReason={false} onConfirm={unpublish} />
      <ConfirmDialog open={dialog === 'cover'} onClose={() => setDialog(null)} title="Remover a capa?" description="A imagem é apagada e o site volta a usar a capa com o título e a categoria." confirmLabel="Remover capa" danger requireReason={false} onConfirm={removeCover} />
      <ConfirmDialog
        open={dialog === 'delete'}
        onClose={() => setDialog(null)}
        title="Apagar este post?"
        description="O post some do site, do web app e do app. Links já compartilhados vão parar na tela de “não encontrado”."
        confirmLabel="Apagar"
        danger
        requireReason={false}
        confirmWord="apagar"
        onConfirm={remove}
      />
    </div>
  );
}

interface CoverJob {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'dismissed';
  payload: Record<string, unknown>;
  progress: string | null;
  progressAt: string | null;
  lockedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

/**
 * "Gerar com IA" na seção Capa: pede a foto (fila), acompanha cada passo aqui
 * mesmo (a cada 2 s), mostra o resultado e oferece o log completo. Se a
 * página for recarregada no meio, retoma o pedido que ainda está rodando.
 */
function CoverAi({ postId, openAiConfigured, hasCover }: { postId: string; openAiConfigured: boolean; hasCover: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [, tick] = useState(0);

  // Pedido que já estava rodando para este post (página recarregada no meio).
  const existing = useQuery({
    queryKey: ['ops', 'jobs', 'cover', postId],
    queryFn: () => api.get<{ items: CoverJob[] }>('/ops/jobs', { kind: 'blog.ai_cover', page: 1, pageSize: 20 }),
    enabled: jobId === null,
    staleTime: 0,
  });
  useEffect(() => {
    if (jobId) return;
    const running = existing.data?.items.find((item) => item.payload['postId'] === postId && (item.status === 'pending' || item.status === 'running'));
    if (running) {
      setJobId(running.id);
      setStartedAt(new Date(running.createdAt).getTime());
    }
  }, [existing.data, jobId, postId]);

  const job = useQuery({
    queryKey: ['ops', 'job', jobId, 'cover'],
    queryFn: () => api.get<{ job: CoverJob }>(`/ops/jobs/${jobId}`).then((data) => data.job),
    enabled: jobId !== null,
    refetchInterval: (state) => (state.state.data && (state.state.data.status === 'completed' || state.state.data.status === 'failed') ? false : 2_000),
  });
  const status = job.data?.status ?? (jobId ? 'pending' : null);
  const active = status === 'pending' || status === 'running';

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);

  // Terminou: recarrega o post para a capa nova aparecer (sem perder o que está na tela).
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!jobId || handled.current === jobId) return;
    if (status === 'completed') {
      handled.current = jobId;
      toast.push('Capa gerada pela IA.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['blog', 'post', postId] });
      void queryClient.invalidateQueries({ queryKey: ['blog', 'posts'] });
    }
    if (status === 'failed') handled.current = jobId;
  }, [status, jobId, postId, queryClient, toast]);

  const request = useMutation({
    mutationFn: () => api.post<{ jobId: string; reused: boolean }>(`/blog/posts/${postId}/cover/ai`),
    onSuccess: (result) => {
      setJobId(result.jobId);
      setStartedAt(Date.now());
      handled.current = null;
      void queryClient.removeQueries({ queryKey: ['ops', 'job', result.jobId, 'cover'] });
    },
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  const elapsed = startedAt ? fmtDuration(Math.max(0, Math.round((Date.now() - startedAt) / 1000))) : '';

  return (
    <div className="stack stack--tight">
      <QueryError query={jobId ? job : existing} title="Não foi possível acompanhar a geração da capa" />
      {active && (
        <div className="cover-ai cover-ai--running" role="status" aria-live="polite">
          <span className="job-status__spinner" aria-hidden="true" />
          <div className="cover-ai__text">
            <strong>{status === 'pending' ? 'Na fila…' : (job.data?.progress ?? 'Gerando a capa…')}</strong>
            <span className="small muted">há {elapsed} · leva de 20 s a 1 min; dá para continuar editando · <Link to={`/operacao/tarefas/${jobId}`}>ver o log</Link></span>
          </div>
        </div>
      )}
      {status === 'completed' && jobId && handled.current === jobId && (
        <Notice tone="success">Capa nova gerada pela IA e já salva no post. O texto alternativo foi preenchido com o que a foto mostra. <Link to={`/operacao/tarefas/${jobId}`}>Ver o log</Link></Notice>
      )}
      {status === 'failed' && jobId && (
        <Notice tone="error" title="A IA não conseguiu gerar a capa">
          {job.data?.lastError ?? 'Erro desconhecido.'} <Link to={`/operacao/tarefas/${jobId}`}>Ver o log</Link>
        </Notice>
      )}
      <button
        type="button"
        className="btn btn--primary btn--sm"
        onClick={() => request.mutate()}
        disabled={!openAiConfigured || active || request.isPending}
        title={openAiConfigured ? 'Uma foto realista, sem texto, recortada em 1200×630' : 'Configure a chave da OpenAI em Inteligência artificial'}
      >
        <Icon name="sparkle" size={14} /> {active ? 'Gerando…' : status === 'failed' ? 'Tentar de novo com IA' : hasCover ? 'Gerar outra capa com IA' : 'Gerar capa com IA'}
      </button>
      <span className="field__hint">Foto realista criada pela IA a partir do post, sem texto, já no tamanho 1200×630.{hasCover ? ' Substitui a capa atual.' : ''}</span>
    </div>
  );
}
