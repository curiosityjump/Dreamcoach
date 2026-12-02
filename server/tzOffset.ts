import type { NextFunction, Request, Response } from 'express';

/**
 * The browser says how far it is from UTC (`x-dc-tz-offset`, minutes east of UTC), so "today", a missed deadline and
 * "this week" mean the person's own days. Use after requireRole, so a viewer is there.
 */
export function tzOffset(req: Request, _res: Response, next: NextFunction): void {
  const raw = req.get('x-dc-tz-offset');
  const n = raw != null && /^-?\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  if (req.viewer && n >= -840 && n <= 840) req.viewer.tzOffsetMin = n;
  next();
}
