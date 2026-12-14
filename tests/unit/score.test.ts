/** Ratings (0–10) and dream progress (0–100%) take one decimal at most (owner decision #174). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanScoreTyping, fmtPercent, fmtScore, fmtSignedScore, hasAtMostOneDecimal, parseScore, roundScore, scoreDelta, scoreError } from '../../shared/score.ts';

test('one decimal at most, whatever binary floating point does', () => {
  for (const n of [0, 7, 7.5, 0.1, 0.3, 0.1 + 0.2, 63.5, 99.9, 100]) assert.ok(hasAtMostOneDecimal(n), String(n));
  for (const n of [7.25, 7.55, 0.01, 63.55, NaN, Infinity]) assert.ok(!hasAtMostOneDecimal(n), String(n));
});

test('range and precision are checked with calm messages', () => {
  assert.equal(scoreError(7.5, 'rating'), null);
  assert.equal(scoreError(10, 'rating'), null);
  assert.equal(scoreError(10.5, 'rating'), 'Ratings go from 0 to 10.');
  assert.equal(scoreError(-0.1, 'rating'), 'Ratings go from 0 to 10.');
  assert.equal(scoreError(7.25, 'rating'), 'Use at most one decimal, like 7.5.');
  assert.equal(scoreError(63.5, 'progress'), null);
  assert.equal(scoreError(100.1, 'progress'), 'Progress goes from 0 to 100%.');
  assert.equal(scoreError(63.55, 'progress'), 'Use at most one decimal, like 7.5.');
});

test('typed values: a decimal point or comma, a percent sign on progress, empty is no value', () => {
  const ok = (t: string, kind: 'rating' | 'progress') => { const r = parseScore(t, kind); assert.ok(r.ok, `${t}: ${!r.ok && r.error}`); return r.value; };
  assert.equal(ok('7.5', 'rating'), 7.5);
  assert.equal(ok('7,5', 'rating'), 7.5);
  assert.equal(ok(' 7 ', 'rating'), 7);
  assert.equal(ok('7.', 'rating'), 7);
  assert.equal(ok('.5', 'rating'), 0.5);
  assert.equal(ok('', 'rating'), null);
  assert.equal(ok('63.5%', 'progress'), 63.5);
  assert.equal(ok('63,5 %', 'progress'), 63.5);
  assert.equal(ok('100', 'progress'), 100);
  const err = (t: string, kind: 'rating' | 'progress') => { const r = parseScore(t, kind); assert.ok(!r.ok, t); return r.error; };
  assert.equal(err('7.25', 'rating'), 'Use at most one decimal, like 7.5.');
  assert.equal(err('11', 'rating'), 'Ratings go from 0 to 10.');
  assert.equal(err('7%', 'rating'), 'Enter a number from 0 to 10.');
  assert.equal(err('-1', 'rating'), 'Enter a number from 0 to 10.');
  assert.equal(err('seven', 'rating'), 'Enter a number from 0 to 10.');
  assert.equal(err('1e1', 'progress'), 'Enter a number from 0 to 100.');
  assert.equal(err('100.5', 'progress'), 'Progress goes from 0 to 100%.');
});

test('typing into a score box keeps digits and one decimal', () => {
  assert.equal(cleanScoreTyping('7.'), '7.');
  assert.equal(cleanScoreTyping('7.5'), '7.5');
  assert.equal(cleanScoreTyping('7,5'), '7.5');
  assert.equal(cleanScoreTyping('7.55'), '7.5');
  assert.equal(cleanScoreTyping('7.5.3'), '7.5');
  // The session grid keeps a second decimal digit so it can say why it isn't saved.
  assert.equal(cleanScoreTyping('7.25', { keepExtraDigits: true }), '7.25');
  assert.equal(cleanScoreTyping('7,2.5', { keepExtraDigits: true }), '7.25');
  assert.equal(cleanScoreTyping('.5'), '0.5');
  assert.equal(cleanScoreTyping('-7e2'), '72');
  assert.equal(cleanScoreTyping('63.5%'), '63.5');
  assert.equal(cleanScoreTyping(''), '');
});

test('display: a decimal only when the value has one; changes and averages to one decimal', () => {
  assert.deepEqual([fmtScore(7), fmtScore(7.5), fmtScore(7.0), fmtScore(6.66), fmtScore(0), fmtScore(null), fmtScore(undefined, '')], ['7', '7.5', '7', '6.7', '0', '—', '']);
  assert.deepEqual([fmtPercent(63.5), fmtPercent(70), fmtPercent(33.333), fmtPercent(null)], ['63.5%', '70%', '33.3%', '—']);
  assert.deepEqual([fmtSignedScore(0.5), fmtSignedScore(-2), fmtSignedScore(2.5), fmtSignedScore(0.04), fmtSignedScore(7.3 - 7.1)], ['+0.5', '−2', '+2.5', '±0', '+0.2']);
  assert.equal(scoreDelta(7.3, 7.1), 0.2);
  assert.equal(roundScore(-0.04), 0);
  assert.ok(!Object.is(roundScore(-0.04), -0));
});
