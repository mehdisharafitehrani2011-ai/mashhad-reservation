import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isCalendarBlockingStatus,
  isQuotaConsumingStatus,
  sanitizeClientAssetUrl,
} from '../src/shared/bookingRules.ts';
import {
  addDaysIso,
  diffDaysIso,
  formatJalaliReadable,
  formatJalaliString,
  isLeapJalaliYear,
  isoToJalali,
  jalaliMonthLength,
  jalaliToIso,
  parseJalaliString,
  toPersianDigits,
} from '../src/shared/jalali.ts';
import {
  hasDuplicateNationalIds,
  isValidIranianMobile,
  isValidIranianNationalId,
  maskMobile,
  maskNationalId,
  normalizeDigits,
  normalizeMobile,
  normalizeNationalId,
  normalizePersonnelCode,
} from '../src/shared/validation.ts';

describe('Jalali Calendar & Nowruz Boundary Engine', () => {
  it('converts Solar Hijri leap year (1403) and non-leap year (1405) accurately', () => {
    assert.equal(isLeapJalaliYear(1403), true);
    assert.equal(jalaliMonthLength(1403, 12), 30);
    assert.equal(isLeapJalaliYear(1405), false);
    assert.equal(jalaliMonthLength(1405, 12), 29);

    assert.ok(parseJalaliString('1403-12-30'));
    assert.equal(parseJalaliString('1405-12-30'), null);

    const nowruz1405 = jalaliToIso(1405, 1, 1);
    assert.equal(nowruz1405, '2026-03-21');
    assert.deepEqual(isoToJalali('2026-03-21'), { jy: 1405, jm: 1, jd: 1 });
  });

  it('handles cross-Nowruz 3-night stays cleanly (1405-12-29 + 3 nights = 1406-01-03)', () => {
    const checkinIso = jalaliToIso(1405, 12, 29);
    const checkoutIso = addDaysIso(checkinIso, 3);
    const checkoutJ = isoToJalali(checkoutIso);
    assert.equal(diffDaysIso(checkinIso, checkoutIso), 3);
    assert.equal(formatJalaliString(checkoutJ.jy, checkoutJ.jm, checkoutJ.jd), '1406-01-03');
  });

  it('formats readable Persian dates and digits', () => {
    assert.equal(toPersianDigits('1405-01-01'), '۱۴۰۵-۰۱-۰۱');
    assert.equal(toPersianDigits('10:00'), '۱۰:۰۰');
    assert.equal(formatJalaliReadable('1405-01-01', true), '۱ فروردین ۱۴۰۵');
  });
});

describe('Iranian Identity, Mobile, & Asset URL Validation', () => {
  it('validates Iranian 10-digit National IDs and normalizes Persian/Arabic digits', () => {
    assert.equal(normalizeNationalId('۰۰۱-۲۳۴۵۶۷-۹'), '0012345679');
    assert.equal(normalizeNationalId('٠٠١٢٣٤٥٦٧٩'), '0012345679');
    assert.equal(normalizeNationalId('００１２３４５６７９'), '0012345679');
    assert.equal(normalizeNationalId('۰۰۱\u200c۲۳۴۵۶۷۹'), '0012345679');
    assert.equal(isValidIranianNationalId('0012345679'), true);
    assert.equal(isValidIranianNationalId('۰۰۱۲۳۴۵۶۷۹'), true);
    // Format-only: a ten-digit value is accepted regardless of its check digit.
    assert.equal(isValidIranianNationalId('0012345678'), true);
    assert.equal(isValidIranianNationalId('1111111111'), true);
    assert.equal(isValidIranianNationalId('0000000000'), true);
    assert.equal(isValidIranianNationalId('12345'), false);
    assert.equal(hasDuplicateNationalIds(['0012345679', '۰۰۱۲۳۴۵۶۷۹']), true);
    assert.equal(hasDuplicateNationalIds(['0012345679', '1234567890']), false);
    assert.equal(hasDuplicateNationalIds(['1234567890'], '۱۲۳۴۵۶۷۸۹۰'), true);
  });

  it('normalizes and validates Iranian mobile numbers and personnel codes', () => {
    assert.equal(normalizeMobile('+98 912-345-6789'), '09123456789');
    assert.equal(normalizeMobile('0098۹۱۲۳۴۵۶۷۸۹'), '09123456789');
    assert.equal(normalizeMobile('9123456789'), '09123456789');
    assert.equal(isValidIranianMobile('09123456789'), true);
    assert.equal(isValidIranianMobile('02112345678'), false);
    assert.equal(normalizeDigits('۱۲۳٤٥'), '12345');
    assert.equal(normalizePersonnelCode(' p-۱۲۳ '), 'P123');
    assert.equal(maskNationalId('0012345679'), '001****679');
    assert.equal(maskMobile('09123456789'), '0912***6789');
  });

  it('sanitizes client asset URLs and blocks unsafe schemes', () => {
    assert.equal(sanitizeClientAssetUrl('/uploads/villa.jpg'), '/uploads/villa.jpg');
    assert.equal(sanitizeClientAssetUrl('https://cdn.example.org/img.webp'), 'https://cdn.example.org/img.webp');
    assert.equal(sanitizeClientAssetUrl('//evil.example.com/x.png'), '');
    assert.equal(sanitizeClientAssetUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeClientAssetUrl('data:text/html,<script>alert(1)</script>'), '');
  });
});

describe('Unified Quota & Calendar Rules', () => {
  it('distinguishes quota-consuming vs quota-free and calendar-blocking statuses', () => {
    assert.equal(isQuotaConsumingStatus('pending'), true);
    assert.equal(isQuotaConsumingStatus('confirmed'), true);
    assert.equal(isQuotaConsumingStatus('checked_in'), true);
    assert.equal(isQuotaConsumingStatus('completed'), true);
    assert.equal(isQuotaConsumingStatus('cancelled'), false);
    assert.equal(isQuotaConsumingStatus('rejected'), false);

    assert.equal(isCalendarBlockingStatus('pending'), true);
    assert.equal(isCalendarBlockingStatus('confirmed'), true);
    assert.equal(isCalendarBlockingStatus('checked_in'), true);
    assert.equal(isCalendarBlockingStatus('completed'), false);
    assert.equal(isCalendarBlockingStatus('cancelled'), false);
    assert.equal(isCalendarBlockingStatus('rejected'), false);
  });
});
