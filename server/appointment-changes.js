const { pool } = require('./db');
const { syncConsultationMeeting, createConsultationMeeting } = require('./meeting');
const { dateKey } = require('./appointment-date');

function assertPatientRescheduleAllowed(appointment, now = new Date()) {
  if (dateKey(appointment.appointment_at) <= dateKey(now)) throw Object.assign(new Error('Patients can reschedule only until the night before the appointment (India Standard Time).'), { status: 409 });
  const history = Array.isArray(appointment.metadata?.scheduleHistory) ? appointment.metadata.scheduleHistory : [];
  if (Number(appointment.metadata?.patientRescheduleCount || 0) >= 1 || history.some(item => String(item.rescheduledBy).toLowerCase() === 'patient') || appointment.metadata?.rescheduledBy === 'patient') {
    throw Object.assign(new Error('Patients can reschedule an appointment only once.'), { status: 409 });
  }
}

const calendarSyncPending = 'reschedule_sync_pending';
const calendarSyncError = 'Google Calendar could not synchronize this change. Try again or contact the hospital.';

async function updateCalendar(client, appointment, appointmentAt, cancel) {
  const storedMeeting = appointment.metadata?.virtualMeeting;
  const meeting = storedMeeting?.mode === calendarSyncPending ? storedMeeting.previousEvent : storedMeeting;
  if (cancel || (meeting?.calendarEventId && meeting.mode !== 'cancelled')) {
    if (cancel && !meeting?.calendarEventId && storedMeeting?.mode === calendarSyncPending) return { provider: 'google_meet', mode: 'cancelled', meetLink: null };
    return syncConsultationMeeting({ ...appointment, metadata: { virtualMeeting: meeting } }, { cancel, appointmentAt });
  }
  const [patient, doctor] = await Promise.all([
    client.query('SELECT id,display_name,email FROM users WHERE id=$1', [appointment.patient_id]),
    client.query('SELECT id,display_name,email FROM users WHERE id=$1', [appointment.doctor_id]),
  ]);
  return createConsultationMeeting({ appointmentId: appointment.id, appointmentAt, durationMinutes: appointment.duration_minutes || 30, serviceType: appointment.service_type, patient: patient.rows[0] || {}, doctor: doctor.rows[0] });
}

async function changeAppointment(id, role, userId, { status, prepareTime, retryCalendar = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const column = role === 'DOCTOR' ? 'doctor_id' : role === 'ADMIN' ? null : 'patient_id';
    const result = await client.query(`SELECT * FROM appointments WHERE id=$1 ${column ? `AND ${column}=$2` : ''} FOR UPDATE`, column ? [id,userId] : [id]);
    const appointment = result.rows[0];
    if (!appointment) throw Object.assign(new Error('Appointment not found.'),{status:404});
    let meeting = appointment.metadata?.virtualMeeting;
    if (retryCalendar && ['CANCELLED', 'COMPLETED'].includes(appointment.status)) {
      throw Object.assign(new Error('Calendar sync is unavailable for closed appointments.'), { status: 409 });
    }
    if (retryCalendar && meeting?.mode !== calendarSyncPending) {
      await client.query('COMMIT');
      return appointment;
    }
    if(prepareTime && role==='PATIENT')assertPatientRescheduleAllowed(appointment);
    if(prepareTime && role==='PATIENT' && ['CANCELLED','COMPLETED'].includes(appointment.status))throw Object.assign(new Error('Closed appointments cannot be rescheduled by patients.'),{status:409});
    if (status && !prepareTime && ['CANCELLED','COMPLETED'].includes(appointment.status) && status !== appointment.status) throw Object.assign(new Error('Closed appointments cannot be changed.'),{status:409});
    let appointmentAt = appointment.appointment_at;
    if (prepareTime) {
      appointmentAt = await prepareTime(appointment,client);
    }
    if (prepareTime || retryCalendar || (status === 'CANCELLED' && appointment.status !== 'CANCELLED')) {
      try {
        const synced = await updateCalendar(client, appointment, appointmentAt, status === 'CANCELLED');
        if (meeting?.mode === calendarSyncPending && synced?.mode === 'not_configured') {
          throw Object.assign(new Error('Google Calendar is not configured.'), { calendarCode: 'authorization_required' });
        }
        meeting = synced;
      } catch (error) {
        console.warn('Google Calendar appointment sync failed:', error.calendarCode || error.name);
        if (!prepareTime || role === 'PATIENT') {
          const message = retryCalendar && error.calendarCode === 'authorization_required'
            ? 'Google Calendar needs to be reconnected before the invite can be updated.'
            : retryCalendar ? calendarSyncError : 'Google Calendar could not synchronize this change. Your appointment has not changed. Try again or contact the hospital.';
          throw Object.assign(new Error(message), { status: 502 });
        }
        const previousEvent = meeting?.mode === calendarSyncPending ? meeting.previousEvent : meeting;
        meeting = {
          provider: 'google_meet',
          mode: calendarSyncPending,
          meetLink: null,
          ...(previousEvent?.calendarEventId && { previousEvent: { calendarEventId: previousEvent.calendarEventId, calendarId: previousEvent.calendarId, mode: previousEvent.mode } }),
        };
      }
    }
    const history = prepareTime ? [...(Array.isArray(appointment.metadata?.scheduleHistory) ? appointment.metadata.scheduleHistory : []), {appointmentAt:appointment.appointment_at, status:appointment.status, rescheduledBy:role.toLowerCase(), rescheduledAt:new Date().toISOString(), virtualMeeting:appointment.metadata?.virtualMeeting || null}] : null;
    const previousPatientChanges = Math.max(Number(appointment.metadata?.patientRescheduleCount || 0), appointment.metadata?.rescheduledBy === 'patient' ? 1 : 0, (Array.isArray(appointment.metadata?.scheduleHistory) ? appointment.metadata.scheduleHistory : []).filter(item=>item.rescheduledBy==='patient').length);
    const metadata = { ...(meeting ? {virtualMeeting:meeting} : {}), ...(prepareTime ? {scheduleHistory:history,rescheduledBy:role.toLowerCase(),rescheduledAt:new Date().toISOString(),patientRescheduleCount:previousPatientChanges+(role==='PATIENT'?1:0)} : {}), ...(status==='CANCELLED' && role==='PATIENT' ? {cancellation:{cancelledBy:'patient',cancelledAt:new Date().toISOString(),refundPolicy:'NO_REFUND'}} : {}) };
    const updated = await client.query('UPDATE appointments SET status=$1, appointment_at=$2, metadata=metadata || $3::jsonb, updated_at=now() WHERE id=$4 RETURNING *', [status || appointment.status,appointmentAt,JSON.stringify(metadata),id]);
    await client.query('COMMIT'); return updated.rows[0];
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
module.exports = { changeAppointment, assertPatientRescheduleAllowed, calendarSyncPending };
