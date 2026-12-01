import path from 'node:path';
import { openDatabase } from './db.ts';
import { resetAndSeed } from './seed.ts';

// Resets the SAMPLE data only. Real people, orgs, invite links and surveys in the same database are kept.
const dbFile = path.resolve(process.cwd(), process.env.DC_DB ?? 'data/dreamcoach.db');
const db = openDatabase(dbFile);
const summary = resetAndSeed(db);
console.log(`Reseeded the demo data in ${dbFile}`);
console.log(summary);
