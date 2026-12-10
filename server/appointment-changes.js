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

async function changeAppointment(id, role, userId, { status, prepareTime } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const column = role === 'DOCTOR' ? 'doctor_id' : role === 'ADMIN' ? null : 'patient_id';
    const result = await client.query(`SELECT * FROM appointments WHERE id=$1 ${column ? `AND ${column}=$2` : ''} FOR UPDATE`, column ? [id,userId] : [id]);
    const appointment = result.rows[0];
    if (!appointment) throw Object.assign(new Error('Appointment not found.'),{status:404});
    if(prepareTime && role==='PATIENT')assertPatientRescheduleAllowed(appointment);
    if(prepareTime && role==='PATIENT' && ['CANCELLED','COMPLETED'].includes(appointment.status))throw Object.assign(new Error('Closed appointments cannot be rescheduled by patients.'),{status:409});
    if (!prepareTime && ['CANCELLED','COMPLETED'].includes(appointment.status) && status !== appointment.status) throw Object.assign(new Error('Closed appointments cannot be changed.'),{status:409});
    let appointmentAt = appointment.appointment_at;
    if (prepareTime) {
      appointmentAt = await prepareTime(appointment,client);
    }
    let meeting = appointment.metadata?.virtualMeeting;
    if (prepareTime || (status === 'CANCELLED' && appointment.status !== 'CANCELLED')) {
      try {
        if(prepareTime && (!meeting?.calendarEventId || meeting.mode==='cancelled')){
          const [patient,doctor]=await Promise.all([
            client.query('SELECT id,display_name,email FROM users WHERE id=$1',[appointment.patient_id]),
            client.query('SELECT id,display_name,email FROM users WHERE id=$1',[appointment.doctor_id]),
          ]);
          meeting=await createConsultationMeeting({appointmentId:id,appointmentAt,durationMinutes:appointment.duration_minutes || 30,serviceType:appointment.service_type,patient:patient.rows[0],doctor:doctor.rows[0]});
        } else meeting = await syncConsultationMeeting(appointment,{cancel:status==='CANCELLED',appointmentAt});
      }
      catch (error) { throw Object.assign(new Error('Google Calendar could not synchronize this change. Your appointment has not changed. Try again or contact the hospital.'),{status:502,publicMessage:'Google Calendar could not synchronize this change. Your appointment has not changed. Try again or contact the hospital.'}); }
    }
    const history = prepareTime ? [...(Array.isArray(appointment.metadata?.scheduleHistory) ? appointment.metadata.scheduleHistory : []), {appointmentAt:appointment.appointment_at, status:appointment.status, rescheduledBy:role.toLowerCase(), rescheduledAt:new Date().toISOString(), virtualMeeting:appointment.metadata?.virtualMeeting || null}] : null;
    const previousPatientChanges = Math.max(Number(appointment.metadata?.patientRescheduleCount || 0), appointment.metadata?.rescheduledBy === 'patient' ? 1 : 0, (Array.isArray(appointment.metadata?.scheduleHistory) ? appointment.metadata.scheduleHistory : []).filter(item=>item.rescheduledBy==='patient').length);
    const metadata = { ...(meeting ? {virtualMeeting:meeting} : {}), ...(prepareTime ? {scheduleHistory:history,rescheduledBy:role.toLowerCase(),rescheduledAt:new Date().toISOString(),patientRescheduleCount:previousPatientChanges+(role==='PATIENT'?1:0)} : {}), ...(status==='CANCELLED' && role==='PATIENT' ? {cancellation:{cancelledBy:'patient',cancelledAt:new Date().toISOString(),refundPolicy:'NO_REFUND'}} : {}) };
    const updated = await client.query('UPDATE appointments SET status=$1, appointment_at=$2, metadata=metadata || $3::jsonb, updated_at=now() WHERE id=$4 RETURNING *', [status || appointment.status,appointmentAt,JSON.stringify(metadata),id]);
    await client.query('COMMIT'); return updated.rows[0];
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
module.exports = { changeAppointment, assertPatientRescheduleAllowed };
