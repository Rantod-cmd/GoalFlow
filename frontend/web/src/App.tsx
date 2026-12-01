import { createBrowserRouter, RouterProvider } from 'react-router';
import { AccountProvider, useAccount } from './account/AccountProvider.tsx';
import { useAuth } from './auth/AuthProvider.tsx';
import { isPreviewMode } from './dev/fake-api.ts';
import { AppShell } from './layout/AppShell.tsx';
import { GoalsPage } from './pages/GoalsPage.tsx';
import { PendingDeletionPage } from './pages/PendingDeletionPage.tsx';
import { ReviewPage } from './pages/ReviewPage.tsx';
import { SchedulePage } from './pages/SchedulePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SignInPage } from './pages/SignInPage.tsx';
import { TodayPage } from './pages/TodayPage.tsx';

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: '/', element: <TodayPage /> },
      { path: '/goals', element: <GoalsPage /> },
      { path: '/goals/:goalId', element: <GoalsPage /> },
      { path: '/schedule', element: <SchedulePage /> },
      { path: '/review', element: <ReviewPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '*', element: <TodayPage /> },
    ],
  },
]);

// Shows sign-in until there is a session, then the app.
export function App() {
  const { loading, session } = useAuth();
  // Development preview (?preview): synthetic data, no sign-in.
  if (isPreviewMode)
    return (
      <AccountProvider>
        <SignedInApp />
      </AccountProvider>
    );
  if (loading) return null;
  if (!session) return <SignInPage />;
  return (
    <AccountProvider key={session.user.id}>
      <SignedInApp />
    </AccountProvider>
  );
}

// The app, or the pending-deletion screen while the account waits to be erased.
function SignedInApp() {
  const { me } = useAccount();
  if (me?.status === 'pending_deletion') return <PendingDeletionPage eraseAfter={me.erase_after} />;
  return <RouterProvider router={router} />;
}
