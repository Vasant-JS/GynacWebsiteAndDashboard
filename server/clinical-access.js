const { pool } = require('./db');

function canWritePrescription(appointment, doctorId) {
  return appointment.doctor_id === doctorId && appointment.attended_by === doctorId && appointment.status !== 'CANCELLED';
}

// Serialize prescription writes with cancellation and attendance changes.
async function withPrescriptionConsultation(id, doctorId, write) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'SELECT id, patient_id, doctor_id, attended_by, status FROM appointments WHERE id=$1 AND doctor_id=$2 AND attended_by=$2 FOR UPDATE',
      [id, doctorId],
    );
    const appointment = result.rows[0];
    if (!appointment) {
      throw Object.assign(new Error('Only the attending doctor can write prescriptions for this consultation.'), { status: 404 });
    }
    if (!canWritePrescription(appointment, doctorId)) {
      throw Object.assign(new Error('Cancelled consultations cannot receive prescriptions.'), { status: 409 });
    }
    const value = await write(client, appointment);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { canWritePrescription, withPrescriptionConsultation };
