(function(){
  const caseId=id=>'SC-'+String(id||'').replaceAll('-','').slice(0,12).toUpperCase();
  const U=window.AdminUI,{esc,icon,outlet}=U;
  const money=(value,currency='INR')=>new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(Number(value||0));
  const date=value=>value?new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value)):'—';
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const badge=value=>`<span class="admin-badge" data-status="${esc(value)}">${esc(String(value||'Not recorded').replaceAll('_',' '))}</span>`;
  const button=(text,symbol,href)=>`<a class="admin-button admin-button--light" href="${href}">${icon(symbol)}${text}</a>`;
  const stat=(label,value,symbol,detail='')=>`<article class="admin-card admin-metric"><div><p>${esc(label)}</p><strong>${esc(value)}</strong><small>${esc(detail)}</small></div><span class="admin-icon">${icon(symbol)}</span></article>`;
  const stats=items=>`<section class="admin-metrics" aria-label="Page overview">${items.join('')}</section>`;
  function table(headings,rows,empty='No records found.'){
    return `<div class="admin-table-scroll" tabindex="0" role="region" aria-label="${esc(headings.join(', '))} table"><table class="admin-table"><thead><tr>${headings.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.join(''):`<tr><td colspan="${headings.length}" class="admin-empty-row">${esc(empty)}</td></tr>`}</tbody></table></div>`;
  }
  const card=(title,body,action='')=>`<section class="admin-card"><div class="admin-card-heading"><h2>${title}</h2>${action}</div>${body}</section>`;
  async function api(path,options={},signal=U.signal){const response=await fetch(path,{cache:'no-store',signal,...options});const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(data.message||'Unable to load this record.'),{status:response.status});return data;}
  async function save(button,message,work){if(button.disabled)return;button.disabled=true;U.busy=true;message.textContent='Saving…';message.dataset.error='false';try{await work();button.closest('[data-admin-dirty]')?.removeAttribute('data-changed');U.dirty=Boolean(outlet.querySelector('[data-admin-dirty][data-changed]'));message.textContent='Saved successfully.';}catch(error){message.textContent=error.message;message.dataset.error='true';}finally{U.busy=false;if(button.isConnected)button.disabled=false;}}
  const patientCell=p=>`<strong>${esc(p.display_name||p.patient_name||'Patient')}</strong><small>${esc(p.phone||'')}</small><small>${esc(p.email||'')}</small>`;
  const formField=(label,name,value='',type='text',attrs='')=>`<label>${label}<input class="admin-input" type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
  async function dashboard(signal){
    const data=await api('/api/admin/dashboard',{},signal);if(signal.aborted)return;
    document.getElementById('admin-user-name').textContent=data.admin.displayName;
    const maximum=Math.max(1,...data.trend.map(d=>d.confirmed));
    const chart=`<div class="admin-chart" role="img" aria-label="Consultations in the last seven days: ${esc(data.trend.map(d=>d.label+': '+d.confirmed).join(', '))}">${data.trend.map(d=>`<div class="admin-chart-day"><strong>${d.confirmed}</strong><div class="admin-chart-track"><i style="height:${Math.max(2,d.confirmed/maximum*100)}%"></i></div><span>${esc(d.label)}</span></div>`).join('')}</div><p class="admin-muted">Non-cancelled hospital consultations · Last 7 days</p>`;
    outlet.innerHTML=stats([stat('Active doctors',data.stats.active_doctors,'stethoscope','Available medical team'),stat('Today’s revenue',money(data.stats.todayRevenue),'payments','Paid transactions today'),stat('Hospital patients',data.stats.total_patients,'group',data.stats.new_patients+' registered in the last 7 days'),stat('Today’s consultations',data.stats.today_appointments,'calendar_today','Hospital consultations')])+`<div class="admin-overview-grid">${card('Weekly consultations',chart)}${card('Quick actions',`<div class="admin-quick-actions">${button('Add doctor','person_add','/admin/doctors.html#admin-add-doctor')}${button('View patient records','folder_shared','/admin/patients.html')}${button('Review payments','payments','/admin/revenue.html')}${button('Contact enquiries','mail','/admin/enquiries.html')}</div>`)}</div>`+card('Recent activity',table(['Activity','Details','Status','Date (IST)'],data.activity.map(item=>`<tr><td><strong>${esc(item.action)}</strong></td><td>${esc(item.entity||'—')}</td><td>${badge(item.status)}</td><td>${date(item.timestamp)}</td></tr>`)));
  }
  async function doctors(signal){
    const {doctors}=await api('/api/admin/doctors',{},signal);if(signal.aborted)return;
    outlet.innerHTML=stats([stat('Medical team',doctors.length,'stethoscope',doctors.filter(d=>d.status==='ACTIVE').length+' active doctors'),stat('Attended consultations',doctors.reduce((n,d)=>n+Number(d.attended_count||0),0),'clinical_notes','Recorded doctor attendance'),stat('Completed consultations',doctors.reduce((n,d)=>n+Number(d.completed_count||0),0),'task_alt','Completed consultations')])+card('Doctor directory',`<p class="admin-muted">Attendance is recorded when a doctor attends a hospital consultation.</p>${table(['Doctor','Specialization','Reference fee','Status','Attendance','Actions'],doctors.map(d=>`<tr><td><div class="admin-person"><span class="admin-avatar">${icon('stethoscope')}</span><div><strong>${esc(d.display_name)}</strong><small>${esc(d.email||'No email')}</small><small>${esc(d.profile?.qualifications||'')}</small></div></div></td><td>${esc(d.specialization)}</td><td>${money(d.consultationFee)}</td><td>${badge(d.status)}</td><td><strong>${d.attended_count||0} attended</strong><small>${d.completed_count||0} completed · ${d.todaySlots||0} today</small></td><td><div class="admin-row-actions"><a class="admin-button admin-button--light admin-button--small" href="#account-${d.id}">Edit account</a><button type="button" class="admin-button admin-button--light admin-button--small" data-toggle-doctor="${d.id}" data-status="${d.status==='ACTIVE'?'INACTIVE':'ACTIVE'}">${d.status==='ACTIVE'?'Deactivate':'Activate'}</button></div></td></tr>`))}<p class="admin-status" id="admin-doctors-status" role="status"></p>`,button('Add doctor','person_add','#admin-add-doctor'))+`<section class="admin-card" id="admin-add-doctor"><h2>Add doctor</h2><form class="admin-form-grid" id="admin-doctor-form" data-admin-dirty>${formField('Doctor name','displayName','','text','required maxlength="200"')}${formField('Login email','email','','email','required')}${formField('Specialization','specialization','Gynecology','text','required')}${formField('Reference fee (INR)','consultationFee','800','number','min="0.01" step="0.01" required')}${formField('Initial password','password','','password','minlength="12" maxlength="72" autocomplete="new-password" required')}<div class="admin-form-actions"><button class="admin-button" type="submit">${icon('person_add')}Add doctor</button></div><p class="admin-status admin-wide" role="status"></p></form></section>`+card('Doctor accounts & profile details',`<p class="admin-muted">Edit confirmed qualifications, experience, languages, and login details.</p><div class="admin-account-grid">${doctors.map(d=>`<details class="admin-account-card" id="account-${d.id}"><summary>${esc(d.display_name)}<span class="admin-muted">Edit profile ${icon('expand_more')}</span></summary><form data-doctor-account="${d.id}" class="admin-form-grid" data-admin-dirty>${formField('Login email','email',d.email||'','email','required')}${formField('New password','password','','password','minlength="12" maxlength="72" autocomplete="new-password" placeholder="Leave blank to keep current password"')}${formField('Qualifications','qualifications',d.profile?.qualifications||'','text','maxlength="500"')}${formField('Experience (years)','experienceYears',d.profile?.experienceYears??'','number','min="0" max="80" step="any"')}${formField('Reference fee (INR)','consultationFee',d.consultationFee,'number','min="0.01" step="0.01"')}${formField('Languages (comma separated)','languages',(d.profile?.languages||[]).join(', '))}<div class="admin-form-actions"><button class="admin-button" type="submit">Save doctor account</button></div><p class="admin-status admin-wide" role="status"></p></form></details>`).join('')}</div>`);
    const addForm=outlet.querySelector('#admin-doctor-form');
    addForm?.querySelector('.admin-form-actions')?.insertAdjacentHTML('beforebegin','<label><input type="hidden" name="isAdmin" value="false"><input type="checkbox" name="isAdmin" value="true"> Grant admin dashboard access</label>');
    outlet.querySelectorAll('[data-doctor-account]').forEach(form=>{const doctor=doctors.find(d=>d.id===form.dataset.doctorAccount);form.querySelector('.admin-form-actions')?.insertAdjacentHTML('beforebegin',`<label><input type="hidden" name="isAdmin" value="false"><input type="checkbox" name="isAdmin" value="true" ${doctor?.is_admin?'checked':''}> Admin dashboard access</label>`);});
    outlet.querySelectorAll('[data-toggle-doctor]').forEach(button=>button.onclick=()=>save(button,document.getElementById('admin-doctors-status'),async()=>{await api('/api/admin/doctors/'+button.dataset.toggleDoctor+'/status',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:button.dataset.status})});await doctorsPageRefresh();}));
    const add=document.getElementById('admin-doctor-form');add.onsubmit=event=>{event.preventDefault();save(add.querySelector('button'),add.querySelector('[role=status]'),async()=>{await api('/api/admin/doctors',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(add)))});await doctorsPageRefresh();});};
    outlet.querySelectorAll('[data-doctor-account]').forEach(form=>form.onsubmit=event=>{event.preventDefault();save(form.querySelector('button'),form.querySelector('[role=status]'),async()=>{const values=Object.fromEntries(new FormData(form));values.languages=values.languages.split(',').map(s=>s.trim()).filter(Boolean);await api('/api/admin/doctors/'+form.dataset.doctorAccount+'/profile',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});form.elements.password.value='';});});
    outlet.querySelectorAll('a[href^="#account-"]').forEach(a=>a.onclick=()=>{document.getElementById(a.hash.slice(1)).open=true;});
    async function doctorsPageRefresh(){await render('doctors',signal);}
  }
  async function patients(signal){
    const q=new URLSearchParams(location.search).get('q')||'',data=await api('/api/admin/patients?q='+encodeURIComponent(q),{},signal);if(signal.aborted)return;
    outlet.innerHTML=stats([stat('Hospital patients',data.stats.total_patients,'group','Registered patient records'),stat('New this week',data.stats.new_this_week,'person_add','Registered in the last 7 days'),stat('Matching records',data.patients.length,'folder_shared','Latest 100 matching patients')])+card('Patient directory',`<form id="admin-patient-search" class="admin-filter-row"><label>Search patients<input class="admin-input" name="q" placeholder="Patient name, mobile, or email" value="${esc(q)}"></label><button class="admin-button" type="submit">${icon('search')}Search</button><a class="admin-button admin-button--light" href="/admin/patients.html">Clear</a></form>${table(['Patient','Mobile','Email','Current concern','Registered (IST)'],data.patients.map(p=>`<tr><td><strong>${esc(p.display_name)}</strong><small>${esc(caseId(p.id))}</small></td><td>${esc(p.phone||'—')}</td><td>${esc(p.email||'—')}</td><td>${esc(p.profile?.currentConcern||'Not recorded')}</td><td>${date(p.created_at)}</td></tr>`))}`);
    document.getElementById('admin-patient-search').onsubmit=event=>{event.preventDefault();U.navigate('/admin/patients.html?q='+encodeURIComponent(new FormData(event.target).get('q')));};
  }
  async function revenue(signal){
    const data=await api('/api/admin/payments',{},signal);if(signal.aborted)return;
    const groups=new Map();for(const payment of data.payments){const currency=payment.currency||'INR';if(!groups.has(currency))groups.set(currency,{paid:0,pending:0,refunded:0});const g=groups.get(currency),refund=Number(payment.metadata?.refundedAmount || (payment.status==='REFUNDED'?payment.amount:0));g.refunded+=refund;if(payment.status==='PAID'&&new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(payment.created_at))===today())g.paid+=Number(payment.amount)-refund;if(payment.status==='PENDING')g.pending+=Number(payment.amount);}
    if(!groups.size)groups.set('INR',{paid:0,pending:0,refunded:0});
    outlet.innerHTML=[...groups].map(([currency,g])=>stats([stat('Net paid today',money(g.paid,currency),'payments','Within latest 100 payments'),stat('Pending',money(g.pending,currency),'schedule','Within latest 100 payments'),stat('Refunded',money(g.refunded,currency),'assignment_return','Within latest 100 payments')])).join('')+card('Payment history',`<p class="admin-muted">Latest 100 transactions, newest first · Demo and test entries remain labelled.</p><form class="admin-filter-row" id="admin-revenue-filters"><label>Search patient<input class="admin-input" name="search" type="search" placeholder="Patient name"></label><label>Payment status<select class="admin-input" name="status"><option value="">All statuses</option>${['PAID','PENDING','REFUNDED','FAILED'].map(s=>`<option>${s}</option>`).join('')}</select></label><button class="admin-button" type="submit">Apply</button><button class="admin-button admin-button--light" type="reset">Clear</button></form><p class="admin-status" id="admin-payment-status" role="status"></p><div id="admin-payment-table"></div>`);
    function draw(){const form=document.getElementById('admin-revenue-filters'),query=form.elements.search.value.toLowerCase(),filter=form.elements.status.value;document.getElementById('admin-payment-table').innerHTML=table(['Patient / reference','Consultation','Amount','Payment status','Date (IST)','Actions'],data.payments.filter(p=>(!query||(p.patient_name||'').toLowerCase().includes(query))&&(!filter||p.status===filter)).map(p=>`<tr><td><strong>${esc(p.patient_name||'Patient')}</strong><small>${esc(p.metadata?.reference||p.id)}</small></td><td>${esc(p.service_type||p.metadata?.booking?.service||'Consultation')}<small>${esc(p.doctor_name?'Attended by '+p.doctor_name:'Not yet attended')}</small></td><td><strong>${money(p.amount,p.currency)}</strong></td><td>${badge(p.status)}${p.metadata?.mode?.includes('demo')||p.metadata?.mode==='test'||p.metadata?.gateway==='manual_demo'?'<small>DEMO / TEST</small>':''}${p.metadata?.requiresReview?'<small class="admin-error">Booking needs review</small>':''}</td><td>${date(p.created_at)}</td><td>${p.status==='PENDING'&&p.metadata?.gateway!=='razorpay'?`<button class="admin-button admin-button--small" type="button" data-pay-admin="${p.id}">Mark paid</button>`:'—'}</td></tr>`));outlet.querySelectorAll('[data-pay-admin]').forEach(button=>button.onclick=()=>save(button,document.getElementById('admin-payment-status'),async()=>{await api('/api/admin/payments/'+button.dataset.payAdmin+'/status',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'PAID'})});await revenue(signal);}));}
    const form=document.getElementById('admin-revenue-filters');form.onsubmit=event=>{event.preventDefault();draw();};form.onreset=()=>{form.elements.search.value='';form.elements.status.value='';draw();};draw();
  }
  async function enquiries(signal){
    const {enquiries}=await api('/api/public/enquiries',{},signal);if(signal.aborted)return;
    outlet.innerHTML=stats([stat('Recent enquiries',enquiries.length,'mail','Latest 200 enquiries'),stat('New enquiries',enquiries.filter(e=>e.status==='NEW').length,'mark_email_unread','Awaiting review'),stat('In progress',enquiries.filter(e=>e.status==='IN_PROGRESS').length,'pending_actions','Currently being handled')])+card('Contact enquiries',`<p class="admin-status" id="admin-enquiries-status" role="status"></p><div class="admin-enquiry-grid">${enquiries.map(e=>`<article class="admin-enquiry"><div class="admin-card-heading"><h3>${esc(e.subject)}</h3>${badge(e.status)}</div><p><strong>${esc(e.name)}</strong> · <a href="mailto:${esc(e.email)}">${esc(e.email)}</a></p><p class="admin-muted">${date(e.created_at)} IST</p><p class="admin-enquiry-message">${esc(e.message)}</p><label>Status<select class="admin-input" data-enquiry="${e.id}">${['NEW','IN_PROGRESS','CLOSED'].map(status=>`<option ${status===e.status?'selected':''}>${status}</option>`).join('')}</select></label></article>`).join('')||'<p class="admin-muted">No contact enquiries yet.</p>'}</div>`,'<button class="admin-button admin-button--light" id="admin-refresh-enquiries" type="button">'+icon('refresh')+'Refresh</button>');
    document.getElementById('admin-refresh-enquiries').onclick=()=>enquiriesPageRefresh();outlet.querySelectorAll('[data-enquiry]').forEach(select=>select.onchange=()=>{const message=document.getElementById('admin-enquiries-status');save(select,message,async()=>{await api('/api/public/enquiries/'+select.dataset.enquiry,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:select.value})});await enquiriesPageRefresh();});});
    async function enquiriesPageRefresh(){try{await enquiriesPage();}catch(error){document.getElementById('admin-enquiries-status').textContent=error.message;}}
    async function enquiriesPage(){await render('enquiries',signal);}
  }
  async function settings(signal){
    const {attributes}=await api('/api/admin/settings/attributes',{},signal);if(signal.aborted)return;
    outlet.innerHTML=card('Record fields',`<p class="admin-muted">Fields currently configured for hospital records.</p>${table(['Record type','Field','Key','Status'],attributes.map(a=>`<tr><td>${esc(a.entity_type)}</td><td><strong>${esc(a.label)}</strong></td><td>${esc(a.attribute_key||a.key||'—')}</td><td>${badge(a.is_active?'ACTIVE':'INACTIVE')}</td></tr>`))}`)+card('Workspace information',`<div class="admin-info-grid"><div><span class="admin-icon">${icon('local_hospital')}</span><h3>Sumohan Care</h3><p class="admin-muted">Shivamogga · Established 1984</p></div><div><span class="admin-icon">${icon('schedule')}</span><h3>India Standard Time</h3><p class="admin-muted">Dates and times are displayed in IST.</p></div><div><span class="admin-icon">${icon('manage_accounts')}</span><h3>Doctor profiles</h3><p class="admin-muted">Manage accounts, experience, and languages.</p>${button('Manage doctors','arrow_forward','/admin/doctors.html')}</div></div>`);
  }
  async function whatsapp(){outlet.innerHTML=card('WhatsApp integration',`<div class="admin-empty"><span class="admin-icon">${icon('chat')}</span><h2>Awaiting WhatsApp configuration</h2><p>Messaging setup is pending provider details. Booking messages and delivery logs will be available once the integration is connected.</p><div class="admin-row-actions">${button('Contact enquiries','mail','/admin/enquiries.html')}${button('Patient records','group','/admin/patients.html')}</div></div>`);}
  async function reports(signal, confirmation = ''){
    const [{ appointments }, { bindStaffReschedule, calendarPending, calendarPendingMessage }] = await Promise.all([
      api('/api/admin/reports', {}, signal),
      import('/assets/js/staff-reschedule.mjs?v=20261230'),
    ]);
    if (signal.aborted) return;
    const rows = appointments.map(appointment => {
      const pending = calendarPending(appointment.meeting_mode) && !['CANCELLED', 'COMPLETED'].includes(appointment.status);
      const history = (appointment.schedule_history || []).map(item =>
        `<small><s>${date(item.appointmentAt)}</s> · Rescheduled by ${esc(item.rescheduledBy)}</small>`).join('');
      const reschedule = appointment.doctor_id
        ? `<button class="admin-button admin-button--small" type="button" data-admin-reschedule="${esc(appointment.id)}">Reschedule</button>`
        : '<small>Doctor assignment required</small>';
      const retry = pending
        ? `<button class="admin-button admin-button--light admin-button--small" type="button" data-admin-calendar="${esc(appointment.id)}">Retry Calendar sync</button>` : '';
      return `<tr><td>${esc(appointment.patient_name)}</td><td>${esc(appointment.doctor_name || 'Unassigned')}</td>
        <td>${history}<strong>${date(appointment.appointment_at)} IST</strong></td>
        <td>${badge(appointment.status)}${pending ? '<small>Google Calendar invite pending</small>' : ''}</td>
        <td>${money(appointment.paid_amount)}</td><td><div class="admin-row-actions">${reschedule}${retry}</div></td></tr>`;
    });
    outlet.innerHTML = card('All appointment reports', `
      <p class="admin-muted">Latest 500 appointments. Exports download complete data.</p>
      <p class="admin-status" id="admin-report-status" role="status">${esc(confirmation)}</p>
      ${table(['Patient', 'Doctor', 'Schedule', 'Status', 'Paid', 'Actions'], rows)}
      <dialog class="admin-card admin-reschedule" aria-labelledby="admin-reschedule-title" aria-describedby="admin-reschedule-current">
        <h2 id="admin-reschedule-title">Reschedule consultation</h2>
        <p class="admin-muted" id="admin-reschedule-current" data-reschedule-current></p>
        <form class="admin-form-grid">
          <label>New date<input class="admin-input" name="date" type="date" required autofocus></label>
          <label>New time (IST)<select class="admin-input" name="time" required disabled></select></label>
          <p class="admin-status admin-wide" role="status"></p>
          <button class="admin-button admin-button--light admin-wide" type="button" data-reschedule-retry hidden>Reload available times</button>
          <div class="admin-form-actions admin-wide">
            <button class="admin-button admin-button--light" type="button" data-reschedule-cancel>Cancel</button>
            <button class="admin-button" type="submit" disabled>Save reschedule</button>
          </div>
        </form>
      </dialog>`, '<a class="admin-button" href="/api/admin/reports.csv" download>Appointments CSV</a><a class="admin-button admin-button--light" href="/api/admin/reports/payments.csv" download>Payments CSV</a>');

    const status = outlet.querySelector('#admin-report-status');
    let busy = false;
    function onBusy(value) { busy = value; U.busy = value; }
    async function refreshReport(text) {
      try {
        await reports(signal, text);
      } catch {
        status.textContent = text + ' Refresh Reports to see the updated appointment.';
      }
    }
    const openReschedule = bindStaffReschedule({
      dialog: outlet.querySelector('.admin-reschedule'),
      appointmentsUrl: '/api/admin/appointments',
      request: (path, options) => api(path, options, signal),
      signal,
      onBusy,
      onSaved: async appointment => {
        onBusy(true);
        const pending = calendarPending(appointment.metadata?.virtualMeeting?.mode);
        await refreshReport('Consultation rescheduled to ' + date(appointment.appointment_at) + ' IST.' + (pending ? ' ' + calendarPendingMessage : ''));
        onBusy(false);
      },
    });
    outlet.querySelectorAll('[data-admin-reschedule]').forEach(button => {
      button.onclick = () => {
        const appointment = appointments.find(item => item.id === button.dataset.adminReschedule);
        if (!busy && appointment) openReschedule({ id: appointment.id, name: appointment.patient_name, appointmentAt: appointment.appointment_at });
      };
    });
    outlet.querySelectorAll('[data-admin-calendar]').forEach(button => {
      button.onclick = async () => {
        if (busy) return;
        onBusy(true);
        button.disabled = true;
        status.textContent = 'Updating the Google Calendar invite…';
        status.dataset.error = 'false';
        try {
          await api('/api/admin/appointments/' + encodeURIComponent(button.dataset.adminCalendar) + '/calendar-sync', { method: 'PATCH' }, signal);
          await refreshReport('Google Calendar invite updated.');
        } catch (error) {
          status.textContent = error.message;
          status.dataset.error = 'true';
        } finally {
          button.disabled = false;
          onBusy(false);
        }
      };
    });
  }
  const pages={dashboard,doctors,patients,revenue,reports,enquiries,settings,whatsapp};
  async function render(page,signal){await pages[page](signal);}
  window.AdminPages={render};U.navigate(location.href,false);
})();
