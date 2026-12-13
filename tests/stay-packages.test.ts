import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStayPackageRange, stayPackageRangesOverlap } from '../src/shared/stayPackages.ts';
import { toPersianDigits } from '../src/shared/jalali.ts';

describe('Predefined stay package rules', () => {
  it('formats Jalali years as uninterrupted Persian digits', () => {
    assert.equal(toPersianDigits(1405), '۱۴۰۵');
    assert.equal(toPersianDigits(1406), '۱۴۰۶');
  });
  it('creates a fixed three-night, four-day package from Jalali dates', () => {
    const range = buildStayPackageRange('1405-01-10', '1405-01-13');
    assert.ok(range);
    assert.equal(range.jalali_year, 1405);
    assert.equal(range.checkin_jalali, '1405-01-10');
    assert.equal(range.checkout_jalali, '1405-01-13');
    assert.equal(range.nights, 3);
    assert.equal(range.checkout_iso, '2026-04-02');
  });

  it('supports a stay package that crosses Nowruz while assigning quota year by check-in', () => {
    const range = buildStayPackageRange('1405-12-29', '1406-01-03');
    assert.ok(range);
    assert.equal(range.jalali_year, 1405);
    assert.equal(range.nights, 3);
  });

  it('rejects invalid dates, zero-night stays, and packages longer than 30 nights', () => {
    assert.equal(buildStayPackageRange('1405-12-30', '1406-01-02'), null);
    assert.equal(buildStayPackageRange('1405-01-10', '1405-01-10'), null);
    assert.equal(buildStayPackageRange('1405-01-01', '1405-02-02'), null);
  });

  it('allows adjacent packages but rejects overlapping nights', () => {
    const first = buildStayPackageRange('1405-01-10', '1405-01-13');
    const adjacent = buildStayPackageRange('1405-01-13', '1405-01-16');
    const overlapping = buildStayPackageRange('1405-01-12', '1405-01-15');
    assert.ok(first && adjacent && overlapping);
    assert.equal(stayPackageRangesOverlap(first, adjacent), false);
    assert.equal(stayPackageRangesOverlap(first, overlapping), true);
  });
});
