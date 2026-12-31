import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router-dom';

import { AppShell, CloudGate, FullScreenLoading, PageLoading } from './components/AppShell';
import { RouteError } from './components/RouteError';
import { SupportChat } from './components/SupportChat';
import { importPage, pageFromNewVersion } from './lib/chunks';
import { scrollKey } from './lib/scroll-key';
import { resetZoom } from './lib/viewport';
import { ensureServiceWorker, listenToServiceWorker, refreshPushSubscription } from './lib/web-push';
import { useAuth } from './auth/AuthProvider';
import { CookieConsent } from './components/CookieConsent';
import './styles/pages-blog.css';
import { captureFirstTouch, installPlayClickTracking, reportLifecycleClick, sendEntryViewed } from './lib/attribution';
import { bootGa, installGaClickTracking } from './lib/ga';
import { captureCouponFromUrl } from './lib/promo';

/**
 * Rotas. As telas internas são carregadas sob demanda: quem só visita a
 * página inicial ou a de entrada não baixa o código do estoque.
 */
const page = <T extends object>(loader: () => Promise<T>, name: keyof T) =>
  lazy(() =>
    importPage(loader).then((module) => {
      const Component = module?.[name] as unknown as ComponentType | undefined;
      // O arquivo baixou, mas não trouxe a tela: aba antiga apontando para um
      // nome de arquivo que outro deploy já substituiu. Sem isto o React
      // estoura um erro de render ("reading 'default'") e a pessoa vê a tela
      // de erro — recarregar devolve a versão nova, como no caso em que a
      // própria importação falha.
      if (typeof Component !== 'function') return pageFromNewVersion<{ default: ComponentType }>();
      return { default: Component };
    }),
  );

const StockPage = page(() => import('./pages/StockPage'), 'StockPage');
const HistoryPage = page(() => import('./pages/HistoryPage'), 'HistoryPage');
const ReportsPage = page(() => import('./pages/ReportsPage'), 'ReportsPage');
const AnalysisPage = page(() => import('./pages/AnalysisPage'), 'AnalysisPage');
const ImportExportPage = page(() => import('./pages/ImportExportPage'), 'ImportExportPage');
const ConflictsPage = page(() => import('./pages/ConflictsPage'), 'ConflictsPage');
const ExpiryPage = page(() => import('./pages/ExpiryPage'), 'ExpiryPage');
const LoansPage = page(() => import('./pages/LoansPage'), 'LoansPage');
const VehiclesPage = page(() => import('./pages/VehiclesPage'), 'VehiclesPage');
const CustomersPage = page(() => import('./pages/CustomersPage'), 'CustomersPage');
const OptionsPage = page(() => import('./pages/OptionsPage'), 'OptionsPage');
const WhatsNewPage = page(() => import('./pages/WhatsNewPage'), 'WhatsNewPage');
const TeamPage = page(() => import('./pages/TeamPage'), 'TeamPage');
const BrandPage = page(() => import('./pages/BrandPage'), 'BrandPage');
const PlanPage = page(() => import('./pages/PlanPage'), 'PlanPage');
const NotificationsPage = page(() => import('./pages/NotificationsPage'), 'NotificationsPage');
const SupportPage = page(() => import('./pages/SupportPage'), 'SupportPage');
const SupportNewPage = page(() => import('./pages/SupportPage'), 'SupportNewPage');
const SupportTicketPage = page(() => import('./pages/SupportPage'), 'SupportTicketPage');
const AccountPage = page(() => import('./pages/AccountPage'), 'AccountPage');
const CompaniesPage = page(() => import('./pages/CompaniesPage'), 'CompaniesPage');
const LegalPage = page(() => import('./pages/LegalPage'), 'LegalPage');
// As telas de conta também ficam fora do pacote inicial: a página inicial
// (a mais visitada) não precisa delas para pintar.
// A API entrega a página inicial pronta (landing.html); aqui ela só aparece ao
// navegar por dentro da aplicação.
const LandingPage = page(() => import('./pages/LandingPage'), 'LandingPage');
const LoginPage = page(() => import('./pages/AuthPages'), 'LoginPage');
const BrandedLoginPage = page(() => import('./pages/AuthPages'), 'BrandedLoginPage');
const AppHandoffPage = page(() => import('./pages/AuthPages'), 'AppHandoffPage');
const BlogIndexPage = page(() => import('./pages/BlogPage'), 'BlogIndexPage');
const BlogPostPage = page(() => import('./pages/BlogPage'), 'BlogPostPage');
const RegisterPage = page(() => import('./pages/AuthPages'), 'RegisterPage');
const WelcomePage = page(() => import('./pages/AuthPages'), 'WelcomePage');
const ComecePage = page(() => import('./pages/ComecePage'), 'ComecePage');
const BlackFridayPage = page(() => import('./pages/BlackFridayPage'), 'BlackFridayPage');
const ForgotPasswordPage = page(() => import('./pages/AuthPages'), 'ForgotPasswordPage');
const ResetPasswordPage = page(() => import('./pages/AuthPages'), 'ResetPasswordPage');
const VerifyEmailPage = page(() => import('./pages/AuthPages'), 'VerifyEmailPage');
const InvitePage = page(() => import('./pages/AuthPages'), 'InvitePage');
const HelpPage = page(() => import('./pages/HelpPage'), 'HelpPage');
const PlatformsPage = page(() => import('./pages/PlatformsPage'), 'PlatformsPage');
const PublicPlatformsPage = page(() => import('./pages/PlatformsPage'), 'PublicPlatformsPage');
const PublicHelpPage = page(() => import('./pages/HelpPage'), 'PublicHelpPage');

const lazyPage = (Component: ComponentType, gated = false) => (
  <Suspense fallback={<PageLoading />}>
    {gated ? (
      <CloudGate>
        <Component />
      </CloudGate>
    ) : (
      <Component />
    )}
  </Suspense>
);

function NotFound({ inApp = false }: { inApp?: boolean }) {
  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: inApp ? '60vh' : '100dvh', padding: 24, textAlign: 'center' }}>
      <div className="stack">
        <h1 style={{ fontSize: 22 }}>Página não encontrada</h1>
        <p className="muted">O endereço pode ter mudado ou nunca ter existido.</p>
        {inApp ? <Link className="btn btn--primary" to="/app/estoque">Ir para o estoque</Link> : <a className="btn btn--primary" href="/">Ir para o início</a>}
      </div>
    </div>
  );
}

/**
 * Moldura de todas as rotas: a tela da vez e o chat de suporte por cima.
 *
 * O chat e a restauração de rolagem só entram depois do primeiro render: a
 * página inicial chega pré-renderizada só com a tela (`main.tsx` hidrata), e
 * qualquer nó a mais aqui faria o React descartar o HTML pronto.
 */
function Root() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // iPhone/iPad: a tela nova não herda o zoom que o Safari deu num campo da anterior.
  const { pathname, search } = useLocation();
  useEffect(() => {
    resetZoom();
  }, [pathname]);
  // `?cupom=BF26` em qualquer página fica guardado até o fim da campanha (ver lib/promo.ts).
  useEffect(() => {
    captureCouponFromUrl(search);
  }, [search]);

  // Avisos do web app: reenvia a inscrição (se ligada aqui) quando a sessão
  // muda, para ela ficar ligada à conta certa; e o toque numa notificação com
  // o app já aberto navega por aqui, sem recarregar a página.
  const { status } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    ensureServiceWorker();
  }, []);
  useEffect(() => {
    if (status !== 'loading') void refreshPushSubscription();
  }, [status]);
  // Google Analytics: carrega para quem já aceitou os cookies e mede os cliques das páginas públicas.
  useEffect(() => {
    captureFirstTouch();
    sendEntryViewed();
    reportLifecycleClick();
    bootGa();
    const stopGa = installGaClickTracking();
    const stopPlay = installPlayClickTracking();
    return () => {
      stopGa();
      stopPlay();
    };
  }, []);
  useEffect(
    () =>
      listenToServiceWorker((url) => {
        const target = new URL(url, window.location.origin);
        if (target.origin === window.location.origin) navigate(`${target.pathname}${target.search}`);
      }),
    [navigate],
  );
  return (
    <>
      <Outlet />
      {mounted && (
        <>
          {/* Tela nova começa no topo; voltar restaura onde a pessoa estava; link com
              #âncora vai até ela. Ver lib/scroll-key.ts. */}
          <ScrollRestoration getKey={scrollKey} />
          <SupportChat />
          <CookieConsent />
        </>
      )}
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <Root />,
    // Qualquer falha fora da área interna: tela cheia, com o caminho de volta.
    errorElement: <RouteError fullScreen />,
    children: [
      { path: '/', element: lazyPage(LandingPage) },
      { path: '/entrar', element: <Suspense fallback={<FullScreenLoading />}><LoginPage /></Suspense> },
      // Vindo do app ("Abrir na web"), já conectado: ver AppHandoffPage.
      { path: '/entrar/app', element: <Suspense fallback={<FullScreenLoading />}><AppHandoffPage /></Suspense> },
      // Entrada personalizada da empresa (identificadores reservados nunca chegam aqui: ver brand-rules.ts).
      { path: '/:slug/entrar', element: <Suspense fallback={<FullScreenLoading />}><BrandedLoginPage /></Suspense> },
      { path: '/criar-conta', element: <Suspense fallback={<FullScreenLoading />}><RegisterPage /></Suspense> },
      { path: '/comece', element: <Suspense fallback={<FullScreenLoading />}><ComecePage /></Suspense> },
      { path: '/black-friday', element: <Suspense fallback={<FullScreenLoading />}><BlackFridayPage /></Suspense> },
      { path: '/boas-vindas', element: <Suspense fallback={<FullScreenLoading />}><WelcomePage /></Suspense> },
      { path: '/esqueci-a-senha', element: <Suspense fallback={<FullScreenLoading />}><ForgotPasswordPage /></Suspense> },
      { path: '/redefinir-senha', element: <Suspense fallback={<FullScreenLoading />}><ResetPasswordPage /></Suspense> },
      { path: '/confirmar-email', element: <Suspense fallback={<FullScreenLoading />}><VerifyEmailPage /></Suspense> },
      { path: '/convite/:token', element: <Suspense fallback={<FullScreenLoading />}><InvitePage /></Suspense> },
      { path: '/termos', element: <Suspense fallback={<FullScreenLoading />}><LegalPage /></Suspense> },
      { path: '/privacidade', element: <Suspense fallback={<FullScreenLoading />}><LegalPage /></Suspense> },
      { path: '/ajuda', element: <Suspense fallback={<FullScreenLoading />}><PublicHelpPage /></Suspense> },
      { path: '/plataformas', element: <Suspense fallback={<FullScreenLoading />}><PublicPlatformsPage /></Suspense> },
      // Blog: a API entrega estas páginas já renderizadas (SEO); aqui a SPA assume.
      { path: '/blog', element: <Suspense fallback={<FullScreenLoading />}><BlogIndexPage /></Suspense> },
      { path: '/blog/:slug', element: <Suspense fallback={<FullScreenLoading />}><BlogPostPage /></Suspense> },
      {
        path: '/app',
        element: <AppShell />,
        children: [
          {
            // Falha de uma tela interna: o menu continua, só o miolo explica.
            errorElement: <RouteError />,
            children: [
              { index: true, element: <Navigate to="/app/estoque" replace /> },
              { path: 'estoque', element: lazyPage(StockPage, true) },
              { path: 'historico', element: lazyPage(HistoryPage, true) },
              { path: 'relatorios', element: lazyPage(ReportsPage, true) },
              { path: 'analise', element: lazyPage(AnalysisPage, true) },
              { path: 'importar', element: lazyPage(ImportExportPage, true) },
              { path: 'conflitos', element: lazyPage(ConflictsPage, true) },
              { path: 'validades', element: lazyPage(ExpiryPage, true) },
              { path: 'emprestimos', element: lazyPage(LoansPage, true) },
              { path: 'caminhoes', element: lazyPage(VehiclesPage, true) },
              { path: 'clientes', element: lazyPage(CustomersPage, true) },
              { path: 'clientes/:customerId', element: lazyPage(CustomersPage, true) },
              { path: 'opcoes', element: lazyPage(OptionsPage) },
              { path: 'equipe', element: lazyPage(TeamPage) },
              { path: 'plano', element: lazyPage(PlanPage) },
              { path: 'marca', element: lazyPage(BrandPage) },
              { path: 'notificacoes', element: lazyPage(NotificationsPage) },
              { path: 'ajuda', element: lazyPage(HelpPage) },
              { path: 'novidades', element: lazyPage(WhatsNewPage) },
              { path: 'plataformas', element: lazyPage(PlatformsPage) },
              { path: 'suporte', element: lazyPage(SupportPage) },
              { path: 'suporte/novo', element: lazyPage(SupportNewPage) },
              { path: 'suporte/:ticketId', element: lazyPage(SupportTicketPage) },
              { path: 'conta', element: lazyPage(AccountPage) },
              { path: 'empresas', element: lazyPage(CompaniesPage) },
              { path: '*', element: <NotFound inApp /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
