(async function(){
  const list=document.getElementById('commercials-list'),status=document.getElementById('commercials-status');
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  try{
    const response=await fetch('/api/doctor/commercials',{cache:'no-store'});
    const data=await response.json();if(!response.ok)throw Error(data.message || 'Unable to load payments.');
    const money=value=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(value||0));
    list.innerHTML=data.payments.length?`<div class="overflow-x-auto"><table class="w-full"><thead><tr><th>Patient</th><th>Consultation</th><th>Amount</th><th>Status</th></tr></thead><tbody>${data.payments.map(p=>`<tr><td>${esc(p.patient_name)}</td><td>${esc(new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(p.appointment_at)))}</td><td>${money(p.amount)}</td><td>${esc(p.status)}</td></tr>`).join('')}</tbody></table></div>`:'<p>No payment records for your consultations yet.</p>';
    status.textContent='';
  }catch(error){status.textContent=error.message;}
})();
