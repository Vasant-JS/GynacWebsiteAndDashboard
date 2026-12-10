const express = require('express');
const { pool } = require('./db');
const hospital = require('../assets/hospital.json');
const { requireRole } = require('./access');
const router = express.Router();
router.get('/consultation-times',async(req,res,next)=>{
  const date=String(req.query.date || ''),doctorId=String(req.query.doctorId || '');
  try{
    require('./booking-policy').assertBookingDate(date);
    if(!/^[0-9a-f-]{36}$/i.test(doctorId))return res.status(400).json({message:'Choose a doctor.'});
    const slots=await require('./booking-policy').availableSlots(doctorId,date);
    res.json({date,doctorId,slots,bookingMode:'DOCTOR_SCHEDULE'});
  }catch(error){if(error.status)return res.status(error.status).json({message:error.message});next(error);}
});

async function ensurePublicSchema(client = pool) {
  await client.query(`CREATE TABLE IF NOT EXISTS contact_enquiries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
    email text NOT NULL, subject text NOT NULL, message text NOT NULL,
    status text NOT NULL DEFAULT 'NEW', created_at timestamptz NOT NULL DEFAULT now())`);
}
router.get('/hospital', (_req, res) => res.json(hospital));
router.get('/doctors', async (_req, res, next) => {
  try {
    const doctors = await pool.query("SELECT id, display_name, profile, metadata->>'rosterKey' AS key FROM users WHERE role = 'DOCTOR' AND status = 'ACTIVE' AND COALESCE(metadata->>'test', 'false') <> 'true' ORDER BY display_name");
    res.json({ doctors: doctors.rows.map(doctor => ({
      id: doctor.id, key: doctor.key || doctor.id, name: doctor.display_name,
      qualifications: doctor.profile?.qualifications || '',
      specialization: doctor.profile?.specialization || 'Gynecology',
      title: doctor.profile?.title || '', photoUrl: doctor.profile?.photoUrl || '/assets/images/sumohan-care-logo.png',
      experienceYears: doctor.profile?.experienceYears ?? null,
      consultationFee: doctor.profile?.consultationFee ?? null,
      languages: Array.isArray(doctor.profile?.languages) ? doctor.profile.languages : [],
    })) });
  } catch (error) { next(error); }
});
router.get('/doctors/:id/availability', async (req, res, next) => {
  const date = String(req.query.date || '');
  const Clinical = require('../assets/js/clinical-schema');
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id) || !Clinical.dateValue(date)) return res.status(400).json({ message: 'Choose a valid doctor and date.' });
  try { require('./booking-policy').assertBookingDate(date); } catch (error) { return res.status(error.status || 400).json({message:error.message}); }
  try {
    const slots = await require('./booking-policy').availableSlots(req.params.id,date);
    res.json({ date, slots });
  } catch (error) { next(error); }
});
router.post('/contact', async (req, res, next) => {
  const { name, email, subject, message } = req.body;
  if (![name, email, subject, message].every(value => typeof value === 'string' && value.trim())) return res.status(400).json({ message: 'Complete all enquiry fields.' });
  if (name.length > 100 || subject.length > 200 || message.length > 4000 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter valid enquiry details.' });
  const now = Date.now();
  const recent = (req.session.enquiryTimes || []).filter(time => now - time < 600000);
  if (recent.length >= 3) return res.status(429).json({ message: 'Please wait before submitting another enquiry.' });
  try {
    const result = await pool.query('INSERT INTO contact_enquiries (name, email, subject, message) VALUES ($1, $2, $3, $4) RETURNING id', [name.trim(), email.trim().toLowerCase(), subject.trim(), message.trim()]);
    req.session.enquiryTimes = [...recent, now];
    res.status(201).json({ message: 'Your enquiry has been saved for the hospital team.', reference: result.rows[0].id });
  } catch (error) { next(error); }
});
router.get('/enquiries', requireRole('ADMIN'), async (_req, res, next) => {
  try { res.json({ enquiries: (await pool.query('SELECT * FROM contact_enquiries ORDER BY created_at DESC LIMIT 200')).rows }); }
  catch (error) { next(error); }
});
router.patch('/enquiries/:id', requireRole('ADMIN'), async (req, res, next) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id) || !['NEW', 'IN_PROGRESS', 'CLOSED'].includes(req.body.status)) return res.status(400).json({ message: 'Invalid enquiry update.' });
  try {
    const result = await pool.query('UPDATE contact_enquiries SET status = $1 WHERE id = $2 RETURNING id', [req.body.status, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ message: 'Enquiry not found.' });
    res.json({ message: 'Enquiry updated.' });
  } catch (error) { next(error); }
});
module.exports = { publicRouter: router, ensurePublicSchema };
