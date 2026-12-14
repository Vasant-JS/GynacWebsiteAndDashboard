const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../server/booking-policy');
const { dateKey } = require('../server/appointment-date');

const day = offset => {
  const date = new Date(`${dateKey(new Date())}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

test('patients can book through day 15, but not day 16', () => {
  assert.doesNotThrow(() => policy.assertBookingDate(day(15)));
  assert.throws(() => policy.assertBookingDate(day(16)), /15 days/);
  assert.throws(() => policy.assertBookingDate(day(-1)), /future date/);
});

test('only enabled, unbooked 30-minute slots are offered', async () => {
  const fake = { query: async sql => {
    if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id: 'doctor' }] };
    if (sql.includes('FROM doctor_availability')) return { rowCount: 1, rows: [{ is_available: true, slots: ['09:00 AM', '09:30 AM'] }] };
    return { rowCount: 1, rows: [{ slot: '09:00 AM' }] };
  } };
  assert.deepEqual(await policy.availableSlots('doctor', day(1), fake), ['09:30 AM']);
  assert.equal(policy.defaultSlots.includes('09:15 AM'), false);
});

test('a disabled day rejects confirmation even when a time is supplied', async () => {
  const fake = { query: async sql => sql.includes('doctor_availability') ? { rowCount: 1, rows: [{ is_available: false, slots: [] }] } : { rowCount: 1, rows: [{ id: 'doctor' }] } };
  await assert.rejects(policy.assertBookable('doctor', day(1), '09:00 AM', null, fake), /unavailable/);
});

test('weekly availability applies when there is no date exception', async () => {
  const fake = { query: async sql => {
    if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id: 'doctor' }] };
    if (sql.includes('FROM doctor_availability')) return { rowCount: 0, rows: [] };
    if (sql.includes('FROM doctor_weekly_availability')) return { rowCount: 1, rows: [{ is_available: true, slots: ['09:00 AM'] }] };
    return { rowCount: 0, rows: [] };
  } };
  assert.deepEqual(await policy.availableSlots('doctor',day(1),fake),['09:00 AM']);
});

test('standard slots are available when the doctor has saved no schedule rule', async () => {
  const fake = { query: async sql => {
    if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id: 'doctor' }] };
    return { rowCount: 0, rows: [] };
  } };
  assert.deepEqual(await policy.availableSlots('doctor', day(1), fake), policy.defaultSlots);
  await assert.doesNotReject(policy.assertBookable('doctor', day(1), '09:00 AM', null, fake));
});

test('explicit weekly unavailability overrides the default slots', async () => {
  const fake = { query: async sql => {
    if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id: 'doctor' }] };
    if (sql.includes('FROM doctor_weekly_availability')) return { rowCount: 1, rows: [{ is_available: false, slots: [] }] };
    return { rowCount: 0, rows: [] };
  } };
  assert.deepEqual(await policy.availableSlots('doctor', day(1), fake), []);
  await assert.rejects(policy.assertBookable('doctor', day(1), '09:00 AM', null, fake), /unavailable/);
});

test('a doctor can replace default times with a custom 30-minute weekday slot', async () => {
  const fake = { query: async sql => {
    if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id: 'doctor' }] };
    if (sql.includes('FROM doctor_weekly_availability')) return { rowCount: 1, rows: [{ is_available: true, slots: ['08:00 AM'] }] };
    return { rowCount: 0, rows: [] };
  } };
  assert.deepEqual(await policy.availableSlots('doctor', day(1), fake), ['08:00 AM']);
  await assert.doesNotReject(policy.assertBookable('doctor', day(1), '08:00 AM', null, fake));
  await assert.rejects(policy.assertBookable('doctor', day(1), '09:00 AM', null, fake), /unavailable/);
  assert.equal(policy.validSlot('08:15 AM'), false);
  assert.equal(policy.validSlot('11:30 PM'), false);
});
