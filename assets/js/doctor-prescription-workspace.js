(function(){
  const caseId=id=>'SC-'+String(id||'').replaceAll('-','').slice(0,12).toUpperCase();
  const pageRoot=document.querySelector('.aura-page');
  const pageSignal=window.DoctorPage.signal;
  const pageDocument={getElementById:id=>pageRoot.querySelector('[id="'+CSS.escape(id)+'"]'),querySelector:selector=>pageRoot.querySelector(selector),querySelectorAll:selector=>pageRoot.querySelectorAll(selector)};
  const W=window.DoctorWorkspace,{esc,api,date,status}=W,form=pageDocument.getElementById('dw-rx-form'),rows=pageDocument.getElementById('dw-rx-medications'),message=pageDocument.getElementById('dw-rx-status');
  const id=new URLSearchParams(location.search).get('appointmentId');
  let context=null,caseData=null,doctor=null,dirty=false,saving=false,lastSaved=null;
  const node=id=>pageDocument.getElementById(id),frequencies=['Once daily','Twice daily','Three times daily','Four times daily','Every 6 hours','Every 8 hours','As needed'],timings=['Before meals','After meals','With meals','At bedtime','As directed'];
  function addRow(med={}){
    if(rows.children.length>=50){status(message,'A maximum of 50 medication rows is supported.',true);return;}
    const input=(key,placeholder)=>`<input class="dw-input" data-medkey="${key}" placeholder="${placeholder}" maxlength="2000" value="${esc(med[key] || '')}" aria-label="${placeholder}">`;
    const options=[...new Set(['',...frequencies,...(med.frequency?[med.frequency]:[])])];
    const timingOptions=[...new Set(['',...timings,...(med.timing?[med.timing]:[])])];
    rows.insertAdjacentHTML('beforeend',`<tr data-medrow><td data-row-number></td><td class="dw-med-name">${input('name','Medicine name')}</td><td><div class="dw-med-cell">${input('dosage','Dose')}<select class="dw-input" data-medkey="frequency" aria-label="Dose frequency">${options.map(value=>`<option value="${esc(value)}" ${value===med.frequency?'selected':''}>${esc(value || 'Dose frequency')}</option>`).join('')}</select></div></td><td><div class="dw-med-cell"><select class="dw-input" data-medkey="timing" aria-label="When to take medicine">${timingOptions.map(value=>`<option value="${esc(value)}" ${value===med.timing?'selected':''}>${esc(value || 'When to take')}</option>`).join('')}</select>${input('instructions','Instructions')}</div></td><td>${input('duration','Duration')}</td><td>${input('quantity','Dispense quantity')}</td><td><button class="dw-button dw-button--light dw-no-print" type="button" data-remove-med aria-label="Remove medicine">Remove</button></td></tr>`);
    renumber();
  }
  function renumber(){rows.querySelectorAll('[data-row-number]').forEach((item,index)=>item.textContent=String(index+1).padStart(2,'0'));}
  function collect(){return [...rows.querySelectorAll('[data-medrow]')].map(row=>Object.fromEntries([...row.querySelectorAll('[data-medkey]')].map(input=>[input.dataset.medkey,input.value.trim()]))).filter(med=>Object.values(med).some(Boolean));}
  function recordId(item){return item.appointment_id || item.metadata?.appointment?.id;}
  function hydrate(record={}){rows.replaceChildren();(record.medications?.length?record.medications:[{}]).forEach(addRow);for(const key of ['advice','followUpDate','investigations','imaging','dietaryAdvice'])form.elements[key].value=record.instructions?.[key] || '';lastSaved=record.id?record:null;dirty=false;}
  function renderSaved(){node('dw-rx-saved').innerHTML=context.prescriptions.map(item=>`<article class="dw-record"><div class="dw-heading"><div><span class="dw-chip ${item.status==='DRAFT'?'dw-chip--muted':''}">${esc(item.status)}</span><p class="dw-muted">${esc(date(item.created_at,true))}</p></div><span class="dw-muted">${recordId(item)===context.appointment.id?'This consultation':'Previous consultation'}</span></div><p style="margin-top:10px">${esc((item.medications || []).map(med=>med.name).filter(Boolean).join(', ') || 'Empty prescription draft')}</p><div class="dw-actions"><button class="dw-button dw-button--light" type="button" data-print-rx="${item.id}">View / Print</button>${context.appointment.canWritePrescription && item.status==='DRAFT' && recordId(item)===context.appointment.id && item.doctor_id===doctor.id?`<button class="dw-button dw-button--light" type="button" data-load-rx="${item.id}">Load draft</button>`:''}</div></article>`).join('') || '<p class="dw-muted">No prescriptions written yet.</p>';}
  function renderDocuments(){const documents=context.documents.filter(item=>item.metadata?.uploadedDuring==='doctor_prescription_builder');node('dw-rx-documents').innerHTML=documents.map(item=>`<article class="dw-record"><h3>${esc(item.name)}</h3><p class="dw-muted">${esc(item.file_name)} · ${esc(date(item.document_date || item.created_at))}</p><div class="dw-actions"><a class="dw-button dw-button--light" href="/api/doctor/documents/${encodeURIComponent(item.id)}/view" target="_blank" rel="noopener">View Full Size</a>${item.uploaded_by===doctor.id?`<button class="dw-button dw-button--light" type="button" data-delete-rx-document="${esc(item.id)}">Delete</button>`:''}</div></article>`).join('') || '<p class="dw-muted">No prescription scans uploaded.</p>';}
  function printRx(record){
    const meds=record.medications || [],instructions=record.instructions || {},patient=record.metadata?.patient || context.patient,physician=record.metadata?.doctor || (record.appointment_id && record.doctor_id!==doctor.id?{name:'Doctor not recorded',profile:{}}:{name:doctor.displayName,profile:doctor.profile});
    W.printDocument('Sumohan Care Prescription',`<h1>Sumohan Medico Surgical Centre &amp; Maternity Home</h1><p>Est. 1984 · Shivamogga<br>Achyutha Rao Layout, 3rd Cross, ANK Road, Shivamogga - 577201<br>Emergency: +91 86188 18012</p><h2>${esc(physician.name)}</h2><p>${esc(physician.profile?.qualifications || '')}</p><h2>${esc(patient.name)}</h2><p>Case ID: ${esc(caseId(patient.id || context.patient.id))} · ${esc(patient.profile?.age ?? 'Age not recorded')} ${esc(patient.profile?.gender || '')}<br>${esc(record.id?'Prescription '+record.id:'Unsaved prescription draft')}<br>${esc(record.created_at?date(record.created_at,true):date(new Date(),true))} · ${esc(record.status || 'UNSAVED')}</p><table><thead><tr><th>Medication</th><th>Dosage / frequency</th><th>Timing / instructions</th><th>Duration</th><th>Quantity</th></tr></thead><tbody>${meds.map(med=>`<tr><td>${esc(med.name)}</td><td>${esc(med.dosage)}<br>${esc(med.frequency)}</td><td>${esc(med.timing)}<br>${esc(med.instructions)}</td><td>${esc(med.duration)}</td><td>${esc(med.quantity)}</td></tr>`).join('')}</tbody></table>${[['Diagnostic Labs Advice',instructions.investigations],['Ultrasound / Imaging',instructions.imaging],['Dietary & Maternal Care',instructions.dietaryAdvice],['General Advice & Observations',instructions.advice],['Follow-up Consultation',instructions.followUpDate]].filter(([,value])=>value).map(([title,value])=>`<section><h2>${title}</h2><p style="white-space:pre-wrap">${esc(value)}</p></section>`).join('')}`);
  }
  async function load(){status(message,'Loading prescription workspace…');const result=await Promise.all([api('appointment-context?appointmentId='+encodeURIComponent(id)),api('appointments/'+encodeURIComponent(id)+'/case-history'),api('profile')]);
    if(pageSignal.aborted)return;context=result[0];caseData=result[1];doctor=result[2].user;
    if(context.appointment.id!==id)throw new Error('Selected consultation could not be loaded.');
    const patient=context.patient,clinical=caseData.sheet?.data || {},calc=window.Clinical.calculations(clinical);
    node('dw-rx-content').hidden=false;node('dw-rx-patient').textContent=patient.name;node('dw-rx-patient-meta').textContent=[`Case ID: ${caseId(patient.id)}`,patient.profile?.age!=null?patient.profile.age+' years':'',patient.profile?.gender,patient.phone || patient.email].filter(Boolean).join(' · ');
    node('dw-rx-encounter').textContent=context.appointment.serviceType+' · '+date(context.appointment.appointmentAt,true)+' · '+context.appointment.status.replaceAll('_',' ');
    node('dw-rx-doctor').textContent=context.appointment.attendedName || 'Not yet attended';node('dw-rx-qualifications').textContent=doctor.profile?.qualifications || doctor.profile?.specialization || '';
    node('dw-rx-allergies').textContent='Recorded drug allergies: '+(clinical.drugAllergies || patient.profile?.allergies || 'Not recorded');
    node('dw-rx-pog').textContent=calc.gestationWeeks==null?'Not recorded':calc.gestationWeeks+'w '+calc.gestationDays+'d';node('dw-rx-blood').textContent=[clinical.bloodGroup,clinical.rh].filter(Boolean).join(' ') || patient.profile?.bloodGroup || 'Not recorded';node('dw-rx-gpal').textContent=clinical.gpal || 'Not recorded';
    node('dw-rx-case').href='/doctor/case-history.html?appointmentId='+encodeURIComponent(id);
    const latest=context.prescriptions.find(item=>recordId(item)===id && item.doctor_id===doctor.id);
    hydrate(latest);
    renderSaved();
    renderDocuments();
    const { canWritePrescription, canAttend } = context.appointment;
    for (const control of pageRoot.querySelectorAll('#dw-rx-form input,#dw-rx-form select,#dw-rx-form textarea,#dw-rx-form button,#dw-rx-upload input,#dw-rx-upload button,#dw-rx-draft,#dw-rx-final,#dw-rx-print')) {
      control.disabled = !canWritePrescription;
    }
    node('dw-rx-attend').hidden = !canAttend;
    if (!canWritePrescription) {
      status(message, canAttend ? 'Select Attend consultation to write prescriptions.' : 'Read only. Only the attending doctor can write prescriptions for this consultation.');
    } else {
      status(message, latest ? (latest.status === 'DRAFT' ? 'Saved draft loaded.' : 'Saved prescription loaded.') : 'Prescription workspace ready.');
    }
  }
  async function save(mode){if(!context || !context.appointment.canWritePrescription || saving)return;const medications=collect();if(mode==='FINAL' && (!medications.length || medications.some(med=>!med.name))){status(message,'Enter a medicine name for every row before saving.',true);return;}
    if(!form.reportValidity())return;
    saving=true;const controls=[...pageDocument.querySelectorAll('#dw-rx-form input,#dw-rx-form textarea,#dw-rx-form select,#dw-rx-form button,#dw-rx-draft,#dw-rx-final')];
    const body={appointmentId:id,status:mode,medications,...Object.fromEntries(new FormData(form))};controls.forEach(item=>item.disabled=true);
    status(message,mode==='DRAFT'?'Saving draft…':'Saving prescription…');
    try{const result=await api('prescriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});context.prescriptions.unshift(result.prescription);lastSaved=result.prescription;dirty=false;renderSaved();status(message,mode==='DRAFT'?'Draft saved.':'Prescription saved for patient.');}catch(error){status(message,error.message,true);}finally{saving=false;controls.forEach(item=>item.disabled=false);}}
  form.addEventListener('input',()=>{dirty=true;status(message,'Unsaved prescription changes');});form.addEventListener('change',()=>{dirty=true;});form.addEventListener('submit',event=>{event.preventDefault();save('FINAL');});
  rows.addEventListener('click',event=>{const button=event.target.closest('[data-remove-med]');if(button){button.closest('[data-medrow]').remove();renumber();dirty=true;}});
  node('dw-rx-add').onclick=()=>{addRow();dirty=true;};
  node('dw-rx-attend').onclick=async()=>{saving=true;try{await api('appointments/'+id+'/attend',{method:'POST'});await load();status(message,'Attendance recorded. Prescription writing is enabled.');}catch(error){status(message,error.message,true);}finally{saving=false;}};
  node('dw-rx-draft').onclick=()=>save('DRAFT');node('dw-rx-final').onclick=()=>save('FINAL');
  node('dw-rx-print').onclick=()=>{try{if(lastSaved && !dirty)printRx(lastSaved);else printRx({medications:collect(),instructions:Object.fromEntries(new FormData(form))});}catch(error){status(message,error.message,true);}};
  node('dw-rx-saved').onclick=event=>{const print=event.target.closest('[data-print-rx]'),load=event.target.closest('[data-load-rx]');try{if(print)printRx(context.prescriptions.find(item=>item.id===print.dataset.printRx));if(load && (!dirty || confirm('Discard unsaved prescription changes?'))){hydrate(context.prescriptions.find(item=>item.id===load.dataset.loadRx));status(message,'Saved draft loaded.');}}catch(error){status(message,error.message,true);}};
  const upload=node('dw-rx-upload');upload.addEventListener('submit',async event=>{event.preventDefault();if(!context?.appointment.canWritePrescription)return;const file=upload.elements.file.files[0],button=upload.querySelector('button'),feedback=node('dw-rx-upload-status');
    if(!file || file.size>8*1024*1024 || !['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type)){status(feedback,'Choose a JPG, PNG, WebP or PDF no larger than 8 MB.',true);return;}
    button.disabled=true;status(feedback,'Uploading prescription scan…');try{const data=new FormData(upload);data.append('documentDate',W.today());const result=await api('appointments/'+id+'/prescription-photo',{method:'POST',body:data});context.documents.unshift(result.document);renderDocuments();upload.reset();status(feedback,'Prescription scan saved in patient documents.');}catch(error){status(feedback,error.message,true);}finally{button.disabled=false;}});
  node('dw-rx-documents').onclick=async event=>{const button=event.target.closest('[data-delete-rx-document]');if(!button || !confirm('Delete this prescription scan?'))return;button.disabled=true;try{const documentId=button.dataset.deleteRxDocument;await api('documents/'+encodeURIComponent(documentId),{method:'DELETE'});context.documents=context.documents.filter(item=>item.id!==documentId);renderDocuments();status(node('dw-rx-upload-status'),'Prescription scan deleted.');}catch(error){status(node('dw-rx-upload-status'),error.message,true);button.disabled=false;}};
  window.DoctorPage.guard(()=>({dirty,busy:saving}));
  W.picker(node('dw-visit-picker'),id,'/doctor/prescription.html').catch(error=>status(message,error.message,true));
  if(id)load().catch(error=>{node('dw-rx-content').hidden=true;status(message,error.message,true);});
})();
