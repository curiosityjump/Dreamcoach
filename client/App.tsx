import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiRequestError } from '@/api/client';
import { AuthProvider } from '@/auth/AuthContext';
import { ToastProvider } from '@/components/toast';
import { GroupPage, GroupsPage } from '@/features/groups/GroupsPages';
import { GroupSessionPage } from '@/features/groups/GroupSessionPage';
import { PlanPage, PlansPage } from '@/features/groups/PlansPage';
import { AdminShell, AnyShell, BareShell, DreamerShell, RoleRedirect, StaffShell } from '@/app/Shell';
import { AppErrorBoundary, RouteErrorPage } from '@/app/ErrorPage';
import { RootLayout } from '@/app/RouteEffects';
import { WhoCanSeePage } from '@/app/WhoCanSeePage';
import { WHO_CAN_SEE_PATH } from '@/app/routes';
import { LoginPage } from '@/features/auth/LoginPage';
import { HomePage } from '@/features/dreamer/HomePage';
import { DreamsPage } from '@/features/dreamer/DreamsPage';
import { DreamDetailPage } from '@/features/dreamer/DreamDetailPage';
import { ActionsPage } from '@/features/dreamer/ActionsPage';
import { CarePage } from '@/features/dreamer/CarePage';
import { CategoryHistoryPage } from '@/features/dreamer/CategoryHistoryPage';
import { JournalPage } from '@/features/dreamer/JournalPage';
import { CheckInPage } from '@/features/dreamer/CheckInPage';
import { MySessionsPage } from '@/features/dreamer/MySessionsPage';
import { CoachDashboardPage } from '@/features/coach/CoachDashboardPage';
import { StaffDreamerPage } from '@/features/coach/StaffDreamerPage';
import { SessionWorkspacePage } from '@/features/coach/SessionWorkspacePage';
import { PresentPage } from '@/features/coach/PresentPage';
import { DirectorOverviewPage } from '@/features/director/DirectorOverviewPage';
import { DirectorDreamersPage } from '@/features/director/DirectorDreamersPage';
import { DirectorCoachPage } from '@/features/director/DirectorCoachPage';
import { NotFoundPage } from '@/features/shared/NotFoundPage';
import { AdminAssistantPage } from '@/features/admin/AdminAssistantPage';
import { JoinPage } from '@/features/auth/JoinPage';
import { SetupPage } from '@/features/auth/SetupPage';
import { OrgsPage } from '@/features/admin/OrgsPage';
import { PeoplePage } from '@/features/admin/PeoplePage';
import { AdminSurveysPage, SurveyBuilderPage, SurveyResultsPage } from '@/features/surveys/AdminSurveysPage';
import { IdeasPage, PrioritiesPage, ProjectBoardPage, ProjectsPage, ThinkOutLoudPage } from '@/features/team/TeamPages';
import { MyKpisPage, PersonKpisPage } from '@/features/kpis/KpiPages';
import { KpiTeamPage } from '@/features/kpis/KpiTeamPage';
import { KpiReviewPage } from '@/features/kpis/KpiReviewPage';
import { DataPage } from '@/features/data/DataPage';
import { SurveyComparePage } from '@/features/surveys/SurveyComparePage';
import { MySurveysPage, SurveyAnswerPage } from '@/features/surveys/MySurveysPage';
import { AskDataPage } from '@/features/insights/AskDataPage';
import { ExplorePage } from '@/features/insights/ExplorePage';
import { DirectorCreditsPage } from '@/features/credits/DirectorCreditsPage';
import { DirectorCreditPersonPage } from '@/features/credits/DirectorCreditPersonPage';
import { ProgramsPage } from '@/features/credits/ProgramsPage';
import { MyCreditsPage } from '@/features/credits/MyCreditsPage';
import { MyProgramPage } from '@/features/credits/MyProgramPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, refetchOnWindowFocus: true, retry: (count, err) => !(err instanceof ApiRequestError && [400, 401, 403, 404].includes(err.status)) && count < 2 },
  },
});

// A page that fails to render shows RouteErrorPage in its place; inside a shell the nav stays, to go elsewhere.
const pages = (children: RouteObject[]): RouteObject[] => [{ errorElement: <RouteErrorPage />, children }];

const router = createBrowserRouter([
  {
    // RootLayout: scroll, focus, tab title and toast housekeeping on every page change (app/RouteEffects).
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/demo', element: <LoginPage demo /> },
      { path: '/join/:token', element: <JoinPage /> },
      { path: '/setup', element: <SetupPage /> },
      {
        element: <AnyShell />,
        children: pages([
          { path: WHO_CAN_SEE_PATH, element: <WhoCanSeePage /> },
          { path: '/surveys', element: <MySurveysPage /> },
          { path: '/surveys/:surveyId', element: <SurveyAnswerPage /> },
          { path: '/groups', element: <GroupsPage /> },
          { path: '/groups/session/:sid', element: <GroupSessionPage /> },
          { path: '/groups/plans', element: <PlansPage /> },
          { path: '/groups/plans/:planId', element: <PlanPage /> },
          { path: '/groups/:groupId', element: <GroupPage /> },
        ]),
      },
      { path: '/', element: <RoleRedirect /> },
      {
        element: <DreamerShell />,
        children: pages([
          { path: '/home', element: <HomePage /> },
          { path: '/dreams', element: <DreamsPage /> },
          { path: '/dreams/:dreamId', element: <DreamDetailPage /> },
          { path: '/intentions', element: <ActionsPage /> },
          // Called Actions before intention items (#179): old links and bookmarks still arrive.
          { path: '/actions', element: <Navigate to="/intentions" replace /> },
          { path: '/care', element: <CarePage /> },
          { path: '/care/:category', element: <CategoryHistoryPage /> },
          { path: '/journal', element: <JournalPage /> },
          { path: '/check-in', element: <CheckInPage /> },
          { path: '/sessions', element: <MySessionsPage /> },
          { path: '/sessions/:sessionId', element: <MySessionsPage /> },
          { path: '/credits', element: <MyCreditsPage /> },
          { path: '/program', element: <MyProgramPage /> },
        ]),
      },
      {
        element: <StaffShell />,
        children: pages([
          { path: '/coach', element: <CoachDashboardPage /> },
          { path: '/dreamers/:dreamerId', element: <StaffDreamerPage /> },
          { path: '/dreamers/:dreamerId/:tab', element: <StaffDreamerPage /> },
          { path: '/dreamers/:dreamerId/session/:sessionId', element: <SessionWorkspacePage /> },
          { path: '/director', element: <DirectorOverviewPage /> },
          { path: '/director/dreamers', element: <DirectorDreamersPage /> },
          { path: '/director/coaches/:coachId', element: <DirectorCoachPage /> },
          { path: '/director/credits', element: <DirectorCreditsPage /> },
          { path: '/director/credits/:userId', element: <DirectorCreditPersonPage /> },
          { path: '/director/programs', element: <ProgramsPage /> },
          { path: '/director/programs/:programId', element: <ProgramsPage /> },
          { path: '/projects', element: <ProjectsPage /> },
          { path: '/projects/think', element: <ThinkOutLoudPage /> },
          { path: '/projects/ideas', element: <IdeasPage /> },
          { path: '/projects/priorities', element: <PrioritiesPage /> },
          { path: '/projects/:projectId', element: <ProjectBoardPage /> },
          { path: '/director/data', element: <Navigate to="/admin/data" replace /> },
          { path: '/director/insights', element: <AskDataPage /> },
          { path: '/director/explore', element: <ExplorePage /> },
          { path: '/kpis', element: <MyKpisPage /> },
          { path: '/kpis/team', element: <KpiTeamPage /> },
          { path: '/kpis/people/:userId', element: <PersonKpisPage /> },
          { path: '/kpis/reviews/:reviewId', element: <KpiReviewPage /> },
          { path: '/director/orgs', element: <OrgsPage /> },
          { path: '/director/orgs/:orgId', element: <OrgsPage /> },
          { path: '/director/people', element: <PeoplePage /> },
          { path: '/director/surveys', element: <AdminSurveysPage /> },
          { path: '/director/surveys/new', element: <SurveyBuilderPage /> },
          { path: '/director/surveys/compare', element: <SurveyComparePage /> },
          { path: '/director/surveys/:surveyId/edit', element: <SurveyBuilderPage /> },
          { path: '/director/surveys/:surveyId', element: <SurveyResultsPage /> },
        ]),
      },
      {
        // The Admin view: platform pages only. Orgs and People are the same pages the Director view opens, with more allowed.
        element: <AdminShell />,
        children: pages([
          { path: '/admin', element: <RoleRedirect /> },
          { path: '/admin/orgs', element: <OrgsPage /> },
          { path: '/admin/orgs/:orgId', element: <OrgsPage /> },
          { path: '/admin/people', element: <PeoplePage /> },
          { path: '/admin/data', element: <DataPage /> },
          { path: '/admin/assistant', element: <AdminAssistantPage /> },
        ]),
      },
      {
        element: <BareShell />,
        children: pages([{ path: '/dreamers/:dreamerId/session/:sessionId/present', element: <PresentPage /> }]),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export default function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
