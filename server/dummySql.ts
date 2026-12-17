/**
 * The one rule that keeps dummy accounts (owner decision #188) out of real numbers, as SQL fragments.
 *
 * A dummy account is made up for practice. It works fully on its own pages (dreams, sessions, intention items), and it
 * is listed with a "Dummy" tag wherever people are listed, but every figure, team total, Explore and Ask the data
 * analysis, Dream Credits, survey send and default export reads only real people. Every such query uses these
 * fragments, so the rule lives in one place.
 */

/** SQL: the users row under `alias` is a real person, not a dummy account. */
export const REAL = (alias = 'u') => `${alias}.is_dummy = 0`;

/** SQL: a person in the viewer's realm who counts in figures (bind the realm flag, as for `is_demo = ?`). */
export const COUNTED = (alias = 'u') => `${alias}.is_demo = ? AND ${alias}.is_dummy = 0`;

/** SQL: the dreamer id in `column` belongs to a real person (for rows such as sessions that name a dreamer, not a user). */
export const REAL_DREAMER = (column: string) =>
  `${column} NOT IN (SELECT dummy_d.id FROM dreamers dummy_d JOIN users dummy_u ON dummy_u.id = dummy_d.user_id WHERE dummy_u.is_dummy = 1)`;
