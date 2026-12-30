const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsultationMeeting, syncConsultationMeeting, refreshConsultationMeeting, safeMeetLink } = require('../server/meeting');
const { changeAppointment, calendarSyncPending } = require('../server/appointment-changes');
const { pool } = require('../server/db');
test('Calendar creation, conference refresh, reschedule and cancellation', async () => {
  const originalFetch=global.fetch, originalToken=process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  process.env.GOOGLE_CALENDAR_ACCESS_TOKEN='test-token';
  const calls=[]; let pending=true, failed=false;
  global.fetch=async (url,options) => {
    calls.push({url:String(url),...options});
    if (failed) return new Response(JSON.stringify({error:{message:'error'}}),{status:503});
    if (options.method==='DELETE') return new Response(null,{status:204});
    if (options.method==='POST' && pending) {pending=false;return Response.json({id:'test-event',conferenceData:{createRequest:{status:{statusCode:'pending'}}}});}
    return Response.json({id:'test-event',hangoutLink:'https://meet.google.com/abc-defg-hij'});
  };
  try {
    const meeting=await createConsultationMeeting({appointmentId:'test',appointmentAt:'2030-01-01T10:00:00+05:30',durationMinutes:30,patient:{},doctor:{},notify:false});
    assert.equal(meeting.mode,'created');assert.equal(meeting.calendarEventId,'test-event');assert.ok(meeting.calendarId);
    assert.ok(calls[0].url.includes('sendUpdates=none'));assert.equal(calls[1].method,'GET');
    assert.equal((await refreshConsultationMeeting(meeting)).meetLink,meeting.meetLink);
    const appointment={duration_minutes:30,metadata:{virtualMeeting:meeting}};
    const moved=await syncConsultationMeeting(appointment,{appointmentAt:'2030-01-02T10:00:00+05:30'});
    const patch=calls.find(call=>call.method==='PATCH');
    assert.ok(patch.url.includes('sendUpdates=all'));assert.equal(JSON.parse(patch.body).start.dateTime,'2030-01-02T04:30:00.000Z');
    assert.equal(JSON.parse(patch.body).end.dateTime,'2030-01-02T05:00:00.000Z');assert.equal(moved.meetLink,meeting.meetLink);
    assert.equal((await syncConsultationMeeting(appointment,{cancel:true})).meetLink,null);
    failed=true;await assert.rejects(syncConsultationMeeting(appointment,{appointmentAt:'2030-01-03'}),/synchronize/);
    assert.equal(safeMeetLink('https://evil.example/'),null);assert.equal(safeMeetLink('javascript:alert(1)'),null);
    global.fetch=async()=>new Response('{}',{status:410});
    assert.equal((await syncConsultationMeeting(appointment,{cancel:true})).mode,'cancelled');
  } finally {global.fetch=originalFetch;if(originalToken===undefined)delete process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;else process.env.GOOGLE_CALENDAR_ACCESS_TOKEN=originalToken;}
});

test('staff reschedule survives rejected Calendar authorization and retries the same event at the saved time', async (t) => {
  const appointmentAt = new Date('2030-01-02T04:30:00Z');
  const calendarEventId = 'original-event';
  const previousLink = 'https://meet.google.com/old-test-link';
  const updatedLink = 'https://meet.google.com/new-test-link';
  let appointment = {
    id: 'appointment', appointment_at: new Date('2030-01-01T04:30:00Z'), status: 'SCHEDULED',
    metadata: { virtualMeeting: { calendarEventId, calendarId: 'primary', meetLink: previousLink, mode: 'created' } },
  };
  const oldToken = process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  const credentialKeys = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REFRESH_TOKEN'];
  const oldCredentials = credentialKeys.map(key => process.env[key]);
  t.after(() => {
    for (const [index, key] of credentialKeys.entries()) {
      if (oldCredentials[index] === undefined) delete process.env[key];
      else process.env[key] = oldCredentials[index];
    }
    if (oldToken === undefined) delete process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
    else process.env.GOOGLE_CALENDAR_ACCESS_TOKEN = oldToken;
  });
  delete process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  for (const key of credentialKeys) process.env[key] = 'synthetic';

  t.mock.method(pool, 'connect', async () => ({
    async query(sql, values) {
      if (sql.startsWith('SELECT * FROM appointments')) return { rows: [appointment] };
      if (sql.startsWith('UPDATE appointments')) {
        appointment = {
          ...appointment, status: values[0], appointment_at: values[1],
          metadata: { ...appointment.metadata, ...JSON.parse(values[2]) },
        };
        return { rows: [appointment] };
      }
      assert.match(sql, /^(BEGIN|COMMIT|ROLLBACK)$/);
    },
    release() {},
  }));
  let calls = 0;
  let authorized = false;
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      return authorized ? Response.json({ access_token: 'synthetic' }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    calls++;
    assert.match(url, /\/primary\/events\/original-event\?/);
    assert.equal(options.method, 'PATCH');
    assert.equal(JSON.parse(options.body).start.dateTime, appointmentAt.toISOString());
    return Response.json({ id: calendarEventId, hangoutLink: updatedLink });
  });
  t.mock.method(console, 'warn', () => {});

  const moved = await changeAppointment(appointment.id, 'ADMIN', 'admin', { status: 'SCHEDULED', prepareTime: () => appointmentAt });
  assert.equal(moved.appointment_at, appointmentAt);
  assert.equal(moved.metadata.virtualMeeting.mode, calendarSyncPending);
  assert.equal(moved.metadata.virtualMeeting.meetLink, null);
  assert.equal(moved.metadata.virtualMeeting.previousEvent.calendarEventId, calendarEventId);
  await assert.rejects(changeAppointment(appointment.id, 'DOCTOR', 'doctor', { retryCalendar: true }), /needs to be reconnected/);
  assert.equal(calls, 0);

  authorized = true;
  const synced = await changeAppointment(appointment.id, 'DOCTOR', 'doctor', { retryCalendar: true });
  assert.equal(synced.metadata.virtualMeeting.meetLink, updatedLink);
  assert.equal(synced.metadata.scheduleHistory.length, 1);
  await changeAppointment(appointment.id, 'DOCTOR', 'doctor', { retryCalendar: true });
  assert.equal(calls, 1);
});
