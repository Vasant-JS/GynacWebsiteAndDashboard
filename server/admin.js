const express = require('express');
const bcrypt = require('bcryptjs');
const { pool, isDbUnavailable } = require('./db');

const router = express.Router();


async function currentAdmin(req) {
  const sessionAdmin = req.authUser?.isAdmin ? req.authUser : req.session.adminUser;
  const email = sessionAdmin?.email;
  if (!email) return null;
  const result = await pool.query("SELECT id, display_name, email, profile FROM users WHERE role = 'DOCTOR' AND metadata->>'isAdmin' = 'true' AND email = $1 LIMIT 1", [email]);
  return result.rows[0] || null;
}

router.get('/dashboard', async (req, res, next) => {
  try {
    const admin = await currentAdmin(req);
    if (!admin) return res.status(404).json({ message: 'Admin record not found in database.' });
    const [counts, appointments, payments, activity, trend] = await Promise.all([
      pool.query(
        `
          SELECT
            count(*) FILTER (WHERE role = 'DOCTOR' AND status = 'ACTIVE') AS active_doctors,
            count(*) FILTER (WHERE role = 'PATIENT') AS total_patients,
            count(*) FILTER (WHERE role = 'PATIENT' AND created_at >= now() - interval '7 days') AS new_patients
          FROM users
        `,
      ),
      pool.query(
        `
          SELECT count(*) FILTER (WHERE appointment_at::date = current_date) AS today_appointments,
                 count(*) FILTER (WHERE status = 'SCHEDULED') AS scheduled,
                 count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
                 count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled
          FROM appointments
        `,
      ),
      pool.query(
        `
          SELECT COALESCE(sum(amount) FILTER (WHERE created_at::date = current_date AND status = 'PAID'), 0) AS today_revenue,
                 COALESCE(sum(amount) FILTER (WHERE status = 'PENDING'), 0) AS pending_amount,
                 COALESCE(sum(amount) FILTER (WHERE status = 'REFUNDED'), 0) AS refunded_amount
          FROM payments
        `,
      ),
      pool.query(
        `
          SELECT 'Appointment' AS action, service_type AS entity, status, updated_at AS timestamp FROM appointments
          UNION ALL
          SELECT 'Payment' AS action, currency || ' ' || amount::text AS entity, status, created_at AS timestamp FROM payments
          ORDER BY timestamp DESC LIMIT 8
        `,
      ),
      pool.query(
        `
          SELECT to_char(day, 'Dy') AS label,
                 count(a.id) FILTER (WHERE a.status <> 'CANCELLED') AS confirmed,
                 count(a.id) FILTER (WHERE a.status = 'SCHEDULED') AS pending
          FROM generate_series(current_date - interval '6 days', current_date, interval '1 day') AS day
          LEFT JOIN appointments a ON a.appointment_at::date = day::date
          GROUP BY day ORDER BY day
        `,
      ),
    ]);
    res.json({
      admin: { id: admin.id, displayName: admin.display_name, email: admin.email, profile: admin.profile || {} },
      stats: {
        ...counts.rows[0],
        ...appointments.rows[0],
        todayRevenue: Number(payments.rows[0].today_revenue || 0),
        pendingAmount: Number(payments.rows[0].pending_amount || 0),
        refundedAmount: Number(payments.rows[0].refunded_amount || 0),
      },
      activity: activity.rows,
      trend: trend.rows.map((item) => ({ label: item.label, confirmed: Number(item.confirmed || 0), pending: Number(item.pending || 0) })),
      storage: 'postgres',
    });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/doctors', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `
        SELECT u.id, u.display_name, u.email, u.phone, u.status, u.profile, (u.metadata->>'isAdmin'='true') AS is_admin,
               count(a.id) FILTER (WHERE (a.attended_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_slots, count(a.id) AS attended_count, count(a.id) FILTER (WHERE a.status='COMPLETED') AS completed_count
        FROM users u
        LEFT JOIN appointments a ON a.attended_by = u.id
        WHERE u.role = 'DOCTOR' AND COALESCE(u.metadata->>'retiredFromRoster', 'false') <> 'true'
        GROUP BY u.id
        ORDER BY u.display_name ASC
      `,
    );
    res.json({ doctors: result.rows.map((doctor) => ({ ...doctor, specialization: doctor.profile?.specialization || 'Gynecology', consultationFee: Number(doctor.profile?.consultationFee || 800), todaySlots: Number(doctor.today_slots || 0) })) });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.post('/doctors', async (req, res, next) => {
  try {
    const displayName = String(req.body.displayName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const specialization = String(req.body.specialization || 'Gynecology').trim();
    const consultationFee = Number(req.body.consultationFee || 800);
    const passwordHash = await bcrypt.hash(String(req.body.password || 'doctor123'), 10);
    if (!displayName || !email) return res.status(400).json({ message: 'Doctor name and email are required.' });
    const saved = await pool.query(
      "INSERT INTO users (role, display_name, email, password_hash, profile, metadata) VALUES ('DOCTOR', $1, $2, $3, $4::jsonb, $5::jsonb) RETURNING id, display_name, email, status, profile",
      [displayName, email, passwordHash, JSON.stringify({ specialization, consultationFee, title: `${specialization} Specialist` }), JSON.stringify({ createdBy: 'admin_portal', isAdmin: req.body.isAdmin === true || req.body.isAdmin === 'true' })],
    );
    res.status(201).json({ doctor: saved.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ message: 'A doctor with this email already exists.' });
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.patch('/doctors/:id/status', async (req, res, next) => {
  try {
    const status = String(req.body.status || '').toUpperCase();
    if (!['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(status)) return res.status(400).json({ message: 'Unsupported doctor status.' });
    const updated = await pool.query("UPDATE users SET status = $1, updated_at = now() WHERE id = $2 AND role = 'DOCTOR' RETURNING id, display_name, email, status, profile", [status, req.params.id]);
    if (!updated.rowCount) return res.status(404).json({ message: 'Doctor not found.' });
    res.json({ doctor: updated.rows[0] });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/patients', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const result = await pool.query(
      `
        SELECT id, display_name, email, phone, status, profile, created_at
        FROM users
        WHERE role = 'PATIENT' AND ($1 = '' OR display_name ILIKE $2 OR phone ILIKE $2 OR email ILIKE $2)
        ORDER BY created_at DESC LIMIT 100
      `,
      [q, `%${q}%`],
    );
    const stats = await pool.query("SELECT count(*) AS total_patients, count(*) FILTER (WHERE created_at >= now() - interval '7 days') AS new_this_week FROM users WHERE role = 'PATIENT'");
    res.json({ patients: result.rows, stats: stats.rows[0] });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/payments', async (_req, res, next) => {
  try {
    const summary = await pool.query(
      `
        SELECT COALESCE(sum(amount - COALESCE((metadata->>'refundedAmount')::numeric,0)) FILTER (WHERE created_at::date = current_date AND status = 'PAID'), 0) AS today,
               COALESCE(sum(amount) FILTER (WHERE status = 'PENDING'), 0) AS pending,
               COALESCE(sum(COALESCE((metadata->>'refundedAmount')::numeric,CASE WHEN status='REFUNDED' THEN amount ELSE 0 END)), 0) AS refunded
        FROM payments
      `,
    );
    const payments = await pool.query(
      `
        SELECT p.*, u.display_name AS patient_name, a.service_type, a.appointment_at, d.display_name AS doctor_name
        FROM payments p
        LEFT JOIN users u ON u.id = p.patient_id
        LEFT JOIN appointments a ON a.id = p.appointment_id
        LEFT JOIN users d ON d.id = a.attended_by
        ORDER BY p.created_at DESC LIMIT 100
      `,
    );
    res.json({ summary: { today: Number(summary.rows[0].today || 0), pending: Number(summary.rows[0].pending || 0), refunded: Number(summary.rows[0].refunded || 0) }, payments: payments.rows });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});
router.patch('/appointments/:id/reschedule',async(req,res,next)=>{
  try {
    const date=String(req.body.date || '').trim(),time=String(req.body.time || '').trim();
    const appointment=await require('./appointment-changes').changeAppointment(req.params.id,'ADMIN',req.authUser.id,{status:'SCHEDULED',prepareTime:(item,client)=>require('./booking-policy').assertBookable(item.doctor_id,date,time,item.id,client,false)});
    res.json({appointment});
  }catch(error){if(error.status)return res.status(error.status).json({message:error.message});next(error);}
});
router.get('/reports',async(req,res,next)=>{
  try {
    const rows=await pool.query(`SELECT a.id,a.appointment_at,a.service_type,a.status,a.metadata->'scheduleHistory' AS schedule_history,p.display_name AS patient_name,d.display_name AS doctor_name,COALESCE(sum(pay.amount) FILTER (WHERE pay.status='PAID'),0) AS paid_amount FROM appointments a JOIN users p ON p.id=a.patient_id LEFT JOIN users d ON d.id=a.doctor_id LEFT JOIN payments pay ON pay.appointment_id=a.id GROUP BY a.id,p.display_name,d.display_name ORDER BY a.appointment_at DESC LIMIT 500`);
    res.json({appointments:rows.rows});
  }catch(error){next(error);}
});
router.get('/reports.csv',async(req,res,next)=>{
  try {
    const rows=await pool.query(`SELECT a.id,a.appointment_at,a.service_type,a.status,p.display_name AS patient_name,d.display_name AS doctor_name,COALESCE(sum(pay.amount) FILTER (WHERE pay.status='PAID'),0) AS paid_amount FROM appointments a JOIN users p ON p.id=a.patient_id LEFT JOIN users d ON d.id=a.doctor_id LEFT JOIN payments pay ON pay.appointment_id=a.id GROUP BY a.id,p.display_name,d.display_name ORDER BY a.appointment_at DESC`);
    const columns=['id','appointment_at','service_type','status','patient_name','doctor_name','paid_amount'];
    const quote=value=>'"'+String(value ?? '').replace(/"/g,'""')+'"';
    res.type('text/csv').set('Content-Disposition','attachment; filename="appointment-report.csv"').send([columns.join(','),...rows.rows.map(row=>columns.map(key=>quote(row[key])).join(','))].join('\r\n'));
  }catch(error){next(error);}
});
router.get('/reports/payments.csv',async(req,res,next)=>{
  try{
    const rows=await pool.query('SELECT p.id,p.created_at,p.amount,p.currency,p.status,p.appointment_id,u.display_name AS patient_name,d.display_name AS doctor_name FROM payments p LEFT JOIN users u ON u.id=p.patient_id LEFT JOIN appointments a ON a.id=p.appointment_id LEFT JOIN users d ON d.id=a.doctor_id ORDER BY p.created_at DESC');
    const columns=['id','created_at','amount','currency','status','appointment_id','patient_name','doctor_name'];
    const quote=value=>'"'+String(value ?? '').replace(/"/g,'""')+'"';
    res.type('text/csv').set('Content-Disposition','attachment; filename="payment-report.csv"').send([columns.join(','),...rows.rows.map(row=>columns.map(key=>quote(row[key])).join(','))].join('\r\n'));
  }catch(error){next(error);}
});

router.patch('/payments/:id/status', async (req, res, next) => {
  try {
    const payment = await pool.query('SELECT metadata FROM payments WHERE id=$1',[req.params.id]);
    if(payment.rows[0]?.metadata?.gateway==='razorpay')return res.status(409).json({message:'Razorpay statuses are verified by the gateway and cannot be changed manually.'});
    const status = String(req.body.status || '').toUpperCase();
    if (!['PENDING', 'PAID', 'FAILED', 'REFUNDED'].includes(status)) return res.status(400).json({ message: 'Unsupported payment status.' });
    const updated = await pool.query('UPDATE payments SET status = $1, metadata = metadata || $2::jsonb WHERE id = $3 RETURNING *', [status, JSON.stringify({ updatedBy: 'admin_portal', updatedAt: new Date().toISOString() }), req.params.id]);
    if (!updated.rowCount) return res.status(404).json({ message: 'Payment not found.' });
    res.json({ payment: updated.rows[0] });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/settings/attributes', async (_req, res, next) => {
  try {
    const result = await pool.query('SELECT * FROM entity_attributes ORDER BY entity_type, label');
    res.json({ attributes: result.rows });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

module.exports = { adminRouter: router };

router.patch('/doctors/:id/profile', async (req, res, next) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ message: 'Invalid doctor.' });
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter the doctor login email.' });
  if (password && (password.length < 12 || password.length > 72)) return res.status(400).json({ message: 'Use a password of 12 to 72 characters.' });
  const qualifications = String(req.body.qualifications || '').trim();
  const languages = req.body.languages || [];
  const experienceYears = req.body.experienceYears === '' || req.body.experienceYears == null ? null : Number(req.body.experienceYears);
  const feePatch = {};
  if(Object.prototype.hasOwnProperty.call(req.body,'consultationFee')) {
    if(req.body.consultationFee==='' || req.body.consultationFee===null)feePatch.consultationFee=null;
    else {
      try { feePatch.consultationFee=require('./razorpay').amountInPaise(req.body.consultationFee)/100; }
      catch(_) { return res.status(400).json({message:'Enter a positive consultation fee with at most two decimal places.'}); }
    }
  }
  if (qualifications.length > 500 || !Array.isArray(languages) || languages.length > 10 || languages.some(value => typeof value !== 'string' || value.length > 40)) return res.status(400).json({ message: 'Invalid professional details.' });
  if (experienceYears !== null && (!Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 80)) return res.status(400).json({ message: 'Enter valid years of experience.' });
  try {
    const hash = password ? await bcrypt.hash(password, 12) : null;
    const adminPatch=Object.prototype.hasOwnProperty.call(req.body,'isAdmin')?{isAdmin:req.body.isAdmin===true || req.body.isAdmin==='true'}:{};
    const result = await pool.query("UPDATE users SET email = $1, password_hash = COALESCE($2, password_hash), profile = profile || $3::jsonb, metadata=metadata || $5::jsonb, updated_at = now() WHERE id = $4 AND role = 'DOCTOR' AND COALESCE(metadata->>'retiredFromRoster', 'false') <> 'true' RETURNING id", [email, hash, JSON.stringify({ qualifications, languages, experienceYears, ...feePatch }), req.params.id,JSON.stringify(adminPatch)]);
    if (!result.rowCount) return res.status(404).json({ message: 'Doctor not found.' });
    res.json({ message: 'Doctor account and professional details saved.' });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ message: 'This email is already used by another account.' });
    next(error);
  }
});
