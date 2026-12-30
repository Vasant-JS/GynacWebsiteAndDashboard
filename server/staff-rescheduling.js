const express = require('express');
const { pool } = require('./db');
const { assertBookable, assertBookingDate, availableSlots, fail } = require('./booking-policy');
const { changeAppointment } = require('./appointment-changes');

function staffReschedulingRouter(role) {
  const router = express.Router();
  router.param('id', async (req, _res, next, id) => {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return next(fail('Invalid appointment.'));
    if (role === 'DOCTOR') {
      const doctor = await pool.query("SELECT 1 FROM users WHERE id=$1 AND role='DOCTOR' AND status='ACTIVE'", [req.authUser.id]);
      if (!doctor.rowCount) return next(fail('Doctor not found.', 404));
    }
    next();
  });

  router.get('/:id/reschedule-slots', async (req, res) => {
    const date = String(req.query.date || '');
    assertBookingDate(date, { patient: false });
    const doctorId = role === 'DOCTOR' ? req.authUser.id : null;
    const result = await pool.query('SELECT doctor_id FROM appointments WHERE id=$1 AND ($2::uuid IS NULL OR doctor_id=$2)', [req.params.id, doctorId]);
    const appointment = result.rows[0];
    if (!appointment) throw fail('Appointment not found.', 404);
    if (!appointment.doctor_id) throw fail('A doctor must be assigned before rescheduling this appointment.', 409);
    const slots = await availableSlots(appointment.doctor_id, date, pool, req.params.id);
    res.set('Cache-Control', 'no-store').json({ slots });
  });

  router.patch('/:id/reschedule', async (req, res) => {
    const date = String(req.body.date || '').trim();
    const time = String(req.body.time || '').trim();
    const appointment = await changeAppointment(req.params.id, role, req.authUser.id, {
      status: 'SCHEDULED',
      prepareTime: (item, client) => {
        if (!item.doctor_id) throw fail('A doctor must be assigned before rescheduling this appointment.', 409);
        return assertBookable(item.doctor_id, date, time, item.id, client, false);
      },
    });
    res.json({ appointment });
  });

  router.patch('/:id/calendar-sync', async (req, res) => {
    const appointment = await changeAppointment(req.params.id, role, req.authUser.id, { retryCalendar: true });
    res.json({ appointment });
  });

  router.use((error, _req, res, next) => {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  });
  return router;
}

module.exports = { staffReschedulingRouter };
