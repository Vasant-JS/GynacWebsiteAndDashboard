(function(){
  const caseId=id=>'SC-'+String(id||'').replaceAll('-','').slice(0,12).toUpperCase();
  const root=document.querySelector('.da-schedule');if(!root)return;
  const {escapeHtml:esc,fetchJson}=window.Aura,signal=window.DoctorPage.signal;
  // Keep the filters immediately below the persistent header, including after SPA navigation.
  const headerResize=new ResizeObserver(syncFilterOffset);
  function syncFilterOffset(){
    root.style.setProperty('--da-filter-top',(document.querySelector('.doctor-topbar')?.getBoundingClientRect().height || 0)+'px');
  }
  function observeHeader(){
    const header=document.querySelector('.doctor-topbar');
    if(header)headerResize.observe(header);
    syncFilterOffset();
  }
  observeHeader();
  window.addEventListener('doctor-topbar-ready',observeHeader,{signal});
  signal.addEventListener('abort',()=>headerResize.disconnect(),{once:true});
  const node=id=>root.querySelector('[id="'+id+'"]'),list=node('appointments-list'),message=node('appointments-status');
  let scope='upcoming',page=1,request=0,data=null,updating=false,timer;
  const day=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  const today=day(new Date()),tomorrow=(()=>{const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);})();
  const format=(value,options)=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',...options}).format(new Date(value));
  const label=value=>({IN_PROGRESS:'In progress',SCHEDULED:'Scheduled',BOOKED:'Booked',COMPLETED:'Completed',CANCELLED:'Cancelled'}[value] || value);
  function card(item){
    const history=(item.scheduleHistory || []).map(row=>`<p class="da-specialization" aria-disabled="true" style="opacity:.55"><s>${esc(format(row.appointmentAt,{dateStyle:'medium',timeStyle:'short'}))}</s> · Rescheduled by ${esc(row.rescheduledBy)}</p>`).join('');
    const current=item.rescheduledBy?`<p class="da-specialization">Current schedule · Rescheduled by ${esc(item.rescheduledBy)}</p>`:'';
    return cardBase(item).replace('<div class="da-actions">',history+current+'<div class="da-actions">');
  }
  function cardBase(item){
    const historical=scope==='past',patient=item.patient,closed=['COMPLETED','CANCELLED'].includes(item.status),query='?appointmentId='+encodeURIComponent(item.id),meeting=item.virtualMeeting?.meetLink || item.virtualMeeting?.calendarEventId;
    const demographics=[patient.age?patient.age+' years':'',patient.gender,patient.phone].filter(Boolean).join(' · ');
    let actions='';
    if(item.isMine){
      actions+=item.status!=='CANCELLED'?`<a class="da-button ${closed||historical?'da-button--light':''}" href="/doctor/appointment-details.html${query}"><span class="material-symbols-outlined" aria-hidden="true">${closed||historical?'visibility':'stethoscope'}</span>${historical?'View consultation':item.status==='IN_PROGRESS'?'Continue consultation':closed?'View consultation':'Attend'}</a>`:'';
      actions+=`<a class="da-button da-button--light" href="/doctor/case-history.html${query}"><span class="material-symbols-outlined" aria-hidden="true">description</span>Case Sheet</a>`;
      if(item.status!=='CANCELLED')actions+=`<a class="da-button da-button--light" href="/doctor/prescription.html${query}"><span class="material-symbols-outlined" aria-hidden="true">prescriptions</span>Rx</a>`;
      if(meeting)actions+=closed||historical?'<button class="da-button da-button--light" type="button" disabled>Join Google Meet</button>':`<a class="da-button da-button--light" href="/api/consultations/${encodeURIComponent(item.id)}/join?role=DOCTOR" target="_blank" rel="noopener"><span class="material-symbols-outlined" aria-hidden="true">video_call</span>Join Google Meet</a>`;
      actions+=`<button class="da-button da-button--light" data-reschedule="${esc(item.id)}" type="button">Reschedule</button>`;
      if(!closed&&!historical)actions+=`<button class="da-icon-button da-cancel" data-cancel="${esc(item.id)}" type="button" aria-label="Cancel appointment for ${esc(patient.name)}" title="Cancel appointment"><span class="material-symbols-outlined" aria-hidden="true">event_busy</span></button>`;
    }else if(item.canAttend)actions=`<button class="da-button" type="button" data-attend="${esc(item.id)}"><span class="material-symbols-outlined" aria-hidden="true">stethoscope</span>Attend consultation</button>`;else actions=`<a class="da-button da-button--light" href="/doctor/appointment-details.html${query}">View consultation</a><a class="da-button da-button--light" href="/doctor/case-history.html${query}">Case history</a><span class="da-readonly">Read only</span>`;
    return `<article class="da-appointment ${item.isMine?'da-appointment--mine':''} ${closed?'da-appointment--closed':''}"><div class="da-time"><span>${esc(label(item.status))}</span><strong>${esc(format(item.appointmentAt,{hour:'2-digit',minute:'2-digit'}))}</strong><small>${esc(format(item.appointmentAt,{day:'numeric',month:'short',year:'numeric'}))} · IST</small></div><div class="da-patient"><div class="da-patient-heading"><h3>${esc(patient.name || 'Patient')}</h3><span class="da-case">${esc(caseId(patient.id))}</span><span class="da-status da-status--${esc(item.status.toLowerCase())}">${esc(label(item.status))}</span></div>${demographics?`<p class="da-demographics">${esc(demographics)}</p>`:''}<p class="da-visit"><span class="da-service">${esc(item.serviceType)}</span>${item.consultationType?`<span>${esc(item.consultationType==='FOLLOW_UP'?'Follow-up':item.consultationType==='NEW'?'New consultation':item.consultationType)}</span>`:''}${item.reason?`<span>${esc(item.reason)}</span>`:''}</p><p class="da-booked"><strong>${item.doctor.id?'Attended by:':'Attendance:'}</strong> ${esc(item.doctor.id?item.doctor.name:'Not yet attended')}${item.isMine?' <span class="da-me">You</span>':''}</p>${item.attendedAt?`<p class="da-specialization">Attended on ${esc(format(item.attendedAt,{dateStyle:'medium',timeStyle:'short'}))} IST</p>`:''}${item.doctor.specialization?`<p class="da-specialization">${esc(item.doctor.specialization)}</p>`:''}${meeting && !closed?'<p class="da-meeting"><span class="material-symbols-outlined" aria-hidden="true">videocam</span>Google Meet available</p>':''}</div><div class="da-actions">${actions}</div></article>`;
  }
  function syncScope(){root.querySelectorAll('[data-appointment-scope]').forEach(button=>button.setAttribute('aria-selected',String(button.dataset.appointmentScope===scope)));node('appointments-doctor-filter').disabled=true;node('appointments-date-mode').options[0].textContent=scope==='past'?'All past dates':'All upcoming dates';node('appointments-scope-description').textContent='Your booked consultations and schedule history.';}
  function parameters(){const params=new URLSearchParams({scope,page:String(page)});for(const [key,id] of [['search','appointments-search'],['service','appointments-service'],['status','appointments-status-filter']]){const value=node(id).value.trim();if(value)params.set(key,value);}if(scope!=='my' && node('appointments-doctor-filter').value)params.set('doctorId',node('appointments-doctor-filter').value);const mode=node('appointments-date-mode').value;if(mode==='today'||mode==='tomorrow'){params.set('start',mode==='today'?today:tomorrow);params.set('end',mode==='today'?today:tomorrow);}else if(mode==='custom'){if(node('appointments-from').value)params.set('start',node('appointments-from').value);if(node('appointments-to').value)params.set('end',node('appointments-to').value);}return params;}
  function options(id,items,first){const select=node(id),value=select.value;select.innerHTML='<option value="">'+esc(first)+'</option>'+items.map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');if(items.some(item=>item.id===value))select.value=value;}
  async function load(){const token=++request;syncScope();message.textContent='Loading consultations…';message.dataset.error='false';list.setAttribute('aria-busy','true');node('appointments-prev').disabled=node('appointments-next').disabled=true;
    try{const result=await fetchJson('/api/doctor/appointments-directory?'+parameters());if(signal.aborted||token!==request)return;data=result;
      root.querySelectorAll('[data-count]').forEach(badge=>badge.textContent=data.counts[badge.dataset.count]);node('appointments-doctor').textContent='Signed in: '+data.currentDoctor.name;
      options('appointments-doctor-filter',data.doctors,'All attending doctors');options('appointments-service',data.services.map(name=>({id:name,name})),'All services');
      const groups=new Map();for(const item of data.appointments){if(!groups.has(item.date))groups.set(item.date,[]);groups.get(item.date).push(item);}
      list.innerHTML=[...groups].map(([key,items])=>`<section class="da-day"><div class="da-day-heading"><h2><span class="material-symbols-outlined" aria-hidden="true">${key===today?'today':'event'}</span>${key===today?'Today — ':key===tomorrow?'Tomorrow — ':''}${esc(format(key+'T12:00:00+05:30',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))}</h2><span>${items.length} ${items.length===1?'consultation':'consultations'} shown</span></div><div class="da-day-cards">${items.map(card).join('')}</div></section>`).join('') || '<section class="da-empty"><span class="material-symbols-outlined" aria-hidden="true">event_available</span><h2>No consultations found</h2><p>No consultations match this view and your filters. Adjust or reset the filters to see more consultations.</p><button class="da-button" type="button" data-reset>Reset filters</button></section>';
      const pages=Math.max(1,Math.ceil(data.total/data.pageSize));if(data.total && page>pages){page=pages;return load();}node('appointments-page-summary').textContent=data.total?`Showing ${(page-1)*data.pageSize+1}–${Math.min(page*data.pageSize,data.total)} of ${data.total} consultations`:'No matching consultations';node('appointments-page-number').textContent='Page '+page+' of '+pages;node('appointments-prev').disabled=page<=1;node('appointments-next').disabled=page>=pages;
      message.textContent='';
    }catch(error){if(signal.aborted||token!==request)return;message.textContent=error.message;message.dataset.error='true';list.innerHTML='<div class="da-empty"><h2>Unable to load consultations</h2><p>'+esc(error.message)+'</p><button class="da-button" type="button" data-retry>Try again</button></div>';}finally{if(token===request)list.removeAttribute('aria-busy');}}
  function filter(){clearTimeout(timer);page=1;load();}
  function reset(){node('appointments-filters').reset();node('appointments-date-range').hidden=true;filter();}
  root.querySelectorAll('[data-appointment-scope]').forEach(button=>button.onclick=()=>{scope=button.dataset.appointmentScope;node('appointments-doctor-filter').value='';filter();});
  for(const id of ['appointments-doctor-filter','appointments-service','appointments-status-filter'])node(id).onchange=filter;
  node('appointments-search').oninput=()=>{clearTimeout(timer);timer=setTimeout(filter,300);};
  node('appointments-date-mode').onchange=()=>{node('appointments-date-range').hidden=node('appointments-date-mode').value!=='custom';if(node('appointments-date-mode').value!=='custom')filter();};
  node('appointments-filters').onsubmit=event=>{event.preventDefault();const start=node('appointments-from').value,end=node('appointments-to').value;if(node('appointments-date-mode').value==='custom'&&start&&end&&start>end){message.textContent='The end date must be on or after the start date.';message.dataset.error='true';return;}filter();};
  node('appointments-clear').onclick=reset;node('appointments-refresh').onclick=load;node('appointments-prev').onclick=()=>{page--;load();};node('appointments-next').onclick=()=>{page++;load();};
  list.onclick=async event=>{if(event.target.closest('[data-reset]'))return reset();if(event.target.closest('[data-retry]'))return load();const attend=event.target.closest('[data-attend]');if(attend){if(updating)return;updating=true;attend.disabled=true;try{await fetchJson('/api/doctor/appointments/'+encodeURIComponent(attend.dataset.attend)+'/attend',{method:'POST'});updating=false;await window.DoctorPage.navigate('/doctor/appointment-details.html?appointmentId='+encodeURIComponent(attend.dataset.attend));}catch(error){await load();message.textContent=error.message;message.dataset.error='true';}finally{updating=false;}return;}const button=event.target.closest('[data-cancel]');if(!button||updating)return;const item=data?.appointments.find(item=>item.id===button.dataset.cancel);if(!item?.isMine||!confirm('Cancel this consultation for '+item.patient.name+'?'))return;updating=true;button.disabled=true;try{await fetchJson('/api/doctor/appointments/'+encodeURIComponent(item.id)+'/status',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'CANCELLED'})});await load();message.textContent='Consultation cancelled.';}catch(error){message.textContent=error.message;message.dataset.error='true';button.disabled=false;}finally{updating=false;}};
  const rescheduleDialog = node('appointments-reschedule');
  const rescheduleDate = node('appointments-reschedule-date');
  const rescheduleTime = node('appointments-reschedule-time');
  const rescheduleStatus = node('appointments-reschedule-status');
  const rescheduleSave = node('appointments-reschedule-save');
  const rescheduleCancel = node('appointments-reschedule-cancel');
  const rescheduleRetry = node('appointments-reschedule-retry');
  let rescheduling, slotRequest = 0;

  function setRescheduleStatus(text, error = false) {
    rescheduleStatus.textContent = text;
    rescheduleStatus.dataset.error = String(error);
  }

  async function loadRescheduleSlots() {
    const token = ++slotRequest;
    const date = rescheduleDate.value;
    rescheduleSave.disabled = rescheduleTime.disabled = true;
    rescheduleRetry.hidden = true;
    setRescheduleStatus('');
    if (!rescheduleDate.validity.valid) {
      rescheduleTime.replaceChildren(new Option('Choose a date first', ''));
      return;
    }
    rescheduleTime.replaceChildren(new Option('Loading available times…', ''));
    try {
      const { slots } = await fetchJson('/api/doctor/appointments/' + encodeURIComponent(rescheduling.id) + '/reschedule-slots?' + new URLSearchParams({ date }));
      if (token !== slotRequest || !rescheduleDialog.open || signal.aborted) return;
      rescheduleTime.replaceChildren(
        new Option(slots.length ? 'Choose a time' : 'No times available', ''),
        ...slots.map(slot => new Option(slot, slot)),
      );
      rescheduleTime.disabled = slots.length === 0;
      if (!slots.length) setRescheduleStatus('No 30-minute slots are available on this date. Choose another date.');
    } catch (error) {
      if (token !== slotRequest || !rescheduleDialog.open || signal.aborted) return;
      rescheduleTime.replaceChildren(new Option('Unable to load times', ''));
      setRescheduleStatus(error.message, true);
      rescheduleRetry.hidden = false;
    }
  }

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-reschedule]');
    if (!button || updating || rescheduleDialog.open) return;
    rescheduling = data?.appointments.find(item => item.id === button.dataset.reschedule && item.isMine);
    if (!rescheduling) return;
    const currentDate = day(rescheduling.appointmentAt);
    rescheduleDate.min = day(new Date());
    rescheduleDate.value = currentDate >= rescheduleDate.min ? currentDate : rescheduleDate.min;
    node('appointments-reschedule-current').textContent =
      `${rescheduling.patient.name || 'Patient'} · Current time: ${format(rescheduling.appointmentAt, { dateStyle: 'medium', timeStyle: 'short' })} IST`;
    rescheduleDialog.showModal();
    loadRescheduleSlots();
  });

  rescheduleDate.onchange = rescheduleRetry.onclick = loadRescheduleSlots;
  rescheduleTime.onchange = () => { rescheduleSave.disabled = !rescheduleTime.value; };
  rescheduleCancel.onclick = () => rescheduleDialog.close();
  rescheduleDialog.addEventListener('cancel', event => {
    if (updating) event.preventDefault();
  });

  node('appointments-reschedule-form').onsubmit = async event => {
    event.preventDefault();
    if (updating || !rescheduling || rescheduleSave.disabled) return;
    const date = rescheduleDate.value;
    const time = rescheduleTime.value;
    updating = rescheduleSave.disabled = rescheduleCancel.disabled = rescheduleDate.disabled = rescheduleTime.disabled = true;
    setRescheduleStatus('Saving reschedule…');
    try {
      const { appointment } = await fetchJson('/api/doctor/appointments/' + encodeURIComponent(rescheduling.id) + '/reschedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, time }),
      });
      if (signal.aborted) return;
      const savedDate = day(appointment.appointment_at);
      rescheduleDialog.close();
      clearTimeout(timer);
      scope = 'upcoming';
      page = 1;
      node('appointments-filters').reset();
      node('appointments-date-mode').value = 'custom';
      node('appointments-date-range').hidden = false;
      node('appointments-from').value = node('appointments-to').value = savedDate;
      node('appointments-reschedule-roster').href = '/doctor/dashboard.html?' + new URLSearchParams({ date: savedDate });
      node('appointments-reschedule-confirmation').textContent =
        `Consultation rescheduled to ${format(appointment.appointment_at, { dateStyle: 'medium', timeStyle: 'short' })} IST.`;
      node('appointments-reschedule-result').hidden = false;
      await load();
    } catch (error) {
      if (signal.aborted) return;
      setRescheduleStatus(error.message, true);
      rescheduleRetry.hidden = false;
    } finally {
      updating = rescheduleCancel.disabled = rescheduleDate.disabled = rescheduleTime.disabled = rescheduleSave.disabled = false;
    }
  };
  window.DoctorPage.guard(()=>({busy:updating}));signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});load();
})();
