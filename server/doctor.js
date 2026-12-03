const {isPastAppointmentDate}=require('./appointment-date');
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { pool, isDbUnavailable } = require('./db');
const { changeAppointment } = require('./appointment-changes');
const {withEditableConsultation}=require('./clinical-access');

const router = express.Router();
const DEFAULT_SLOTS = generateSlots([
  ['09:00', '12:00'],
  ['13:00', '17:00'],
  ['18:00', '20:00'],
]);
const uploadDir = path.join(__dirname, '..', 'uploads');
const prescriptionPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.mimetype) || file.mimetype==='application/pdf') return cb(null, true);
    const error = new Error('Upload a JPEG, PNG, WebP or PDF prescription scan.');
    error.status = 400;
    return cb(error);
  },
});
const SLOT_DURATION_MINUTES = 15;

function generateSlots(ranges) {
  const slots = [];
  ranges.forEach(([start, end]) => {
    const [startHour, startMinute] = start.split(':').map(Number);
    const [endHour, endMinute] = end.split(':').map(Number);
    let cursor = startHour * 60 + startMinute;
    const endAt = endHour * 60 + endMinute;
    while (cursor <= endAt) {
      const hour24 = Math.floor(cursor / 60);
      const minute = cursor % 60;
      const period = hour24 >= 12 ? 'PM' : 'AM';
      const hour12 = hour24 % 12 || 12;
      slots.push(`${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`);
      cursor += 15;
    }
  });
  return slots;
}

function slotToMinutes(slot) {
  const match = String(slot || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const period = match[3].toUpperCase();
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (period === 'PM' && hour !== 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  return hour * 60 + minute;
}

function fromMinutes(minutes) {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
}

function rangeFromSlot(slot) {
  const startMinutes = slotToMinutes(slot);
  return {
    start: slot,
    end: startMinutes == null ? '' : fromMinutes(startMinutes + SLOT_DURATION_MINUTES),
  };
}

function validateAvailabilitySlots(slots, slotRanges = []) {
  const ranges = Array.isArray(slotRanges) && slotRanges.length
    ? slotRanges.map((range) => ({ start: String(range.start || '').trim(), end: String(range.end || '').trim() }))
    : slots.map(rangeFromSlot);
  const filtered = ranges.filter((range) => range.start || range.end);
  const starts = filtered.map((range) => range.start);
  if (new Set(starts).size !== starts.length) return { ok: false, message: 'Duplicate slot start times are not allowed.' };
  const invalid = filtered.find((range) => slotToMinutes(range.start) == null || slotToMinutes(range.end) == null);
  if (invalid) return { ok: false, message: 'Enter a valid start and end time for every slot.' };
  const reversed = filtered.find((range) => slotToMinutes(range.end) <= slotToMinutes(range.start));
  if (reversed) return { ok: false, message: `${reversed.end} must be later than ${reversed.start}.` };
  const sorted = [...filtered].sort((left, right) => slotToMinutes(left.start) - slotToMinutes(right.start));
  for (let index = 1; index < sorted.length; index += 1) {
    if (slotToMinutes(sorted[index - 1].end) > slotToMinutes(sorted[index].start)) {
      return { ok: false, message: `${sorted[index - 1].start} - ${sorted[index - 1].end} overlaps with ${sorted[index].start} - ${sorted[index].end}.` };
    }
  }
  return { ok: true, ranges: sorted, slots: sorted.map((range) => range.start) };
}

function selectedAvailabilitySlots(slots, validStarts) {
  const available = new Set(validStarts);
  const selected = Array.from(new Set(slots)).filter((slot) => available.has(slot));
  return selected.sort((left, right) => slotToMinutes(left) - slotToMinutes(right));
}


async function currentDoctor(req) {
  const sessionDoctor = req.authUser?.role === 'DOCTOR' ? req.authUser : req.session.doctorUser;
  if (!sessionDoctor?.id) return null;
  const doctorResult = await pool.query('SELECT id, display_name, email, profile FROM users WHERE role = $1 AND id = $2 AND status = $3 LIMIT 1', ['DOCTOR', sessionDoctor.id, 'ACTIVE']);
  return doctorResult.rows[0] || null;
}

function monthBounds(monthValue) {
  const now = new Date();
  const match = String(monthValue || '').match(/^(\d{4})-(\d{2})$/);
  const year = match ? Number(match[1]) : now.getFullYear();
  const month = match ? Number(match[2]) - 1 : now.getMonth();
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 1);
  return {
    start: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`,
    end: `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-01`,
  };
}

router.get('/profile', async (req,res,next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({message:'Doctor not found.'});
    res.json({user:{id:doctor.id,role:'DOCTOR',displayName:doctor.display_name,email:doctor.email,profile:doctor.profile || {}}});
  } catch(error) {next(error);}
});

router.patch('/profile', async (req,res,next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({message:'Doctor not found.'});
    const experienceYears = req.body.experienceYears === '' || req.body.experienceYears == null ? null : Number(req.body.experienceYears);
    if (experienceYears !== null && (!['string','number'].includes(typeof req.body.experienceYears) || !Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 80)) return res.status(400).json({message:'Experience must be between 0 and 80 years.'});
    if (!Array.isArray(req.body.languages) || req.body.languages.length > 12 || req.body.languages.some(value=>typeof value!=='string' || !value.trim() || value.trim().length>50)) return res.status(400).json({message:'Enter up to 12 languages, each no longer than 50 characters.'});
    const languages = [...new Map(req.body.languages.map(value=>[value.trim().toLowerCase(),value.trim()])).values()];
    const saved = await pool.query("UPDATE users SET profile=profile || $1::jsonb,updated_at=now() WHERE id=$2 AND role='DOCTOR' RETURNING id,display_name,email,profile",[JSON.stringify({experienceYears,languages}),doctor.id]);
    const user={id:doctor.id,role:'DOCTOR',displayName:saved.rows[0].display_name,email:saved.rows[0].email,profile:saved.rows[0].profile};
    req.session.doctorUser=user;
    if(req.session.user?.role==='DOCTOR')req.session.user=user;
    res.json({user,message:'Experience and languages saved.'});
  } catch(error) {next(error);}
});

router.get('/payments', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found.' });
    const Clinical = require('../assets/js/clinical-schema');
    const start = String(req.query.start || ''), end = String(req.query.end || '');
    const status = String(req.query.status || '').toUpperCase();
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 25);
    if ((start && !Clinical.dateValue(start)) || (end && !Clinical.dateValue(end)) || (start && end && start > end)) return res.status(400).json({ message: 'Choose a valid appointment date range.' });
    if (status && !['PAID', 'PENDING', 'FAILED', 'REFUNDED', 'NOT_COLLECTED'].includes(status)) return res.status(400).json({ message: 'Choose a valid payment status.' });
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.status(400).json({ message: 'Invalid page number.' });
    if (![25,50,100].includes(pageSize)) return res.status(400).json({message:'Invalid page size.'});
    // Hospital payment history is available to authenticated active doctors; booking no longer selects a doctor.
    const from = `FROM appointments a LEFT JOIN payments p ON p.appointment_id = a.id
      LEFT JOIN users u ON u.id = a.patient_id LEFT JOIN users d ON d.id = a.attended_by
      WHERE $1::uuid IS NOT NULL
        AND ($2::date IS NULL OR a.appointment_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata'))
        AND ($3::date IS NULL OR a.appointment_at < (($3::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
        AND ($4 = '' OR COALESCE(p.status, 'NOT_COLLECTED') = $4)`;
    const params = [doctor.id, start || null, end || null, status];
    let extra = '';
    const add = (sql,value) => {params.push(value);extra += ' AND '+sql.replaceAll('?', '$'+params.length);};
    const demoSql = `COALESCE((COALESCE(p.metadata->>'mode', '') LIKE '%demo%' OR COALESCE(p.metadata->>'gateway', '') IN ('manual_demo', 'manual_placeholder') OR (p.metadata->>'gateway'='razorpay' AND p.metadata->>'mode'='test')),false)`;
    const text = key => String(req.query[key] || '').trim();
    const paymentState=text('paymentState');
    if(paymentState && !['PAID','UNPAID'].includes(paymentState))return res.status(400).json({message:'Choose Paid or Unpaid.'});
    if(paymentState==='PAID')extra+=" AND p.status='PAID'";
    if(paymentState==='UNPAID')extra+=" AND COALESCE(p.status,'NOT_COLLECTED') IN ('PENDING','FAILED','NOT_COLLECTED')";
    const paymentStart=text('paymentStart'),paymentEnd=text('paymentEnd');
    if ((paymentStart&&!Clinical.dateValue(paymentStart))||(paymentEnd&&!Clinical.dateValue(paymentEnd))||(paymentStart&&paymentEnd&&paymentStart>paymentEnd)) return res.status(400).json({message:'Choose a valid transaction date range.'});
    if(paymentStart)add("p.created_at >= (?::date::timestamp AT TIME ZONE 'Asia/Kolkata')",paymentStart);
    if(paymentEnd)add("p.created_at < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')",paymentEnd);
    if(text('search'))add("(concat_ws(' ',u.display_name,u.phone,concat('SC-',u.id::text),concat('SC-',upper(substr(replace(u.id::text,'-',''),1,12))),a.id::text,p.id::text,p.metadata->>'reference',p.metadata->>'razorpayPaymentId',p.metadata->>'razorpayOrderId') ILIKE ?)",'%'+text('search').slice(0,200)+'%');
    if(text('patientSearch'))add("concat_ws(' ',u.display_name,u.phone) ILIKE ?",'%'+text('patientSearch').slice(0,200)+'%');
    for(const [key,column] of [['service','a.service_type'],['bookingStatus','a.status'],['currency','p.currency'],['gateway',"COALESCE(p.metadata->>'gateway','Unspecified')"]])if(text(key))add(column+' = ?',text(key));
    if(text('attendedBy')){if(text('attendedBy')==='unattended')extra+=' AND a.attended_by IS NULL';else {if(!/^[0-9a-f-]{36}$/i.test(text('attendedBy')))return res.status(400).json({message:'Invalid attending doctor.'});add('a.attended_by = ?::uuid',text('attendedBy'));}}
    if(text('entryType')){if(!['demo','live'].includes(text('entryType')))return res.status(400).json({message:'Invalid entry type.'});extra+=' AND p.id IS NOT NULL AND '+(text('entryType')==='demo'?demoSql:'NOT '+demoSql);}
    const min=text('minAmount'),max=text('maxAmount');
    if([min,max].some(value=>value!==''&&(!Number.isFinite(Number(value))||Number(value)<0))||(min!==''&&max!==''&&Number(min)>Number(max)))return res.status(400).json({message:'Choose a valid amount range.'});
    if(min!=='')add('p.amount >= ?::numeric',min);
    if(max!=='')add('p.amount <= ?::numeric',max);
    const filteredFrom=from+extra;
    const sortColumns={transaction:'p.created_at',patient:'u.display_name',appointment:'a.appointment_at',doctor:'d.display_name',amount:'p.amount',paymentStatus:"COALESCE(p.status,'NOT_COLLECTED')",bookingStatus:'a.status',reference:"COALESCE(p.metadata->>'reference',p.id::text)"};
    const sort=String(req.query.sort || 'transaction'),direction=String(req.query.direction || 'desc').toLowerCase();
    if(!Object.hasOwn(sortColumns,sort)||!['asc','desc'].includes(direction))return res.status(400).json({message:'Invalid table sorting.'});
    const orderBy=sortColumns[sort]+' '+direction.toUpperCase()+' NULLS LAST';
    const [summary, totals, records, choices] = await Promise.all([
      pool.query(`SELECT p.currency, COALESCE(sum(p.amount - COALESCE((p.metadata->>'refundedAmount')::numeric,0)) FILTER (WHERE p.status = 'PAID'), 0) AS paid,
        COALESCE(sum(p.amount) FILTER (WHERE p.status = 'PENDING'), 0) AS pending,
        COALESCE(sum(COALESCE((p.metadata->>'refundedAmount')::numeric,CASE WHEN p.status='REFUNDED' THEN p.amount ELSE 0 END)), 0) AS refunded,
        count(*) FILTER (WHERE p.status = 'FAILED')::int AS failed_count
        ${filteredFrom} AND p.id IS NOT NULL GROUP BY p.currency ORDER BY p.currency`, params),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE p.id IS NULL)::int AS uncollected ${filteredFrom}`, params),
      pool.query(`SELECT p.id AS payment_id, a.id AS appointment_id, a.appointment_at, a.service_type,
        a.status AS appointment_status, u.display_name AS patient_name, u.phone AS patient_phone, u.id AS patient_id, d.display_name AS attended_by_name, p.amount, p.currency,
        COALESCE(p.status, 'NOT_COLLECTED') AS payment_status, p.created_at AS payment_created_at,
        p.metadata->>'reference' AS reference, p.metadata->>'refundedAmount' AS refunded_amount,
        ${demoSql} AS is_demo,
        p.metadata->>'gateway' AS gateway
        ${filteredFrom} ORDER BY ${orderBy}, p.id DESC, a.appointment_at DESC, a.id DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`, [...params, pageSize, (page - 1) * pageSize]),
      pool.query(`SELECT DISTINCT a.service_type, p.currency, COALESCE(p.metadata->>'gateway','Unspecified') AS gateway, a.attended_by, d.display_name AS doctor_name FROM appointments a LEFT JOIN payments p ON p.appointment_id=a.id LEFT JOIN users d ON d.id=a.attended_by`),
    ]);
    res.json({ doctor: { name: doctor.display_name }, summary: summary.rows, uncollected: totals.rows[0].uncollected,
      total: totals.rows[0].total, page, pageSize, records: records.rows, filters:{services:[...new Set(choices.rows.map(r=>r.service_type).filter(Boolean))].sort(),currencies:[...new Set(choices.rows.map(r=>r.currency).filter(Boolean))].sort(),gateways:[...new Set(choices.rows.map(r=>r.gateway))].sort(),doctors:[...new Map(choices.rows.filter(r=>r.attended_by).map(r=>[r.attended_by,{id:r.attended_by,name:r.doctor_name}])).values()]} });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'Payments are temporarily unavailable.' });
    next(error);
  }
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const statsResult = await pool.query(
      `
        SELECT
          count(*) AS total_appointments,
          count(*) FILTER (WHERE appointment_at > now() AND status NOT IN ('CANCELLED', 'COMPLETED')) AS pending_appointments,
          count(*) FILTER (WHERE appointment_at < now() AND status NOT IN ('CANCELLED', 'COMPLETED')) AS missed_appointments,
          count(*) FILTER (WHERE (appointment_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND status<>'CANCELLED') AS todays_appointments,
          count(*) FILTER (WHERE (appointment_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND status = 'COMPLETED') AS consultations_done,
          count(*) FILTER (WHERE status = 'COMPLETED') AS completed_appointments
          ,count(*) FILTER (WHERE (appointment_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date AND status='IN_PROGRESS') AS in_progress_today
        FROM appointments
        WHERE $1::uuid IS NOT NULL
      `,
      [doctor.id],
    );
    const scheduleResult = await pool.query(
      `
        SELECT a.id, to_char(a.appointment_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI') AS time, to_char(a.appointment_at AT TIME ZONE 'Asia/Kolkata', 'AM') AS meridiem,
               a.service_type, a.status, a.metadata,
               u.display_name AS patient_name, u.phone AS patient_phone, u.profile AS patient_profile
        FROM appointments a
        LEFT JOIN users u ON u.id = a.patient_id
        WHERE $1::uuid IS NOT NULL AND (a.appointment_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
        ORDER BY a.appointment_at ASC
      `,
      [doctor.id],
    );
    const notifications = await pool.query('SELECT title, body, category, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5', [doctor.id]);
    const activity=await pool.query("SELECT (appointment_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date,count(*)::int AS count FROM appointments WHERE $1::uuid IS NOT NULL AND status<>'CANCELLED' AND (appointment_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date-6 AND (now() AT TIME ZONE 'Asia/Kolkata')::date GROUP BY 1 ORDER BY 1",[doctor.id]);
    const stats = statsResult.rows[0];
    const todaysAppointments = Number(stats.todays_appointments || 0);
    const consultationsDone = Number(stats.consultations_done || 0);
    res.json({
      doctor: { displayName: doctor.display_name, title: `${doctor.profile?.specialization || 'Gynecology'} Specialist`, profile: doctor.profile || {} },
      stats: {
        totalAppointments: Number(stats.total_appointments || 0),
        pendingAppointments: Number(stats.pending_appointments || 0),
        missedAppointments: Number(stats.missed_appointments || 0),
        todaysAppointments,
        completedAppointments: Number(stats.completed_appointments || 0),
        consultationsDone,
        inProgressToday:Number(stats.in_progress_today || 0),
        capacityText: todaysAppointments ? `${Math.min(100, Math.round((todaysAppointments / 14) * 100))}% capacity filled` : 'No appointments today',
        completionText: todaysAppointments ? `${Math.round((consultationsDone / todaysAppointments) * 100)}% of daily goal` : 'Ready for first consultation',
      },
      schedule: scheduleResult.rows.map((item, index) => ({
        id: item.id,
        time: item.time,
        meridiem: item.meridiem,
        label: item.status === 'IN_PROGRESS' ? 'Ongoing Consultation' : index === 0 ? 'Next Visit' : 'Follow-up',
        patientName: item.patient_name || 'Patient',
        serviceType: item.patient_profile?.currentConcern || item.service_type,
        status: item.status,
        virtualMeeting: item.metadata?.virtualMeeting || null,
        patientWhatsApp: item.patient_profile?.whatsappNumber || item.patient_phone || null,
      })),
      notifications: notifications.rows,
      activity:activity.rows,
      storage: 'postgres',
    });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/dashboard/appointments', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const period = String(req.query.period || 'today');
    if (!['past', 'today', 'future'].includes(period)) return res.status(400).json({ message: 'Invalid appointment period.' });
    const date=String(req.query.date || require('../assets/js/clinical-schema').today());
    if(!require('../assets/js/clinical-schema').dateValue(date))return res.status(400).json({message:'Choose a valid roster date.'});
    const appointmentDate = "(a.appointment_at AT TIME ZONE 'Asia/Kolkata')::date";
    const comparison = period === 'past' ? '<' : period === 'future' ? '>' : '=';
    const direction = period === 'past' ? 'DESC' : 'ASC';
    const result = await pool.query(
      `SELECT a.id, a.appointment_at,
              to_char(a.appointment_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date,
              to_char(a.appointment_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') AS time,
              a.service_type, a.status, a.metadata, a.attended_by, a.attended_at, (SELECT display_name FROM users WHERE id=a.attended_by) AS attended_name, a.patient_id,u.phone AS patient_phone, u.display_name AS patient_name
       FROM appointments a
       LEFT JOIN users u ON u.id = a.patient_id
       WHERE $1::uuid IS NOT NULL AND ${appointmentDate} ${comparison} $2::date AND a.status<>'CANCELLED'
       ORDER BY a.appointment_at ${direction}
       LIMIT 100`,
      [doctor.id,date],
    );
    res.json({ appointments: result.rows.map((item) => ({
      id: item.id,
      date: item.date,
      time: item.time,
      patientName: item.patient_name || 'Patient',
      attendedBy:item.attended_by,attendedName:item.attended_name,attendedAt:item.attended_at,canAttend:!isPastAppointmentDate(item.appointment_at)&&!item.attended_by&&!['COMPLETED','CANCELLED'].includes(item.status),isMine:item.attended_by===doctor.id,patientId:item.patient_id,patientPhone:item.patient_phone,virtualMeeting:item.attended_by===doctor.id?item.metadata?.virtualMeeting || null:null,
      serviceType: item.service_type,
      status: item.status,
    })) });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/appointments-directory', async (req,res,next)=>{
  try{
    const doctor=await currentDoctor(req);if(!doctor)return res.status(404).json({message:'Doctor not found.'});
    const Clinical=require('../assets/js/clinical-schema');
    const scope=['my','all','upcoming'].includes(String(req.query.scope || 'upcoming'))?'upcoming':String(req.query.scope),search=String(req.query.search || '').trim(),selectedDoctor=String(req.query.doctorId || ''),service=String(req.query.service || ''),status=String(req.query.status || ''),start=String(req.query.start || ''),end=String(req.query.end || '');
    const page=Number(req.query.page || 1),size=10;
    if(!['upcoming','past'].includes(scope)||!Number.isInteger(page)||page<1||page>1000000||search.length>200||service.length>200)return res.status(400).json({message:'Choose valid appointment filters.'});
    if(selectedDoctor && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedDoctor))return res.status(400).json({message:'Choose a valid doctor.'});
    if(status && !['SCHEDULED','BOOKED','IN_PROGRESS','COMPLETED','CANCELLED'].includes(status))return res.status(400).json({message:'Choose a valid booking status.'});
    if((start&&!Clinical.dateValue(start))||(end&&!Clinical.dateValue(end))||(start&&end&&start>end))return res.status(400).json({message:'Choose a valid date range.'});
    const params=[doctor.id,search,selectedDoctor || null,service,status,start || null,end || null];
    const localDate="(a.appointment_at AT TIME ZONE 'Asia/Kolkata')::date",today="(now() AT TIME ZONE 'Asia/Kolkata')::date";
    const filters=`($2='' OR p.display_name ILIKE '%'||$2||'%' OR p.phone ILIKE '%'||$2||'%' OR ('SC-'||p.id::text) ILIKE '%'||$2||'%' OR ('SC-'||upper(substr(replace(p.id::text,'-',''),1,12))) ILIKE '%'||$2||'%') AND ($3::uuid IS NULL OR a.attended_by=$3::uuid) AND ($4='' OR a.service_type=$4) AND ($5='' OR a.status=$5) AND ($6::date IS NULL OR ${localDate}>=$6::date) AND ($7::date IS NULL OR ${localDate}<=$7::date)`;
    const join='FROM appointments a JOIN users p ON p.id=a.patient_id LEFT JOIN users d ON d.id=a.attended_by';
    const scopeFilter=scope==='upcoming'?`${localDate}>=${today}`:`${localDate}<${today}`;
    const [counts,records,doctors,services]=await Promise.all([
      pool.query(`SELECT count(*) FILTER(WHERE ${localDate}>=${today} AND $1::uuid IS NOT NULL)::int AS upcoming,count(*) FILTER(WHERE ${localDate}<${today})::int AS past ${join} WHERE ${filters}`,params),
      pool.query(`SELECT a.id,a.attended_by AS doctor_id,a.attended_at,a.patient_id,a.appointment_at,a.service_type,a.status,
        to_char(a.appointment_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS date,
        p.display_name AS patient_name,p.phone,p.profile->>'age' AS age,p.profile->>'gender' AS gender,
        d.display_name AS doctor_name,d.profile->>'specialization' AS specialization,
        CASE WHEN a.attended_by=$1 OR a.attended_by IS NULL THEN a.notes->>'reason' END AS reason,
        CASE WHEN a.attended_by=$1 OR a.attended_by IS NULL THEN a.metadata->>'consultationType' END AS consultation_type,
        CASE WHEN a.attended_by=$1 OR a.attended_by IS NULL THEN a.metadata->'virtualMeeting' END AS virtual_meeting
        ${join} WHERE ${filters} AND ${scopeFilter} ORDER BY a.appointment_at ${scope==='past'?'DESC':'ASC'},a.id LIMIT ${size} OFFSET $8`,[...params,(page-1)*size]),
      pool.query("SELECT id,display_name FROM users WHERE role='DOCTOR' AND status='ACTIVE' ORDER BY display_name,id"),
      pool.query('SELECT DISTINCT service_type FROM appointments ORDER BY service_type'),
    ]);
    const totals=counts.rows[0];
    res.json({currentDoctor:{id:doctor.id,name:doctor.display_name},scope,counts:totals,total:totals[scope],page,pageSize:size,doctors:doctors.rows.map(d=>({id:d.id,name:d.display_name})),services:services.rows.map(s=>s.service_type),appointments:records.rows.map(a=>({id:a.id,appointmentAt:a.appointment_at,date:a.date,serviceType:a.service_type,status:a.status,isMine:a.doctor_id===doctor.id,canAttend:!isPastAppointmentDate(a.appointment_at)&&!a.doctor_id&&!['COMPLETED','CANCELLED'].includes(a.status),attendedAt:a.attended_at,patient:{id:a.patient_id,name:a.patient_name,phone:a.phone,age:a.age,gender:a.gender},doctor:{id:a.doctor_id,name:a.doctor_name || 'Not yet attended',specialization:a.specialization},reason:a.reason || null,consultationType:a.consultation_type || null,virtualMeeting:a.virtual_meeting || null}))});
  }catch(error){if(isDbUnavailable(error))return res.status(503).json({message:'Unable to connect to the appointment database.'});next(error);}
});

router.get('/schedule', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const { start, end } = monthBounds(req.query.month);
    const dailyDate = String(req.query.date || new Date().toISOString().slice(0, 10));
    const appointments = await pool.query(
      `
        SELECT a.id, a.appointment_at, to_char(a.appointment_at, 'HH12:MI AM') AS time_label,
               a.service_type, a.status, a.metadata,
               u.display_name AS patient_name, u.phone AS patient_phone, u.profile AS patient_profile
        FROM appointments a
        LEFT JOIN users u ON u.id = a.patient_id
        WHERE $1::uuid IS NOT NULL AND a.appointment_at >= $2::date AND a.appointment_at < $3::date
        ORDER BY a.appointment_at ASC
      `,
      [doctor.id, start, end],
    );
    const availability = await pool.query(
      'SELECT available_date::text AS date, is_available, slots, notes FROM doctor_availability WHERE doctor_id = $1 AND available_date >= $2::date AND available_date < $3::date ORDER BY available_date ASC',
      [doctor.id, start, end],
    );
    res.json({
      doctor: { id: doctor.id, displayName: doctor.display_name, title: `${doctor.profile?.specialization || 'Gynecology'} Specialist` },
      defaultSlots: DEFAULT_SLOTS,
      availability: availability.rows,
      daily: appointments.rows.filter((item) => item.appointment_at.toISOString().slice(0, 10) === dailyDate).map((item) => ({
        id: item.id,
        time: item.time_label,
        patientName: item.patient_name || 'Patient',
        phone: item.patient_phone,
        serviceType: item.patient_profile?.currentConcern || item.service_type,
        status: item.status,
        virtualMeeting: item.metadata?.virtualMeeting || null,
      })),
      monthly: appointments.rows.map((item) => ({
        id: item.id,
        date: item.appointment_at.toISOString().slice(0, 10),
        time: item.time_label,
        patientName: item.patient_name || 'Patient',
        serviceType: item.service_type,
        status: item.status,
        virtualMeeting: item.metadata?.virtualMeeting || null,
      })),
      storage: 'postgres',
    });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.post('/availability', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const date = String(req.body.date || '').trim();
    const isAvailable = !(req.body.isAvailable === false || req.body.isAvailable === 'false' || req.body.isAvailable === '0');
    const slots = Array.isArray(req.body.slots) ? req.body.slots.map((slot) => String(slot).trim()).filter(Boolean) : [];
    const slotRanges = Array.isArray(req.body.slotRanges) ? req.body.slotRanges : [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ message: 'A valid date is required.' });
    const validation = validateAvailabilitySlots(slots, slotRanges);
    if (isAvailable && !validation.ok) return res.status(400).json({ message: validation.message });
    const selectedSlots = selectedAvailabilitySlots(slots, validation.slots || []);
    const saved = await pool.query(
      `
        INSERT INTO doctor_availability (doctor_id, available_date, is_available, slots, notes)
        VALUES ($1, $2::date, $3, $4::text[], $5::jsonb)
        ON CONFLICT (doctor_id, available_date)
        DO UPDATE SET is_available = EXCLUDED.is_available, slots = EXCLUDED.slots, notes = EXCLUDED.notes, updated_at = now()
        RETURNING available_date::text AS date, is_available, slots, notes
      `,
      [doctor.id, date, isAvailable, isAvailable ? selectedSlots : [], JSON.stringify({ source: 'doctor_schedule', slotDurationMinutes: SLOT_DURATION_MINUTES, slotRanges: validation.ranges || [], unavailableSlots: isAvailable ? (validation.ranges || []).filter((range) => !selectedSlots.includes(range.start)) : validation.ranges || [] })],
    );
    res.json({ availability: saved.rows[0] });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.post('/appointments/:id/attend',async(req,res,next)=>{
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id))return res.status(400).json({message:'Invalid appointment.'});
  try{res.json({appointment:await require('./attendance').attendAppointment(req.params.id,req.authUser.id)});}catch(error){if(error.status)return res.status(error.status).json({message:error.message});next(error);}
});
router.patch('/appointments/:id/status', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const status = String(req.body.status || '').trim().toUpperCase();
    if (!['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(status)) return res.status(400).json({ message: 'Unsupported appointment status.' });
    const appointment = status==='IN_PROGRESS'?await require('./attendance').attendAppointment(req.params.id,doctor.id):await changeAppointment(req.params.id,'DOCTOR',doctor.id,{status});
    res.json({ appointment });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/appointment-context', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const appointmentId = String(req.query.appointmentId || '').trim();
    const appointmentResult = await pool.query(
      `
        SELECT a.*, p.display_name AS patient_name, p.phone, p.email, p.profile
        FROM appointments a
        JOIN users p ON p.id = a.patient_id
        WHERE $1::uuid IS NOT NULL AND ($2::uuid IS NULL OR a.id = $2::uuid) AND a.status <> 'CANCELLED'
        ORDER BY CASE WHEN a.status = 'IN_PROGRESS' THEN 0 ELSE 1 END, ABS(EXTRACT(EPOCH FROM (a.appointment_at - now()))) ASC
        LIMIT 1
      `,
      [doctor.id, appointmentId || null],
    );
    if (!appointmentResult.rowCount) return res.status(404).json({ message: 'No appointment found.' });
    const appointment = appointmentResult.rows[0];
    const [documents, prescriptions] = await Promise.all([
      pool.query(
        "SELECT id, appointment_id, uploaded_by, document_type, name, document_date::text AS document_date, file_name, file_path, status, metadata, created_at FROM medical_documents WHERE patient_id = $1 AND status <> 'DELETED' ORDER BY COALESCE(document_date, created_at::date) DESC, created_at DESC",
        [appointment.patient_id],
      ),
      pool.query('SELECT id, appointment_id,doctor_id,status, medications, instructions, metadata, created_at FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC', [appointment.patient_id]),
    ]);
    res.json({
      appointment: {
        id: appointment.id,
        appointmentAt: appointment.appointment_at,
        serviceType: appointment.service_type,
        status: appointment.status,
        attendedName:(await pool.query('SELECT display_name FROM users WHERE id=$1',[appointment.attended_by])).rows[0]?.display_name || null,
        attendedBy:appointment.attended_by,attendedAt:appointment.attended_at,canEdit:appointment.attended_by===doctor.id&&!['COMPLETED','CANCELLED'].includes(appointment.status),canAttend:!isPastAppointmentDate(appointment.appointment_at)&&!appointment.attended_by&&!['COMPLETED','CANCELLED'].includes(appointment.status),
        notes: appointment.notes || {},
        metadata: {...(appointment.metadata || {}),virtualMeeting:appointment.attended_by===doctor.id?appointment.metadata?.virtualMeeting || null:null},
        virtualMeeting: appointment.attended_by===doctor.id?appointment.metadata?.virtualMeeting || null:null,
      },
      patient: {
        id: appointment.patient_id,
        name: appointment.patient_name,
        phone: appointment.phone,
        email: appointment.email,
        profile: appointment.profile || {},
        whatsappNumber: appointment.profile?.whatsappNumber || appointment.phone,
      },
      documents: documents.rows,
      prescriptions: prescriptions.rows,
    });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.patch('/appointments/:id/notes', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const observations = String(req.body.observations || '').trim();
    const recommendedActions = Array.isArray(req.body.recommendedActions) ? req.body.recommendedActions.map((item) => String(item).trim()).filter(Boolean) : [];
    const status = String(req.body.status || '').trim().toUpperCase();
    if (status && !['SCHEDULED', 'IN_PROGRESS', 'COMPLETED'].includes(status)) return res.status(400).json({ message: 'Unsupported appointment status.' });
    const notesPatch = {
      observations,
      recommendedActions,
      updatedBy: 'doctor',
      updatedAt: new Date().toISOString(),
    };
    if (status === 'COMPLETED') notesPatch.completedAt = notesPatch.updatedAt;
    const result = await pool.query(
      `
        UPDATE appointments
        SET notes = notes || $1::jsonb,
            status = CASE
              WHEN status = 'COMPLETED' AND $2 = 'IN_PROGRESS' THEN status
              ELSE COALESCE(NULLIF($2, ''), status)
            END,
            updated_at = now()
        WHERE id = $3 AND attended_by = $4 AND status NOT IN ('COMPLETED','CANCELLED')
        RETURNING id, notes, status
      `,
      [JSON.stringify(notesPatch), status, req.params.id, doctor.id],
    );
    if (!result.rowCount) return res.status(404).json({ message: 'Appointment not found.' });
    res.json({ appointment: result.rows[0] });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/documents/:id/download', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const result = await pool.query(
      `
        SELECT md.file_path, md.file_name, md.mime_type, md.metadata
        FROM medical_documents md
        WHERE md.id = $1 AND md.status <> 'DELETED' AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = md.patient_id AND $2::uuid IS NOT NULL)
        LIMIT 1
      `,
      [req.params.id, doctor.id],
    );
    if (!result.rowCount) return res.status(404).json({ message: 'Document file not found.' });
    const document = result.rows[0];
    const dbFile = document.metadata?.file;
    if (dbFile?.base64) {
      const buffer = Buffer.from(dbFile.base64, 'base64');
      res.type(dbFile.mimeType || document.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(dbFile.originalName || document.file_name || 'medical-document')}"`);
      return res.send(buffer);
    }
    if (!document.file_path) return res.status(404).json({ message: 'Document file not found.' });
    const filename = path.basename(document.file_path);
    const absolutePath = path.resolve(uploadDir, filename);
    const safeUploadDir = path.resolve(uploadDir);
    if (!absolutePath.startsWith(safeUploadDir) || !fs.existsSync(absolutePath)) return res.status(404).json({ message: 'Document file not found.' });
    res.type(document.mime_type || 'application/octet-stream');
    res.download(absolutePath, document.file_name || filename);
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/documents/:id/view', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const result = await pool.query(
      `
        SELECT md.file_path, md.file_name, md.mime_type, md.metadata
        FROM medical_documents md
        WHERE md.id = $1 AND md.status <> 'DELETED' AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = md.patient_id AND $2::uuid IS NOT NULL)
        LIMIT 1
      `,
      [req.params.id, doctor.id],
    );
    if (!result.rowCount) return res.status(404).json({ message: 'Document file not found.' });
    const document = result.rows[0];
    const dbFile = document.metadata?.file;
    const fileName = dbFile?.originalName || document.file_name || 'medical-document';
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(fileName)}"`);
    if (dbFile?.base64) {
      const buffer = Buffer.from(dbFile.base64, 'base64');
      res.type(dbFile.mimeType || document.mime_type || 'application/octet-stream');
      return res.send(buffer);
    }
    if (!document.file_path) return res.status(404).json({ message: 'Document file not found.' });
    const filename = path.basename(document.file_path);
    const absolutePath = path.resolve(uploadDir, filename);
    const safeUploadDir = path.resolve(uploadDir);
    if (!absolutePath.startsWith(safeUploadDir) || !fs.existsSync(absolutePath)) return res.status(404).json({ message: 'Document file not found.' });
    res.type(document.mime_type || 'application/octet-stream');
    return res.sendFile(absolutePath);
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.delete('/documents/:id', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const deleted = await pool.query(
      "UPDATE medical_documents SET status = 'DELETED', file_path = NULL, metadata = (metadata - 'file') || jsonb_build_object('deletedAt', now(), 'deletedBy', $2::text), updated_at = now() WHERE id = $1 AND uploaded_by = $2 AND metadata->>'uploadedDuring' = 'doctor_prescription_builder' AND status <> 'DELETED' RETURNING id",
      [req.params.id, doctor.id],
    );
    if (!deleted.rowCount) return res.status(404).json({ message: 'Uploaded prescription scan not found.' });
    res.json({ deleted: true });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.post('/appointments/:id/prescription-photo', prescriptionPhotoUpload.single('file'), async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const written=await withEditableConsultation(req.params.id,doctor.id,async client=>{
    if (!req.file) return res.status(400).json({ message: 'Choose a prescription photo to upload.' });

    const appointment = await client.query('SELECT id, patient_id FROM appointments WHERE id = $1 AND attended_by = $2 LIMIT 1', [req.params.id, doctor.id]);
    if (!appointment.rowCount) return res.status(404).json({ message: 'Appointment not found.' });

    const name = String(req.body.name || '').trim() || 'Written Prescription Photo';
    const fileMetadata = {
      storage: 'database_base64',
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      base64: req.file.buffer.toString('base64'),
    };
    const saved = await client.query(
      `
        INSERT INTO medical_documents (patient_id, appointment_id, uploaded_by, document_type, name, document_date, file_name, file_path, mime_type, metadata)
        VALUES ($1, $2, $3, 'OLD_PRESCRIPTION', $4, COALESCE(NULLIF($5, '')::date, current_date), $6, NULL, $7, $8::jsonb)
        RETURNING id, appointment_id, uploaded_by, document_type, name, document_date::text AS document_date, file_name, status, metadata, created_at
      `,
      [
        appointment.rows[0].patient_id,
        appointment.rows[0].id,
        doctor.id,
        name,
        String(req.body.documentDate || '').trim(),
        req.file.originalname,
        req.file.mimetype,
        JSON.stringify({ uploadedDuring: 'doctor_prescription_builder', appointmentId: appointment.rows[0].id, file: fileMetadata }),
      ],
    );
    return {document:saved.rows[0]};
    });
    if(!res.headersSent)return res.status(201).json(written);
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/prescriptions', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const written=await withEditableConsultation(String(req.body.appointmentId || '').trim(),doctor.id,async client=>{
    const appointment = await client.query(
      `
        SELECT a.id, a.patient_id, a.appointment_at, a.service_type, a.status, a.notes, a.metadata AS appointment_metadata,
               p.display_name AS patient_name, p.phone AS patient_phone, p.email AS patient_email, p.profile AS patient_profile
        FROM appointments a
        LEFT JOIN users p ON p.id = a.patient_id
        WHERE a.id = $1 AND a.attended_by = $2
        LIMIT 1
      `,
      [String(req.body.appointmentId || '').trim(), doctor.id],
    );
    if (!appointment.rowCount) return res.status(404).json({ message: 'Appointment not found.' });
    const appointmentRow = appointment.rows[0];
    if(!Array.isArray(req.body.medications) || req.body.medications.length>50)return res.status(400).json({message:'Enter up to 50 medication rows.'});
    const medicationKeys=['name','composition','dosage','frequency','timing','duration','instructions','quantity'];
    if(req.body.medications.some(med=>!med || typeof med!=='object' || medicationKeys.some(key=>med[key]!=null && (typeof med[key]!=='string' || med[key].length>2000))))return res.status(400).json({message:'Invalid medication details.'});
    const medications=req.body.medications.map(med=>Object.fromEntries(medicationKeys.map(key=>[key,String(med[key] || '').trim()]))).filter(med=>Object.values(med).some(Boolean));
    const prescriptionStatus = String(req.body.status || 'FINAL').trim().toUpperCase();
    if (!['DRAFT', 'FINAL'].includes(prescriptionStatus)) return res.status(400).json({ message: 'Unsupported prescription status.' });
    if(appointmentRow.status==='CANCELLED')return res.status(409).json({message:'Cancelled consultations cannot receive prescriptions.'});
    if(prescriptionStatus==='FINAL' && (!medications.length || medications.some(med=>!med.name)))return res.status(400).json({message:'Enter a medicine name for every row before saving the prescription.'});
    const instructions = { advice: String(req.body.advice || '').trim(), followUpDate: String(req.body.followUpDate || '').trim() || null,
      investigations:String(req.body.investigations || '').trim(),imaging:String(req.body.imaging || '').trim(),dietaryAdvice:String(req.body.dietaryAdvice || '').trim() };
    if(Object.values(instructions).some(value=>typeof value==='string' && value.length>10000) || (instructions.followUpDate && !require('../assets/js/clinical-schema').dateValue(instructions.followUpDate)))return res.status(400).json({message:'Enter valid prescription advice and follow-up date.'});
    const metadata = {
      source: 'appointment_details',
      savedAt: new Date().toISOString(),
      saveMode: prescriptionStatus.toLowerCase(),
      medicationCount: medications.length,
      appointment: {
        id: appointmentRow.id,
        appointmentAt: appointmentRow.appointment_at,
        serviceType: appointmentRow.service_type,
        status: appointmentRow.status,
        notes: appointmentRow.notes || {},
        metadata: appointmentRow.appointment_metadata || {},
      },
      patient: {
        id: appointmentRow.patient_id,
        name: appointmentRow.patient_name,
        phone: appointmentRow.patient_phone,
        email: appointmentRow.patient_email,
        profile: appointmentRow.patient_profile || {},
      },
      doctor: {
        id: doctor.id,
        name: doctor.display_name,
        email: doctor.email,
        profile: doctor.profile || {},
      },
    };
    const saved = await client.query(
      'INSERT INTO prescriptions (appointment_id, doctor_id, patient_id, status, medications, instructions, metadata) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb) RETURNING id, appointment_id, doctor_id, patient_id, status, medications, instructions, metadata, created_at',
      [appointmentRow.id, doctor.id, appointmentRow.patient_id, prescriptionStatus, JSON.stringify(medications), JSON.stringify(instructions), JSON.stringify(metadata)],
    );
    return {prescription:saved.rows[0]};
    });
    if(!res.headersSent)return res.status(201).json(written);
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    if(error.status)return res.status(error.status).json({message:error.message});
    next(error);
  }
});

router.get('/patients/lists', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor record not found in database.' });
    const rows = await pool.query(
      `
        SELECT a.id AS appointment_id, a.appointment_at, a.appointment_at::date::text AS appointment_date, to_char(a.appointment_at, 'HH12:MI AM') AS time_label,
               a.service_type, a.status, a.attended_by, a.attended_at, (SELECT display_name FROM users WHERE id=a.attended_by) AS attended_name,
               p.id AS patient_id, p.display_name AS patient_name, p.phone, p.email, p.profile
        FROM appointments a
        JOIN users p ON p.id = a.patient_id
        WHERE $1::uuid IS NOT NULL AND a.status <> 'CANCELLED'
        ORDER BY a.appointment_at ASC
      `,
      [doctor.id],
    );
    const today = new Date().toISOString().slice(0, 10);
    const list = rows.rows.map((item) => ({
      appointmentId: item.appointment_id,
      attendedBy:item.attended_by,attendedName:item.attended_name,attendedAt:item.attended_at,isMine:item.attended_by===doctor.id,
      appointmentAt: item.appointment_at,
      date: item.appointment_date,
      time: item.time_label,
      serviceType: item.profile?.currentConcern || item.service_type,
      status: item.status,
      patient: {
        id: item.patient_id,
        name: item.patient_name,
        phone: item.phone,
        email: item.email,
        profile: item.profile || {},
      },
    }));
    res.json({
      current: list.filter((item) => item.date === today),
      future: list.filter((item) => item.date > today),
      past: list.filter((item) => item.date < today),
    });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

router.get('/patients/search', async (req, res, next) => {
  try {
    const doctor = await currentDoctor(req);
    if (!doctor) return res.status(404).json({ message: 'Doctor not found.' });
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ patients: [] });
    const result = await pool.query(
      `
        SELECT u.id, u.display_name, u.phone, u.email, u.profile, a.id AS appointment_id
        FROM users u
        JOIN LATERAL (SELECT id FROM appointments WHERE patient_id = u.id AND $2::uuid IS NOT NULL AND status <> 'CANCELLED' ORDER BY appointment_at DESC LIMIT 1) a ON true
        WHERE u.role = 'PATIENT' AND (u.display_name ILIKE $1 OR u.phone ILIKE $1 OR u.email ILIKE $1)
        ORDER BY u.display_name ASC
        LIMIT 10
      `,
      [`%${q}%`, doctor.id],
    );
    res.json({ patients: result.rows.map((patient) => ({ id: patient.id, appointmentId: patient.appointment_id, name: patient.display_name, phone: patient.phone, email: patient.email, concern: patient.profile?.currentConcern || 'Not recorded', profile: patient.profile || {} })) });
  } catch (error) {
    if (isDbUnavailable(error)) return res.status(503).json({ message: 'PostgreSQL is not connected.', detail: error.code });
    next(error);
  }
});

module.exports = { doctorRouter: router };
