require('dotenv').config();
const { pool } = require('../server/db');

(async () => {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: node scripts/grant-admin.js doctor@example.com');
  const result = await pool.query("UPDATE users SET metadata=metadata || '{\"isAdmin\":true}'::jsonb,updated_at=now() WHERE role='DOCTOR' AND status='ACTIVE' AND lower(email)=$1 RETURNING id,display_name,email", [email]);
  if (!result.rowCount) throw new Error('No active doctor uses that login email.');
  console.log(`Admin access granted to ${result.rows[0].display_name} (${result.rows[0].email}).`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
