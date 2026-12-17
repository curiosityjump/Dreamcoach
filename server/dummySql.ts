/**
 * The one rule that keeps dummy accounts out of real numbers, as SQL fragments (owner decisions #188 and #189).
 *
 * A dummy account is made up for testing. It takes part in everything (dreams, sessions, Dream Credits, surveys,
 * groups) and is listed with a "Dummy" tag wherever people are listed. Every figure, chart, table of results and data
 * source (the Director overview, coach stats, Explore, Ask the data, survey results, Dream Credits, exports, the Admin
 * assistant's counts) reads only real people by default. A Director (or an Admin, where the Admin view sees data) may
 * turn on "Include dummy data": the browser then sends `x-dc-include-dummy: 1`, and for that request only these
 * fragments let dummies in. Every such query uses these fragments, so the rule lives in one place.
 *
 * The switch is per request: attachViewer (auth.ts) runs the rest of the request inside `withDummies`, which holds the
 * flag in an AsyncLocalStorage, so it follows the request through awaits (Ask the data's model calls) and never leaks
 * into another request.
 *
 * `ALWAYS_REAL*` are for the few places that must never count a dummy whatever the switch says (the public /demo page,
 * the survey send without its own tick, the delete safety check for a real dreamer's coach).
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage<boolean>();

/** True while the current request has dummy data included (a Director or Admin turned the switch on). */
export const includingDummies = (): boolean => scope.getStore() === true;

/** Runs `fn` with dummy data included or not, whatever the request said (exports, tests). */
export const withDummies = <T>(include: boolean, fn: () => T): T => scope.run(include, fn);

/** Request header the browser sends while "Include dummy data" is on. Honoured only in the Director or Admin view. */
export const INCLUDE_DUMMY_HEADER = 'x-dc-include-dummy';

/** SQL: the users row under `alias` is a real person, not a dummy account, whatever the switch says. */
export const ALWAYS_REAL = (alias = 'u') => `${alias}.is_dummy = 0`;

/** SQL: the dreamer id in `column` belongs to a real person, whatever the switch says. */
export const ALWAYS_REAL_DREAMER = (column: string) =>
  `${column} NOT IN (SELECT dummy_d.id FROM dreamers dummy_d JOIN users dummy_u ON dummy_u.id = dummy_d.user_id WHERE dummy_u.is_dummy = 1)`;

/** SQL: the users row under `alias` counts in figures (a real person; anyone while dummy data is included). */
export const REAL = (alias = 'u') => (includingDummies() ? '1 = 1' : ALWAYS_REAL(alias));

/** SQL: a person in the viewer's realm who counts in figures (bind the realm flag, as for `is_demo = ?`). */
export const COUNTED = (alias = 'u') => (includingDummies() ? `${alias}.is_demo = ?` : `${alias}.is_demo = ? AND ${ALWAYS_REAL(alias)}`);

/** SQL: the dreamer id in `column` counts in figures (for rows such as sessions that name a dreamer, not a user). */
export const REAL_DREAMER = (column: string) => (includingDummies() ? '1 = 1' : ALWAYS_REAL_DREAMER(column));
