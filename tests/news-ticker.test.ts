import assert from 'node:assert/strict';
import test from 'node:test';
import { getNewsTickerDuration, getNewsTickerRepeatCount, parseNewsTickerMessages } from '../src/shared/newsTicker.ts';

test('empty ticker content produces no announcements', () => {
  assert.deepEqual(parseNewsTickerMessages('  \n \n\t'), []);
});

test('one line remains one announcement', () => {
  assert.deepEqual(parseNewsTickerMessages('  اطلاعیه نخست  '), ['اطلاعیه نخست']);
});

test('multiple lines become an ordered queue and blank lines are ignored', () => {
  assert.deepEqual(
    parseNewsTickerMessages('اطلاعیه اول\n\n اطلاعیه دوم \r\nاطلاعیه سوم'),
    ['اطلاعیه اول', 'اطلاعیه دوم', 'اطلاعیه سوم'],
  );
});

test('ticker queue is capped at twenty announcements', () => {
  const messages = Array.from({ length: 25 }, (_, index) => `خبر ${index + 1}`).join('\n');
  assert.equal(parseNewsTickerMessages(messages).length, 20);
});

test('higher configured speed shortens the complete travel cycle', () => {
  const messages = ['خبر اول', 'خبر دوم'];
  assert.ok(getNewsTickerDuration(messages, 10) < getNewsTickerDuration(messages, 1));
});

test('adding announcements extends the travel duration without creating a blank pause', () => {
  const one = getNewsTickerDuration(['خبر اول'], 5);
  const several = getNewsTickerDuration(['خبر اول', 'خبر دوم', 'خبر سوم'], 5);
  assert.ok(several > one);
  assert.ok(Number.isFinite(several));
});

test('short announcement queues repeat enough to keep the marquee continuously filled', () => {
  assert.ok(getNewsTickerRepeatCount(['خبر کوتاه']) > 1);
});

test('long queues are not unnecessarily repeated', () => {
  const longMessages = ['الف'.repeat(220), 'ب'.repeat(220)];
  assert.equal(getNewsTickerRepeatCount(longMessages), 1);
});
