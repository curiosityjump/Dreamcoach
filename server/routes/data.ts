import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import * as d from '../data.ts';

export const dataRouter = Router();
dataRouter.use(requireRole('director'));

const filters = (req: Request): d.ExportFilters => ({
  orgId: req.query.orgId ? Number(req.query.orgId) : null,
  from: typeof req.query.from === 'string' && req.query.from ? req.query.from : null,
  to: typeof req.query.to === 'string' && req.query.to ? req.query.to : null,
});
const columns = (req: Request) => (typeof req.query.columns === 'string' && req.query.columns ? req.query.columns.split(',') : null);

dataRouter.get('/exports', (req, res) => res.json(d.exportDatasets(req.db, req.viewer!)));
dataRouter.get('/exports/:key/preview', (req, res) => res.json(d.exportRows(req.db, req.viewer!, String(req.params.key), columns(req), filters(req), 8)));
dataRouter.get('/exports/:key.csv', (req, res) => {
  const out = d.exportRows(req.db, req.viewer!, String(req.params.key), columns(req), filters(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dream-coach-${String(req.params.key)}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + d.toCsv(out.head, out.rows));
});
dataRouter.get('/imports', (_req, res) => res.json(d.importDatasets()));
dataRouter.post('/imports/:key', (req, res) => {
  const body = z.object({ rows: z.array(z.record(z.string().max(8000))).max(2000), dryRun: z.boolean() }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'The rows could not be read.', 'invalid');
  res.json(d.runImport(req.db, req.viewer!, String(req.params.key), body.data.rows, body.data.dryRun));
});
