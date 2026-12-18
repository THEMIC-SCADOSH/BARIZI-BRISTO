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
users:[],
chat:WELCOME_CHAT.slice(),
offers:["Sunset Buffet Night, Friday 7pm. Order 3+ wait-up dishes, get a free juice.","Pool-side Live Band, Saturday 4pm.","Weekday lunch offer: Samosa box + juice for KES 750."],
services:["Rooms & suites","Conference hall","Spa & massage","Weddings & events","Boat rides"]};
const PAGE=document.body.dataset.page||"customer";
const DB=window.bariziSupabase;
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
let AUTH_USER=null;
function roleKey(role){return Object.keys(ROLE_NAMES).find(k=>ROLE_NAMES[k].toLowerCase()==String(role).toLowerCase()||k==String(role).toLowerCase())||""}
function sessionUser(){return AUTH_USER&&AUTH_USER.role==PAGE?AUTH_USER:null}
function loadState(){
try{const saved=localStorage.getItem("barizi-system-state");if(saved){const cached=JSON.parse(saved);delete cached.users;delete cached.orders;delete cached.menu;Object.assign(S,cached)}}
catch(error){console.error("Could not load shared Barizi data.",error);toast("Saved system data could not be loaded.")}
S.customerCarts=S.customerCarts||{};S.customerProfiles=S.customerProfiles||{};S.customerChats=S.customerChats||{};
S.customerAdvisor=S.customerAdvisor||{};
const refreshWelcome=chat=>{if(Array.isArray(chat)&&chat[0]&&chat[0].b&&/recommend the safest dishes/.test(chat[0].t))chat[0]=WELCOME_CHAT[0]};
refreshWelcome(S.chat);Object.keys(S.customerChats).forEach(id=>refreshWelcome(S.customerChats[id]));
S.users=[];S.role=PAGE;S.tab=PAGE_TABS[PAGE]||"menu"}
function saveState(){
try{const u=AUTH_USER;if(u&&u.role=="customer"){S.customerCarts[u.username]=S.cart;S.customerProfiles[u.username]={phone:S.phone,loc:S.loc};S.customerChats[u.username]=S.chat;S.customerAdvisor[u.username]=S.advisorProfile||{allergies:[],diet:"none",conditions:[],likes:[],dislikes:[],medications:[],budget:null,history:[],feedback:{}}}const cached={...S};delete cached.users;delete cached.orders;delete cached.menu;localStorage.setItem("barizi-system-state",JSON.stringify(cached))}
catch(error){console.error("Could not save shared Barizi data.",error);toast("Could not save shared data. Enable browser storage to share updates between pages.")}
}
loadState();
function mapMenuRow(row){return{id:Number(row.id),n:row.name,t:row.kind,p:Number(row.price),tags:row.tags||"",ok:row.available?1:0,range:row.time_range||""}}
function mapOrderRow(row){
return{id:row.order_number||row.id,dbId:row.id,items:(row.order_items||[]).map(item=>({n:item.item_name,p:Number(item.unit_price),t:item.item_kind||"wait",quantity:Number(item.quantity)})),total:Number(row.total_amount)||0,paid:Number(row.amount_due_now)||0,due:Number(row.balance_due)||0,status:row.status,phone:row.phone||"",loc:row.delivery_address||"",custom:row.special_request||"",prog:Number(row.progress)||0,rider:row.rider_name||"",createdAt:Date.parse(row.created_at),customerUsername:row.customer_id,customerName:row.customer_display_name||"Customer",paymentStatus:row.payment_status||"not_integrated"}
}
async function loadRemoteState(){
const results=await Promise.all([
DB.from("menu_items").select("id,name,kind,price,tags,available,time_range").order("id"),
DB.from("restaurant_settings").select("kitchen_closed").eq("id",true).single(),
DB.from("orders").select("id,order_number,customer_id,status,delivery_address,total_amount,created_at,phone,special_request,amount_due_now,balance_due,payment_status,customer_display_name,rider_name,progress,order_items(item_name,item_kind,quantity,unit_price)").order("created_at",{ascending:false})
]);
for(const result of results)if(result.error)throw result.error;
S.menu=results[0].data.map(mapMenuRow);
S.kitchenClosed=Boolean(results[1].data.kitchen_closed);
S.orders=results[2].data.map(mapOrderRow);
}
async function createRemoteOrder(items,phone,loc,custom){
const {data:orderId,error}=await DB.rpc("place_barizi_order",{
p_items:items.map(item=>({item_id:item.id,quantity:1})),
p_phone:phone,
p_delivery_address:loc,
p_special_request:custom
});
if(error)throw error;
const {data,error:readError}=await DB.from("orders").select("id,order_number,customer_id,status,delivery_address,total_amount,created_at,phone,special_request,amount_due_now,balance_due,payment_status,customer_display_name,rider_name,progress,order_items(item_name,item_kind,quantity,unit_price)").eq("id",orderId).single();
if(readError)throw readError;
return mapOrderRow(data);
}
async function persistOrder(order){
const {data,error}=await DB.from("orders").update({status:order.status,rider_name:order.rider||null,progress:order.prog||0}).eq("id",order.dbId).select("id").single();
if(error)throw error;
if(!data)throw new Error("Order update was not accepted.");
}
async function persistMenuItem(item){
const {error}=await DB.from("menu_items").update({available:Boolean(item.ok),time_range:item.range}).eq("id",item.id);
if(error)throw error;
}
async function persistKitchenSetting(){
const {error}=await DB.from("restaurant_settings").update({kitchen_closed:S.kitchenClosed,updated_at:new Date().toISOString()}).eq("id",true);
if(error)throw error;
}
async function initialize(){
try{
const {data:{user},error}=await DB.auth.getUser();
if(error)throw error;
if(!user){location.replace("login.html");return}
const {data:profile,error:profileError}=await DB.from("profiles").select("display_name,username").eq("id",user.id).maybeSingle();
if(profileError)throw profileError;
if(!profile)throw new Error("Your account profile was not found. Please contact the system administrator.");
const role=roleKey(user.app_metadata&&user.app_metadata.barizi_role||"customer")||"customer";
AUTH_USER={id:user.id,email:user.email,username:profile.username||user.email,name:profile.display_name||(user.user_metadata&&user.user_metadata.display_name)||user.email,role};
if(role!==PAGE){location.replace(PAGE_TABS[role]?role+".html":"customer.html");return}
S.role=role;
await loadRemoteState();
render();
}catch(error){
console.error("Could not initialize Barizi from Supabase.",error);
$("#app").innerHTML=`<div class="card alert" role="alert">Could not load Barizi data from Supabase. ${esc(error.message||"Check your connection and account permissions.")} <button type="button" onclick="location.reload()">Try again</button></div>`;
}
}
const P=s=>Math.round(s);
function localDay(value){const d=new Date(value),pad=n=>String(n).padStart(2,"0");return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())}
function esc(value){return String(value==null?"":value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toast(m){const d=document.createElement("div");d.textContent=m;$("#toast").append(d);setTimeout(()=>d.remove(),4200)}
function sms(o,m){toast("📱 SMS to "+o.phone+": "+m)}
function reportActionError(error){console.error("Barizi action failed.",error);toast(error&&error.message?error.message:"Could not save this change to Supabase.");loadRemoteState().then(render).catch(loadError=>console.error("Could not reload Supabase data after an action failed.",loadError))}
function nav(user){const n=$("#roles");n.innerHTML=user?`<span>Signed in as ${esc(user.name)} · ${esc(ROLE_NAMES[PAGE])}</span><button data-a="logout">Sign out</button>`:"";n.onclick=e=>{if(e.target.closest('[data-a="logout"]'))act("logout").catch(reportActionError)}}
const tabs=(l)=>`<div class="tabs">${l.map(x=>`<button class="${S.tab==x[0]?"on":""}" data-t="${x[0]}">${x[1]}</button>`).join("")}</div>`;
const O=id=>S.orders.find(o=>o.id==id),st={placed:"Sent to kitchen",preparing:"Being prepared",packed:"Packed & scanned, waiting at gate",enroute:"On the way",delivered:"Delivered, please confirm",done:"Completed",cancelled:"Cancelled by chef"};
function addLedgerEntry(type,o,amt,status,relatedEntry){const now=Date.now(),entry={id:"LE"+now+"-"+S.ledger.length,order:o.id,type,amt:P(amt),status,timestamp:new Date(now).toISOString(),day:localDay(now),customerUsername:o.customerUsername||"",customer:o.customerName||"Customer",phone:o.phone||"",items:o.items.map(i=>i.n).join(", "),orderTotal:o.total};if(relatedEntry)entry.relatedEntry=relatedEntry;S.ledger.push(entry);return entry}
function reversalStatus(entry){const decisions=S.ledger.filter(l=>l.relatedEntry==entry.id).sort((a,b)=>String(a.timestamp).localeCompare(String(b.timestamp)));return decisions.length?decisions[decisions.length-1].status:entry.status}
function checkFraud(){const f=[];const by={};
S.orders.forEach(o=>{by[o.phone]=(by[o.phone]||0)+1;if(o.total>15000)f.push(["High","Large order "+o.id+" ("+KES(o.total)+") needs verification"])});
Object.entries(by).forEach(([p,c])=>{if(c>=4)f.push(["Medium","Phone "+p+" placed "+c+" orders, possible card testing / abuse"])});
const rv=S.ledger.filter(l=>l.type=="reversal");if(rv.length>=3)f.push(["High","Repeated reversals ("+rv.length+"), review chef cancellation pattern"]);
rv.forEach(l=>{const o=O(l.order);if(o&&Date.now()-o.paidAt>864e5)f.push(["High","Reversal on "+l.order+" is past the 24h window"]);if(l.amt!=P(o.paid*.8))f.push(["High","Reversal amount on "+l.order+" is not 80% of the amount received"])});
S.ledger.filter(l=>l.type=="payment"&&l.amt<=0).forEach(l=>f.push(["High","Zero/negative payment on "+l.order]));
if(f.length)S.alerts=f;return S.alerts}
function render(){const user=sessionUser(),a=$("#app");if(!user){location.replace("login.html");return}nav(user);a.innerHTML=({customer:vCust,chef:vChef,gate:vGate,rider:vRider,accountant:vAcc,admin:vAdmin})[PAGE]();
a.onclick=ev=>{const t=ev.target.closest("button");if(!t)return;if(t.dataset.t){S.tab=t.dataset.t;render()}else if(t.dataset.a){act(t.dataset.a,t.dataset.i,t).catch(reportActionError)}};
const inviteForm=$("#staffInviteForm");
if(inviteForm)inviteForm.onsubmit=async ev=>{
ev.preventDefault();
const button=inviteForm.querySelector('button[type="submit"]'),message=$("#staffInviteMessage");
button.disabled=true;message.textContent="Sending invitation...";
try{
const {data,error}=await DB.auth.getSession();
if(error)throw error;
if(!data.session)throw new Error("Your session expired. Sign in again.");
const response=await fetch("/api/staff-provision",{
method:"POST",
headers:{"Content-Type":"application/json",Authorization:`Bearer ${data.session.access_token}`},
body:JSON.stringify({action:"invite",email:$("#staffEmail").value,role:$("#staffRole").value})
});
const result=await response.json();
if(!response.ok)throw new Error(result.error||"Could not send the staff invitation.");
message.textContent=result.message;inviteForm.reset();
}catch(error){
console.error("Could not invite Barizi staff member.",error);
message.textContent=error.message||"Could not send the staff invitation.";
}finally{button.disabled=false}
};
const resetForm=$("#resetAuthForm");
if(resetForm)resetForm.onsubmit=async ev=>{
ev.preventDefault();
const button=resetForm.querySelector('button[type="submit"]'),message=$("#resetAuthMessage");
button.disabled=true;message.textContent="Removing other Auth accounts...";
try{
const {data,error}=await DB.auth.getSession();
if(error)throw error;
if(!data.session)throw new Error("Your session expired. Sign in again.");
const response=await fetch("/api/staff-provision",{
method:"POST",
headers:{"Content-Type":"application/json",Authorization:`Bearer ${data.session.access_token}`},
body:JSON.stringify({action:"reset-auth-users",confirmation:$("#resetAuthConfirmation").value})
});
const result=await response.json();
if(!response.ok)throw new Error(result.error||"Could not reset Auth accounts.");
message.textContent=result.message;resetForm.reset();
}catch(error){
console.error("Could not remove other Barizi Auth accounts.",error);
message.textContent=error.message||"Could not reset Auth accounts.";
}finally{button.disabled=false}
};
const c=$("#cin");if(c)c.onkeydown=e=>{if(e.key=="Enter")act("chat").catch(reportActionError)};const l=$(".chat");if(l)l.scrollTop=1e5}
/* CUSTOMER */
function vCust(){const T=tabs([["menu","Menu"],["cart","My order ("+S.cart.length+")"],["track","Orders & tracking"],["chat","Ask the diet assistant"],["offers","Events & offers"],["more","Other services"]]);
if(S.tab=="menu")return T+`<section class="customer-menu-background">`+(S.kitchenClosed?`<p class="alert">Kitchen is on partial closure. Wait-up dishes may be limited.</p>`:"")+`<h2>Ready now · 10-minute delivery</h2><div class="grid">${S.menu.filter(m=>m.t=="ready").map(card).join("")}</div><h2>Wait-up menu · cooked for you</h2><p class="mut">The database calculates the order total. M-Pesa payment is not connected yet, so the amount due will remain unverified.</p><div class="grid">${S.menu.filter(m=>m.t=="wait").map(card).join("")}</div></section>`;
if(S.tab=="cart"){const tot=S.cart.reduce((s,c)=>s+c.p,0),w=S.cart.some(c=>c.t=="wait"),wt=S.cart.filter(c=>c.t=="wait").reduce((s,c)=>s+c.p,0),pay=P(S.cart.reduce((s,c)=>s+(c.t=="wait"?c.p*.8:c.p),0));
return T+`<section class="customer-order-background">`+(S.cart.length?`<div class="card">${S.cart.map((c,i)=>`<div class="row sp"><span>${c.n} <span class="tag ${c.t=="ready"?"fast":""}">${c.t=="ready"?"10 min":c.range}</span></span><span>${KES(c.p)} <button data-a="rm" data-i="${i}">Remove</button></span></div>`).join("")}<hr><p>Total <b>${KES(tot)}</b><br>Pay now online <b>${KES(pay)}</b>${w?`<br>Pay on arrival (20% of wait-up items) <b>${KES(wt*.2)}</b>`:""}</p>
<label>Phone for notifications<br><input id="ph" value="${esc(S.phone)}"></label>
<p><label>Delivery location<br><input id="loc" value="${esc(S.loc)}" placeholder="Type your location or use GPS" size="30"></label> <button data-a="gps">Use my GPS</button></p>
<label>Special request (custom meal goes to chef)<br><input id="cus" size="36" placeholder="e.g. no pepper, less salt"></label>
<p class="mut">Online payments are not connected. Placing an order records it in Supabase; it does not charge you or confirm payment.</p>
<button class="p" data-a="pay">Place order · ${KES(pay)} due now</button></div>`:`<p>Your order is empty. Pick something from the menu.</p>`)+"</section>"}
if(S.tab=="track"){const own=S.orders.filter(o=>o.customerUsername==sessionUser().id);return T+`<section class="customer-tracking-background">`+(own.length?own.map(o=>`<div class="card" style="margin-bottom:10px"><div class="row sp"><b>Order ${esc(o.id)}</b><span class="tag ${o.status=="cancelled"?"bad":"ok"}">${st[o.status]}</span></div><div class="mut">${o.items.map(i=>esc(i.n)).join(", ")} · Payment ${o.paymentStatus=="received"?"received":"not integrated"} · Due now ${KES(o.paid)}${o.due?" · Balance on arrival "+KES(o.due):""}</div><div class="mut">Delivering to: ${esc(o.loc||"not set")}</div>
${o.status=="cancelled"&&o.paymentStatus=="received"?`<p>A refund request is awaiting accounts review.</p>`:""}
${["enroute","delivered"].includes(o.status)?`<div class="route"><i></i><b style="left:4%">🏨</b><b style="left:96%">📍</b><b style="left:${4+o.prog*.92}%">🏍️</b></div><div class="mut">Rider: ${esc(o.rider)} · ${P((100-o.prog)/10)} min away</div>`:o.status=="packed"?`<p class="mut">Tracking starts once the gate officer clears your rider.</p>`:""}
${o.status=="delivered"?`<button class="p" data-a="confirm" data-i="${o.id}">I received my order${o.due?" &amp; paid the balance":""}</button>`:""}</div>`).join(""):`<p>No orders yet.</p>`)+`</section>`}
if(S.tab=="chat")return T+`<section class="customer-advisor-background"><div class="chat">${S.chat.map(m=>`<div class="m ${m.b?"b":"u"}">${m.b?m.t:esc(m.t)}</div>`).join("")}</div><div class="row" style="margin-top:8px"><input id="cin" placeholder="Ask about the menu, a price, or your order status" style="flex:1"><button class="p" data-a="chat">Send</button></div><p class="mut">I can check this app’s current menu, prices, availability, preparation times and your own order status. Your preferences are saved in this browser profile. Allergy ingredients and cross-contact are not verified here; please check with the chef. I don’t provide medical advice.</p></section>`;
if(S.tab=="offers")return T+`<h2>Events &amp; offers</h2><div class="grid">${S.offers.map((offer,i)=>{const visual=OFFER_VISUALS[i];if(!visual)return `<div class="card">${esc(offer)}</div>`;const details=String(offer).replace(/^[^,:]+[:,]\s*/,"");return `<article class="card offer-card"><h3>${visual.title}</h3><img src="${visual.image}" alt="${visual.alt}"><p>${esc(details)}</p></article>`}).join("")}</div>`;
return T+`<h2>More from Barizi Bristo</h2><div class="grid">${S.services.map((service,i)=>{const visual=SERVICE_VISUALS[i];if(!visual)return `<div class="card"><b>${esc(service)}</b><p class="mut">Call reception to enquire or book.</p><button data-a="rec" data-i="${esc(service)}">Request a call from reception</button></div>`;return `<article class="card offer-card service-card"><h3>${esc(service)}</h3><img src="${visual.image}" alt="${visual.alt}"><div class="service-card-details"><p class="mut">Call reception to enquire or book.</p><button data-a="rec" data-i="${esc(service)}">Request a call from reception</button></div></article>`}).join("")}</div>`}
function card(m){const off=!m.ok||(S.kitchenClosed&&m.t=="wait");return `<div class="card"><div class="row sp"><b>${m.n}</b><span class="price">${KES(m.p)}</span></div><div>${m.tags.split(",").map(t=>`<span class="tag">${t}</span>`).join("")}</div><div class="row sp" style="margin-top:6px"><span class="tag ${m.t=="ready"?"fast":""}">${m.t=="ready"?"Ready · 10 min":"Cooked in "+m.range}</span>${off?`<span class="tag bad">Unavailable</span>`:`<button data-a="add" data-i="${m.id}">Add</button>`}</div></div>`}
/* CHAT BOT: rule-based, food and diet only */
const REF="I can only help with Barizi menu choices, dietary preferences and preparation times. That’s outside my role, but the chef can help you choose a good meal. 😊";
function advisorProfile(){S.advisorProfile=Object.assign({allergies:[],conditions:[],medications:[],diet:"none",likes:[],dislikes:[],budget:null,history:[],feedback:{}},S.advisorProfile||{});["allergies","conditions","medications","likes","dislikes","history"].forEach(k=>{if(!Array.isArray(S.advisorProfile[k]))S.advisorProfile[k]=[]});if(!S.advisorProfile.feedback||typeof S.advisorProfile.feedback!="object")S.advisorProfile.feedback={};return S.advisorProfile}
function remember(set,value){if(!set.includes(value))set.push(value)}
function advisorMenuMatches(q){
const words=new Set(q.match(/[a-z0-9]+/g)||[]);
return S.menu.map(m=>{
const name=m.n.toLowerCase(),terms=name.match(/[a-z0-9]+/g)||[],matches=terms.filter(w=>w.length>2&&words.has(w)).length;
return {m,matches,exact:q.includes(name)};
}).filter(x=>x.exact||x.matches>0).sort((a,b)=>Number(b.exact)-Number(a.exact)||b.matches-a.matches||b.m.n.length-a.m.n.length);
}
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

if(/\b(i like|prefer|i love)\b/.test(q)){const known=S.menu.map(m=>m.n).find(n=>q.includes(n.toLowerCase()))||S.menu.map(m=>m.n.split(/\s+/)[0].toLowerCase()).find(w=>q.includes(w));if(known){remember(p.likes,known);return "Got it. I’ll give preferred dishes a higher score on future suggestions."}}
if(/\b(i dislike|i don't like|i do not like|no \w+)\b/.test(q)){S.menu.map(m=>m.n).filter(n=>q.includes(n.toLowerCase())).forEach(n=>remember(p.dislikes,n));return "Understood. I’ll avoid dishes you have marked as disliked."}
if(/budget|cheap|affordable|under (kes )?([0-9]+)/.test(q)){const amount=/(?:under (?:kes )?|budget(?: of)?(?: kes)? )(\d+)/.exec(q);p.budget=amount&&Number(amount[1])<900?1:2;return "I’ve noted your budget preference and will score lower-priced dishes more highly."}

const food=/food|meal|eat|diet|hungry|light|protein|fibre|fiber|vegetarian|vegan|sugar|diabet|pressure|cholesterol|weight|energy|iron|allerg|salt|fat|calorie|vitamin|drink|juice|healthy|dish|spicy|stomach|ulcer|pregnan|gym|recommend|suggest|kidney|celiac|gluten|warfarin|statin/.test(q);
if(!food)return "Tell me what matters to you: for example “I’m vegetarian”, “I have a peanut allergy”, “something high in protein”, or “I want a light meal”.";

const candidates=S.menu.filter(m=>m.ok&&(m.t!="wait"||!S.kitchenClosed));
const scored=candidates.map(m=>{
let score=0,why=[];
const name=m.n.toLowerCase(),tags=m.tags.toLowerCase();
if(p.allergies.includes("fish")&&name.includes("tilapia"))score-=100;
if(p.allergies.includes("milk")&&(name.includes("tea")||name.includes("milk")))score-=100;
if(p.allergies.includes("gluten")&&(name.includes("chapati")||name.includes("samosa")))score-=100;
if(p.allergies.includes("egg")&&name.includes("samosa"))score-=100;
if(p.allergies.includes("peanut")&&(tags.includes("peanut")||name.includes("groundnut")))score-=100;
if(p.allergies.includes("soy")&&tags.includes("soy"))score-=100;
if(p.diet=="vegetarian"&&["grilled tilapia","chicken pilau","beef stew"].some(v=>name.includes(v)))score-=100;
if(p.diet=="vegan"&&["tilapia","chicken","beef","tea","pilau"].some(v=>name.includes(v)))score-=100;
if(p.conditions.includes("celiac")&&["chapati","samosa"].some(v=>name.includes(v)))score-=100;
if(p.dislikes.some(d=>name.includes(d.toLowerCase())) )score-=100;
p.likes.forEach(l=>{if(name.includes(l.toLowerCase())){score+=3;why.push("matches something you like")}});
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

const menuMatches=advisorMenuMatches(q),menuMention=menuMatches.length>0;
if(/\b(how long|how much time|preparation time|delivery time|minutes|when ready|how soon|wait)\b/.test(q)){
const found=menuMatches[0]&&menuMatches[0].m;
return found?`${esc(found.n)} takes ${esc(found.range)}. ${found.t=="ready"?"It is marked ready now.":"It is cooked fresh for you."}`:menuMention||/food|meal|dish|menu|delivery|breakfast|lunch|dinner|snack/.test(q)?"Which dish would you like the preparation time for? I can check the current menu.":REF;
}
if(/recipe|how (do|to) (i )?(cook|make|prepare)|ingredients|medical advice|diagnos|treat|medicine|medication|blood pressure|diabet|cholesterol|pregnan|kidney disease|eating disorder|calorie target/.test(q))return "I can’t provide medical or recipe advice. I can only help with Barizi’s listed dishes, preferences and preparation times. For medical or ingredient questions, please check with a clinician or the chef.";
if(/\b(price|cost|how much)\b/.test(q)){
if(menuMatches.length>1&&menuMatches[0].matches==menuMatches[1].matches&&!menuMatches[0].exact)return `Which dish do you mean: ${menuMatches.slice(0,3).map(x=>esc(x.m.n)).join(", ")}?`;
const found=menuMatches[0]&&menuMatches[0].m;
return found?`${esc(found.n)} costs ${KES(found.p)}. ${found.ok&&(found.t!="wait"||!S.kitchenClosed)?`It is available now; ${found.t=="ready"?"ready in about 10 minutes":`preparation is ${esc(found.range)}`}.`:"It is not currently available."}`:"Which dish’s price would you like me to check?";
}
if(/\b(menu|available|availability|in stock)\b/.test(q)){
if(p.allergies.length&&/\b(safe|suitable|recommend|recommendation|suggest)\b/.test(q))return `I’ve saved your allergy note (${esc(p.allergies.join(", "))}). The menu has no verified full ingredient or cross-contact data, so I can’t responsibly label or recommend any dish as allergy-safe. Please ask the chef to confirm before ordering.`;
if(menuMention&&/\b(available|availability|in stock)\b/.test(q)&&!/\b(menu|show|list)\b/.test(q)){
const found=menuMatches[0].m;
return `${esc(found.n)} is ${found.ok&&(found.t!="wait"||!S.kitchenClosed)?"available":"not currently available"}${found.ok&&(found.t!="wait"||!S.kitchenClosed)?`; ${found.t=="ready"?"ready in about 10 minutes":`preparation is ${esc(found.range)}`}`:""}.`;
}
const available=S.menu.filter(m=>m.ok&&(m.t!="wait"||!S.kitchenClosed));
return available.length?`Available now:<br>${available.map(m=>`<b>${esc(m.n)}</b> — ${KES(m.p)}; ${m.t=="ready"?"ready in about 10 minutes":esc(m.range)}.`).join("<br>")}<br><small>Menu labels do not verify ingredients or allergy cross-contact; ask the chef if you need that confirmed.</small>`:"There are no available menu items right now. Please ask the chef.";
}
if(/\b(where|track|status|update|progress)\b.*\b(order|delivery)\b|\b(order|delivery)\b.*\b(status|progress|update)\b/.test(q)){
const own=S.orders.filter(o=>o.customerUsername==sessionUser().id).slice().sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
if(!own.length)return "There are no orders on your account yet. Once you place an order, I can check its status here.";
return own.slice(0,3).map(o=>`<b>${esc(o.id)}</b> — ${esc(st[o.status]||o.status)}. ${o.status=="enroute"?`Rider ${esc(o.rider||"assigned")} is on the way (${Math.round(o.prog||0)}% route progress).`:o.status=="packed"?"Your order is waiting at the gate.":o.status=="delivered"?"Please confirm receipt in Orders & tracking.":""}<br><small>${o.items.map(item=>esc(item.n)).join(", ")}</small>`).join("<br><br>");
}

let profileUpdated=false;
if(/allerg|intoleran/.test(q)){
["peanut","groundnut","milk","dairy","gluten","wheat","egg","fish","soy","shellfish","sesame"].forEach(a=>{if(q.includes(a))remember(p.allergies,a)});
if(!p.allergies.length)return "Please name the allergy you want me to flag, for example peanut, milk, gluten, egg, fish, soy or sesame. I’ll still ask the chef to confirm ingredients and cross-contact.";
profileUpdated=true;
}
if(/\bvegan\b/.test(q)){p.diet="vegan";profileUpdated=true}
else if(/\bvegetarian\b|\bplant[- ]based\b/.test(q)){p.diet="vegetarian";profileUpdated=true}
else if(/\bhalal\b/.test(q)){p.diet="halal";profileUpdated=true}
const negative=/dislike|hate|don't like|do not like|didn't like|did not like/.test(q);
if(/\b(i like|i liked|i love|i loved|i enjoy|i prefer|i dislike|i hate|i don't like|i do not like|i didn't like|i did not like)\b/.test(q)){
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
const food=menuMention||genericRecommendation||/\b(recommend|recommendation|suggest)\b|food|meal|eat|diet|hungry|light|protein|fibre|fiber|vegetarian|vegan|halal|energy|drink|juice|dish|spicy|menu|order|budget|cheap|affordable|fruit|quick|hearty|allerg|intoleran/.test(q);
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
if(S.tab=="users")return T+`<div class="card">
<h2>Staff accounts</h2>
<p>Invite staff through Supabase Auth. They set their own passwords; roles are assigned securely by the server.</p>
<form id="staffInviteForm">
<label>Staff email<br><input id="staffEmail" type="email" autocomplete="email" maxlength="254" required></label>
<p><label>Role<br><select id="staffRole" required><option value="chef">Chef / Kitchen</option><option value="gate">Gate</option><option value="rider">Rider</option><option value="accountant">Accountant</option><option value="admin">Admin</option></select></label></p>
<button class="p" type="submit">Send invitation</button>
</form>
<p id="staffInviteMessage" role="status" aria-live="polite"></p>
<p class="mut">Roles activate only after the invitee accepts the email, creates a password, and signs in. Self-registration always creates a customer account.</p>
<hr>
<h3>Remove other sign-in accounts</h3>
<p class="alert">This removes every Supabase Auth account except the allowlisted owner. It does not erase orders, profiles, menu items, or settings. This action cannot be undone.</p>
<form id="resetAuthForm">
<label>Type <code>DELETE OTHER AUTH USERS</code> to confirm<br><input id="resetAuthConfirmation" autocomplete="off" required></label>
<p><button class="d" type="submit">Remove other Auth accounts</button></p>
</form>
<p id="resetAuthMessage" role="status" aria-live="polite"></p>
</div>`;
if(S.tab=="riders")return T+`<table><tr><th>ID</th><th>Name</th><th>Phone</th><th>Deliveries</th><th>Commission</th></tr>${S.riders.map(r=>`<tr><td>${esc(r.id)}</td><td>${esc(r.n)}</td><td>${esc(r.ph)}</td><td>${r.done}</td><td>${KES(r.done*COMM)}</td></tr>`).join("")}</table><p class="mut">Rider sign-in accounts are created through Supabase Auth and assigned the rider role by an administrator.</p>`;
if(S.tab=="q")return T+(S.queries.length?S.queries.map(q=>`<div class="card" style="margin:6px 0">${esc(q.t)} ${q.custom?`<span class="tag fast">custom</span>`:""}</div>`).join(""):`<p>No customer queries yet.</p>`);
const f=checkFraud();return T+`<div class="row"><div class="card">Orders <b>${S.orders.length}</b></div><div class="card">Active <b>${S.orders.filter(o=>!["done","cancelled"].includes(o.status)).length}</b></div><div class="card">Cancelled <b>${S.orders.filter(o=>o.status=="cancelled").length}</b></div><div class="card">Alerts <b>${f.length}</b></div></div><h3>Alerts</h3>${f.length?f.map(x=>`<div class="alert"><b>${x[0]}</b>: ${x[1]}</div>`).join(""):"<p>All clear.</p>"}`}
/* ACTIONS */
async function act(a,i,el){
const user=sessionUser();if(!user)return;
if(a=="logout"){
saveState();const {error}=await DB.auth.signOut();if(error)throw error;
AUTH_USER=null;location.replace("login.html");return
}
if(user.role=="customer"&&i&&O(i)&&O(i).customerUsername!=user.id){toast("You can only view or update your own orders.");return}
if(a=="ledgerHistory"){const select=$("#ledgerDay"),day=select&&select.value,valid=S.ledger.some(l=>(l.day||"unknown")==day&&day!=localDay(Date.now()));if(valid)requestedLedgerDay=day;render();return}
const o=O(i);
if(a=="add"){S.cart.push({...S.menu.find(m=>m.id==i)});toast("Added to your order")}
if(a=="rm")S.cart.splice(i,1);
if(a=="gps"){S.loc=$("#loc").value;saveState();navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>{S.loc=p.coords.latitude.toFixed(4)+", "+p.coords.longitude.toFixed(4);saveState();render()},()=>toast("GPS blocked. Please type your location.")):0;return}
if(a=="pay"){
S.phone=$("#ph").value;S.loc=$("#loc").value;
if(!S.cart.length){toast("Add at least one menu item first.");return}
if(!S.loc.trim()||S.phone.replace(/\D/g,"").length<9){toast("Add a valid phone number and your location first.");return}
const order=await createRemoteOrder([...S.cart],S.phone,S.loc,$("#cus").value.trim());
S.orders.unshift(order);S.cart=[];S.tab="track";
toast("Order "+order.id+" saved to Supabase. Payment has not been processed.");
if(order.custom){S.customPending=1;S.alerts.push(["Info","Custom note on "+order.id+": "+order.custom])}
}
if(a=="confirm"){o.status="done";const r=S.riders.find(r=>r.n==o.rider);if(r)r.done++;toast("Order "+o.id+" marked complete. Payment is not verified by this app.")}
if(a=="advisorOrder"){if(user.role!="customer"){toast("Only customers can add recommendations to My order.");return}const m=S.menu.find(x=>String(x.id)==String(i)),profile=advisorProfile();if(!m||!m.ok||(S.kitchenClosed&&m.t=="wait")){toast("That dish is no longer available. Please choose another recommendation.");return}if(profile.allergies.length){toast("Please ask the chef to confirm allergy ingredients and cross-contact before ordering.");return}S.cart.push({...m});S.tab="cart";toast("Added to My order. Review your details to continue to order.")}
if(a=="chat"){const v=$("#cin").value.trim();if(!v)return;S.chat.push({t:v});S.chat.push({b:1,t:bot(v)})}
if(a=="rec")toast("Reception will call you about “"+i+"”.");
if(a=="kc")S.kitchenClosed=el.checked;
if(a=="rng")S.menu.find(m=>m.id==i).range=el.value;
if(a=="av")S.menu.find(m=>m.id==i).ok=el.checked?1:0;
if(a=="thumb"){S.customPending=0;toast("👍 Chef approved the custom meal. Quick delivery will follow.")}
if(a=="prep"){o.status="preparing";sms(o,"Chef has started your meal.")}
if(a=="pack"){o.status="packed";sms(o,"Your order was scanned out of the kitchen and is at the gate.")}
if(a=="cancel"){
o.status="cancelled";
if(o.paymentStatus=="received")addLedgerEntry("reversal",o,P(o.paid*.8),"pending");
else toast("Order cancelled. No refund was recorded because no payment is connected.");
}
if(a=="fp"){$("#fp"+i).textContent="Fingerprint OK ✓";$("#fp"+i).className="tag ok";o.fp=1;saveState();return}
if(a=="clear"){if(!o.fp){toast("Rider fingerprint sign-out required first.");return}o.rider=S.riders.find(r=>r.id==$("#rd"+i).value).n;o.status="enroute";o.prog=0;sms(o,"Gate cleared. Rider "+o.rider+" is on the way. Open Tracking.");startTrack(o)}
if(a=="drop"){o.status="delivered";sms(o,"Your order has arrived. Please confirm in the app.")}
if(a=="rvok"){const l=S.ledger[i],order=O(l.order);if(l&&order)addLedgerEntry("reversal decision",order,l.amt,Date.now()-order.paidAt>864e5?"rejected (over 24h)":"approved",l.id)}
if(a=="rvno"){const l=S.ledger[i],order=O(l.order);if(l&&order)addLedgerEntry("reversal decision",order,0,"rejected",l.id)}
if(a=="perm"||a=="adduser"||a=="addrider"){toast("Manage staff accounts and roles through Supabase Auth, not browser-stored passwords.");return}
if(["confirm","prep","pack","cancel","clear","drop"].includes(a)&&o)await persistOrder(o);
if(a=="kc")await persistKitchenSetting();
if(a=="rng"||a=="av")await persistMenuItem(S.menu.find(m=>m.id==i));
saveState();render()
}
document.addEventListener("change",e=>{const t=e.target;if(t.dataset&&t.dataset.a&&(t.type=="checkbox"||t.tagName=="INPUT")&&["kc","rng","av"].includes(t.dataset.a))act(t.dataset.a,t.dataset.i,t).catch(reportActionError)});
function startTrack(o){const iv=setInterval(()=>{if(o.status!="enroute"){clearInterval(iv);return}o.prog=Math.min(100,o.prog+10);persistOrder(o).catch(reportActionError);saveState();if(S.role=="customer"&&S.tab=="track")render()},2000)}
initialize();
