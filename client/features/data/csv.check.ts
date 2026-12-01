/**
 * Self-checks for csv.ts. Run with: npx tsx client/features/data/csv.check.ts
 * (not imported by the app).
 */
import { autoMatch, csvCell, decodeBytes, detectDelimiter, parseCsv, toCsv, toTable } from './csv';

let failed = 0;
function same(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
  else console.log(`ok   ${name}`);
}

same('plain', parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
same('no trailing newline', parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
same('CRLF', parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
same('lone CR', parseCsv('a,b\r1,2'), [['a', 'b'], ['1', '2']]);
same('BOM', parseCsv('﻿name,email\nA,a@x.org'), [['name', 'email'], ['A', 'a@x.org']]);
same('quoted comma', parseCsv('a,b\n"Smith, Jo",2'), [['a', 'b'], ['Smith, Jo', '2']]);
same('escaped quotes', parseCsv('a\n"She said ""hi"""'), [['a'], ['She said "hi"']]);
same('newline in quotes', parseCsv('a,b\r\n"line 1\r\nline 2",x\r\n'), [['a', 'b'], ['line 1\r\nline 2', 'x']]);
same('empty fields', parseCsv('a,b,c\n,,\n1,,3'), [['a', 'b', 'c'], ['', '', ''], ['1', '', '3']]);
same('empty quoted field', parseCsv('a,b\n"",x'), [['a', 'b'], ['', 'x']]);
same('blank line kept by parser', parseCsv('a\n\nb'), [['a'], [''], ['b']]);
same('quote mid-field is literal', parseCsv('a\n5" nail'), [['a'], ['5" nail']]);
same('trailing empty field', parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
same('unclosed quote reads to the end', parseCsv('a\n"abc'), [['a'], ['abc']]);
same('empty text', parseCsv(''), []);

same('detect comma', detectDelimiter('a,b,c\n1;2;3'), ',');
same('detect semicolon', detectDelimiter('a;b;c\n1,5;2;3'), ';');
same('detect tab', detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
same('detect ignores quoted separators', detectDelimiter('"a,b,c,d";e;f\n'), ';');
same('detect skips leading blank lines', detectDelimiter('\n\na;b\n'), ';');
same('detect single column', detectDelimiter('name\nA\n'), ',');
same('semicolon file', parseCsv('Name;E-mail\r\n"Lee; Ann";ann@x.org\r\n'), [['Name', 'E-mail'], ['Lee; Ann', 'ann@x.org']]);
same('tab paste', parseCsv('Name\tEmail\nAnn Lee\tann@x.org'), [['Name', 'Email'], ['Ann Lee', 'ann@x.org']]);

const t = toTable('﻿ Name , Email ,\r\n\r\n  Ann  ,ann@x.org,\r\n,,\r\nBo\r\n"Multi\nline",c@x.org,\r\n');
same('table headers trimmed, trailing empty column dropped', t.headers, ['Name', 'Email']);
same('table rows trimmed, padded, empty rows dropped', t.rows, [['Ann', 'ann@x.org'], ['Bo', ''], ['Multi\nline', 'c@x.org']]);
same('table row numbers follow the spreadsheet', t.rowNumbers, [3, 5, 6]);
same('an unnamed column with values is kept', toTable('a,b,\n1,2,extra').rows, [['1', '2', 'extra']]);
same('table of nothing', toTable('\n\n').headers, []);
same('unnamed header gets a name', toTable('a,,c\n1,2,3').headers, ['a', 'Column 2', 'c']);

same('cell quoting', ['plain', 'a,b', 'say "hi"', 'two\nlines', ' padded '].map(csvCell), ['plain', '"a,b"', '"say ""hi"""', '"two\nlines"', '" padded "']);
const round = [['Name', 'Note'], ['Smith, Jo', 'She said "hi"\r\nthen left'], ['', ';tab\t']];
same('write then read', parseCsv(toCsv(round)), round);

same('decode utf-8 with BOM', toTable(decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0a, 0xc3, 0xa9]))).rows, [['é']]);
same('decode windows-1252', decodeBytes(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');
same('decode utf-16le', toTable(decodeBytes(new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x09, 0x00, 0x62, 0x00]))).headers, ['a', 'b']);

const people = [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'org', label: 'Org' }, { key: 'views', label: 'Views' }, { key: 'coach_email', label: 'Coach email' }, { key: 'password', label: 'Password' }];
same('match exact labels', autoMatch(people, ['Name', 'Email', 'Org', 'Views', 'Coach email', 'Password']), { name: 0, email: 1, org: 2, views: 3, coach_email: 4, password: 5 });
same('match E-mail / Full name / Organisation', autoMatch(people, ['Full name', 'E-mail', 'Organisation', 'Notes']), { name: 0, email: 1, org: 2, views: -1, coach_email: -1, password: -1 });
same('match "email address" and "Dreamer email"', [autoMatch(people, ['email address']).email, autoMatch(people, ['Dreamer email']).email], [0, 0]);
same('coach email does not steal email', autoMatch(people, ['Coach Email', 'Email Address']), { name: -1, email: 1, org: -1, views: -1, coach_email: 0, password: -1 });
const sessions = [{ key: 'email', label: 'Dreamer email' }, { key: 'date', label: 'Session date' }, { key: 'energy', label: 'Energy (0–10)' }, { key: 'dream_1', label: 'Dream 1 progress %' }];
same('match labels with brackets and keys', autoMatch(sessions, ['email', 'Date', 'Energy', 'Dream 1', 'dream_1 %']), { email: 0, date: 1, energy: 2, dream_1: 3 });
same('nothing to match', autoMatch(people, ['Foo', 'Bar']), { name: -1, email: -1, org: -1, views: -1, coach_email: -1, password: -1 });

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
if (failed) throw new Error('csv self-checks failed');
