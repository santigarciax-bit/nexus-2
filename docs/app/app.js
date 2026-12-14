const KEY_NAME="nexus-pocket-openrouter-key",MODEL_NAME="nexus-pocket-model",THREADS_NAME="nexus-pocket-threads";
const $=s=>document.querySelector(s),list=$("#thread-list"),messages=$("#messages"),prompt=$("#prompt"),notice=$("#notice");
let threads=readThreads(),activeId=threads[0]?.id||null,currentView="home",sending=false;
function readThreads(){try{const v=JSON.parse(localStorage.getItem(THREADS_NAME)||"[]");return Array.isArray(v)?v:[]}catch{return[]}}
function persist(){threads=threads.slice(0,50);localStorage.setItem(THREADS_NAME,JSON.stringify(threads))}
function current(){return threads.find(t=>t.id===activeId)}
function newThread(){const t={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),title:"New conversation",messages:[],updated:Date.now()};threads.unshift(t);activeId=t.id;persist();return t}
function model(){return localStorage.getItem(MODEL_NAME)||"openrouter/free"}
function setNav(view){document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("selected",b.dataset.view===view));$("#crumb-title").textContent=view==="home"?"Command center":view==="chat"?"Conversations":"Settings"}
function showView(view){if(!["home","chat","settings"].includes(view))return;currentView=view;document.querySelectorAll(".view").forEach(v=>v.hidden=true);$("#"+view+"-view").hidden=false;setNav(view);$("#app-shell").classList.remove("menu-open");if(view==="home")renderHome();if(view==="chat")renderChat();if(view==="settings")loadSettings();if(view==="chat")setTimeout(()=>prompt.focus({preventScroll:true}),50)}
function renderHome(){
 const key=!!localStorage.getItem(KEY_NAME),total=threads.reduce((n,t)=>n+(t.messages?.length||0),0);
 $("#today").textContent=new Intl.DateTimeFormat("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"}).format(new Date()).toUpperCase();
 $("#system-status").textContent=key?"OpenRouter ready":"Set up model";$("#system-pill").classList.toggle("off",!key);$("#core-state").textContent=key?"READY":"SETUP";
 $("#hero-model").textContent=model();$("#hero-key-state").textContent=key?"Connected":"Not connected";$("#hero-key-state").className=key?"configured":"offline";
 $("#stat-conversations").textContent=threads.length;$("#stat-messages").textContent=total;$("#stat-status").textContent=key?"Ready":"Offline";$("#stat-status").classList.toggle("health",key);$("#stat-model").textContent=key?model():"Add an OpenRouter key to start";
 const recent=$("#recent-list");recent.replaceChildren();
 if(!threads.length){const p=document.createElement("p");p.className="muted";p.textContent="Nothing here yet — start a conversation.";recent.append(p)}
 threads.slice(0,4).forEach(t=>{const row=document.createElement("button");row.className="feed-event recent-button";row.type="button";const ico=document.createElement("span");ico.className="event-icon";ico.textContent="✦";const info=document.createElement("span");info.className="event-info";const title=document.createElement("b");title.textContent=t.title||"New conversation";const date=document.createElement("span");date.textContent=t.updated?new Date(t.updated).toLocaleDateString():"";info.append(title,date);row.append(ico,info);row.addEventListener("click",()=>{activeId=t.id;showView("chat")});recent.append(row)});
}
function renderThreads(){
 list.replaceChildren();const button=document.createElement("button");button.className="button-secondary";button.id="new-chat";button.innerHTML="<span>＋</span> New chat";button.addEventListener("click",()=>{activeId=null;notice.textContent="";renderChat()});list.append(button);
 const label=document.createElement("div");label.className="chat-list-label";label.textContent="RECENT";list.append(label);
 threads.forEach(t=>{const row=document.createElement("div");row.className="thread-button"+(t.id===activeId?" selected":"");const title=document.createElement("span");title.textContent=t.title||"New conversation";const del=document.createElement("button");del.className="thread-delete";del.type="button";del.textContent="×";del.setAttribute("aria-label","Delete conversation");del.addEventListener("click",e=>{e.stopPropagation();threads=threads.filter(x=>x.id!==t.id);if(activeId===t.id)activeId=threads[0]?.id||null;persist();renderChat()});row.addEventListener("click",()=>{activeId=t.id;notice.textContent="";renderChat()});row.append(title,del);list.append(row)});
}
function renderChat(){
 renderThreads();messages.replaceChildren();const t=current();
 if(!t||!t.messages.length){const empty=document.createElement("div");empty.className="chat-empty";const h=document.createElement("h2");h.textContent="What are we working on?";const p=document.createElement("p");p.textContent="Messages go to your selected OpenRouter model. Conversations are saved in this browser on this device.";empty.append(h,p);messages.append(empty)}
 else t.messages.forEach(m=>{const bubble=document.createElement("div");bubble.className="bubble "+m.role+(m.error?" error":"");const meta=document.createElement("div");meta.className="bubble-meta";meta.textContent=m.role==="user"?"You":"N.E.X.U.S.";const body=document.createElement("div");body.className="bubble-body";body.textContent=m.content;bubble.append(meta,body);messages.append(bubble)});
 $("#chat-model-label").textContent="· "+model();messages.scrollTop=messages.scrollHeight;
}
function loadSettings(){const key=!!localStorage.getItem(KEY_NAME);$("#api-key").value="";$("#model").value=model();$("#settings-status").textContent="";$("#system-status").textContent=key?"OpenRouter ready":"Set up model";$("#system-pill").classList.toggle("off",!key)}
async function sendMessage(text){
 if(!localStorage.getItem(KEY_NAME)){notice.textContent="Add your OpenRouter API key in Settings first.";showView("settings");return}
 let t=current();if(!t)t=newThread();t.messages.push({role:"user",content:text});if(t.messages.length===1)t.title=text.replace(/\s+/g," ").slice(0,42);t.updated=Date.now();persist();notice.textContent="";renderChat();setBusy(true);
 try{
  const response=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+localStorage.getItem(KEY_NAME),"Content-Type":"application/json","X-Title":"N.E.X.U.S. Pocket"},body:JSON.stringify({model:model(),messages:t.messages.filter(m=>!m.error).slice(-24).map(m=>({role:m.role,content:m.content}))})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data?.error?.message||"Model service error ("+response.status+").");
  const answer=data?.choices?.[0]?.message?.content;if(typeof answer!=="string"||!answer.trim())throw new Error("The model returned an empty answer. Try again.");
  t.messages.push({role:"assistant",content:answer.trim()});
 }catch(e){t.messages.push({role:"assistant",content:e instanceof Error?e.message:"Something went wrong.",error:true})}
 finally{t.updated=Date.now();persist();setBusy(false);renderChat();renderHome()}
}
function setBusy(value){sending=value;$("#send").disabled=value;$("#send").textContent=value?"…":"↑";prompt.disabled=value}
$("#menu-btn").addEventListener("click",()=>$("#app-shell").classList.toggle("menu-open"));$("#menu-shade").addEventListener("click",()=>$("#app-shell").classList.remove("menu-open"));
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>{const view=b.dataset.view;if(b.dataset.soon){$("#app-shell").classList.remove("menu-open");return}showView(view)}));
document.querySelectorAll("[data-open-settings],#top-settings").forEach(b=>b.addEventListener("click",()=>showView("settings")));
document.querySelectorAll("[data-goto-chat]").forEach(b=>b.addEventListener("click",()=>showView("chat")));
document.querySelectorAll("[data-prompt]").forEach(b=>b.addEventListener("click",()=>{const text=b.dataset.prompt;showView("chat");prompt.value=text;prompt.focus()}));
$("#quick-form").addEventListener("submit",e=>{e.preventDefault();const value=$("#quick-prompt").value.trim();if(!value)return;$("#quick-prompt").value="";showView("chat");sendMessage(value)});
$("#composer").addEventListener("submit",e=>{e.preventDefault();const value=prompt.value.trim();if(!value||sending)return;prompt.value="";prompt.style.height="auto";sendMessage(value)});
prompt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("#composer").requestSubmit()}});
prompt.addEventListener("input",()=>{prompt.style.height="auto";prompt.style.height=Math.min(prompt.scrollHeight,160)+"px"});
$("#settings-form").addEventListener("submit",e=>{e.preventDefault();const value=$("#api-key").value.trim();if(value)localStorage.setItem(KEY_NAME,value);const m=$("#model").value.trim();localStorage.setItem(MODEL_NAME,m||"openrouter/free");$("#api-key").value="";$("#settings-status").textContent="Settings saved on this device.";renderHome()});
$("#forget-key").addEventListener("click",()=>{localStorage.removeItem(KEY_NAME);$("#api-key").value="";$("#settings-status").textContent="Saved key removed.";renderHome()});
if("serviceWorker"in navigator&&location.protocol==="https:")navigator.serviceWorker.register("./sw.js").catch(()=>{});
renderHome();renderChat();showView("home");