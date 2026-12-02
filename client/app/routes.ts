import type { AuthState } from '@shared/types';

export function homeFor(a: AuthState): string {
  if (a.user.role === 'dreamer') return '/home';
  if (a.user.role === 'director') return '/director';
  if (a.user.role === 'admin') return '/admin/orgs';
  return '/coach';
}

/** Where staff open a dreamer. */
export const staffDreamerPath = (dreamerId: number, tab?: string) => `/dreamers/${dreamerId}${tab ? `/${tab}` : ''}`;
export const sessionPath = (dreamerId: number, sessionId: number) => `/dreamers/${dreamerId}/session/${sessionId}`;
export const presentPath = (dreamerId: number, sessionId: number) => `/dreamers/${dreamerId}/session/${sessionId}/present`;

/** The plain-words page on who sees shared and private entries. Link sharing controls here ("Who can see this?"). */
export const WHO_CAN_SEE_PATH = '/who-can-see';
