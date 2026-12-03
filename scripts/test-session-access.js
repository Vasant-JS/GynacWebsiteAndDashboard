const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRole } = require('../server/access');
const { doctorIdleTimeoutMs, sessionMaxAgeMs } = require('../server/session-policy');

function check(role, session) {
  const req = { session };
  let status = null;
  const res = { status(code) { status = code; return this; }, json() {} };
  let allowed = false;
  requireRole(role)(req, res, () => { allowed = true; });
  return { allowed, status, session };
}

test('session duration is extended across roles and doctor inactivity expires after one hour', () => {
  assert.equal(sessionMaxAgeMs, 14 * 24 * 60 * 60 * 1000);
  assert.equal(doctorIdleTimeoutMs, 60 * 60 * 1000);
  const doctor = { id: 'doctor', role: 'DOCTOR' };
  const active = check('DOCTOR', { doctorUser: doctor, doctorLastSeen: Date.now() - doctorIdleTimeoutMs + 1000 });
  assert.equal(active.allowed, true);
  assert(active.session.doctorLastSeen > Date.now() - 1000);
  const expired = check('DOCTOR', { doctorUser: doctor, user: doctor, doctorLastSeen: Date.now() - doctorIdleTimeoutMs - 1000 });
  assert.equal(expired.allowed, false);
  assert.equal(expired.status, 401);
  assert.equal(expired.session.doctorUser, undefined);
  assert.equal(expired.session.user, undefined);
  assert.equal(check('PATIENT', { patientUser: { id: 'patient', role: 'PATIENT' } }).allowed, true);
  assert.equal(check('ADMIN', { adminUser: { id: 'admin', role: 'ADMIN' } }).allowed, true);
});
