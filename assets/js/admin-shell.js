(function(){
  const routes={dashboard:['Dashboard Overview','Hospital activity and recent updates.','grid_view'],doctors:['Doctors','Medical team, accounts, and consultation attendance.','stethoscope'],patients:['Patient Records','Hospital patient directory and contact information.','group'],revenue:['Revenue','Consultation payments and transaction history.','payments'],enquiries:['Contact Enquiries','Review and respond to homepage contact enquiries.','mail'],whatsapp:['WhatsApp','Patient communication and integration status.','chat'],settings:['Settings','Hospital profile settings and available record fields.','settings']};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=name=>`<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
  const link=([key,[label,,symbol]])=>`<a class="doctor-sidebar__link" href="/admin/${key}.html">${icon(symbol)}<span>${label}</span></a>`;
  document.getElementById('admin-shell').innerHTML=`<div class="aura-shell"><aside class="aura-sidebar aura-sidebar--doctor" aria-label="Admin navigation"><div class="doctor-sidebar__top"><a class="doctor-sidebar__brand" href="/admin/dashboard.html"><span class="doctor-sidebar__logo material-symbols-outlined" aria-hidden="true">local_hospital</span><span class="doctor-sidebar__brand-copy"><strong>Sumohan Care</strong><small>Shivamogga · Est. 1984</small></span></a><div class="doctor-sidebar__status"><span class="doctor-sidebar__status-dot" aria-hidden="true"></span><span>Admin Workspace</span><span class="doctor-sidebar__status-meta">Hospital</span></div><nav class="aura-nav doctor-sidebar__nav" aria-label="Admin pages">${Object.entries(routes).map(link).join('')}</nav></div><section class="doctor-sidebar__emergency"><div>${icon('call')}<strong>Emergency Direct</strong></div><a href="tel:+918618818012">+91 86188 18012</a><p>Maternity &amp; Surgical Triage Line</p></section></aside><main class="aura-main"><header class="doctor-topbar"><div class="doctor-topbar__page"><strong id="admin-page-title"></strong><span id="admin-page-subtitle"></span></div><div class="doctor-account"><div class="doctor-account__identity"><strong id="admin-user-name">Admin</strong><span>Admin access</span></div><button class="doctor-account__toggle" type="button" aria-label="Open admin account menu" aria-expanded="false" aria-controls="admin-account-menu" id="admin-account-toggle">${icon('account_circle')}</button><div class="doctor-account__dropdown" id="admin-account-menu" hidden><button type="button" id="admin-logout">${icon('logout')}Logout</button></div></div></header><section class="aura-page admin-page" id="admin-outlet" aria-label="Admin page content"></section><footer class="admin-credit">Developed by <a href="https://ekathvainnovations.com/" target="_blank" rel="noopener">Ekathva Innovations</a></footer></main></div><nav class="aura-mobile-nav admin-mobile-nav" aria-label="Admin mobile navigation">${Object.entries(routes).map(link).join('')}</nav>`;
  let controller=new AbortController(),dirty=false,busy=false,currentIndex=Number(history.state?.adminIndex||0),restoringHistory=false;
  history.replaceState({...history.state,adminIndex:currentIndex},'',location.href);
  const outlet=document.getElementById('admin-outlet');
  function canLeave(){if(busy){alert('Please wait for saving to finish.');return false;}return !dirty||confirm('Discard unsaved changes?');}
  function routeKey(url){return new URL(url,location.origin).pathname.match(/^\/admin\/([a-z]+)\.html$/)?.[1];}
  async function navigate(url,push=true){
    const target=new URL(url,location.origin),key=routeKey(target);
    if(target.origin!==location.origin||!routes[key])return false;
    if(push&&target.pathname===location.pathname&&target.search===location.search&&target.hash){
      const section=document.getElementById(target.hash.slice(1));if(section){if(section.tagName==='DETAILS')section.open=true;history.pushState({adminIndex:++currentIndex},'',target.href);section.scrollIntoView({block:'start'});return true;}
    }
    if(!canLeave())return false;
    controller.abort();controller=new AbortController();dirty=false;
    if(push)history.pushState({adminIndex:++currentIndex},'',target.pathname+target.search+target.hash);
    else currentIndex=Number(history.state?.adminIndex||0);
    document.body.dataset.adminPage=key;document.title=routes[key][0]+' | Sumohan Care Admin';
    document.getElementById('admin-page-title').textContent=routes[key][0];document.getElementById('admin-page-subtitle').textContent=routes[key][1];
    document.querySelectorAll('a[href^="/admin/"]').forEach(a=>{if(routeKey(a.href)===key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
    document.getElementById('admin-account-menu').hidden=true;document.getElementById('admin-account-toggle').setAttribute('aria-expanded','false');
    outlet.setAttribute('aria-busy','true');outlet.innerHTML='<p class="admin-loading" role="status">Loading '+esc(routes[key][0].toLowerCase())+'…</p>';
    const signal=controller.signal;window.scrollTo({top:0,behavior:'instant'});
    try{await window.AdminPages.render(key,signal);if(target.hash&&!signal.aborted){const section=document.getElementById(target.hash.slice(1));if(section?.tagName==='DETAILS')section.open=true;section?.scrollIntoView();}}
    catch(error){if(!signal.aborted)outlet.innerHTML=`<section class="admin-card admin-empty"><span class="admin-icon">${icon('cloud_off')}</span><h2>Unable to load this page</h2><p>${esc(error.message)}</p><button class="admin-button" id="admin-retry">Try again</button>${error.status===401?'<a class="admin-button admin-button--light" href="/staff/login.html">Sign in</a>':''}</section>`;document.getElementById('admin-retry')?.addEventListener('click',()=>navigate(location.href,false));}
    finally{if(!signal.aborted)outlet.removeAttribute('aria-busy');}
    return true;
  }
  document.addEventListener('click',event=>{const a=event.target.closest('a[href]');if(!a||a.target||a.hasAttribute('download')||event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;const target=new URL(a.href,location.href);if(target.origin===location.origin&&routes[routeKey(target)]){event.preventDefault();navigate(target.href);}});
  window.addEventListener('popstate',event=>{if(restoringHistory){restoringHistory=false;return;}if(!canLeave()){restoringHistory=true;history.go(currentIndex-Number(event.state?.adminIndex||0));return;}dirty=false;navigate(location.href,false);});
  window.addEventListener('beforeunload',event=>{if(dirty||busy){event.preventDefault();event.returnValue='';}});
  outlet.addEventListener('input',event=>{const form=event.target.closest('[data-admin-dirty]');if(form){form.dataset.changed='true';dirty=true;}});
  const toggle=document.getElementById('admin-account-toggle'),menu=document.getElementById('admin-account-menu');
  toggle.onclick=()=>{menu.hidden=!menu.hidden;toggle.setAttribute('aria-expanded',String(!menu.hidden));};
  document.addEventListener('click',event=>{if(!event.target.closest('.doctor-account')){menu.hidden=true;toggle.setAttribute('aria-expanded','false');}});
  document.getElementById('admin-logout').onclick=async()=>{if(!canLeave())return;try{const response=await fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'ADMIN'})});if(!response.ok)throw Error('Could not log out. Try again.');localStorage.removeItem('auraSessionUser_ADMIN');dirty=false;location.assign('/staff/login.html');}catch(error){alert(error.message);}};
  fetch('/api/auth/me?role=ADMIN').then(r=>r.ok?r.json():null).then(data=>{if(data?.user)document.getElementById('admin-user-name').textContent=data.user.displayName||data.user.display_name||'Admin';}).catch(()=>{});
  window.AdminUI={esc,icon,outlet,navigate,get signal(){return controller.signal;},set busy(value){busy=value;},set dirty(value){dirty=value;}};
})();
