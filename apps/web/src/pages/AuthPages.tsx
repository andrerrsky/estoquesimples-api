import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ACCOUNT_SUSPENDED, api, ApiError, clearAccountBlocked, errorMessage, sessionApi, wasAccountBlocked } from '../api/client';
import type { BrandLogo, BrandTheme, InvitePreview } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { FullScreenLoading } from '../components/AppShell';
import { BrandMark } from '../components/BrandMark';
import { Icon } from '../components/Icon';
import { openSupportChat } from '../components/SupportChat';
import { Field, Notice, Spinner, usePageTitle } from '../components/ui';
import { track } from '../lib/analytics';
import { checkEmail, focusFirstError, splitServerError } from '../lib/form-errors';
import { originContent, setChosenSegment } from '../lib/attribution';
import { isInAppBrowser, markOneTapShown, oneTapAllowed, setupGoogle } from '../lib/google-signin';
import { applyRememberedLogin, readRememberedLogin } from '../lib/remembered-login';
import { clearPublicBrand, setBrand, useBrand } from '../lib/brand';
import { fmtDate } from '../lib/format';
import { ROLE_LABEL } from '../lib/labels';
import { useWorkspace } from '../workspace/WorkspaceProvider';

/** Subtítulo da página de entrada de uma empresa quando ela não escreveu o seu (mesmo texto da tela /app/marca). */
const DEFAULT_BRAND_LOGIN_SUBTITLE = 'Painel de controle de estoque';

/** Texto do lado colorido na página de entrada de uma empresa (`/<slug>/entrar`). */
interface BrandAside {
  title: string;
  subtitle: string;
}

/** Moldura das telas de entrada: a marca à esquerda, o formulário à direita. */
function AuthLayout({ title, subtitle, children, footer, aside }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; aside?: BrandAside }) {
  const brand = useBrand();
  // Sem marca de empresa, a moldura usa o visual da página inicial (fundo
  // claro e a mesma foto); a página de entrada de uma empresa continua na cor dela.
  const home = !brand && !aside;
  usePageTitle(title);
  return (
    <div className={home ? 'auth auth--home' : 'auth'}>
      <aside className="auth__aside">
        <Link to="/" className="auth__brand">
          <BrandMark size={36} />
        </Link>
        {aside ? (
          <div>
            <p className="auth__headline">{aside.title}</p>
            <p className="auth__lead">{aside.subtitle}</p>
          </div>
        ) : (
          <div>
            <p className="auth__headline">
              Saiba o que tem. <span className="auth__accent">Reponha antes de faltar.</span>
            </p>
            <ul className="auth__points">
              <li><Icon name="check" /> Entradas, saídas e histórico de tudo</li>
              <li><Icon name="check" /> Aviso do que está acabando</li>
              <li><Icon name="check" /> Android, iPhone e computador com a mesma conta</li>
            </ul>
          </div>
        )}
        {home && (
          <div className="auth__art" aria-hidden="true">
            <span className="auth__blob" />
            <img className="auth__photo" src="/assets/landing/empreendedora-v2-420.webp" width={420} height={764} alt="" loading="lazy" />
            <span className="auth__stat">
              <Icon name="users" size={18} />
              <span>
                <strong>+100 mil</strong> usuários na Google Play
              </span>
            </span>
          </div>
        )}
        <p className="auth__foot">
          {brand && <><span className="auth__brand--partner">Estoque Simples</span> · </>}
          <Link to="/termos">Termos de Uso</Link> · <Link to="/privacidade">Política de Privacidade</Link>
        </p>
      </aside>
      <main className="auth__main">
        <div className="auth__form">
          <Link to="/" className="auth__mobile-brand">
            <BrandMark size={30} />
          </Link>
          <div>
            <h1 className="auth__title">{title}</h1>
            {subtitle && <p className="muted" style={{ marginTop: 6 }}>{subtitle}</p>}
          </div>
          {children}
          {footer && <div className="muted" style={{ fontSize: 'var(--fs-supporting)', textAlign: 'center' }}>{footer}</div>}
        </div>
      </main>
    </div>
  );
}

export function PasswordField({ value, onChange, label = 'Senha', autoComplete, error }: { value: string; onChange: (value: string) => void; label?: string; autoComplete: string; error?: string | undefined }) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} error={error}>
      <div className="input-group input-group--suffix">
        <input className="input" type={visible ? 'text' : 'password'} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} maxLength={200} required aria-invalid={error ? true : undefined} />
        <button type="button" className="icon-btn input-group__action" onClick={() => setVisible((current) => !current)} aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}>
          <Icon name={visible ? 'eyeOff' : 'eye'} size={17} />
        </button>
      </div>
    </Field>
  );
}

function PasswordRules({ password, email }: { password: string; email: string }) {
  // As regras se atualizam enquanto a pessoa digita; o leitor de tela acompanha.
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  const rules = [
    { ok: password.length >= 10, text: 'Pelo menos 10 caracteres' },
    { ok: password.length > 0 && !/^(.)\1+$/.test(password), text: 'Não pode ser um único caractere repetido' },
    // Sem saber o e-mail (link de redefinição), dizer "cumprida" seria um chute.
    ...(email ? [{ ok: password.length > 0 && !(local.length >= 4 && password.toLowerCase().includes(local)), text: 'Não pode conter o seu e-mail' }] : []),
  ];
  return (
    <ul className="rules" aria-live="polite">
      {rules.map((rule) => (
        <li key={rule.text} className={rule.ok ? 'ok' : ''}>
          <Icon name={rule.ok ? 'check' : 'minus'} size={14} /> {rule.text}
          <span className="sr-only">{rule.ok ? ' (cumprida)' : ' (pendente)'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Marcado ao enviar o cadastro: a primeira tela depois dele é a de boas-vindas. */
export const WELCOME_KEY = 'es_boas_vindas';

function welcomePending(): boolean {
  try {
    return sessionStorage.getItem(WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

function setWelcomePending(pending: boolean): void {
  try {
    if (pending) sessionStorage.setItem(WELCOME_KEY, '1');
    else sessionStorage.removeItem(WELCOME_KEY);
  } catch {
    // sem armazenamento: vai direto para o estoque, que também funciona
  }
}

/** Destino pedido no cadastro (`?depois=/app/plano`), guardado para depois das boas-vindas. */
const AFTER_WELCOME_KEY = 'es_depois_boas_vindas';

function takeAfterWelcome(): string | null {
  try {
    const value = sessionStorage.getItem(AFTER_WELCOME_KEY);
    sessionStorage.removeItem(AFTER_WELCOME_KEY);
    return value && value.startsWith('/app/') ? value : null;
  } catch {
    return null;
  }
}

function useRedirectIfAuthed(): ReactNode | null {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoading />;
  if (status === 'authed') {
    // Vem do estado da navegação ou, para links comuns (a página inicial
    // não usa o roteador), da URL: /criar-conta?depois=/app/plano.
    const from = (location.state as { from?: string } | null)?.from ?? new URLSearchParams(location.search).get('depois');
    if (welcomePending()) {
      // "Criar conta e assinar": as boas-vindas vêm antes, mas o destino não se perde.
      if (from && from.startsWith('/app/')) {
        try {
          sessionStorage.setItem(AFTER_WELCOME_KEY, from);
        } catch {
          // sem armazenamento: segue para o estoque
        }
      }
      return <Navigate to="/boas-vindas" replace />;
    }
    return <Navigate to={from && from.startsWith('/app') ? from : '/app'} replace />;
  }
  return null;
}

/** Entrada pela URL da empresa: depois de entrar, abre a empresa de onde a pessoa veio (se participa dela). */
export const BRAND_HINT_KEY = 'es_web_brand_hint';

/**
 * Tira o token do endereço assim que a página o lê: na URL ele ficaria no
 * histórico do navegador e iria para o Google Analytics (page_location).
 */
function useStripTokenFromUrl(): void {
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('token')) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('token');
    const rest = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
  }, []);
}

/** Client ID do Google se o login com Google estiver ligado; `undefined` enquanto consulta. */
function useGoogleClientId(): string | null | undefined {
  const [clientId, setClientId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void sessionApi.config().then((config) => {
      if (alive) setClientId(config.googleClientId);
    });
    return () => {
      alive = false;
    };
  }, []);
  return clientId;
}

const GOOGLE_G = (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

/**
 * "Continuar com o Google" + divisor. Serve para entrar e para criar conta (a
 * API decide: conta ligada, mesmo e-mail ou conta nova). Não aparece nada
 * (nem o divisor) quando o login com Google está desligado na API, no
 * navegador embutido de apps (o Google bloqueia login ali) ou se o botão não
 * carregar; `onAvailable` avisa a tela, que então mostra o formulário de
 * e-mail aberto. `oneTap`: oferece, depois de alguns segundos, a conta Google
 * já conectada no navegador (no máximo a cada 7 dias).
 */
export function GoogleSignIn({
  oneTap = false,
  signup = false,
  primary = false,
  divider = 'ou com e-mail',
  onAvailable,
}: {
  oneTap?: boolean;
  /** Cadastro: mostra o aviso de Termos e Privacidade junto do botão. */
  signup?: boolean;
  /** Botão em azul cheio (caminho principal); senão, contorno. */
  primary?: boolean;
  divider?: string;
  onAvailable?: (available: boolean) => void;
}) {
  const { loginWithGoogle, status } = useAuth();
  const clientId = useGoogleClientId();
  const slot = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'off'>('loading');
  const inApp = useMemo(() => isInAppBrowser(), []);
  const oneTapScheduled = useRef(false);

  useEffect(() => {
    if (clientId === null || inApp) {
      setState('off');
      if (inApp && clientId) track('signup.google_unavailable', { reason: 'in_app', page: window.location.pathname });
    }
  }, [clientId, inApp]);

  useEffect(() => {
    if (state !== 'loading') onAvailable?.(state === 'ready');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (error !== null) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (!clientId || inApp || !slot.current) return undefined;
    let cancelled = false;
    let oneTapTimer: number | undefined;
    const onCredential = async (credential: string, fromOneTap: boolean) => {
      if (fromOneTap) track('signup.google_onetap', { page: window.location.pathname });
      setBusy(true);
      setError(null);
      try {
        await loginWithGoogle(credential, () => setWelcomePending(true));
      } catch (caught) {
        setError(caught);
        setBusy(false);
      }
    };
    setupGoogle(clientId, (credential, fromOneTap) => void onCredential(credential, fromOneTap))
      .then((id) => {
        if (cancelled || !slot.current) return;
        // Desenhar de novo no mesmo lugar acumula botões: limpa antes.
        slot.current.replaceChildren();
        const width = Math.round(Math.min(400, Math.max(240, slot.current.offsetWidth)));
        id.renderButton(slot.current, {
          type: 'standard',
          // Caminho principal: azul cheio; com o formulário de e-mail aberto ou na entrada, contorno.
          theme: primary ? 'filled_blue' : 'outline',
          size: 'large',
          shape: 'rectangular',
          text: 'continue_with',
          logo_alignment: 'center',
          width,
          locale: 'pt-BR',
          click_listener: () => track('signup.google_clicked', { page: window.location.pathname }),
        });
        setState('ready');
        if (oneTap && status === 'guest' && oneTapAllowed() && !oneTapScheduled.current) {
          oneTapScheduled.current = true;
          // Não no instante em que a página abre: a pessoa primeiro vê onde está.
          oneTapTimer = window.setTimeout(() => {
            if (cancelled) return;
            markOneTapShown();
            id.prompt();
          }, 3000);
        }
      })
      .catch(() => {
        if (cancelled) return;
        track('signup.google_unavailable', { reason: 'load_failed', page: window.location.pathname });
        setState('off');
      });
    return () => {
      cancelled = true;
      if (oneTapTimer) window.clearTimeout(oneTapTimer);
      window.google?.accounts.id.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, inApp, primary]);

  if (state === 'off') return null;
  const errorText =
    error === null
      ? null
      : error instanceof ApiError && error.code === ACCOUNT_SUSPENDED
        ? null
        : errorMessage(error);
  const blocked = error instanceof ApiError && error.code === ACCOUNT_SUSPENDED;
  return (
    <div className="google-signin">
      {(errorText || blocked) && (
        <div ref={errorRef} tabIndex={-1} role="alert">
          {blocked ? <AccountBlockedNotice /> : <Notice tone="error">{errorText}</Notice>}
        </div>
      )}
      <div className="google-signin__slot" aria-busy={busy || undefined}>
        <div ref={slot} className="google-signin__button" />
        {busy && (
          <div role="status" aria-live="polite">
            <Spinner label="Entrando com o Google…" />
          </div>
        )}
      </div>
      {state === 'ready' && (
        <>
          <p className="google-signin__note">
            Do Google usamos só o seu nome e e-mail; nada é publicado na sua conta.
            {signup && (
              <>
                {' '}
                Ao continuar, você concorda com os <Link to="/termos">Termos de Uso</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.
              </>
            )}
          </p>
          <div className="divider-or" role="separator">
            <span>{divider}</span>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Cadastro com o Google como caminho principal: quando o botão do Google
 * está disponível, o formulário de e-mail fica recolhido atrás de "Criar
 * conta com e-mail" (três campos e regras de senha a menos na primeira
 * impressão). Sem o Google (desligado, navegador de app, falha), o
 * formulário já aparece aberto.
 */
export function SignupChoices({ autoFocus = true, submitLabel }: { autoFocus?: boolean; submitLabel?: string }) {
  const [google, setGoogle] = useState<boolean | null>(null);
  const [showEmail, setShowEmail] = useState(false);
  // Google lento para responder: não deixa a tela sem nada; abre o formulário.
  useEffect(() => {
    const timer = window.setTimeout(() => setShowEmail((current) => current || google === null), 2500);
    return () => window.clearTimeout(timer);
  }, [google]);
  const open = google === false || showEmail;
  return (
    <>
      {/* Com o formulário aberto, o "Criar conta" vira o botão principal e o aviso de termos fica só lá embaixo. */}
      <GoogleSignIn oneTap signup={!open} primary={!open} divider={open ? 'ou com e-mail' : 'ou'} onAvailable={setGoogle} />
      {open ? (
        <RegisterForm autoFocus={autoFocus && google === false ? true : showEmail} {...(submitLabel ? { submitLabel } : {})} />
      ) : (
        google === true && (
          <button
            type="button"
            className="btn btn--secondary btn--lg btn--block"
            onClick={() => {
              setShowEmail(true);
              track('signup.email_expanded', { page: window.location.pathname });
            }}
          >
            <Icon name="mail" size={18} /> Criar conta com e-mail
          </button>
        )
      )}
    </>
  );
}

type CredentialErrors = { name?: string; email?: string; password?: string };

/** O que dá para dizer antes de enviar. `creating` confere o tamanho mínimo. */
function credentialErrors({ name, email, password, creating = false }: { name?: string; email?: string; password: string; creating?: boolean }): CredentialErrors {
  const errors: CredentialErrors = {};
  if (name !== undefined && name.trim() === '') errors.name = 'Informe o seu nome.';
  const wrongEmail = email === undefined ? undefined : email.trim() === '' ? 'Informe o e-mail.' : checkEmail(email);
  if (wrongEmail) errors.email = wrongEmail;
  if (password === '') errors.password = creating ? 'Crie uma senha.' : 'Digite a senha.';
  else if (creating && password.length < 10) errors.password = 'A senha precisa ter pelo menos 10 caracteres.';
  return errors;
}

export function LoginPage({ brandSlug, aside, companyName }: { brandSlug?: string; aside?: BrandAside; companyName?: string | null }) {
  const googleOn = Boolean(useGoogleClientId());
  const { login } = useAuth();
  const brand = useBrand();
  const redirect = useRedirectIfAuthed();
  const location = useLocation();
  const [saved] = useState(readRememberedLogin);
  // Vindo do cadastro com um e-mail que já tem conta, o campo chega preenchido.
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? saved?.email ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(saved !== null);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<CredentialErrors>({});
  const [error, setError] = useState<string | null>(null);
  // Sessão que caiu por bloqueio da conta, ou login recusado pelo mesmo motivo.
  const [blocked, setBlocked] = useState(wasAccountBlocked);
  useEffect(() => clearAccountBlocked(), []);

  if (redirect) return redirect;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong = credentialErrors({ email, password });
    setFields(wrong);
    setError(null);
    setBlocked(false);
    if (Object.keys(wrong).length > 0) return focusFirstError();
    setBusy(true);
    try {
      await login(email.trim(), password);
      // Só depois de entrar: um login recusado não guarda nem apaga nada.
      applyRememberedLogin(remember, { email: email.trim() });
      if (brandSlug) {
        try {
          sessionStorage.setItem(BRAND_HINT_KEY, brandSlug);
        } catch {
          // sem sessionStorage: abre a última empresa usada
        }
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === ACCOUNT_SUSPENDED) {
        setBlocked(true);
        return;
      }
      setError(caught instanceof ApiError && caught.code === 'AUTH_ACCOUNT_LOCKED' && !caught.extra?.['retryAfterSeconds'] ? 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.' : errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout aside={aside} title="Entrar" subtitle={(brand?.displayName ?? companyName) ? `Acesse o estoque de ${brand?.displayName ?? companyName} com a sua conta.` : 'Entre com o Google ou com o e-mail e a senha.'} footer={<>Ainda não tem conta? <Link to="/criar-conta" state={location.state}>Criar conta grátis</Link></>}>
      {!brandSlug && <GoogleSignIn />}
      <form className="stack" onSubmit={submit} noValidate>
        {blocked && <AccountBlockedNotice />}
        {error && (
          <Notice tone="error">
            {error}
            {googleOn && ' Se você criou a conta com o Google, toque em “Continuar com o Google” acima.'}
          </Notice>
        )}
        <Field label="E-mail" error={fields.email} check={checkEmail}>
          <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" autoFocus={saved === null} required />
        </Field>
        <PasswordField value={password} onChange={setPassword} autoComplete="current-password" error={fields.password} />
        <label className="checkbox">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Lembrar meu e-mail
        </label>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <Link to="/esqueci-a-senha" style={{ textAlign: 'center', fontSize: 'var(--fs-supporting)' }}>Esqueci minha senha</Link>
      </form>
    </AuthLayout>
  );
}

/**
 * Conta bloqueada pelo suporte. Não diz o motivo (fica no painel) e oferece o
 * chat de suporte, que funciona sem login: a pessoa não tem outro caminho.
 */
function AccountBlockedNotice() {
  return (
    <Notice
      tone="error"
      title="Esta conta foi bloqueada"
      action={
        <button type="button" className="btn btn--secondary btn--sm" onClick={openSupportChat}>
          Falar com o suporte
        </button>
      }
    >
      Não é possível entrar com ela. Se você acha que é um engano, fale com o suporte do Estoque Simples.
    </Notice>
  );
}

interface PublicBrand {
  active: boolean;
  slug: string | null;
  displayName: string | null;
  version: number;
  theme: BrandTheme | null;
  logo: BrandLogo | null;
  loginTitle?: string | null;
  loginSubtitle?: string | null;
}

/**
 * `/<identificador>/entrar`: a MESMA tela de entrada, com o tema e o
 * logotipo da empresa por cima. A autenticação é a central do produto. Se o
 * identificador não existe, a empresa não tem direito ao recurso ou algo
 * falha, a pessoa vê a tela padrão (sem aviso: de fora, tudo isso é igual).
 */
export function BrandedLoginPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const { status } = useAuth();
  const query = useQuery({
    queryKey: ['public-brand', slug],
    // Sem sessão e sem renovar token: é uma rota pública. Qualquer falha = tela padrão.
    queryFn: async (): Promise<PublicBrand | null> => {
      try {
        const response = await fetch(`/v1/public/brand/${encodeURIComponent(slug)}`, { headers: { accept: 'application/json' } });
        return response.ok ? ((await response.json()) as PublicBrand) : null;
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
  const data = query.data;
  // `active`: aplica cores e logotipo. Sem eles, a página da empresa existe do mesmo
  // jeito (plano em dia, identificador salvo): visual padrão com o nome dela.
  const active = !!data?.active && !!data.slug;
  const page = !!data?.slug && !!data.displayName;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (!data) return;
    // Identificador antigo: segue para o atual.
    if (page && data.slug && data.slug !== slug) navigate(`/${data.slug}/entrar`, { replace: true });
    if (!active) {
      clearPublicBrand();
      return;
    }
    setBrand({ eligible: true, active: true, slug: data.slug, version: data.version, displayName: data.displayName, loginPath: `/${data.slug}/entrar`, theme: data.theme, logo: data.logo }, 'public');
    track('brand.login_viewed');
  }, [data, active, page, slug, navigate]);

  // Ao sair da tela sem ter entrado, a marca pública não vaza para as outras telas.
  useEffect(() => () => {
    if (statusRef.current !== 'authed') clearPublicBrand();
  }, []);

  if (query.isLoading) return <FullScreenLoading />;
  // Texto do lado colorido: o que a empresa escreveu em /app/marca ou, por padrão, o nome dela.
  const aside = page && data ? { title: data.loginTitle || data.displayName || 'Estoque Simples', subtitle: data.loginSubtitle || DEFAULT_BRAND_LOGIN_SUBTITLE } : undefined;
  return <LoginPage brandSlug={page ? (data?.slug ?? slug) : undefined} aside={aside} companyName={page ? data?.displayName : null} />;
}

/**
 * Formulário de cadastro, o mesmo em /criar-conta e na página dos anúncios
 * (/comece). `signup.started` sai na **primeira digitação** em qualquer campo
 * (nos dois lugares), para a métrica valer igual: abrir a página não conta.
 */
export function RegisterForm({ autoFocus = true, submitLabel = 'Criar conta' }: { autoFocus?: boolean; submitLabel?: string }) {
  const { register } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [fields, setFields] = useState<CredentialErrors>({});
  const started = useRef(false);

  const markStarted = () => {
    if (started.current) return;
    started.current = true;
    track('signup.started', { page: window.location.pathname });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    markStarted();
    if (busy) return;
    const wrong = credentialErrors({ name, email, password, creating: true });
    setFields(wrong);
    setError(null);
    if (Object.keys(wrong).length > 0) return focusFirstError();
    setBusy(true);
    setWelcomePending(true);
    try {
      await register(name.trim(), email.trim(), password);
    } catch (caught) {
      setWelcomePending(false);
      const inUse = caught instanceof ApiError && caught.code === 'AUTH_EMAIL_IN_USE';
      const refused = splitServerError(caught, ['name', 'email', 'password'] as const);
      setFields(inUse ? {} : refused.fields);
      setError(inUse || refused.message ? (caught as Error) : null);
      if (!refused.message) focusFirstError();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={submit} onInputCapture={markStarted} noValidate>
      {error && (
        <Notice tone="error">
          {error instanceof ApiError && error.code === 'AUTH_EMAIL_IN_USE' ? (
            <>
              Já existe uma conta com este e-mail.{' '}
              <Link to="/entrar" state={{ email: email.trim() }} className="notice__link">
                Entrar com ele
              </Link>
            </>
          ) : (
            errorMessage(error)
          )}
        </Notice>
      )}
      <Field label="Seu nome" error={fields.name}>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={120} autoFocus={autoFocus} required />
      </Field>
      <Field label="E-mail" error={fields.email} check={checkEmail}>
        <input className="input" type="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
      </Field>
      <PasswordField value={password} onChange={setPassword} autoComplete="new-password" error={fields.password} />
      <PasswordRules password={password} email={email} />
      <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
        {busy ? 'Criando…' : submitLabel}
      </button>
      <p className="caption" style={{ textAlign: 'center' }}>
        Ao criar a conta, você declara ter lido e concordado com os <Link to="/termos">Termos de Uso</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.
      </p>
    </form>
  );
}

export function RegisterPage() {
  const redirect = useRedirectIfAuthed();
  if (redirect) return redirect;
  return (
    <AuthLayout title="Criar conta" subtitle="Grátis, sem cartão. Seu estoque fica guardado na nuvem." footer={<>Já tem conta? <Link to="/entrar">Entrar</Link></>}>
      <SignupChoices />
    </AuthLayout>
  );
}

/** Página dos anúncios: o mesmo redirecionamento de quem já entrou (vai para as boas-vindas ou o estoque). */
export { useRedirectIfAuthed };

const SEGMENT_OPTIONS: Array<{ key: string; label: string; example: string }> = [
  { key: 'salao', label: 'Salão de beleza', example: 'Salão da Ana' },
  { key: 'roupas', label: 'Loja de roupas', example: 'Moda da Carla' },
  { key: 'mercearia', label: 'Mercearia', example: 'Mercearia São José' },
  { key: 'cosmeticos', label: 'Cosméticos', example: 'Beleza & Cia' },
  { key: 'outro', label: 'Outro', example: 'Loja do Bairro' },
];

/**
 * Primeira tela depois do cadastro web: só o nome da empresa, sem menu nem
 * avisos. A empresa já existe ("Minha empresa", criada pela API no
 * cadastro), então "Pular" não trava ninguém; aqui ela só ganha o nome. Se a
 * visita não veio de um anúncio por segmento, a pessoa pode tocar no tipo de
 * negócio (opcional), que personaliza a dica do estoque vazio.
 *
 * Reversão combinada (docs/aquisicao-e-conversao.md): se `onboarding.viewed`
 * sem nenhum passo seguinte em 24 h passar de 10% com ≥ 30 cadastros, esta
 * tela sai e o nome passa a ser editado só no estoque.
 */
export function WelcomePage() {
  const { status, user, reloadUser } = useAuth();
  const fromGoogle = user?.signupMethod === 'google';
  const noPassword = user?.hasPassword === false;
  // Do Google vêm nome e e-mail: o nome fica em modo leitura, com "alterar".
  const [personName, setPersonName] = useState(user?.name ?? '');
  const [editingName, setEditingName] = useState(false);
  useEffect(() => {
    if (user && personName === '') setPersonName(user.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);
  // O app Android ainda entra só com e-mail e senha: quem veio pelo Google pode criar uma aqui.
  const [wantsPassword, setWantsPassword] = useState(false);
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const [appPassword, setAppPassword] = useState('');
  const { workspaces, loading, refresh, select } = useWorkspace();
  const navigate = useNavigate();
  const fromAd = originContent();
  const adSegment = fromAd && SEGMENT_OPTIONS.some((option) => option.key === fromAd) ? fromAd : null;
  const [segment, setSegment] = useState<string | null>(adSegment);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const viewed = useRef(false);

  const owned = workspaces.find((item) => item.isOwner) ?? workspaces[0] ?? null;

  useEffect(() => {
    setWelcomePending(false);
    if (status === 'authed' && !viewed.current) {
      viewed.current = true;
      track('onboarding.viewed', { segment: adSegment, method: fromGoogle ? 'google' : 'email' });
    }
  }, [status, adSegment, fromGoogle]);

  useEffect(() => {
    if (error !== null) errorRef.current?.focus();
  }, [error]);

  if (status === 'loading' || (status === 'authed' && loading)) return <FullScreenLoading />;
  if (status !== 'authed') return <Navigate to="/entrar" replace />;

  const example = SEGMENT_OPTIONS.find((option) => option.key === segment)?.example ?? 'Loja da Ana';
  const passwordError = error instanceof ApiError ? error.details.filter((detail) => detail.field === 'newPassword').map((detail) => detail.message).join(' ') || undefined : undefined;

  /** Salva o que foi preenchido (nome da pessoa, senha do app, nome da empresa) e abre o estoque. */
  const save = async (withCompany: boolean) => {
    if (busy) return;
    const chosen = withCompany ? name.trim() : '';
    setChosenSegment(adSegment ? null : segment);
    setBusy(true);
    setError(null);
    try {
      if (fromGoogle && personName.trim() && personName.trim() !== user?.name) {
        await api.patch('/v1/me', { name: personName.trim() });
      }
      if (noPassword && wantsPassword && appPassword) {
        await api.post('/v1/auth/change-password', { newPassword: appPassword, revokeOtherSessions: false });
      }
      if (chosen && owned && chosen !== owned.name) await api.patch(`/v1/workspaces/${owned.id}`, { name: chosen });
      await Promise.all([refresh(), reloadUser().catch(() => undefined)]);
      track(chosen ? 'onboarding.name_set' : 'onboarding.name_skipped', { segment, method: fromGoogle ? 'google' : 'email' });
      if (owned) select(owned.id);
      navigate(takeAfterWelcome() ?? '/app/estoque?primeiro=1', { replace: true });
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(true);
  };

  const first = user?.name.trim().split(/\s+/)[0];
  return (
    <AuthLayout
      title={first ? `Boas-vindas, ${first}!` : 'Boas-vindas!'}
      subtitle={fromGoogle ? 'Sua conta foi criada com o Google. Falta só o nome da empresa.' : 'Sua conta está pronta. Só uma pergunta antes de começar.'}
    >
      <form className="stack" onSubmit={submit}>
        {error !== null && !passwordError && (
          <div ref={errorRef} tabIndex={-1} role="alert">
            <Notice tone="error">{errorMessage(error)}</Notice>
          </div>
        )}
        {fromGoogle && user && (
          <div className="welcome-account">
            <span className="welcome-account__icon">{GOOGLE_G}</span>
            <span className="welcome-account__who">
              <strong>Conta Google conectada</strong>
              {editingName ? null : (
                <span className="welcome-account__email">
                  {personName || user.name} · {user.email}
                </span>
              )}
            </span>
            {!editingName && (
              <button type="button" className="btn btn--link btn--sm" onClick={() => setEditingName(true)} aria-label="Alterar o seu nome">
                alterar
              </button>
            )}
          </div>
        )}
        {fromGoogle && editingName && (
          <Field label="Seu nome">
            <input className="input" value={personName} onChange={(event) => setPersonName(event.target.value)} maxLength={120} autoComplete="name" autoFocus />
          </Field>
        )}
        <Field label="Nome da empresa (opcional)" hint={`Pode ser o nome da loja, do salão ou o seu. Ex.: ${example}. Dá para mudar depois.`}>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus={!editingName} enterKeyHint="go" />
        </Field>
        {!adSegment && (
          <fieldset className="segment-field">
            <legend className="field__label">Tipo de negócio (opcional)</legend>
            <div className="segment-picker">
              {SEGMENT_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={`segment-picker__chip${segment === option.key ? ' segment-picker__chip--active' : ''}`}
                  aria-pressed={segment === option.key}
                  onClick={() => setSegment(segment === option.key ? null : option.key)}
                >
                  {segment === option.key && <Icon name="check" size={15} />}
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {fromGoogle && noPassword && (
          <div className="welcome-app">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={wantsPassword}
                onChange={(event) => {
                  setWantsPassword(event.target.checked);
                  // Ao marcar, o próximo passo é a senha.
                  if (event.target.checked) window.setTimeout(() => document.querySelector<HTMLInputElement>('.welcome-app input[type="password"], .welcome-app input[autocomplete="new-password"]')?.focus(), 0);
                }}
              />
              Usa o aplicativo Android? Crie uma senha para entrar nele.
            </label>
            {wantsPassword && (
              <>
                <PasswordField label="Senha para o aplicativo" value={appPassword} onChange={setAppPassword} autoComplete="new-password" error={passwordError} />
                <PasswordRules password={appPassword} email={user?.email ?? ''} />
                <p className="caption">
                  No app, entre com <strong>{user?.email}</strong> e esta senha. Na web, você continua entrando com o Google.
                </p>
                {isAndroid && (
                  <a className="btn btn--secondary btn--block" href={`https://play.google.com/store/apps/details?id=br.com.gameloop.estoquesimples&referrer=${encodeURIComponent('utm_source=site&utm_medium=cadastro')}`} target="_blank" rel="noopener noreferrer">
                    Baixar o app na Google Play
                  </a>
                )}
              </>
            )}
          </div>
        )}
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          {busy ? 'Salvando…' : 'Começar'}
        </button>
        {fromGoogle && (
          <p className="caption" style={{ textAlign: 'center' }}>
            Ao continuar, você concorda com os <Link to="/termos">Termos de Uso</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.
          </p>
        )}
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | undefined>(undefined);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong = email.trim() === '' ? 'Informe o e-mail da conta.' : checkEmail(email);
    setEmailError(wrong);
    setError(null);
    if (wrong) return focusFirstError();
    setBusy(true);
    try {
      await api.post('/v1/auth/forgot-password', { email: email.trim() }, { auth: false });
      setSent(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Redefinir senha" subtitle="Enviamos um link para o seu e-mail." footer={<Link to="/entrar">Voltar para a entrada</Link>}>
      {sent ? (
        <Notice tone="success" title="Confira seu e-mail">
          Se houver uma conta com <strong>{email}</strong>, o link para criar uma nova senha chega em instantes. Ele vale por 30 minutos.
          <br />
          Não chegou? Olhe a caixa de spam ou{' '}
          <button type="button" className="link-button" onClick={() => setSent(false)}>confira o e-mail e envie de novo</button>.
        </Notice>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          {error && <Notice tone="error">{error}</Notice>}
          <Field label="E-mail da conta" error={emailError} check={checkEmail}>
            <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" autoFocus required />
          </Field>
          <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
            {busy ? 'Enviando…' : 'Enviar link'}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get('token') ?? '');
  useStripTokenFromUrl();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [done, setDone] = useState(false);
  const [tokenError, setTokenError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong = credentialErrors({ password, creating: true });
    const missing = token.trim() === '' ? 'Cole o código que chegou por e-mail.' : undefined;
    setTokenError(missing);
    setPasswordError(wrong.password);
    setError(null);
    if (missing || wrong.password) return focusFirstError();
    setBusy(true);
    try {
      await api.post('/v1/auth/reset-password', { token: token.trim(), newPassword: password }, { auth: false });
      setDone(true);
    } catch (caught) {
      const refused = splitServerError(caught, ['password'] as const, { newPassword: 'password' });
      setPasswordError(refused.fields.password);
      setError(refused.message ? (caught as Error) : null);
      if (!refused.message) focusFirstError();
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthLayout title="Senha redefinida">
        <Notice tone="success">Sua senha foi trocada e as sessões abertas foram encerradas.</Notice>
        <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => navigate('/entrar')}>Entrar com a nova senha</button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Criar nova senha" footer={<Link to="/entrar">Voltar para a entrada</Link>}>
      <form className="stack" onSubmit={submit} noValidate>
        {error && (
          <Notice tone="error" action={error instanceof ApiError && error.status >= 400 && error.status < 500 ? <Link to="/esqueci-a-senha" className="btn btn--secondary btn--sm">Pedir outro link</Link> : undefined}>
            {errorMessage(error)}
          </Notice>
        )}
        {!params.get('token') && (
          <Field label="Código recebido por e-mail" error={tokenError}>
            <input className="input mono" value={token} onChange={(event) => setToken(event.target.value)} required />
          </Field>
        )}
        <PasswordField label="Nova senha" value={password} onChange={setPassword} autoComplete="new-password" error={passwordError} />
        <PasswordRules password={password} email="" />
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar nova senha'}
        </button>
      </form>
    </AuthLayout>
  );
}

/** Aberta pelo link do e-mail de confirmação. */
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { status, reloadUser } = useAuth();
  const [token] = useState(() => params.get('token'));
  useStripTokenFromUrl();
  const [state, setState] = useState<'working' | 'done' | 'error'>('working');
  const [message, setMessage] = useState('');
  // Sem rede o link continua bom: dá para tentar de novo; recusado, só pedindo outro.
  const [temporary, setTemporary] = useState(false);
  const sent = useRef(false);

  useEffect(() => {
    if (state !== 'working' || !token || sent.current || status === 'loading') return;
    sent.current = true;
    api
      .post('/v1/auth/verify-email', { token }, { auth: false })
      .then(async () => {
        if (status === 'authed') await reloadUser().catch(() => undefined);
        setState('done');
      })
      .catch((error: unknown) => {
        setTemporary(!(error instanceof ApiError) || error.status === 0 || error.status >= 500 || error.status === 429);
        setMessage(errorMessage(error));
        setState('error');
        sent.current = false;
      });
  }, [state, token, status, reloadUser]);

  return (
    <AuthLayout title="Confirmação de e-mail">
      {!token ? (
        <Notice tone="error">O link está incompleto. Abra de novo pelo e-mail que enviamos.</Notice>
      ) : state === 'working' ? (
        <Spinner label="Confirmando…" />
      ) : state === 'done' ? (
        <Notice tone="success" title="E-mail confirmado">Agora você pode convidar pessoas e recuperar a senha por este endereço.</Notice>
      ) : (
        <Notice tone="error" title="Não foi possível confirmar" action={temporary ? <button type="button" className="btn btn--secondary btn--sm" onClick={() => setState('working')}>Tentar de novo</button> : undefined}>
          {message}
          {!temporary && ' Peça um novo e-mail de confirmação em Minha conta.'}
        </Notice>
      )}
      <Link className="btn btn--primary btn--lg btn--block" to={status === 'authed' ? '/app' : '/entrar'}>
        {status === 'authed' ? 'Ir para o estoque' : 'Entrar'}
      </Link>
    </AuthLayout>
  );
}

/** Aceite de convite: quem tem conta entra nela; quem não tem cria a senha aqui. */
export function InvitePage() {
  const { token = '' } = useParams();
  const { status, user, login, reloadUser, logout } = useAuth();
  const workspace = useWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [fields, setFields] = useState<CredentialErrors>({});

  const preview = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<InvitePreview>(`/v1/invites/${encodeURIComponent(token)}`, undefined, { auth: false }),
    retry: false,
  });

  if (status === 'loading' || preview.isLoading) return <FullScreenLoading />;

  const lost = preview.error instanceof ApiError && preview.error.status !== 0 && preview.error.status < 500 && preview.error.status !== 429;
  if (!preview.data && !lost) {
    return (
      <AuthLayout title="Não foi possível abrir o convite">
        <Notice tone="error">{errorMessage(preview.error)}</Notice>
        <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => void preview.refetch()} disabled={preview.isFetching}>
          {preview.isFetching ? 'Tentando…' : 'Tentar de novo'}
        </button>
      </AuthLayout>
    );
  }
  if (preview.error || !preview.data) {
    return (
      <AuthLayout title="Convite indisponível">
        <Notice tone="error">{errorMessage(preview.error)}</Notice>
        <p className="muted">Peça a quem convidou para enviar um novo convite.</p>
        <Link className="btn btn--secondary btn--block" to="/entrar">Ir para a entrada</Link>
      </AuthLayout>
    );
  }

  const invite = preview.data;
  const sameAccount = user?.email.toLowerCase() === invite.email.toLowerCase();

  const finish = async (workspaceId: string) => {
    // O papel mudou: o token em uso descreve permissões antigas.
    await sessionApi.renew();
    await reloadUser().catch(() => undefined);
    await workspace.refresh();
    workspace.select(workspaceId);
    navigate('/app/estoque', { replace: true });
  };

  const accept = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong = !invite.hasAccount ? credentialErrors({ name, password, creating: true }) : status !== 'authed' ? credentialErrors({ password }) : {};
    setFields(wrong);
    setError(null);
    if (Object.keys(wrong).length > 0) return focusFirstError();
    setBusy(true);
    try {
      if (invite.hasAccount && status !== 'authed') {
        await login(invite.email, password);
      }
      const result = await sessionApi.acceptInvite(token, invite.hasAccount ? undefined : { name: name.trim(), password });
      await finish(result.workspaceId);
    } catch (caught) {
      const refused = splitServerError(caught, ['name', 'password'] as const);
      setFields(refused.fields);
      setError(refused.message ? (caught as Error) : null);
      if (!refused.message) focusFirstError();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={`Convite para ${invite.workspaceName}`}
      subtitle={<>Você entra como <strong>{ROLE_LABEL[invite.roleKey] ?? invite.roleKey}</strong>. O convite é para <strong>{invite.email}</strong> e vale até {fmtDate(invite.expiresAt)}.</>}
    >
      {status === 'authed' && !sameAccount ? (
        <>
          <Notice tone="warning">Você está na conta <strong>{user?.email}</strong>, mas o convite é para outro e-mail.</Notice>
          <button type="button" className="btn btn--secondary btn--block" onClick={() => void logout()}>Sair e entrar com {invite.email}</button>
        </>
      ) : (
        <form className="stack" onSubmit={accept} noValidate>
          {error && <Notice tone="error">{errorMessage(error)}</Notice>}
          {status !== 'authed' && invite.hasAccount && (
            <>
              <p className="muted">Já existe uma conta com este e-mail. Digite a senha dela para aceitar.</p>
              <PasswordField value={password} onChange={setPassword} autoComplete="current-password" error={fields.password} />
            </>
          )}
          {!invite.hasAccount && (
            <>
              <Field label="Seu nome" error={fields.name}>
                <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={120} autoFocus required />
              </Field>
              <PasswordField label="Crie uma senha" value={password} onChange={setPassword} autoComplete="new-password" error={fields.password} />
              <PasswordRules password={password} email={invite.email} />
            </>
          )}
          <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
            {busy ? 'Entrando…' : 'Aceitar convite'}
          </button>
          <p className="caption" style={{ textAlign: 'center' }}>
            Ao continuar, você concorda com os <Link to="/termos">Termos de Uso</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.
          </p>
        </form>
      )}
    </AuthLayout>
  );
}

/** Destinos que o app pode pedir ao abrir a web (nada fora da área interna). */
function safeAppPath(value: string | null): string {
  if (!value || !value.startsWith('/app') || value.startsWith('//') || /[\\\s]/.test(value)) return '/app';
  return value;
}

/**
 * "Abrir na web" do app: o app manda um código de uso único no fragmento da
 * URL (#codigo=…&para=/app/plano&empresa=…). O fragmento é lido e apagado da
 * barra de endereço na hora — não fica no histórico nem vai para servidor
 * nenhum — e o código vira uma sessão web desta mesma pessoa.
 */
export function AppHandoffPage() {
  const { status, loginWithAppCode } = useAuth();
  const navigate = useNavigate();
  const [params] = useState(() => new URLSearchParams(window.location.hash.replace(/^#/, '')));
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Some da barra (e do histórico) antes de qualquer outra coisa.
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    if (status === 'loading' || started.current) return;
    started.current = true;
    const code = params.get('codigo');
    if (!code) {
      setError('O link está incompleto. Abra a versão web de novo pelo app.');
      return;
    }
    const workspaceId = params.get('empresa');
    if (workspaceId && /^[0-9a-f-]{36}$/i.test(workspaceId)) {
      try {
        localStorage.setItem('es_web_workspace', workspaceId);
      } catch {
        // sem armazenamento: abre na primeira empresa da conta
      }
    }
    loginWithAppCode(code)
      .then(() => {
        navigate(safeAppPath(params.get('para')), { replace: true });
      })
      .catch((reason: unknown) => setError(errorMessage(reason)));
  }, [status, params, loginWithAppCode, navigate]);

  if (!error) return <FullScreenLoading />;
  return (
    <AuthLayout title="Não foi possível entrar" subtitle="O acesso que veio do app vale por 2 minutos e uma vez só.">
      <Notice tone="error">{error}</Notice>
      <Link className="btn btn--primary btn--lg btn--block" to={status === 'authed' ? '/app' : '/entrar'}>
        {status === 'authed' ? 'Ir para o estoque' : 'Entrar com e-mail e senha'}
      </Link>
    </AuthLayout>
  );
}
