import { lazy, Suspense, type ComponentType } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router-dom';

import { useAuth } from './auth/AuthProvider';
import { Shell } from './components/Shell';
import { CookieConsent } from './components/CookieConsent';
import { SessionExpired } from './components/SessionExpired';
import { RouteError } from './components/RouteError';
import { UnsavedGuard } from './components/UnsavedGuard';
import { Empty, LoadError, Skeleton } from './components/ui';
import { importPage, pageFromNewVersion } from './lib/chunks';
import { LoginPage } from './pages/LoginPage';

/** Cada tela é baixada quando aberta: entrar no painel não carrega as trinta. */
const page = <T extends object>(loader: () => Promise<T>, name: keyof T) =>
  lazy(() =>
    importPage(loader).then((module) => {
      const Component = module?.[name] as unknown as ComponentType | undefined;
      // Arquivo de outra versão, sem a tela esperada (ver `lib/chunks.ts`).
      if (typeof Component !== 'function') return pageFromNewVersion<{ default: ComponentType }>();
      return { default: Component };
    }),
  );

const AdminsPage = page(() => import('./pages/AdminsPage'), 'AdminsPage');
const AnalyticsPage = page(() => import('./pages/AnalyticsPage'), 'AnalyticsPage');
const AuditPage = page(() => import('./pages/AuditPage'), 'AuditPage');
const ErrorsPage = page(() => import('./pages/ErrorsPage'), 'ErrorsPage');
const EventsPage = page(() => import('./pages/EventsPage'), 'EventsPage');
const BlogEditorPage = page(() => import('./pages/BlogEditorPage'), 'BlogEditorPage');
const BlogPage = page(() => import('./pages/BlogPage'), 'BlogPage');
const CouponDetailPage = page(() => import('./pages/CouponsPage'), 'CouponDetailPage');
const CouponsPage = page(() => import('./pages/CouponsPage'), 'CouponsPage');
const HelpPage = page(() => import('./pages/HelpPage'), 'HelpPage');
const LifecyclePage = page(() => import('./pages/LifecyclePage'), 'LifecyclePage');
const SecurityPage = page(() => import('./pages/SecurityPage'), 'SecurityPage');
const OpsPage = page(() => import('./pages/OpsPage'), 'OpsPage');
const JobRunPage = page(() => import('./pages/JobRunPage'), 'JobRunPage');
const OverviewPage = page(() => import('./pages/OverviewPage'), 'OverviewPage');
const PlansPage = page(() => import('./pages/PlansPage'), 'PlansPage');
const CampaignDetailPage = page(() => import('./pages/NotificationsPage'), 'CampaignDetailPage');
const NotificationsPage = page(() => import('./pages/NotificationsPage'), 'NotificationsPage');
const ReviewsPage = page(() => import('./pages/ReviewsPage'), 'ReviewsPage');
const AiPage = page(() => import('./pages/AiPage'), 'AiPage');
const SubscriptionDetailPage = page(() => import('./pages/SubscriptionDetailPage'), 'SubscriptionDetailPage');
const SupportPage = page(() => import('./pages/SupportPage'), 'SupportPage');
const TicketDetailPage = page(() => import('./pages/SupportPage'), 'TicketDetailPage');
const SubscriptionsPage = page(() => import('./pages/SubscriptionsPage'), 'SubscriptionsPage');
const UserDetailPage = page(() => import('./pages/UserDetailPage'), 'UserDetailPage');
const UsersPage = page(() => import('./pages/UsersPage'), 'UsersPage');
const WorkspaceDetailPage = page(() => import('./pages/WorkspaceDetailPage'), 'WorkspaceDetailPage');
const WorkspacesPage = page(() => import('./pages/WorkspacesPage'), 'WorkspacesPage');

const ForcedSecurityPage = lazy(() => importPage(() => import('./pages/SecurityPage')).then((module) => ({ default: () => <module.SecurityPage forced /> })));

function PageLoading() {
  return (
    <div className="page">
      <Skeleton lines={6} height={18} />
    </div>
  );
}

function RequireAuth() {
  const { admin, loading, failure, expired, retry } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100vh' }} className="muted">
        Carregando…
      </div>
    );
  }
  if (!admin && failure) {
    return (
      <div className="page page--narrow">
        <LoadError title="Não foi possível abrir o painel" error={failure} onRetry={retry} />
      </div>
    );
  }
  if (!admin) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  // Segundo fator obrigatório e ainda não cadastrado: só a tela de segurança.
  if (admin.mfaRequired && !admin.mfaEnabled) {
    return (
      <Suspense fallback={<PageLoading />}>
        <ForcedSecurityPage />
        <UnsavedGuard />
        {expired && <SessionExpired />}
      </Suspense>
    );
  }
  return (
    <>
      <Shell>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </Shell>
      <UnsavedGuard />
      <ScrollRestoration />
      <CookieConsent />
      {expired && <SessionExpired />}
    </>
  );
}

function NotFound() {
  return (
    <div className="page">
      <Empty icon="search" title="Página não encontrada">
        O endereço pode ter mudado ou estar incompleto.
        <div className="empty__actions">
          <Link to="/" className="btn btn--primary">
            Voltar ao início
          </Link>
        </div>
      </Empty>
    </div>
  );
}

export const router = createBrowserRouter(
  [
    { path: '/login', element: <LoginPage />, errorElement: <RouteError /> },
    {
      element: <RequireAuth />,
      errorElement: <RouteError />,
      children: [
        {
          // Erro de uma tela fica dentro da moldura: o menu continua funcionando.
          errorElement: <RouteError />,
          children: [
            { path: '/', element: <OverviewPage /> },
            { path: '/usuarios', element: <UsersPage /> },
            { path: '/usuarios/:userId', element: <UserDetailPage /> },
            { path: '/empresas', element: <WorkspacesPage /> },
            { path: '/empresas/:workspaceId', element: <WorkspaceDetailPage /> },
            { path: '/assinaturas', element: <SubscriptionsPage /> },
            { path: '/assinaturas/:subscriptionId', element: <SubscriptionDetailPage /> },
            { path: '/cupons', element: <CouponsPage /> },
            { path: '/cupons/:couponId', element: <CouponDetailPage /> },
            { path: '/planos', element: <PlansPage /> },
            { path: '/suporte', element: <SupportPage /> },
            { path: '/suporte/:ticketId', element: <TicketDetailPage /> },
            { path: '/avaliacoes', element: <ReviewsPage /> },
            { path: '/ia', element: <AiPage /> },
            { path: '/notificacoes', element: <NotificationsPage /> },
            { path: '/emails', element: <LifecyclePage /> },
            { path: '/notificacoes/:campaignId', element: <CampaignDetailPage /> },
            { path: '/analytics', element: <AnalyticsPage /> },
            { path: '/eventos', element: <EventsPage /> },
            { path: '/erros', element: <ErrorsPage /> },
            { path: '/auditoria', element: <AuditPage /> },
            { path: '/operacao', element: <OpsPage /> },
            { path: '/operacao/tarefas/:jobId', element: <JobRunPage /> },
            { path: '/administradores', element: <AdminsPage /> },
            { path: '/blog', element: <BlogPage /> },
            { path: '/blog/novo', element: <BlogEditorPage /> },
            { path: '/blog/:postId', element: <BlogEditorPage /> },
            { path: '/ajuda', element: <HelpPage /> },
            { path: '/seguranca', element: <SecurityPage /> },
            { path: '*', element: <NotFound /> },
          ],
        },
      ],
    },
  ],
  { basename: '/admin' },
);
