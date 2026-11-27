const $=s=>document.querySelector(s),KES=n=>"KES "+Math.round(n).toLocaleString(),COMM=150;
const WELCOME_CHAT=[{b:1,t:"Hello! I’m your meal advisor. Tell me what you like and your budget, or ask about a dish’s preparation time. I can note allergy information in this browser profile, but the chef must confirm ingredients and cross-contact."}];
const S={role:"customer",tab:"menu",cart:[],kitchenClosed:false,nid:1001,
phone:"0712 345 678",loc:"",
menu:[
{id:1,n:"Grilled tilapia & ugali",t:"wait",p:1200,tags:"protein,fish,low-fat",ok:1,range:"35–45 min"},
{id:2,n:"Chicken pilau",t:"wait",p:950,tags:"rice,spiced,energy",ok:1,range:"30–40 min"},
{id:3,n:"Vegetable stir-fry bowl",t:"wait",p:800,tags:"vegetarian,fibre,light",ok:1,range:"25–35 min"},
{id:4,n:"Beef stew & chapati",t:"wait",p:1100,tags:"iron,protein,hearty",ok:1,range:"40–50 min"},
{id:5,n:"Samosa box (6)",t:"ready",p:600,tags:"snack,quick",ok:1,range:"10 min"},
{id:6,n:"Fresh passion juice",t:"ready",p:300,tags:"drink,vitamin c,light",ok:1,range:"10 min"},
{id:7,n:"Fruit platter",t:"ready",p:550,tags:"fruit,fibre,vitamin,light",ok:1,range:"10 min"},
{id:8,n:"Kenyan tea flask",t:"ready",p:250,tags:"drink,warm",ok:1,range:"10 min"}],
orders:[],ledger:[],queries:[],alerts:[],
riders:[{id:"R1",n:"Brian Otieno",ph:"0701 111 222",on:0,done:0},{id:"R2",n:"Faith Achieng",ph:"0702 333 444",on:0,done:0}],
users:[{n:"Chef Juma",role:"Chef",username:"chef",password:"chef123",perm:{menu:1,orders:1,cancel:1,ledger:0,users:0}},{n:"Mary (Accounts)",role:"Accountant",username:"accounts",password:"accounts123",perm:{menu:0,orders:0,cancel:0,ledger:1,users:0}},{n:"Gate Officer",role:"Gate",username:"gate",password:"gate123",perm:{menu:0,orders:1,cancel:0,ledger:0,users:0}},{n:"Brian Otieno",role:"Rider",username:"rider",password:"rider123",perm:{menu:0,orders:0,cancel:0,ledger:0,users:0}},{n:"Barizi Admin",role:"Admin",username:"admin",password:"admin123",perm:{menu:1,orders:1,cancel:1,ledger:1,users:1}}],
chat:WELCOME_CHAT.slice(),
offers:["Sunset Buffet Night, Friday 7pm. Order 3+ wait-up dishes, get a free juice.","Pool-side Live Band, Saturday 4pm.","Weekday lunch offer: Samosa box + juice for KES 750."],
services:["Rooms & suites","Conference hall","Spa & massage","Weddings & events","Boat rides"]};
const PAGE=document.body.dataset.page||"customer";
const PAGE_TABS={customer:"menu",chef:"orders",gate:"gate",rider:"rider",accountant:"ledger",admin:"over"};
const ROLE_NAMES={customer:"Customer",chef:"Chef / Kitchen",gate:"Gate",rider:"Rider",accountant:"Accountant",admin:"Admin"};
const OFFER_VISUALS=[
{title:"Sunset Buffet Night",image:"barizi%20pics/event-sunset-buffet.jpg",alt:"Sunset over a beachfront buffet setting"},
{title:"Poolside View",image:"barizi%20pics/event-poolside-view.jpg",alt:"Resort pool beneath a clear blue sky"},
{title:"Samosa & Juice",image:"barizi%20pics/offer-samosa-juice.jpg",alt:"Fresh samosas ready to enjoy"}
];
const SERVICE_VISUALS=[
{image:"barizi%20pics/service-rooms-suites.jpg",alt:"Comfortable resort guest room"},
{image:"barizi%20pics/service-conference-hall.jpg",alt:"Bright conference room set up for a meeting"},
{image:"barizi%20pics/service-spa-massage.jpg",alt:"Relaxing spa massage treatment"},
{image:"barizi%20pics/service-weddings-events.jpg",alt:"Elegant outdoor wedding venue"},
{image:"barizi%20pics/service-boat-rides.jpg",alt:"Guests enjoying a boat ride"}
];
let requestedLedgerDay="";
function roleKey(role){return Object.keys(ROLE_NAMES).find(k=>ROLE_NAMES[k].toLowerCase()==String(role).toLowerCase()||k==String(role).toLowerCase())||""}
function sessionUser(){try{const u=JSON.parse(sessionStorage.getItem("barizi-session")||"null");return u&&u.role==PAGE?u:null}catch(error){console.error("Could not read sign-in session.",error);return null}}
function loadState(){
try{const saved=localStorage.getItem("barizi-system-state");if(saved)Object.assign(S,JSON.parse(saved))}
catch(error){console.error("Could not load shared Barizi data.",error);toast("Saved system data could not be loaded.")}
S.customerCarts=S.customerCarts||{};S.customerProfiles=S.customerProfiles||{};S.customerChats=S.customerChats||{};
S.customerAdvisor=S.customerAdvisor||{};
const refreshWelcome=chat=>{if(Array.isArray(chat)&&chat[0]&&chat[0].b&&/recommend the safest dishes/.test(chat[0].t))chat[0]=WELCOME_CHAT[0]};
refreshWelcome(S.chat);Object.keys(S.customerChats).forEach(id=>refreshWelcome(S.customerChats[id]));
const defaults=[["Chef Juma","Chef","chef","chef123"],["Mary (Accounts)","Accountant","accounts","accounts123"],["Gate Officer","Gate","gate","gate123"],["Brian Otieno","Rider","rider","rider123"],["Barizi Admin","Admin","admin","admin123"]];
defaults.forEach(([n,role,username,password])=>{let u=S.users.find(x=>x.username==username||x.n==n);if(!u){u={n,role,perm:{menu:0,orders:0,cancel:0,ledger:0,users:0}};S.users.push(u)}u.username=u.username||username;u.password=u.password||password});
S.ledger.forEach(l=>{if(!l.timestamp){const o=S.orders.find(x=>x.id==l.order);l.timestamp=o&&o.createdAt?new Date(o.createdAt).toISOString():"";l.day=o&&o.createdAt?localDay(o.createdAt):"unknown";l.customer=l.customer||o&&o.customerName||"Legacy record";l.phone=l.phone||o&&o.phone||"";l.items=l.items||o&&o.items.map(x=>x.n).join(", ")||""}});
S.role=PAGE;S.tab=PAGE_TABS[PAGE]||"menu"}
function saveState(){
try{const u=sessionUser();if(u&&u.role=="customer"){S.customerCarts[u.username]=S.cart;S.customerProfiles[u.username]={phone:S.phone,loc:S.loc};S.customerChats[u.username]=S.chat;S.customerAdvisor[u.username]=S.advisorProfile||{allergies:[],diet:"none",conditions:[],likes:[],dislikes:[],medications:[],budget:null,history:[],feedback:{}}}localStorage.setItem("barizi-system-state",JSON.stringify(S))}
catch(error){console.error("Could not save shared Barizi data.",error);toast("Could not save shared data. Enable browser storage to share updates between pages.")}
}
loadState();
const P=s=>Math.round(s);
function localDay(value){const d=new Date(value),pad=n=>String(n).padStart(2,"0");return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())}
function esc(value){return String(value==null?"":value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toast(m){const d=document.createElement("div");d.textContent=m;$("#toast").append(d);setTimeout(()=>d.remove(),4200)}
function sms(o,m){toast("📱 SMS to "+o.phone+": "+m)}
function nav(user){const n=$("#roles");n.innerHTML=user?`<span>Signed in as ${esc(user.name)} · ${esc(ROLE_NAMES[PAGE])}</span><button data-a="logout">Sign out</button>`:"";n.onclick=e=>{if(e.target.closest('[data-a="logout"]'))act("logout")}}
const tabs=(l)=>`<div class="tabs">${l.map(x=>`<button class="${S.tab==x[0]?"on":""}" data-t="${x[0]}">${x[1]}</button>`).join("")}</div>`;
const O=id=>S.orders.find(o=>o.id==id),st={placed:"Sent to kitchen",preparing:"Being prepared",packed:"Packed & scanned, waiting at gate",enroute:"On the way",delivered:"Delivered, please confirm",done:"Completed",cancelled:"Cancelled by chef"};
function addLedgerEntry(type,o,amt,status,relatedEntry){const now=Date.now(),entry={id:"LE"+now+"-"+S.ledger.length,order:o.id,type,amt:P(amt),status,timestamp:new Date(now).toISOString(),day:localDay(now),customerUsername:o.customerUsername||"",customer:o.customerName||"Customer",phone:o.phone||"",items:o.items.map(i=>i.n).join(", "),orderTotal:o.total};if(relatedEntry)entry.relatedEntry=relatedEntry;S.ledger.push(entry);return entry}
function reversalStatus(entry){const decisions=S.ledger.filter(l=>l.relatedEntry==entry.id).sort((a,b)=>String(a.timestamp).localeCompare(String(b.timestamp)));return decisions.length?decisions[decisions.length-1].status:entry.status}
function renderLogin(message){const role=ROLE_NAMES[PAGE]||"User",accessNote=PAGE=="customer"?"":"Staff accounts are created by the admin. Ask the admin for your sign-in details.";$("#roles").innerHTML="";$("#app").innerHTML=`<div class="card auth-card"><h2>${role} sign in</h2><p class="mut">Sign in to open only your ${role.toLowerCase()} page. Accounts and data are stored in this browser and are not secure for real customer or payment information.</p>${message?`<p class="alert" role="alert">${esc(message)}</p>`:""}<form id="loginForm"><label>Username<br><input name="username" autocomplete="username" required></label><p><label>Password<br><input name="password" type="password" autocomplete="current-password" required></label></p><button class="p" type="submit">Sign in</button></form>${PAGE=="customer"?`<hr><h3>New customer?</h3><form id="registerForm"><label>Your name<br><input name="name" autocomplete="name" required></label><p><label>Choose a username<br><input name="username" autocomplete="username" required></label></p><p><label>Create a password (6+ characters)<br><input name="password" type="password" autocomplete="new-password" minlength="6" required></label></p><button type="submit">Create customer account</button></form>`:""}${accessNote?`<p class="mut">${accessNote}</p>`:""}</div>`;$("#loginForm").onsubmit=e=>{e.preventDefault();signIn(e.currentTarget)};const form=$("#registerForm");if(form)form.onsubmit=e=>{e.preventDefault();registerCustomer(e.currentTarget)}}
function signIn(form){const username=form.elements.username.value.trim().toLowerCase(),password=form.elements.password.value,u=S.users.find(x=>String(x.username||"").toLowerCase()==username&&x.password==password&&roleKey(x.role)==PAGE);if(!u){renderLogin("Username or password is not valid for this page.");return}try{sessionStorage.setItem("barizi-session",JSON.stringify({username:u.username,role:PAGE,name:u.n}))}catch(error){console.error("Could not save sign-in session.",error);renderLogin("Browser session storage is unavailable; sign-in cannot continue.");return}if(PAGE=="customer"){S.cart=(S.customerCarts[u.username]||[]).slice();const p=S.customerProfiles[u.username]||{};S.phone=p.phone||"0712 345 678";S.loc=p.loc||"";S.chat=S.customerChats[u.username]||WELCOME_CHAT.slice();S.advisorProfile=S.customerAdvisor[u.username]||{allergies:[],diet:"none",conditions:[],likes:[],dislikes:[],medications:[],budget:null,history:[],feedback:{}}}saveState();render()}
function registerCustomer(form){const name=form.elements.name.value.trim(),username=form.elements.username.value.trim().toLowerCase(),password=form.elements.password.value;if(!name||!username||password.length<6){renderLogin("Enter your name, username, and a password of at least 6 characters.");return}if(S.users.some(u=>String(u.username||"").toLowerCase()==username)){renderLogin("That username is already in use.");return}const u={n:name,role:"Customer",username,password,perm:{menu:0,orders:0,cancel:0,ledger:0,users:0}};S.users.push(u);try{sessionStorage.setItem("barizi-session",JSON.stringify({username,role:PAGE,name}))}catch(error){console.error("Could not save sign-in session.",error);renderLogin("Browser session storage is unavailable; account creation cannot continue.");return}S.cart=(S.customerCarts[username]||[]).slice();S.chat=S.customerChats[username]||WELCOME_CHAT.slice();S.advisorProfile=S.customerAdvisor[username]||{allergies:[],diet:"none",conditions:[],likes:[],dislikes:[],medications:[],budget:null,history:[],feedback:{}};saveState();render()}
function checkFraud(){const f=[];const by={};
S.orders.forEach(o=>{by[o.phone]=(by[o.phone]||0)+1;if(o.total>15000)f.push(["High","Large order "+o.id+" ("+KES(o.total)+") needs verification"])});
Object.entries(by).forEach(([p,c])=>{if(c>=4)f.push(["Medium","Phone "+p+" placed "+c+" orders, possible card testing / abuse"])});
const rv=S.ledger.filter(l=>l.type=="reversal");if(rv.length>=3)f.push(["High","Repeated reversals ("+rv.length+"), review chef cancellation pattern"]);
rv.forEach(l=>{const o=O(l.order);if(o&&Date.now()-o.paidAt>864e5)f.push(["High","Reversal on "+l.order+" is past the 24h window"]);if(l.amt!=P(o.paid*.8))f.push(["High","Reversal amount on "+l.order+" is not 80% of the amount received"])});
S.ledger.filter(l=>l.type=="payment"&&l.amt<=0).forEach(l=>f.push(["High","Zero/negative payment on "+l.order]));
if(f.length)S.alerts=f;return S.alerts}
function render(){const user=sessionUser(),a=$("#app");if(!user){renderLogin();return}nav(user);a.innerHTML=({customer:vCust,chef:vChef,gate:vGate,rider:vRider,accountant:vAcc,admin:vAdmin})[PAGE]();
a.onclick=ev=>{const t=ev.target.closest("button");if(!t)return;if(t.dataset.t){S.tab=t.dataset.t;render()}else if(t.dataset.a){act(t.dataset.a,t.dataset.i,t)}};
const c=$("#cin");if(c)c.onkeydown=e=>{if(e.key=="Enter")act("chat")};const l=$(".chat");if(l)l.scrollTop=1e5}
/* CUSTOMER */
function vCust(){const T=tabs([["menu","Menu"],["cart","My order ("+S.cart.length+")"],["track","Orders & tracking"],["chat","Ask the diet assistant"],["offers","Events & offers"],["more","Other services"]]);
if(S.tab=="menu")return T+`<section class="customer-menu-background">`+(S.kitchenClosed?`<p class="alert">Kitchen is on partial closure. Wait-up dishes may be limited.</p>`:"")+`<h2>Ready now · 10-minute delivery</h2><div class="grid">${S.menu.filter(m=>m.t=="ready").map(card).join("")}</div><h2>Wait-up menu · cooked for you</h2><p class="mut">Pay 80% online now. Pay the remaining 20% when the food arrives. Once placed, only the chef can cancel.</p><div class="grid">${S.menu.filter(m=>m.t=="wait").map(card).join("")}</div></section>`;
if(S.tab=="cart"){const tot=S.cart.reduce((s,c)=>s+c.p,0),w=S.cart.some(c=>c.t=="wait"),wt=S.cart.filter(c=>c.t=="wait").reduce((s,c)=>s+c.p,0),pay=P(S.cart.reduce((s,c)=>s+(c.t=="wait"?c.p*.8:c.p),0));
return T+`<section class="customer-order-background">`+(S.cart.length?`<div class="card">${S.cart.map((c,i)=>`<div class="row sp"><span>${c.n} <span class="tag ${c.t=="ready"?"fast":""}">${c.t=="ready"?"10 min":c.range}</span></span><span>${KES(c.p)} <button data-a="rm" data-i="${i}">Remove</button></span></div>`).join("")}<hr><p>Total <b>${KES(tot)}</b><br>Pay now online <b>${KES(pay)}</b>${w?`<br>Pay on arrival (20% of wait-up items) <b>${KES(wt*.2)}</b>`:""}</p>
<label>Phone for notifications<br><input id="ph" value="${esc(S.phone)}"></label>
<p><label>Delivery location<br><input id="loc" value="${esc(S.loc)}" placeholder="Type your location or use GPS" size="30"></label> <button data-a="gps">Use my GPS</button></p>
<label>Special request (custom meal goes to chef)<br><input id="cus" size="36" placeholder="e.g. no pepper, less salt"></label>
<p class="mut">Payment goes only to the company's designated account. Card/M-Pesa details are handled by the payment provider, never stored here.</p>
<button class="p" data-a="pay">Pay ${KES(pay)} &amp; place order</button></div>`:`<p>Your order is empty. Pick something from the menu.</p>`)+"</section>"}
if(S.tab=="track"){const own=S.orders.filter(o=>o.customerUsername==sessionUser().username);return T+`<section class="customer-tracking-background">`+(own.length?own.map(o=>`<div class="card" style="margin-bottom:10px"><div class="row sp"><b>Order ${esc(o.id)}</b><span class="tag ${o.status=="cancelled"?"bad":"ok"}">${st[o.status]}</span></div><div class="mut">${o.items.map(i=>esc(i.n)).join(", ")} · Paid ${KES(o.paid)}${o.due?" · Due on arrival "+KES(o.due):""}</div><div class="mut">Delivering to: ${esc(o.loc||"not set")}</div>
${o.status=="cancelled"?`<p>The chef cancelled this order. Your refund of ${KES(o.paid*.8)} (80% of amount paid) is awaiting accounts approval within 24 hours.</p>`:""}
${["enroute","delivered"].includes(o.status)?`<div class="route"><i></i><b style="left:4%">🏨</b><b style="left:96%">📍</b><b style="left:${4+o.prog*.92}%">🏍️</b></div><div class="mut">Rider: ${esc(o.rider)} · ${P((100-o.prog)/10)} min away</div>`:o.status=="packed"?`<p class="mut">Tracking starts once the gate officer clears your rider.</p>`:""}
${o.status=="delivered"?`<button class="p" data-a="confirm" data-i="${o.id}">I received my order${o.due?" &amp; paid the balance":""}</button>`:""}</div>`).join(""):`<p>No orders yet.</p>`)+`</section>`}
if(S.tab=="chat")return T+`<section class="customer-advisor-background"><div class="chat">${S.chat.map(m=>`<div class="m ${m.b?"b":"u"}">${m.b?m.t:esc(m.t)}</div>`).join("")}</div><div class="row" style="margin-top:8px"><input id="cin" placeholder="e.g. I am vegetarian and want a light meal" style="flex:1"><button class="p" data-a="chat">Send</button></div><p class="mut">I can use the current menu, prices, availability and preparation times. Allergy ingredients and cross-contact are not verified here; please check with the chef. I don’t provide medical advice. This page can’t access Chrome searches or Chrome AI Mode.</p></section>`;
if(S.tab=="offers")return T+`<h2>Events &amp; offers</h2><div class="grid">${S.offers.map((offer,i)=>{const visual=OFFER_VISUALS[i];if(!visual)return `<div class="card">${esc(offer)}</div>`;const details=String(offer).replace(/^[^,:]+[:,]\s*/,"");return `<article class="card offer-card"><h3>${visual.title}</h3><img src="${visual.image}" alt="${visual.alt}"><p>${esc(details)}</p></article>`}).join("")}</div>`;
return T+`<h2>More from Barizi Bristo</h2><div class="grid">${S.services.map((service,i)=>{const visual=SERVICE_VISUALS[i];if(!visual)return `<div class="card"><b>${esc(service)}</b><p class="mut">Call reception to enquire or book.</p><button data-a="rec" data-i="${esc(service)}">Request a call from reception</button></div>`;return `<article class="card offer-card service-card"><h3>${esc(service)}</h3><img src="${visual.image}" alt="${visual.alt}"><div class="service-card-details"><p class="mut">Call reception to enquire or book.</p><button data-a="rec" data-i="${esc(service)}">Request a call from reception</button></div></article>`}).join("")}</div>`}
function card(m){const off=!m.ok||(S.kitchenClosed&&m.t=="wait");return `<div class="card"><div class="row sp"><b>${m.n}</b><span class="price">${KES(m.p)}</span></div><div>${m.tags.split(",").map(t=>`<span class="tag">${t}</span>`).join("")}</div><div class="row sp" style="margin-top:6px"><span class="tag ${m.t=="ready"?"fast":""}">${m.t=="ready"?"Ready · 10 min":"Cooked in "+m.range}</span>${off?`<span class="tag bad">Unavailable</span>`:`<button data-a="add" data-i="${m.id}">Add</button>`}</div></div>`}
/* CHAT BOT: rule-based, food and diet only */
const REF="I can only help with Barizi menu choices, dietary preferences and preparation times. That’s outside my role, but the chef can help you choose a good meal. 😊";
function advisorProfile(){S.advisorProfile=Object.assign({allergies:[],diet:"none",likes:[],dislikes:[],budget:null,history:[],feedback:{}},S.advisorProfile||{});["allergies","likes","dislikes","history"].forEach(k=>{if(!Array.isArray(S.advisorProfile[k]))S.advisorProfile[k]=[]});if(!S.advisorProfile.feedback||typeof S.advisorProfile.feedback!="object")S.advisorProfile.feedback={};return S.advisorProfile}
function remember(set,value){if(!set.includes(value))set.push(value)}
function legacyBot(q){
q=q.toLowerCase().trim();
const p=advisorProfile();
const greet=/^(hi|hello|hey|good (morning|afternoon|evening)|jambo|mambo)/.test(q);
if(greet)return "Hello! Tell me your preference and, if relevant, any allergies, diet, health condition, medication, or price limit.";

const time=S.menu.find(m=>q.includes(m.n.toLowerCase())||(m.n.toLowerCase().split(/\s+/).some(w=>w.length>3&&q.includes(w)))&&/long|time|minute|when|wait/.test(q));
if(time)return `${time.n} takes about ${time.range}. ${time.t=="ready"?"It is ready now.":"It is cooked fresh for you."}`;
if(/recipe|how (do|to) (i )?(cook|make|prepare)|ingredients/.test(q))return REF;

if(/allerg|intoleran/.test(q)){
["peanut","milk","gluten","egg","fish","soy"].forEach(a=>{if(q.includes(a)||q.includes(a+"s"))remember(p.allergies,a)});
return p.allergies.length?`I’ve remembered these allergies: ${p.allergies.join(", ")}. I will exclude matching dishes and alert the chef before customisation.`:"Please name the allergen, for example “peanut”, “milk”, “gluten”, “egg”, “fish”, or “soy”.";
}
if(/vegetarian/.test(q)||/plant based/.test(q)){p.diet="vegetarian";return "I’ve set your preference to vegetarian. I’ll recommend meat-free dishes."}
if(/vegan/.test(q)){p.diet="vegan";return "I’ve set your preference to vegan. I’ll avoid meat, fish, dairy, eggs, and honey."}
if(/halal/.test(q)){p.diet="halal";return "I’ve set your preference to halal."}
if(/diabet|sugar/.test(q)){remember(p.conditions,"diabetes")}
if(/hypertens|high blood pressure|blood pressure|cholesterol/.test(q)){remember(p.conditions,/cholesterol/.test(q)&&!/blood pressure|hypertens/.test(q)?"high_cholesterol":"hypertension")}
if(/celiac|gluten free/.test(q)){remember(p.conditions,"celiac")}
if(/kidney/.test(q)||/ckd/.test(q)){remember(p.conditions,"ckd")}
if(/warfarin/.test(q)){remember(p.medications,"warfarin")}
if(/statin/.test(q)){remember(p.medications,"statin")}

if(/\b(i like|prefer|i love)\b/.test(q)){const known=S.menu.map(m=>m.n).find(n=>q.includes(n.toLowerCase()))||S.menu.map(m=>m.n.split(/\s+/)[0].toLower()).find(w=>q.includes(w));if(known){remember(p.likes,known);return "Got it. I’ll give preferred dishes a higher score on future suggestions."}}
if(/\b(i dislike|i don't like|i do not like|no \w+)\b/.test(q)){S.menu.map(m=>m.n).filter(n=>q.includes(n.toLower())).forEach(n=>remember(p.dislikes,n));return "Understood. I’ll avoid dishes you have marked as disliked."}
if(/budget|cheap|affordable|under (kes )?([0-9]+)/.test(q)){const amount=/(?:under (?:kes )?|budget(?: of)?(?: kes)? )(\d+)/.exec(q);p.budget=amount&&Number(amount[1])<900?1:2;return "I’ve noted your budget preference and will score lower-priced dishes more highly."}

const food=/food|meal|eat|diet|hungry|light|protein|fibre|fiber|vegetarian|vegan|sugar|diabet|pressure|cholesterol|weight|energy|iron|allerg|salt|fat|calorie|vitamin|drink|juice|healthy|dish|spicy|stomach|ulcer|pregnan|gym|recommend|suggest|kidney|celiac|gluten|warfarin|statin/.test(q);
if(!food)return "Tell me what matters to you: for example “I’m vegetarian”, “I have a peanut allergy”, “something high in protein”, or “I want a light meal”.";

const candidates=S.menu.filter(m=>m.ok&&(m.t!="wait"||!S.kitchenClosed));
const scored=candidates.map(m=>{
let score=0,why=[];
const name=m.n.toLower(),tags=m.tags.toLower();
if(p.allergies.includes("fish")&&name.includes("tilapia"))score-=100;
if(p.allergies.includes("milk")&&(name.includes("tea")||name.includes("milk")))score-=100;
if(p.allergies.includes("gluten")&&(name.includes("chapati")||name.includes("samosa")))score-=100;
if(p.allergies.includes("egg")&&name.includes("samosa"))score-=100;
if(p.allergies.includes("peanut")&&(tags.includes("peanut")||name.includes("groundnut")))score-=100;
if(p.allergies.includes("soy")&&tags.includes("soy"))score-=100;
if(p.diet=="vegetarian"&&["grilled tilapia","chicken pilau","beef stew"].some(v=>name.includes(v)))score-=100;
if(p.diet=="vegan"&&["tilapia","chicken","beef","tea","pilau"].some(v=>name.includes(v)))score-=100;
if(p.conditions.includes("celiac")&&["chapati","samosa"].some(v=>name.includes(v)))score-=100;
if(p.dislikes.some(d=>name.includes(d.toLower())) )score-=100;
p.likes.forEach(l=>{if(name.includes(l.toLower())){score+=3;why.push("matches something you like")}});
p.history.forEach(h=>{if(h==m.n)score-=1.5});
p.feedback[m.n]&&(score+=p.feedback[m.n]);
if(p.budget==1&&m.p<=600){score+=2;why.push("matches a low budget")}
if(/diabet|sugar/.test(q)||p.conditions.includes("diabetes")){
if(tags.includes("light")||tags.includes("fibre")||tags.includes("protein")){score+=2;why.push("protein/fibre focused")}
if(name.includes("pilau")||name.includes("samosa"))score-=2;
}
if(/pressure|salt|cholesterol|heart/.test(q)||p.conditions.includes("hypertension")||p.conditions.includes("high_cholesterol")){
if(tags.includes("light")||tags.includes("fibre")||tags.includes("low-fat")){score+=2;why.push("lighter and lower in saturated fat")}
if(name.includes("stew")||name.includes("samosa"))score-=1;
}
if(/vegetarian|vegan|fibre|fiber/.test(q)||p.diet!="none"){
if(tags.includes("vegetarian")||name.includes("vegetable")||name.includes("fruit")){score+=2;why.push("plant-focused")}
}
if(/iron|anaemi|anemi|pregnan/.test(q)||p.conditions.includes("ckd")){
if(name.includes("beef")||name.includes("fruit")){score+=1;why.push("nutrition-focused option")}
if(p.conditions.includes("ckd"))score-=name.includes("juice")||name.includes("fruit")?1:0;
}
if(/protein|muscle|gym/.test(q)){if(tags.includes("protein")){score+=3;why.push("high protein")}
 if(name.includes("tilapia")||name.includes("beef"))score+=1}
if(/energy|hungry|hearty/.test(q)){if(name.includes("pilau")||name.includes("beef")){score+=2;why.push("hearty and satisfying")}}
if(/vitamin|juice|drink|fruit/.test(q)){if(name.includes("juice")||name.includes("fruit")){score+=3;why.push("vitamin-rich")}}
if(/light|calorie|weight|fat|healthy/.test(q)){if(tags.includes("light")||tags.includes("low-fat")||name.includes("vegetable")||name.includes("fruit")){score+=3;why.push("light and balanced")}}
if(p.medications.includes("warfarin")&&(tags.includes("vitamin")||name.includes("vegetable")))score-=1;
if(p.medications.includes("statin")&&name.includes("fruit"))score-=0.5;
return {m,score,why};
}).filter(x=>x.score>-100).sort((a,b)=>b.score-a.score).slice(0,3);

if(!candidates.length)return "The kitchen is currently closed to these meals. Please check Menu & availability or ask me for a ready dish.";
if(!scored.length)return "I can’t safely match that request with dishes in the current menu. Please tell me your allergies and health conditions, or ask the chef for a custom meal.";

p.history.push(...scored.map(x=>x.m.n));p.history=p.history.slice(-12);
S.queries.push({t:q,custom:/allerg|no |without|less|extra|custom|add/.test(q)});
let intro=p.conditions.length||p.allergies.length? "Based on your remembered preferences and safety checks": "Here are my top picks";
let r=intro+":";
r+=scored.map((x,i)=>{const m=x.m,detail=x.why.length?x.why.join(" and "):("suitable for your request");return `<br>${i+1}. <b>${m.n}</b> — ${KES(m.p)}; ${detail}. ${m.t=="ready"?"Ready for 10-minute delivery.":"Time range: "+m.range+"."}`}).join("");
if(p.conditions.includes("diabetes")||p.conditions.includes("hypertension")||p.conditions.includes("ckd"))r+="<br><br><b>Safety note:</b> this is general food guidance; confirm restrictions with a clinician or dietitian.";
if(/pregnan/.test(q)||/eating disorder|calorie/.test(q))r+="<br><br><b>Please confirm with a clinician:</b> pregnancy and eating-disorder needs require individual professional advice.";
if(/allerg|no |without|less|extra|custom|add/.test(q)){r+="<br>I’ve flagged this request for chef review before it is served.";S.alerts.push(["Info","Meal advisor customisation request: “"+q+"”"]);S.customPending=1}
saveState();return r}
function bot(q){
q=q.toLowerCase().trim();
const p=advisorProfile();
if(/^(hi|hello|hey|good (morning|afternoon|evening)|jambo|mambo)\b/.test(q))return "Hello! I can help with Barizi menu choices, dietary preferences and preparation times. Tell me what you like, your budget, and any allergy you want noted in your profile.";

const menuMention=S.menu.some(m=>m.n.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>3).some(w=>q.includes(w)));
if(/\b(how long|how much time|preparation time|delivery time|minutes|when ready|how soon|wait)\b/.test(q)){
const found=S.menu.find(m=>m.n.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>3).some(w=>q.includes(w)));
return found?`${esc(found.n)} takes ${esc(found.range)}. ${found.t=="ready"?"It is marked ready now.":"It is cooked fresh for you."}`:menuMention||/food|meal|dish|menu|delivery|breakfast|lunch|dinner|snack/.test(q)?"Which dish would you like the preparation time for? I can check the current menu.":REF;
}
if(/recipe|how (do|to) (i )?(cook|make|prepare)|ingredients|medical advice|diagnos|treat|medicine|medication|blood pressure|diabet|cholesterol|pregnan|kidney disease|eating disorder|calorie target/.test(q))return "I can’t provide medical or recipe advice. I can only help with Barizi’s listed dishes, preferences and preparation times. For medical or ingredient questions, please check with a clinician or the chef.";

let profileUpdated=false;
if(/allerg|intoleran/.test(q)){
["peanut","groundnut","milk","dairy","gluten","wheat","egg","fish","soy","shellfish","sesame"].forEach(a=>{if(q.includes(a))remember(p.allergies,a)});
if(!p.allergies.length)return "Please name the allergy you want me to flag, for example peanut, milk, gluten, egg, fish, soy or sesame. I’ll still ask the chef to confirm ingredients and cross-contact.";
profileUpdated=true;
}
if(/\bvegan\b/.test(q)){p.diet="vegan";profileUpdated=true}
else if(/\bvegetarian\b|\bplant[- ]based\b/.test(q)){p.diet="vegetarian";profileUpdated=true}
else if(/\bhalal\b/.test(q)){p.diet="halal";profileUpdated=true}
const negative=/dislike|hate|don't like|do not like/.test(q);
if(/\b(i like|i love|i prefer|i dislike|i hate|i don't like|i do not like)\b/.test(q)){
["light","spicy","hearty","protein","fibre","fiber","fruit","vegetarian","vegan","halal"].forEach(w=>{if(q.includes(w))remember(negative?p.dislikes:p.likes,w)});
S.menu.forEach(m=>{if(q.includes(m.n.toLowerCase()))remember(negative?p.dislikes:p.likes,m.n.toLowerCase())});
profileUpdated=true;
}
const budgetMatch=/(?:under|below|budget(?: of)?(?: kes)?|kes)\s*(\d+)/.exec(q);
if(budgetMatch){p.budget=Number(budgetMatch[1]);profileUpdated=true}
else if(/\b(cheap|affordable|low budget)\b/.test(q)){p.budget=600;profileUpdated=true}
const wantsRecommendation=/\b(recommend|suggest|what|which|show|find|order|want|looking for)\b/.test(q);
if(profileUpdated){
saveState();
if(!wantsRecommendation){
const details=[p.diet!="none"?p.diet:null,p.allergies.length?"allergy flag(s): "+p.allergies.join(", "):null,p.likes.length?"preferences: "+p.likes.join(", "):null,p.dislikes.length?"avoid: "+p.dislikes.join(", "):null,p.budget?"budget under "+KES(p.budget):null].filter(Boolean);
return "Got it. I’ll use "+details.join("; ")+". Allergies and ingredient cross-contact are not verified in the menu, so the chef must confirm those before you order.";
}
}
const health=/\b(diabet|blood sugar|hypertens|blood pressure|cholesterol|heart condition|kidney|renal|celiac|coeliac|pregnan|medication|warfarin|statin|weight loss|low sugar|low sodium|low salt|low fat|gluten free)\b/.test(q);
if(health)return "I can’t assess whether a dish is medically suitable or advise on conditions or medication. A clinician or dietitian can advise; the chef can confirm dish ingredients. I can still check a dish’s preparation time.";
const genericRecommendation=/^(please )?(what|which)( do you)? (recommend|suggest)\??$/.test(q);
const food=menuMention||genericRecommendation||/food|meal|eat|diet|hungry|light|protein|fibre|fiber|vegetarian|vegan|halal|energy|drink|juice|dish|spicy|menu|order|budget|cheap|affordable|fruit|quick|hearty|allerg|intoleran/.test(q);
if(!food)return "I can only help with Barizi menu choices, dietary preferences and preparation times. That’s outside my role, but the chef can help you choose a good meal. 😊";
if(p.allergies.length){
S.queries.push({t:q,custom:1});saveState();
return `I’ve saved your allergy note in this browser profile (${esc(p.allergies.join(", "))}). The menu has no verified full ingredient or cross-contact data, so I can’t responsibly label or recommend any dish as allergy-safe. Please ask the chef to confirm before ordering. I can still check dish preparation times.`;
}
const candidates=S.menu.filter(m=>m.ok&&(!S.kitchenClosed||m.t!="wait"));
if(!candidates.length)return "There are no available menu items to recommend right now. Please check Menu & availability or ask the chef.";
if(p.diet=="halal"&&!candidates.some(m=>m.tags.toLowerCase().split(",").includes("halal")))return "I can’t verify halal status from the current menu. Please ask the chef to confirm the ingredients and preparation before ordering.";
const requested=["light","protein","fibre","fiber","spicy","hearty","fruit","drink","juice","quick","vegetarian","vegan","halal"].filter(w=>q.includes(w));
const eligible=candidates.filter(m=>{
const tags=m.tags.toLowerCase().split(",");
if(p.diet=="vegetarian"||p.diet=="vegan")return tags.includes(p.diet);
if(p.diet=="halal")return tags.includes("halal");
return true;
}).filter(m=>!p.dislikes.some(d=>m.n.toLowerCase().includes(d)||m.tags.toLowerCase().includes(d)))
.filter(m=>!p.budget||m.p<=p.budget);
if(!eligible.length)return `I can’t verify an available dish matching your saved ${p.diet!="none"?esc(p.diet)+" ": ""}diet and budget. Please ask the chef to confirm ingredients.`;
const ranked=eligible.map(m=>{
const tags=m.tags.toLowerCase().split(",");
let score=0;
requested.forEach(w=>{if(tags.includes(w)||m.n.toLowerCase().includes(w))score+=3});
p.likes.forEach(w=>{if(m.n.toLowerCase().includes(w)||tags.includes(w))score+=2});
if(p.history.includes(m.n))score-=1;
return {m,score,tags};
}).sort((a,b)=>b.score-a.score).slice(0,3);
p.history.push(ranked[0].m.n);p.history=p.history.slice(-8);saveState();
const lines=ranked.map(({m,tags},index)=>{
const reasons=requested.filter(w=>tags.includes(w)||m.n.toLowerCase().includes(w));
const why=reasons.length?"matches the menu label"+(reasons.length>1?"s ":" ")+reasons.map(esc).join(", "):"is currently available";
return `<div style="margin:8px 0"><b>${index+1}. ${esc(m.n)}</b> — ${KES(m.p)}<br>${why}. ${m.t=="ready"?"Ready now;":"Preparation: "+esc(m.range)+"."}<br><button type="button" class="p" data-a="advisorOrder" data-i="${m.id}">Add to My order</button></div>`;
}).join("");
return `Based on the available menu and your preferences, here are options:<br>${lines}<small>Recommendations use menu labels only; they are not medical or allergy-safety advice. Please confirm ingredients with the chef if needed.</small>`;
}
/* CHEF */
function vChef(){const T=tabs([["orders","Orders"],["menu","Menu & availability"]]);
if(S.tab=="menu")return T+`<label class="row"><input type="checkbox" data-a="kc" ${S.kitchenClosed?"checked":""}> Kitchen partial closure (hides wait-up menu from customers)</label><div class="scroll"><table><tr><th>Dish</th><th>Type</th><th>Time range</th><th>Available</th></tr>${S.menu.map(m=>`<tr><td>${m.n}</td><td>${m.t}</td><td><input size="9" value="${m.range}" data-a="rng" data-i="${m.id}"></td><td><input type="checkbox" ${m.ok?"checked":""} data-a="av" data-i="${m.id}"></td></tr>`).join("")}</table></div>`;
return T+(S.customPending?`<div class="card alert">Customer asked for a custom meal. <button class="p" data-a="thumb">👍 Approve &amp; proceed</button></div>`:"")+(S.orders.length?S.orders.map(o=>`<div class="card" style="margin:10px 0"><div class="row sp"><b>${esc(o.id)}</b><span class="tag">${st[o.status]}</span></div><div class="mut">${o.items.map(i=>esc(i.n)).join(", ")}${o.custom?" · NOTE: "+esc(o.custom):""}</div><div class="row" style="margin-top:6px">
${o.status=="placed"?`<button class="p" data-a="prep" data-i="${o.id}">Start preparing</button>`:""}
${o.status=="preparing"?`<button class="p" data-a="pack" data-i="${o.id}">Scan package &amp; send to gate</button>`:""}
${["placed","preparing"].includes(o.status)?`<button class="d" data-a="cancel" data-i="${o.id}">Cancel (customer called)</button>`:""}</div></div>`).join(""):`<p>No orders yet. Place one from the Customer view.</p>`)}
/* GATE */
function vGate(){const l=S.orders.filter(o=>o.status=="packed");return `<h2>Gate clearance</h2><p class="mut">Scan or enter the order number, confirm the rider’s fingerprint sign-out, then clear. Customer tracking starts on clearance.</p>${l.length?l.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> · ${o.items.map(i=>esc(i.n)).join(", ")}<div class="row" style="margin-top:6px"><select id="rd${esc(o.id)}">${S.riders.map(r=>`<option value="${esc(r.id)}">${esc(r.n)}</option>`).join("")}</select><button data-a="fp" data-i="${esc(o.id)}">Rider fingerprint sign-out</button><span id="fp${esc(o.id)}" class="tag">Not verified</span><button class="p" data-a="clear" data-i="${esc(o.id)}">Scan &amp; clear</button></div></div>`).join(""):`<p>Nothing waiting at the gate.</p>`}`}
/* RIDER */
function vRider(){const user=sessionUser(),me=S.riders.find(r=>r.n==user.name)||{n:user.name,done:0},j=S.orders.filter(o=>o.rider==me.n&&["packed","enroute","delivered"].includes(o.status));return `<h2>Rider app · ${esc(me.n)}</h2><div class="card"><b>${me.done}</b> deliveries · earned <b>${KES(me.done*COMM)}</b> (KES ${COMM} each). Location shared with company while on shift.</div><h3>Dispatch jobs</h3>${j.length?j.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> → ${esc(o.loc||"customer location")} · ${st[o.status]}${o.status=="enroute"?`<div class="row" style="margin-top:6px"><button class="p" data-a="drop" data-i="${o.id}">Mark delivered</button></div>`:""}</div>`).join(""):`<p>No jobs right now.</p>`}`}
/* ACCOUNTANT */
function vAcc(){const T=tabs([["ledger","Ledger"],["rev","Reversals"],["ai","AI fraud watch"]]);
if(S.tab=="rev"){const r=S.ledger.filter(l=>l.type=="reversal");return T+(r.length?`<table><tr><th>Order</th><th>Amount</th><th>Status</th><th></th></tr>${r.map(l=>{const status=reversalStatus(l);return `<tr><td>${l.order}</td><td>${KES(l.amt)}</td><td>${status}</td><td>${status=="pending"?`<button class="p" data-a="rvok" data-i="${S.ledger.indexOf(l)}">Approve</button> <button data-a="rvno" data-i="${S.ledger.indexOf(l)}">Reject</button>`:""}</td></tr>`}).join("")}</table><p class="mut">Reversal = 80% of amount received, approved within 24h of payment.</p>`:`<p>No reversal requests.</p>`)}
if(S.tab=="ai"){const f=checkFraud();return T+`<h2>AI fraud analysis</h2><p class="mut">Rules: large amounts, repeated phone use, reversal count, 24h window, 80% reversal rule. Alerts go to admin and accountant.</p>${f.length?f.map(x=>`<div class="alert"><b>${x[0]}</b>: ${x[1]}</div>`).join(""):`<p>No suspicious activity detected.</p>`}`}
const tot=S.ledger.filter(l=>l.type=="payment"&&l.status!="rejected").reduce((s,l)=>s+l.amt,0),rv=S.ledger.filter(l=>l.type=="reversal"&&l.status=="approved").reduce((s,l)=>s+l.amt,0);
return T+`<div class="row"><div class="card">Received <b>${KES(tot)}</b></div><div class="card">Reversed <b>${KES(rv)}</b></div><div class="card">Net <b>${KES(tot-rv)}</b></div></div><div class="scroll"><table><tr><th>Order</th><th>Type</th><th>Amount</th><th>Status</th></tr>${S.ledger.map(l=>`<tr><td>${l.order}</td><td>${l.type}</td><td>${KES(l.amt)}</td><td>${l.status}</td></tr>`).join("")||"<tr><td colspan=4>No transactions yet</td></tr>"}</table></div>`}
/* ADMIN */
function ledgerTable(records){return records.length?`<div class="scroll"><table><thead><tr><th>Time</th><th>Customer</th><th>Phone</th><th>Order</th><th>Items</th><th>Order total</th><th>Transaction</th><th>Amount</th><th>Status</th></tr></thead><tbody>${records.map(l=>`<tr><td>${l.timestamp?esc(new Date(l.timestamp).toLocaleString()):"Undated"}</td><td>${esc(l.customer)}</td><td>${esc(l.phone)}</td><td>${esc(l.order)}</td><td>${esc(l.items)}</td><td>${l.orderTotal==null?"-":KES(l.orderTotal)}</td><td>${esc(l.type)}</td><td>${KES(l.amt)}</td><td>${esc(l.status)}</td></tr>`).join("")}</tbody></table></div>`:`<p>No ledger records for this date.</p>`}
function vAdmin(){const T=tabs([["over","Overview"],["users","Users & rights"],["riders","Riders"],["q","Customer queries"],["ledger","Transaction ledger"]]);
if(S.tab=="ledger"){
const today=localDay(Date.now()),todayRecords=S.ledger.filter(l=>(l.day||"unknown")==today).slice().sort((a,b)=>String(b.timestamp).localeCompare(String(a.timestamp))),days=[...new Set(S.ledger.map(l=>l.day||"unknown").filter(d=>d!=today))].sort().reverse();
let history="<p>No previous-day records have been archived yet.</p>";
if(days.length){const options=days.map(d=>`<option value="${esc(d)}"${d==requestedLedgerDay?" selected":""}>${d=="unknown"?"Undated prior records":esc(d)}</option>`).join("");history=`<div class="row"><label for="ledgerDay">Choose a saved date</label><select id="ledgerDay">${options}</select><button class="p" data-a="ledgerHistory">Load history</button></div>`;if(requestedLedgerDay){const records=S.ledger.filter(l=>(l.day||"unknown")==requestedLedgerDay).slice().sort((a,b)=>String(b.timestamp).localeCompare(String(a.timestamp)));history+=`<h3>Read-only records - ${requestedLedgerDay=="unknown"?"Undated prior records":esc(requestedLedgerDay)}</h3>${ledgerTable(records)}`}else history+="<p class=\"mut\">Select a date and choose Load history to view archived entries.</p>"}
return T+`<h2>Today's ledger - ${esc(today)}</h2><p class="mut">Today is shown automatically; previous dates are not opened until requested. Ledger rows are read-only. This browser-only system stores records on this device and does not provide tamper-proof or permanent storage.</p>${ledgerTable(todayRecords)}<hr><h3>Historical ledger</h3>${history}`
}
if(S.tab=="users"){const k=["menu","orders","cancel","ledger","users"];return T+`<div class="scroll"><table><tr><th>User</th><th>Username</th><th>Role</th>${k.map(x=>`<th>${x}</th>`).join("")}</tr>${S.users.map((u,i)=>`<tr><td>${esc(u.n)}</td><td>${esc(u.username||"")}</td><td>${esc(u.role)}</td>${k.map(x=>`<td><input type="checkbox" ${u.perm&&u.perm[x]?"checked":""} data-a="perm" data-i="${i}|${x}"></td>`).join("")}</tr>`).join("")}</table></div><div class="row" style="margin-top:8px"><input id="un" placeholder="New user name"><select id="ur"><option>Chef</option><option>Accountant</option><option>Gate</option><option>Admin</option></select><input id="uu" placeholder="Username"><input id="up" type="password" placeholder="Temporary password (6+ chars)"><button class="p" data-a="adduser">Add user</button></div>`}
if(S.tab=="riders")return T+`<table><tr><th>ID</th><th>Name</th><th>Phone</th><th>Deliveries</th><th>Commission</th></tr>${S.riders.map(r=>`<tr><td>${esc(r.id)}</td><td>${esc(r.n)}</td><td>${esc(r.ph)}</td><td>${r.done}</td><td>${KES(r.done*COMM)}</td></tr>`).join("")}</table><div class="row" style="margin-top:8px"><input id="rn" placeholder="Rider name"><input id="rp" placeholder="Phone"><input id="ru" placeholder="Rider username"><input id="rpass" type="password" placeholder="Temporary password (6+ chars)"><button class="p" data-a="addrider">Register rider</button></div><p class="mut">Only registered riders can take jobs or be paid. Give new riders their temporary sign-in details securely.</p>`;
if(S.tab=="q")return T+(S.queries.length?S.queries.map(q=>`<div class="card" style="margin:6px 0">${esc(q.t)} ${q.custom?`<span class="tag fast">custom</span>`:""}</div>`).join(""):`<p>No customer queries yet.</p>`);
const f=checkFraud();return T+`<div class="row"><div class="card">Orders <b>${S.orders.length}</b></div><div class="card">Active <b>${S.orders.filter(o=>!["done","cancelled"].includes(o.status)).length}</b></div><div class="card">Cancelled <b>${S.orders.filter(o=>o.status=="cancelled").length}</b></div><div class="card">Alerts <b>${f.length}</b></div></div><h3>Alerts</h3>${f.length?f.map(x=>`<div class="alert"><b>${x[0]}</b>: ${x[1]}</div>`).join(""):"<p>All clear.</p>"}`}
/* ACTIONS */
function act(a,i,el){const user=sessionUser();if(!user)return;if(a=="logout"){if(user.role=="customer")saveState();sessionStorage.removeItem("barizi-session");render();return}if(user.role=="customer"&&i&&O(i)&&O(i).customerUsername!=user.username){toast("You can only view or update your own orders.");return}if(a=="ledgerHistory"){const select=$("#ledgerDay"),day=select&&select.value,valid=S.ledger.some(l=>(l.day||"unknown")==day&&day!=localDay(Date.now()));if(valid)requestedLedgerDay=day;render();return}const o=O(i);
if(a=="add"){S.cart.push({...S.menu.find(m=>m.id==i)});toast("Added to your order")}
if(a=="rm")S.cart.splice(i,1);
if(a=="gps"){S.loc=$("#loc").value;saveState();navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>{S.loc=p.coords.latitude.toFixed(4)+", "+p.coords.longitude.toFixed(4);saveState();render()},()=>toast("GPS blocked. Please type your location.")):0;return}
if(a=="pay"){S.phone=$("#ph").value;S.loc=$("#loc").value;if(!S.loc.trim()||S.phone.replace(/\D/g,"").length<9){toast("Add a valid phone number and your location first.");return}
const total=S.cart.reduce((s,c)=>s+c.p,0),due=S.cart.filter(c=>c.t=="wait").reduce((s,c)=>s+c.p*.2,0),paid=total-due,id="BB"+S.nid++;
const n={id,items:[...S.cart],total,paid:P(paid),due:P(due),status:"placed",phone:S.phone,loc:S.loc,custom:$("#cus").value,prog:0,paidAt:Date.now(),createdAt:Date.now(),customerUsername:user.username,customerName:user.name};S.orders.push(n);addLedgerEntry("payment",n,n.paid,"received");S.cart=[];S.tab="track";sms(n,"Order "+id+" accepted. Paid "+KES(n.paid)+".");if(n.custom){S.customPending=1;S.alerts.push(["Info","Custom note on "+id+": "+n.custom])}}
if(a=="confirm"){o.status="done";const r=S.riders.find(r=>r.n==o.rider);if(r)r.done++;if(o.due)addLedgerEntry("balance payment",o,o.due,"received");sms(o,"Thank you! Order "+o.id+" completed.")}
if(a=="advisorOrder"){if(user.role!="customer"){toast("Only customers can add recommendations to My order.");return}const m=S.menu.find(x=>String(x.id)==String(i)),profile=advisorProfile();if(!m||!m.ok||(S.kitchenClosed&&m.t=="wait")){toast("That dish is no longer available. Please choose another recommendation.");return}if(profile.allergies.length){toast("Please ask the chef to confirm allergy ingredients and cross-contact before ordering.");return}S.cart.push({...m});S.tab="cart";toast("Added to My order. Review your details to continue to payment.")}
if(a=="chat"){const v=$("#cin").value.trim();if(!v)return;S.chat.push({t:v});S.chat.push({b:1,t:bot(v)})}
if(a=="rec")toast("Reception will call you about “"+i+"”.");
if(a=="kc")S.kitchenClosed=el.checked;
if(a=="rng")S.menu.find(m=>m.id==i).range=el.value;
if(a=="av")S.menu.find(m=>m.id==i).ok=el.checked?1:0;
if(a=="thumb"){S.customPending=0;toast("👍 Chef approved the custom meal. Quick delivery will follow.")}
if(a=="prep"){o.status="preparing";sms(o,"Chef has started your meal.")}
if(a=="pack"){o.status="packed";sms(o,"Your order was scanned out of the kitchen and is at the gate.")}
if(a=="cancel"){o.status="cancelled";addLedgerEntry("reversal",o,P(o.paid*.8),"pending");sms(o,"Order "+o.id+" cancelled by chef. 80% refund pending.")}
if(a=="fp"){$("#fp"+i).textContent="Fingerprint OK ✓";$("#fp"+i).className="tag ok";o.fp=1;saveState();return}
if(a=="clear"){if(!o.fp){toast("Rider fingerprint sign-out required first.");return}o.rider=S.riders.find(r=>r.id==$("#rd"+i).value).n;o.status="enroute";o.prog=0;sms(o,"Gate cleared. Rider "+o.rider+" is on the way. Open Tracking.");startTrack(o)}
if(a=="drop"){o.status="delivered";sms(o,"Your order has arrived. Please confirm in the app.")}
if(a=="rvok"){const l=S.ledger[i],order=O(l.order);if(l&&order)addLedgerEntry("reversal decision",order,l.amt,Date.now()-order.paidAt>864e5?"rejected (over 24h)":"approved",l.id)}
if(a=="rvno"){const l=S.ledger[i],order=O(l.order);if(l&&order)addLedgerEntry("reversal decision",order,0,"rejected",l.id)}
if(a=="perm"){const[u,k]=i.split("|");S.users[u].perm[k]=el.checked?1:0}
if(a=="adduser"){const n=$("#un").value.trim(),username=$("#uu").value.trim().toLowerCase(),password=$("#up").value,role=$("#ur").value;if(!n||!username||password.length<6){toast("Enter a name, username, and password of at least 6 characters.");return}if(S.users.some(u=>String(u.username||"").toLowerCase()==username)){toast("That username is already in use.");return}S.users.push({n,role,username,password,perm:{menu:0,orders:0,cancel:0,ledger:0,users:0}})}
if(a=="addrider"){const n=$("#rn").value.trim(),ph=$("#rp").value,username=$("#ru").value.trim().toLowerCase(),password=$("#rpass").value;if(!n||!username||password.length<6){toast("Enter rider name, username, and password of at least 6 characters.");return}if(S.users.some(u=>String(u.username||"").toLowerCase()==username)){toast("That username is already in use.");return}const id="R"+(S.riders.length+1);S.riders.push({id,n,ph,on:0,done:0});S.users.push({n,role:"Rider",username,password,perm:{menu:0,orders:0,cancel:0,ledger:0,users:0}})}
saveState();render()}
document.addEventListener("change",e=>{const t=e.target;if(t.dataset&&t.dataset.a&&(t.type=="checkbox"||t.tagName=="INPUT")&&["kc","rng","av","perm"].includes(t.dataset.a))act(t.dataset.a,t.dataset.i,t)});
function startTrack(o){const iv=setInterval(()=>{if(o.status!="enroute"){clearInterval(iv);return}o.prog=Math.min(100,o.prog+10);saveState();if(S.role=="customer"&&S.tab=="track")render()},2000)}
render();
