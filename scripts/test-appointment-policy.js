require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { pool } = require('../server/db');
const { assertPatientRescheduleAllowed, changeAppointment } = require('../server/appointment-changes');

const visit = { appointment_at: '2026-12-20T09:00:00+05:30', metadata: {} };

test('patient rescheduling closes at midnight IST on appointment day', () => {
  assert.doesNotThrow(() => assertPatientRescheduleAllowed(visit, new Date('2026-12-19T18:29:59Z')));
  assert.throws(() => assertPatientRescheduleAllowed(visit, new Date('2026-12-19T18:30:00Z')), /night before/);
});

test('a patient gets one reschedule, even after a doctor changes the schedule', () => {
  assert.throws(() => assertPatientRescheduleAllowed({ ...visit, metadata: { scheduleHistory: [{ rescheduledBy: 'patient' }, { rescheduledBy: 'doctor' }], rescheduledBy: 'doctor' } }, new Date('2026-12-18T00:00:00Z')), /only once/);
  assert.throws(() => assertPatientRescheduleAllowed({ ...visit, metadata: { patientRescheduleCount: 1, rescheduledBy: 'admin' } }, new Date('2026-12-18T00:00:00Z')), /only once/);
  assert.doesNotThrow(() => assertPatientRescheduleAllowed({ ...visit, metadata: { scheduleHistory: [{ rescheduledBy: 'admin' }] } }, new Date('2026-12-18T00:00:00Z')));
});

test('cancelling an open appointment after its start leaves a paid payment unchanged', async () => {
  const doctorId=randomUUID(),patientId=randomUUID(),appointmentId=randomUUID(),paymentId=randomUUID();
  try {
    await pool.query("INSERT INTO users (id,role,display_name,metadata) VALUES ($1,'DOCTOR','Policy Test Doctor','{\"test\":true}'),($2,'PATIENT','Policy Test Patient','{\"test\":true}')",[doctorId,patientId]);
    await pool.query("INSERT INTO appointments (id,doctor_id,patient_id,appointment_at,service_type,status) VALUES ($1,$2,$3,now()-interval '1 hour','Gynecology','SCHEDULED')",[appointmentId,doctorId,patientId]);
    await pool.query("INSERT INTO payments (id,appointment_id,patient_id,amount,currency,status) VALUES ($1,$2,$3,800,'INR','PAID')",[paymentId,appointmentId,patientId]);
    const changed=await changeAppointment(appointmentId,'PATIENT',patientId,{status:'CANCELLED'});
    assert.equal(changed.status,'CANCELLED');
    assert.equal(changed.metadata.cancellation.refundPolicy,'NO_REFUND');
    assert.equal((await pool.query('SELECT status FROM payments WHERE id=$1',[paymentId])).rows[0].status,'PAID');
  } finally {
    await pool.query('DELETE FROM payments WHERE id=$1',[paymentId]);
    await pool.query('DELETE FROM appointments WHERE id=$1',[appointmentId]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[[doctorId,patientId]]);
  }
});

test.after(async()=>pool.end());
