import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import * as d from '../data.ts';
import { includingDummies } from '../dummySql.ts';
import { guardDataset, mayUseDataset, requireAdmin } from '../access.ts';

export const dataRouter = Router();
dataRouter.use(requireRole('director', 'admin'), requireAdmin('export or import data'));

const filters = (req: Request): d.ExportFilters => ({
  orgId: req.query.orgId ? Number(req.query.orgId) : null,
  from: typeof req.query.from === 'string' && req.query.from ? req.query.from : null,
  to: typeof req.query.to === 'string' && req.query.to ? req.query.to : null,
  // The request's "Include dummy data" switch (#189), honoured only in the Director or Admin view (auth.ts).
  includeDummy: includingDummies(),
});
const columns = (req: Request) => (typeof req.query.columns === 'string' && req.query.columns ? req.query.columns.split(',') : null);

// The Admin view alone gets the platform datasets; coaching and program data also needs the Director view (access.ts).
dataRouter.get('/exports', (req, res) => res.json(d.exportDatasets(req.db, req.viewer!).filter((x) => mayUseDataset(req.viewer!, 'export', x.key))));
dataRouter.use('/exports/:key', (req, _res, next) => { guardDataset(req.viewer!, 'export', String(req.params.key).replace(/\.csv$/, '')); next(); });
dataRouter.get('/exports/:key/preview', (req, res) => res.json(d.exportRows(req.db, req.viewer!, String(req.params.key), columns(req), filters(req), 8)));
dataRouter.get('/exports/:key.csv', (req, res) => {
  const out = d.exportRows(req.db, req.viewer!, String(req.params.key), columns(req), filters(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  const marked = includingDummies() && d.datasetHasDummyFilter(String(req.params.key));
  res.setHeader('Content-Disposition', `attachment; filename="dream-coach-${String(req.params.key)}${marked ? '-with-dummy-data' : ''}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + d.toCsv(out.head, out.rows));
});
dataRouter.get('/imports', (req, res) => res.json(d.importDatasets().filter((x) => mayUseDataset(req.viewer!, 'import', x.key))));
dataRouter.post('/imports/:key', (req, res) => {
  const body = z.object({ rows: z.array(z.record(z.string().max(8000))).max(2000), dryRun: z.boolean() }).safeParse(req.body);
  guardDataset(req.viewer!, 'import', String(req.params.key));
  if (!body.success) throw new HttpError(400, 'The rows could not be read.', 'invalid');
  res.json(d.runImport(req.db, req.viewer!, String(req.params.key), body.data.rows, body.data.dryRun));
});
