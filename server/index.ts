import path from 'node:path';
import fs from 'node:fs';
import { openDatabase } from './db.ts';
import { createApp } from './app.ts';
import { seedIfEmpty, resetAndSeed } from './seed.ts';
import { ensureAdmin } from './admin.ts';
import { ensureAdminViews } from './access.ts';

const port = Number(process.env.DC_PORT ?? process.env.PORT ?? 3000);
const dbFile = path.resolve(process.cwd(), process.env.DC_DB ?? 'data/dreamcoach.db');

// DC_WIPE_DB=1 deletes the whole database file (tests only). DC_RESET_DB=1 reseeds the sample data and
// leaves real accounts, orgs and surveys alone.
if (process.env.DC_WIPE_DB === '1') {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(dbFile + suffix); } catch { /* ignore */ }
  }
}

const db = openDatabase(dbFile);
if (process.env.DC_RESET_DB === '1') resetAndSeed(db);
else seedIfEmpty(db);
const admin = ensureAdmin(db);
if (admin) console.log(`Admin account ready: ${admin}`);
// Every realm keeps at least one Admin: databases from before the Admin view gain one here (idempotent).
const promoted = ensureAdminViews(db);
if (promoted.length) console.log(`Admin view added to ${promoted.length} existing Director account(s).`);

const app = createApp(db, process.env.DC_STATIC ? { staticDir: path.resolve(process.cwd(), process.env.DC_STATIC) } : {});
app.listen(port, () => {
  const hasClient = fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));
  console.log(`Dream Coach API listening on http://localhost:${port}${hasClient ? '  (serving built client)' : '  (API only — run "npm run dev:client" or "npm run build")'}`);
  console.log(`Database: ${dbFile}`);
});
