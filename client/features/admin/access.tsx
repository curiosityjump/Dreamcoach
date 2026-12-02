/**
 * Admin runs the platform; Director runs the program. The Orgs and People pages serve both views: this
 * says which one is in use, where its pages live, and gives the short line shown beside a control the
 * Director view cannot use. The server enforces every rule; this only keeps the screen honest about it.
 */
import type { ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { IconLock } from '@/components/icons';

export interface AdminAccess {
  /** The Admin view is the one in use. */
  isAdmin: boolean;
  /** This account holds the Admin view but is using another: one tap away in the account menu. */
  canSwitch: boolean;
  /** '/admin' in the Admin view, '/director' in the Director view. */
  base: string;
  /** The page eyebrow: which view the reader is in. */
  eyebrow: string;
}

export function useAdminAccess(): AdminAccess {
  const { auth } = useAuth();
  const isAdmin = auth?.user.role === 'admin';
  return { isAdmin, canSwitch: !isAdmin && !!auth?.views.includes('admin'), base: isAdmin ? '/admin' : '/director', eyebrow: isAdmin ? 'Admin' : 'Director' };
}

/** "Only an Admin can …", in plain words, where the control would have been. */
export function AdminOnly({ what, access, testid }: { what: string; access: AdminAccess; testid?: string }): ReactNode {
  return (
    <p className="adm-only" data-testid={testid ?? 'admin-only-note'}>
      <IconLock width={14} height={14} />
      <span>Only an Admin can {what}.{access.canSwitch ? ' Switch to your Admin view from the account menu.' : ''}</span>
    </p>
  );
}
