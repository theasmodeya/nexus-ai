// Веб-страница телефона: её отдаёт сервер Nexus на компьютере (главная страница).
// Позже это же API будет использовать нативное приложение (Android/iOS).
export const PHONE_WEB_HTML = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b1020">
<title>Nexus AI — телефон</title>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#0b1020;color:#e8ecf6;display:flex;flex-direction:column}
button{font:inherit;cursor:pointer}
.hidden{display:none!important}
#pair{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100%;padding:32px 20px;text-align:center}
#pair h1{font-size:26px;margin:0 0 8px;background:linear-gradient(110deg,#67e8f9,#a5b4fc 40%,#f0abfc 75%,#fde68a);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
#pair p{color:#9aa3b2;margin:0 0 26px;font-size:15px;line-height:1.5;max-width:340px}
.boxes{display:flex;gap:10px;justify-content:center}
.boxes input{width:54px;height:64px;text-align:center;font-size:28px;font-weight:700;text-transform:uppercase;color:#fff;background:#121829;border:2px solid #26304d;border-radius:14px;outline:none;transition:border-color .2s,box-shadow .2s}
.boxes input:focus{border-color:#818cf8;box-shadow:0 0 0 4px rgba(129,140,248,.25)}
.boxes.ok input{border-color:#3ecf8e!important;box-shadow:0 0 0 4px rgba(62,207,142,.3);color:#7dffc4}
.boxes.err input{border-color:#f06a6a!important}
@keyframes shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-7px)}75%{transform:translateX(7px)}}
.shake{animation:shake .25s ease 2}
#pairMsg{min-height:22px;margin-top:18px;font-size:14px;color:#9aa3b2}
#pairMsg.err{color:#f19696}#pairMsg.ok{color:#5eead4;font-weight:600}
#deviceName{margin-top:14px;width:min(320px,86vw);padding:12px 14px;border-radius:12px;border:1px solid #26304d;background:#121829;color:#e8ecf6;font-size:15px;text-align:center}
#app{flex:1;display:flex;flex-direction:column;min-height:0}
.topbar{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #1c2440;background:#0d1322;position:sticky;top:0;z-index:5}
.topbar .logo{font-weight:800;font-size:16px}
.topbar .sp{flex:1}
.icon-btn{background:#16203a;border:1px solid #26304d;color:#cfd8f2;border-radius:10px;padding:7px 11px;font-size:13px}
#view{flex:1;overflow-y:auto;padding:14px;max-width:760px;width:100%;margin:0 auto}
.session{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;background:#121829;border:1px solid #26304d;border-radius:14px;padding:14px 16px;margin-bottom:10px;color:#e8ecf6}
.session b{font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.session span{color:#8b96b5;font-size:12px}
.msg{max-width:86%;padding:11px 14px;border-radius:16px;margin:0 0 10px;font-size:15px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
.msg.user{background:linear-gradient(130deg,#0891b2,#4f46e5);margin-left:auto;border-bottom-right-radius:5px}
.msg.assistant{background:#16203a;border:1px solid #26304d;border-bottom-left-radius:5px}
.msg .mmeta{display:block;margin-top:6px;font-size:11px;color:#8b96b5}
.composer{border-top:1px solid #1c2440;background:#0d1322;padding:10px 12px calc(10px + env(safe-area-inset-bottom))}
.composer .row{display:flex;gap:8px;max-width:760px;margin:0 auto}
.composer textarea{flex:1;resize:none;background:#121829;border:1px solid #26304d;border-radius:14px;color:#fff;padding:12px;font-size:16px;max-height:120px}
#sendBtn{background:linear-gradient(130deg,#22d3ee,#818cf8,#e879f9);border:none;color:#fff;border-radius:14px;padding:0 18px;font-weight:700}
#sendBtn:disabled{opacity:.5}
.selrow{display:flex;gap:8px;max-width:760px;margin:0 auto 8px}
.selrow select{flex:1;background:#121829;color:#cfd8f2;border:1px solid #26304d;border-radius:10px;padding:8px;font-size:13px;min-width:0}
.tabs{display:flex;gap:8px;padding:10px 14px 0;max-width:760px;width:100%;margin:0 auto}
.tab{flex:1;background:#121829;border:1px solid #26304d;color:#9aa3b2;border-radius:12px;padding:11px;font-weight:600}
.tab.active{background:#1b2748;color:#fff;border-color:#818cf8}
.soon{text-align:center;padding:70px 20px;color:#9aa3b2}
.soon .big{font-size:44px;margin-bottom:10px}
.soon h2{color:#e8ecf6;margin:0 0 8px}
.empty{text-align:center;color:#8b96b5;padding:40px 16px;line-height:1.6}
</style></head>
<body>
<div id="pair">
  <h1>Nexus AI на телефоне</h1>
  <p>Открой Nexus на компьютере, включи плагин «Телефон» и введи код из пяти квадратиков. Код обновляется по расписанию, телефон после подключения остаётся на связи.</p>
  <div class="boxes" id="boxes">
    <input maxlength="1" autocomplete="off" autocapitalize="characters" inputmode="text">
    <input maxlength="1" autocomplete="off" autocapitalize="characters" inputmode="text">
    <input maxlength="1" autocomplete="off" autocapitalize="characters" inputmode="text">
    <input maxlength="1" autocomplete="off" autocapitalize="characters" inputmode="text">
    <input maxlength="1" autocomplete="off" autocapitalize="characters" inputmode="text">
  </div>
  <input id="deviceName" placeholder="Название этого телефона">
  <div id="pairMsg"></div>
</div>

<div id="app" class="hidden">
  <div class="topbar">
    <span class="logo">Nexus AI</span><span class="sp"></span>
    <button class="icon-btn" id="logoutBtn">Отключить телефон</button>
  </div>
  <div class="tabs">
    <button class="tab active" id="tabChats">💬 Чаты</button>
    <button class="tab" id="tabLearn">📚 Обучение</button>
  </div>
  <div id="view"></div>
  <div class="composer hidden" id="composer">
    <div class="selrow">
      <select id="modelSel" title="Модель"></select>
      <select id="effortSel" title="Напряжение нейросети">
        <option value="default">Напряжение: Default</option>
        <option value="minimal">Minimal</option>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
        <option value="xhigh">Xhigh</option>
        <option value="max">Max</option>
      </select>
    </div>
    <div class="row">
      <textarea id="text" rows="1" placeholder="Напиши, что сделать…"></textarea>
      <button id="sendBtn">Отправить</button>
    </div>
  </div>
</div>

<script>
var token = localStorage.getItem('nexus-phone-token') || '';
var deviceId = localStorage.getItem('nexus-phone-device') || '';
var currentChatId = null;
var sending = false;
var pollTimer = null;

function $(id){ return document.getElementById(id); }
function esc(s){ var d=document.createElement('div'); d.textContent=s==null?'':String(s); return d.innerHTML; }
function api(path, opts){
  opts = opts || {}; opts.headers = opts.headers || {};
  if (token) opts.headers['Authorization'] = 'Bearer ' + token;
  if (opts.body && typeof opts.body === 'object'){ opts.headers['Content-Type']='application/json'; opts.body=JSON.stringify(opts.body); }
  return fetch(path, opts);
}
function deviceName(){
  var ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android телефон';
  var p = (navigator.platform || '').trim();
  return p ? ('Телефон (' + p + ')') : 'Телефон';
}
function setPairMsg(text, cls){ var el=$('pairMsg'); el.textContent=text||''; el.className=cls||''; }
function codeValue(){ var v=''; document.querySelectorAll('#boxes input').forEach(function(i){ v+=i.value; }); return v.toUpperCase(); }

async function tryPair(){
  var code = codeValue();
  if (code.length < 5) return;
  setPairMsg('Подключаемся…','');
  var name = $('deviceName').value.trim() || deviceName();
  try {
    var res = await fetch('/api/pair', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({code:code, deviceName:name, platform:deviceName()})});
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok){
      var box=$('boxes'); box.classList.remove('ok'); box.classList.add('err','shake');
      setTimeout(function(){ box.classList.remove('shake'); }, 550);
      setPairMsg(data.errorText || 'Неверный код. Посмотрите новый код на компьютере.', 'err');
      return;
    }
    token = data.token; deviceId = data.deviceId;
    localStorage.setItem('nexus-phone-token', token);
    localStorage.setItem('nexus-phone-device', deviceId);
    var box2=$('boxes'); box2.classList.remove('err'); box2.classList.add('ok');
    setPairMsg('Подключено ✓', 'ok');
    setTimeout(function(){ enterApp(); }, 650);
  } catch(e){
    setPairMsg('Нет связи с компьютером. Телефон и комп в одной сети или Nexus запущен?', 'err');
  }
}

function enterApp(){
  $('pair').classList.add('hidden');
  $('app').classList.remove('hidden');
  showChats();
  loadModels();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(function(){ if (currentChatId) loadChat(currentChatId, true); }, 5000);
}

async function loadModels(){
  try {
    var res = await api('/api/models');
    if (!res.ok) return;
    var data = await res.json();
    var sel = $('modelSel'); sel.innerHTML='';
    (data.providers||[]).forEach(function(p){
      var g=document.createElement('optgroup'); g.label=p.name;
      (p.models||[]).forEach(function(m){
        var o=document.createElement('option'); o.value=p.id+'::'+m; o.textContent=m;
        if (p.id===data.activeProvider && m===data.activeModel) o.selected=true;
        g.appendChild(o);
      });
      sel.appendChild(g);
    });
    if (data.effort) $('effortSel').value = data.effort;
  } catch(e){}
}

function showTabs(which){
  $('tabChats').classList.toggle('active', which==='chats');
  $('tabLearn').classList.toggle('active', which==='learn');
  $('composer').classList.toggle('hidden', which!=='chats' || !currentChatId);
}
function showChats(){
  currentChatId=null; showTabs('chats'); $('composer').classList.add('hidden');
  renderChats();
}
function showLearn(){
  showTabs('learn'); $('composer').classList.add('hidden');
  $('view').innerHTML = '<div class="soon"><div class="big">📚</div><h2>Обучение</h2><p>Скоро…</p><p>Здесь появятся уроки и практика. Пока раздел строится.</p></div>';
}
async function renderChats(){
  var view=$('view');
  try {
    var res = await api('/api/chats');
    if (res.status===401){ logout(true); return; }
    var data = await res.json();
    view.innerHTML='';
    var fresh=document.createElement('button'); fresh.className='session';
    fresh.innerHTML='<b>+ Новый чат</b><span>начни диалог с Nexus на компьютере</span>';
    fresh.onclick=function(){ createChat(); };
    view.appendChild(fresh);
    var chats = data.chats || [];
    if (!chats.length){
      var e=document.createElement('div'); e.className='empty'; e.textContent='Чатов пока нет. Создай первый — или напиши с компьютера, он появится здесь.'; view.appendChild(e);
    }
    chats.forEach(function(c){
      var b=document.createElement('button'); b.className='session';
      var title=document.createElement('b'); title.textContent=c.title||'Новый чат';
      var meta=document.createElement('span'); meta.textContent=(c.messageCount||0)+' сообщений';
      b.appendChild(title); b.appendChild(meta);
      b.onclick=function(){ openChat(c.id); };
      view.appendChild(b);
    });
  } catch(e){
    view.innerHTML='<div class="empty">Нет связи с компьютером.<br>Проверь, что Nexus запущен и плагин «Телефон» включён.</div>';
  }
}
async function createChat(){
  try {
    var res = await api('/api/chats', {method:'POST', body:{}});
    var data = await res.json();
    if (data.id) openChat(data.id);
  } catch(e){}
}
function openChat(id){ currentChatId=id; showTabs('chats'); $('composer').classList.remove('hidden'); loadChat(id,false); }
async function loadChat(id, silent){
  try {
    var res = await api('/api/chats/'+encodeURIComponent(id));
    if (res.status===401){ logout(true); return; }
    if (!res.ok) return;
    var data = await res.json();
    renderMessages(data.messages||[]);
  } catch(e){ if(!silent) $('view').innerHTML='<div class="empty">Нет связи с компьютером.</div>'; }
}
function renderMessages(messages){
  var view=$('view');
  view.innerHTML='';
  if (!messages.length){ view.innerHTML='<div class="empty">Новый чат пуст.<br>Напиши ниже, что сделать.</div>'; return; }
  messages.forEach(function(m){
    var d=document.createElement('div');
    d.className='msg '+(m.role==='user'?'user':'assistant');
    d.textContent=m.content||'';
    var meta=document.createElement('span'); meta.className='mmeta';
    meta.textContent = m.role==='user' ? 'Вы' : (m.model||'Nexus AI');
    d.appendChild(meta);
    view.appendChild(d);
  });
  view.scrollTop = view.scrollHeight;
}
async function sendMessage(){
  if (sending || !currentChatId) return;
  var text = $('text').value.trim();
  if (!text) return;
  sending = true; $('sendBtn').disabled = true;
  $('text').value='';
  var view=$('view');
  var ud=document.createElement('div'); ud.className='msg user'; ud.textContent=text; view.appendChild(ud);
  var ad=document.createElement('div'); ad.className='msg assistant'; ad.textContent=''; view.appendChild(ad);
  view.scrollTop=view.scrollHeight;
  var modelKey = $('modelSel').value || '';
  var parts = modelKey.split('::');
  try {
    var res = await api('/api/chats/'+encodeURIComponent(currentChatId)+'/messages', {method:'POST', body:{content:text, effort:$('effortSel').value, provider:parts[0]||'', model:parts.slice(1).join('::')||''}});
    if (res.status===401){ logout(true); return; }
    if (!res.body){ throw new Error('empty'); }
    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buf=''; var acc='';
    while (true){
      var chunk = await reader.read();
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, {stream:true});
      var lines = buf.split('\\n'); buf = lines.pop();
      for (var i=0;i<lines.length;i++){
        var line=lines[i];
        if (line.indexOf('data: ')!==0) continue;
        try {
          var ev = JSON.parse(line.slice(6));
          if (ev.type==='token'){ acc += ev.delta||''; ad.textContent=acc; view.scrollTop=view.scrollHeight; }
          if (ev.type==='error'){ ad.textContent = acc ? (acc+'\\n\\n⚠ '+ev.message) : ('Ошибка: '+ev.message); }
        } catch(e){}
      }
    }
    loadChat(currentChatId, true);
  } catch(e){
    ad.textContent = 'Нет связи с компьютером во время ответа.';
  } finally {
    sending=false; $('sendBtn').disabled=false;
    renderChatsSilent();
  }
}
function renderChatsSilent(){ /* список обновится при следующем показе чатов */ }
function logout(expired){
  token=''; deviceId='';
  localStorage.removeItem('nexus-phone-token');
  localStorage.removeItem('nexus-phone-device');
  if (pollTimer) clearInterval(pollTimer);
  $('app').classList.add('hidden');
  $('pair').classList.remove('hidden');
  document.querySelectorAll('#boxes input').forEach(function(i){ i.value=''; });
  $('boxes').classList.remove('ok','err');
  setPairMsg(expired ? 'Компьютер отключил этот телефон. Введите новый код с экрана компьютера.' : '', expired?'err':'');
  var first=document.querySelector('#boxes input'); if(first) first.focus();
}

document.querySelectorAll('#boxes input').forEach(function(input, idx, all){
  input.addEventListener('input', function(){
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(-1);
    if (input.value && idx < all.length-1) all[idx+1].focus();
    if (codeValue().length===5) tryPair();
  });
  input.addEventListener('keydown', function(e){
    if (e.key==='Backspace' && !input.value && idx>0) all[idx-1].focus();
    if (e.key==='ArrowLeft' && idx>0) all[idx-1].focus();
    if (e.key==='ArrowRight' && idx<all.length-1) all[idx+1].focus();
  });
  input.addEventListener('paste', function(e){
    var text = ((e.clipboardData||{}).getData('text')||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
    if (text.length>=5){
      e.preventDefault();
      all.forEach(function(inp,i){ inp.value = text[i] || ''; });
      tryPair();
    }
  });
});
$('deviceName').value = deviceName();
$('sendBtn').onclick = sendMessage;
$('text').addEventListener('keydown', function(e){ if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); sendMessage(); } });
$('tabChats').onclick = showChats;
$('tabLearn').onclick = showLearn;
$('logoutBtn').onclick = function(){ logout(false); };

(async function init(){
  var params = new URLSearchParams(location.search);
  var codeParam = (params.get('code')||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  if (codeParam.length===5){
    var inputs=document.querySelectorAll('#boxes input');
    inputs.forEach(function(inp,i){ inp.value=codeParam[i]||''; });
    history.replaceState({},'',location.pathname);
    setTimeout(tryPair, 350);
    return;
  }
  if (token){
    try {
      var res = await api('/api/me');
      if (res.ok){ enterApp(); return; }
      logout(false);
    } catch(e){ logout(false); }
  }
  var first=document.querySelector('#boxes input'); if(first) first.focus();
})();
</script>
</body></html>`;
