const istDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const istTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});

export const calendarPending = mode => mode === 'reschedule_sync_pending';
export const calendarPendingMessage = 'Google Calendar invite pending. Use Retry Calendar sync to update the invite.';

export function bindStaffReschedule({ dialog, appointmentsUrl, request, signal, onBusy, onSaved }) {
  const form = dialog.querySelector('form');
  const { date, time } = form.elements;
  const status = dialog.querySelector('[role="status"]');
  const cancel = dialog.querySelector('[data-reschedule-cancel]');
  const retry = dialog.querySelector('[data-reschedule-retry]');
  const submit = form.querySelector('[type="submit"]');
  let appointmentUrl;
  let slotRequest = 0;
  let saving = false;

  function showStatus(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }

  async function loadSlots() {
    const token = ++slotRequest;
    time.disabled = submit.disabled = true;
    retry.hidden = true;
    showStatus('');
    if (!date.validity.valid) {
      time.replaceChildren(new Option('Choose a date first', ''));
      return;
    }
    time.replaceChildren(new Option('Loading available times…', ''));
    try {
      const { slots } = await request(appointmentUrl + '/reschedule-slots?' + new URLSearchParams({ date: date.value }));
      if (token !== slotRequest || !dialog.open || signal.aborted) return;
      time.replaceChildren(new Option(slots.length ? 'Choose a time' : 'No times available', ''), ...slots.map(slot => new Option(slot, slot)));
      time.disabled = slots.length === 0;
      if (!slots.length) showStatus('No 30-minute slots are available on this date. Choose another date.');
    } catch (error) {
      if (token !== slotRequest || !dialog.open || signal.aborted) return;
      time.replaceChildren(new Option('Unable to load times', ''));
      showStatus(error.message, true);
      retry.hidden = false;
    }
  }

  date.onchange = retry.onclick = loadSlots;
  time.onchange = () => { submit.disabled = !time.value; };
  cancel.onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => {
    if (saving) event.preventDefault();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving || submit.disabled) return;
    const selection = { date: date.value, time: time.value };
    onBusy(true);
    saving = submit.disabled = cancel.disabled = date.disabled = time.disabled = retry.disabled = true;
    showStatus('Saving reschedule…');
    let appointment;
    try {
      ({ appointment } = await request(appointmentUrl + '/reschedule', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection),
      }));
    } catch (error) {
      if (!signal.aborted) {
        showStatus(error.message, true);
        retry.hidden = false;
      }
    } finally {
      saving = cancel.disabled = date.disabled = time.disabled = retry.disabled = false;
      submit.disabled = !time.value;
      onBusy(false);
    }
    if (appointment && !signal.aborted) {
      dialog.close();
      await onSaved(appointment);
    }
  };

  return function open({ id, name, appointmentAt }) {
    if (dialog.open || signal.aborted) return;
    appointmentUrl = appointmentsUrl + '/' + encodeURIComponent(id);
    const at = new Date(appointmentAt);
    const currentDate = istDay.format(at);
    date.min = istDay.format(new Date());
    date.value = currentDate >= date.min ? currentDate : date.min;
    dialog.querySelector('[data-reschedule-current]').textContent =
      `${name || 'Patient'} · Current time: ${istTime.format(at)} IST`;
    dialog.showModal();
    loadSlots();
  };
}
