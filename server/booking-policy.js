const { pool } = require('./db');
const { dateKey } = require('./appointment-date');

const MAX_ADVANCE_DAYS = 15;
const SLOT_MINUTES = 30;
const ranges = [[9 * 60, 12 * 60], [13 * 60, 17 * 60], [18 * 60, 20 * 60]];
const slotLabel = minute => `${String(Math.floor(minute / 60) % 12 || 12).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')} ${minute >= 720 ? 'PM' : 'AM'}`;
const defaultSlots = ranges.flatMap(([start, end]) => {
  const slots = [];
  for (let minute = start; minute + SLOT_MINUTES <= end; minute += SLOT_MINUTES) slots.push(slotLabel(minute));
  return slots;
});
function validSlot(slot) {
  const match = String(slot).match(/^(\d{2}):(\d{2}) (AM|PM)$/);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 1 || hour > 12 || ![0, 30].includes(minute)) return false;
  const hour24 = hour % 12 + (match[3] === 'PM' ? 12 : 0);
  return hour24 * 60 + minute <= 23 * 60;
}
async function ensureWeeklySchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS doctor_weekly_availability (
    doctor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    weekday integer NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    is_available boolean NOT NULL DEFAULT false,
    slots text[] NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (doctor_id,weekday)
  )`);
}
const weekday = date => new Date(`${date}T00:00:00Z`).getUTCDay();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function dayNumber(date) { return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000); }
function assertBookingDate(date, { patient = true } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw fail('Choose a valid date.');
  const days = dayNumber(date) - dayNumber(dateKey(new Date()));
  if (days < 0) throw fail('Choose today or a future date.');
  if (patient && days > MAX_ADVANCE_DAYS) throw fail('Appointments can be booked up to 15 days ahead.');
}
function appointmentAt(date, slot) {
  const match = String(slot).match(/^(\d{2}):(\d{2}) (AM|PM)$/);
  if (!match) throw fail('Choose a 30-minute slot.');
  const hour = Number(match[1]) % 12 + (match[3] === 'PM' ? 12 : 0);
  const at = new Date(`${date}T${String(hour).padStart(2, '0')}:${match[2]}:00+05:30`);
  if (!Number.isFinite(at.getTime()) || at <= new Date()) throw fail('Choose a future slot.');
  return at;
}
async function availableSlots(doctorId, date, db = pool, excludeId = null) {
  const doctor = await db.query("SELECT id FROM users WHERE id=$1 AND role='DOCTOR' AND status='ACTIVE'", [doctorId]);
  if (!doctor.rowCount) throw fail('Choose an active doctor.', 404);
  const [rule, weekly, booked] = await Promise.all([
    db.query('SELECT is_available,slots FROM doctor_availability WHERE doctor_id=$1 AND available_date=$2::date', [doctorId, date]),
    db.query('SELECT is_available,slots FROM doctor_weekly_availability WHERE doctor_id=$1 AND weekday=$2',[doctorId,weekday(date)]),
    db.query(`
      SELECT to_char(candidate.local_at,'HH12:MI AM') AS slot
      FROM generate_series($2::date::timestamp, $2::date + time '23:00', interval '30 minutes') AS candidate(local_at)
      WHERE EXISTS (
        SELECT 1 FROM appointments
        WHERE doctor_id=$1 AND status<>'CANCELLED' AND ($3::uuid IS NULL OR id<>$3::uuid)
          AND appointment_at < (candidate.local_at AT TIME ZONE 'Asia/Kolkata') + interval '30 minutes'
          AND appointment_at + COALESCE(duration_minutes,15) * interval '1 minute' > (candidate.local_at AT TIME ZONE 'Asia/Kolkata')
      )
    `, [doctorId, date, excludeId]),
  ]);
  const selectedRule=rule.rows[0] || weekly.rows[0];
  const base = selectedRule ? (selectedRule.is_available ? selectedRule.slots : []) : defaultSlots;
  const occupied = new Set(booked.rows.map(row => row.slot));
  return base.filter(slot => validSlot(slot) && !occupied.has(slot) && (() => { try { appointmentAt(date, slot); return true; } catch (_) { return false; } })());
}
async function assertBookable(doctorId, date, slot, excludeId, db = pool, patient = true) {
  assertBookingDate(date, { patient });
  if (!validSlot(slot)) throw fail('Choose a 30-minute slot.');
  const at = appointmentAt(date, slot);
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [doctorId]);
  const rule = await db.query('SELECT is_available,slots FROM doctor_availability WHERE doctor_id=$1 AND available_date=$2::date', [doctorId, date]);
  const weekly=rule.rowCount ? null : await db.query('SELECT is_available,slots FROM doctor_weekly_availability WHERE doctor_id=$1 AND weekday=$2',[doctorId,weekday(date)]);
  const selectedRule=rule.rows[0] || weekly?.rows[0];
  if (selectedRule ? (!selectedRule.is_available || !selectedRule.slots.includes(slot)) : !defaultSlots.includes(slot)) throw fail('This doctor is unavailable at the selected time.', 409);
  const conflict = await db.query("SELECT id FROM appointments WHERE doctor_id=$1 AND appointment_at < ($2::timestamptz + interval '30 minutes') AND appointment_at + (COALESCE(duration_minutes,15) * interval '1 minute') > $2::timestamptz AND status<>'CANCELLED' AND ($3::uuid IS NULL OR id<>$3::uuid) LIMIT 1", [doctorId, at, excludeId || null]);
  if (conflict.rowCount) throw fail('This doctor’s slot has already been booked.', 409);
  return at;
}
module.exports = { defaultSlots, validSlot, assertBookingDate, availableSlots, assertBookable, appointmentAt, fail, ensureWeeklySchema };
