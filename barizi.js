const $=s=>document.querySelector(s),KES=n=>"KES "+Math.round(n).toLocaleString();
const WELCOME_CHAT=[{b:1,t:"Hello! I’m your meal advisor. Tell me what you like and your budget, or ask about a dish’s preparation time. I can note allergy information in this browser profile, but the chef must confirm ingredients and cross-contact."}];
const S={role:"customer",tab:"menu",cart:[],kitchenClosed:false,nid:1001,staffRiders:[],
phone:"",loc:"",
menu:[
{id:1,n:"Grilled tilapia & ugali",t:"wait",p:1200,tags:"protein,fish,low-fat",ok:1,range:"35–45 min"},
{id:2,n:"Chicken pilau",t:"wait",p:950,tags:"rice,spiced,energy",ok:1,range:"30–40 min"},
{id:3,n:"Vegetable stir-fry bowl",t:"wait",p:800,tags:"vegetarian,fibre,light",ok:1,range:"25–35 min"},
{id:4,n:"Beef stew & chapati",t:"wait",p:1100,tags:"iron,protein,hearty",ok:1,range:"40–50 min"},
{id:5,n:"Samosa box (6)",t:"ready",p:600,tags:"snack,quick",ok:1,range:"10 min"},
{id:6,n:"Fresh passion juice",t:"ready",p:300,tags:"drink,vitamin c,light",ok:1,range:"10 min"},
{id:7,n:"Fruit platter",t:"ready",p:550,tags:"fruit,fibre,vitamin,light",ok:1,range:"10 min"},
{id:8,n:"Kenyan tea flask",t:"ready",p:250,tags:"drink,warm",ok:1,range:"10 min"}],
orders:[],payments:[],notifications:[],alerts:[],
users:[],
chat:WELCOME_CHAT.slice(),
offers:["Sunset Buffet Night: Contact reception for current dates, menu and terms.","Pool-side events: Contact reception for the current schedule and availability.","Weekday lunch packages: Contact reception for today's availability and pricing."],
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
let AUTH_USER=null;
let verifiedPhoneNumber="";
let phoneTrustToken="";
let remoteRefreshTimer=null;
let remoteRefreshErrorShown=false;
let staffRiderLoadErrorShown=false;
let checkoutInProgress=false;
function roleKey(role){return Object.keys(ROLE_NAMES).find(k=>ROLE_NAMES[k].toLowerCase()==String(role).toLowerCase()||k==String(role).toLowerCase())||""}
function sessionUser(){return AUTH_USER&&AUTH_USER.role==PAGE?AUTH_USER:null}
function normalizePhone(value){let phone=String(value||"").replace(/\D/g,"");if(phone.startsWith("0"))phone="254"+phone.slice(1);return /^254[17]\d{8}$/.test(phone)?phone:""}
function phoneTrustStorageKey(userId,phone){return `barizi-phone-trust:${userId}:${phone}`}
function getPhoneTrustToken(userId,phone){
try{const token=localStorage.getItem(phoneTrustStorageKey(userId,phone));return /^[a-f0-9]{64}$/.test(token||"")?token:""}
catch(error){console.error("Could not read this browser's saved phone verification.",error);return ""}
}
function savePhoneTrustToken(userId,phone,token){
try{localStorage.setItem(phoneTrustStorageKey(userId,phone),token);return true}
catch(error){console.error("Could not save this browser's phone verification.",error);return false}
}
function clearPhoneTrustToken(userId,phone){
try{localStorage.removeItem(phoneTrustStorageKey(userId,phone))}
catch(error){console.error("Could not clear this browser's saved phone verification.",error)}
}
function loadState(){
try{localStorage.removeItem("barizi-system-state")}
catch(error){console.error("Could not clear obsolete shared Barizi browser data.",error);toast("Old shared browser data could not be cleared.")}
S.users=[];S.role=PAGE;S.tab=PAGE_TABS[PAGE]||"menu"}
function restoreCustomerState(userId){
S.cart=[];S.phone="";S.loc="";S.chat=WELCOME_CHAT.slice();S.advisorProfile=null;
try{
const saved=JSON.parse(localStorage.getItem("barizi-customer-state:"+userId)||"null");
if(!saved||typeof saved!=="object"||Array.isArray(saved))return;
S.cart=Array.isArray(saved.cart)?saved.cart.map(item=>S.menu.find(menu=>String(menu.id)===String(item&&item.id))).filter(Boolean).map(menu=>({...menu})):[];
S.phone=typeof saved.phone==="string"?saved.phone:"";
S.loc=typeof saved.loc==="string"?saved.loc:"";
if(Array.isArray(saved.chat))S.chat=saved.chat.filter(message=>message&&typeof message.t==="string").slice(-50).map(message=>({b:message.b===1?1:0,t:message.t}));
if(saved.advisorProfile&&typeof saved.advisorProfile==="object"&&!Array.isArray(saved.advisorProfile))S.advisorProfile=saved.advisorProfile;
}catch(error){console.error("Could not load this customer's saved browser data.",error);toast("Saved customer preferences could not be loaded.")}
const phone=normalizePhone(S.phone);
phoneTrustToken=phone?getPhoneTrustToken(userId,phone):"";
verifiedPhoneNumber=phoneTrustToken?phone:"";
}
function saveState(){
try{if(!AUTH_USER||AUTH_USER.role!=="customer")return;const cached={cart:S.cart,phone:S.phone,loc:S.loc,chat:S.chat,advisorProfile:S.advisorProfile||null};localStorage.setItem("barizi-customer-state:"+AUTH_USER.id,JSON.stringify(cached))}
catch(error){console.error("Could not save this customer's browser data.",error);toast("Could not save your preferences in this browser.")}
}
loadState();
function mapMenuRow(row){return{id:Number(row.id),n:row.name,t:row.kind,p:Number(row.price),tags:row.tags||"",ok:row.available?1:0,range:row.time_range||""}}
function mapOrderRow(row){
return{id:row.order_number||row.id,dbId:row.id,items:(row.order_items||[]).map(item=>({n:item.item_name,p:Number(item.unit_price),t:item.item_kind||"wait",quantity:Number(item.quantity)})),total:Number(row.total_amount)||0,paid:Number(row.amount_paid)||0,due:Math.max(0,Number(row.total_amount)-Number(row.amount_paid)),status:row.status,phone:row.phone||"",loc:row.delivery_address||"",custom:row.special_request||"",prog:Number(row.progress)||0,rider:row.rider_name||"",assignedRiderId:row.assigned_rider_id||"",refundStatus:row.refund_status||"not_required",refundReference:row.refund_reference||"",inAppNotificationsEnabled:Boolean(row.in_app_notifications_enabled),createdAt:Date.parse(row.created_at),customerUsername:row.customer_id,customerName:row.customer_display_name||"Customer",paymentStatus:row.payment_status||"not_integrated"}
}
async function loadRemoteState(){
const results=await Promise.all([
DB.from("menu_items").select("id,name,kind,price,tags,available,time_range").order("id"),
DB.from("restaurant_settings").select("kitchen_closed").eq("id",true).single(),
DB.from("orders").select("id,order_number,customer_id,status,delivery_address,total_amount,created_at,phone,special_request,amount_due_now,balance_due,payment_status,amount_paid,refund_status,refund_reference,in_app_notifications_enabled,assigned_rider_id,customer_display_name,rider_name,progress,order_items(item_name,item_kind,quantity,unit_price)").order("created_at",{ascending:false}),
DB.from("barizi_notifications").select("id,order_id,event_key,title,message,created_at,read_at").order("created_at",{ascending:false}).limit(50)
]);
for(const result of results)if(result.error)throw result.error;
S.menu=results[0].data.map(mapMenuRow);
S.kitchenClosed=Boolean(results[1].data.kitchen_closed);
S.orders=results[2].data.map(mapOrderRow);
S.notifications=results[3].data;
if(["admin","accountant"].includes(AUTH_USER&&AUTH_USER.role)){
const {data:payments,error}=await DB.from("barizi_mpesa_payments").select("order_id,stage,amount,phone,status,receipt_number,result_description,created_at,completed_at,orders(order_number)").order("created_at",{ascending:false});
if(error)throw error;
S.payments=payments;
}else S.payments=[];
}
async function createRemoteOrder(items,phone,loc,custom,notificationsEnabled,trustedDeviceToken){
const {data:orderId,error}=await DB.rpc("place_barizi_order_with_notifications",{
p_items:items.map(item=>({item_id:item.id,quantity:1})),
p_phone:normalizePhone(phone),
p_delivery_address:loc,
p_special_request:custom,
p_in_app_notifications_enabled:notificationsEnabled,
p_trusted_device_token:trustedDeviceToken
});
if(error)throw error;
return orderId;
}
async function apiPost(path,payload){
const {data,error}=await DB.auth.getSession();
if(error)throw error;
if(!data.session)throw new Error("Your session expired. Sign in again.");
const response=await fetch(path,{
method:"POST",
headers:{"Content-Type":"application/json",Authorization:`Bearer ${data.session.access_token}`},
body:JSON.stringify(payload)
});
let result;
try{result=await response.json()}catch{throw new Error("The server returned an unreadable response.")}
if(!response.ok)throw new Error(result.error||"The server could not complete this request.");
return result;
}
async function loadStaffRiders(){
const result=await apiPost("/api/staff-provision",{action:"list-riders"});
S.staffRiders=result.riders||[];
}
async function loadStaffRidersSafely(){
try{
await loadStaffRiders();
staffRiderLoadErrorShown=false;
}catch(error){
console.error("Could not load rider accounts; continuing without rider assignment data.",error);
S.staffRiders=[];
if(!staffRiderLoadErrorShown)toast("Your dashboard is available, but rider accounts couldn't be loaded. Rider assignment is temporarily unavailable; contact the administrator.");
staffRiderLoadErrorShown=true;
}
}
async function transitionOrder(order,action,extra){
const result=await apiPost("/api/order-transition",{
orderId:order.dbId,
action,
...(extra||{})
});
await loadRemoteState();
render();
return result.order;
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
if(!user){window.bariziNavigateWithinSystem("login.html",true);return}
const {data:profile,error:profileError}=await DB.from("profiles").select("display_name,username").eq("id",user.id).maybeSingle();
if(profileError)throw profileError;
if(!profile)throw new Error("Your account profile was not found. Please contact the system administrator.");
const role=roleKey(user.app_metadata&&user.app_metadata.barizi_role||"customer")||"customer";
AUTH_USER={id:user.id,email:user.email,username:profile.username||user.email,name:profile.display_name||(user.user_metadata&&user.user_metadata.display_name)||user.email,role};
if(role!==PAGE){window.bariziNavigateWithinSystem(PAGE_TABS[role]?role+".html":"customer.html",true);return}
S.role=role;
await loadRemoteState();
if(role==="customer")restoreCustomerState(user.id);
if(role==="gate"||role==="admin")await loadStaffRidersSafely();
render();
if(!remoteRefreshTimer)remoteRefreshTimer=setInterval(()=>{
const activeElement=document.activeElement;
if(document.visibilityState==="hidden"||
   (PAGE==="customer"&&S.tab==="cart")||
   (activeElement&&/^(INPUT|TEXTAREA|SELECT)$/.test(activeElement.tagName)))return;
loadRemoteState().then(()=>{
if(PAGE==="gate"||PAGE==="admin")return loadStaffRidersSafely();
}).then(()=>{
remoteRefreshErrorShown=false;
render();
}).catch(error=>{
console.error("Could not refresh Barizi data.",error);
if(!remoteRefreshErrorShown)toast("We couldn't refresh your data. Check your connection and try again. If it continues, refresh the page and sign in again if asked.");
remoteRefreshErrorShown=true;
});
},15000);
}catch(error){
console.error("Could not initialize Barizi from Supabase.",error);
showDataLoadError();
}
}
const P=s=>Math.round(s);
function esc(value){return String(value==null?"":value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toast(m){const d=document.createElement("div");d.textContent=m;$("#toast").append(d);setTimeout(()=>d.remove(),4200)}
function showDataLoadError(){
const app=$("#app");if(!app)return;
app.innerHTML=`<section class="card alert" role="alert" aria-labelledby="dataLoadErrorTitle">
<h2 id="dataLoadErrorTitle">We couldn't load your data</h2>
<p>Your account or order information is temporarily unavailable. This message does not mean your account or orders were deleted.</p>
<p>Try these steps:</p>
<ol><li>Check your internet connection, then choose <b>Try again</b>.</li><li>If the problem continues, choose <b>Sign in again</b> and use your Barizi account.</li><li>If you still cannot access the system, contact the restaurant administrator and share when it happened. Do not send your password or SMS code.</li></ol>
<div class="row"><button id="retryDataLoad" type="button">Try again</button><button id="signInAgain" type="button">Sign in again</button></div>
<p id="dataLoadHelp" role="status" aria-live="polite"></p>
</section>`;
$("#retryDataLoad").onclick=()=>window.location.reload();
$("#signInAgain").onclick=async()=>{
const button=$("#signInAgain"),message=$("#dataLoadHelp");
button.disabled=true;
try{
const {error}=await DB.auth.signOut({scope:"local"});
if(error)throw error;
window.bariziNavigateWithinSystem("login.html",true);
}catch(error){
console.error("Could not clear the saved sign-in from the data-load error screen.",error);
message.textContent="We couldn't clear the saved sign-in. Close this tab and reopen Barizi. If the problem continues, clear this site's saved browser data and sign in again.";
button.disabled=false;
}
};
}
function reportActionError(error){
console.error("Barizi action failed.",error);
const message=String(error&&error.message||"");
const safeBusinessMessage=/^(A payment request is already|Choose |Enter |Only |Sign in is required|The code |The kitchen|The phone|This order|Unsupported |The selected account|Verify this phone|Wait one minute|One or more )/i.test(message);
toast(safeBusinessMessage?message:"We couldn't complete that request. Check your connection and try again. If prompted, sign in again. For an order or payment, check Orders & tracking before retrying.");
loadRemoteState().then(render).catch(loadError=>console.error("Could not reload Barizi data after an action failed.",loadError));
}
function nav(user){const n=$("#roles"),canOpenNotifications=user&&["customer","accountant","admin"].includes(user.role),unread=S.notifications.filter(notification=>!notification.read_at).length;n.innerHTML=user?`<span>Signed in as ${esc(user.name)} · ${esc(ROLE_NAMES[PAGE])}</span>${canOpenNotifications?`<button data-a="openNotifications">Notifications${unread?` (${unread})`:""}</button>`:""}<button data-a="logout">Sign out</button>`:"";n.onclick=e=>{const action=e.target.closest("[data-a]");if(!action)return;if(action.dataset.a=="logout"){act("logout").catch(reportActionError);return}if(action.dataset.a=="openNotifications"){S.tab=user.role=="customer"?"track":"notifications";render()}}}
const tabs=(l)=>`<div class="tabs">${l.map(x=>`<button class="${S.tab==x[0]?"on":""}" data-t="${x[0]}">${x[1]}</button>`).join("")}</div>`;
const O=id=>S.orders.find(o=>o.id==id),st={awaiting_payment:"Waiting for STK payment",placed:"Paid; sent to kitchen",preparing:"Being prepared",packed:"Packed; waiting at gate",enroute:"On the way",arrived:"Rider arrived",delivered:"Delivered; confirm receipt",done:"Completed",cancelled:"Cancelled by kitchen"};
function notificationPanel(notifications,emptyText){return `<section class="card"><h3>In-app notifications</h3>${notifications.length?notifications.map(notification=>`<article class="card" style="margin:8px 0"><div class="row sp"><b>${esc(notification.title)}</b><span class="tag ${notification.read_at?"":"fast"}">${notification.read_at?"Read":"New"}</span></div><p>${esc(notification.message)}</p><p class="mut">${esc(new Date(notification.created_at).toLocaleString())}</p>${notification.read_at?"":`<button data-a="readNotification" data-i="${esc(notification.id)}">Mark read</button>`}</article>`).join(""):`<p class="mut">${esc(emptyText)}</p>`}</section>`}
function checkFraud(){const f=[];const by={};
S.orders.filter(o=>o.paymentStatus=="partial"||o.paymentStatus=="received").forEach(o=>{by[o.phone]=(by[o.phone]||0)+1;if(o.total>15000)f.push(["Review","Large paid order "+o.id+" ("+KES(o.total)+") needs staff review"])});
Object.entries(by).forEach(([phone,count])=>{if(phone&&count>=4)f.push(["Review","Phone "+phone+" has "+count+" paid orders; verify the activity with the customer"])});
return f}
function syncPhoneVerificationUI(){
const phoneInput=$("#ph");if(!phoneInput)return;
const phone=normalizePhone(phoneInput.value);
if(phone!==verifiedPhoneNumber){
phoneTrustToken=phone&&AUTH_USER?getPhoneTrustToken(AUTH_USER.id,phone):"";
verifiedPhoneNumber=phoneTrustToken?phone:"";
}
const trusted=Boolean(phone&&phone===verifiedPhoneNumber&&phoneTrustToken);
const controls=$("#phoneVerificationControls");if(controls)controls.hidden=trusted;
const message=$("#phoneVerificationMessage");
if(message)message.textContent=trusted?"This browser is verified for this account and phone.":"Verify this phone number before placing the order.";
const placeOrder=$('[data-a="pay"]');if(placeOrder)placeOrder.disabled=!trusted;
}
function render(){const user=sessionUser(),a=$("#app");if(!user){window.bariziNavigateWithinSystem("login.html",true);return}nav(user);a.innerHTML=({customer:vCust,chef:vChef,gate:vGate,rider:vRider,accountant:vAcc,admin:vAdmin})[PAGE]();
a.onclick=ev=>{const t=ev.target.closest("button");if(!t)return;if(t.dataset.t){S.tab=t.dataset.t;render()}else if(t.dataset.a){act(t.dataset.a,t.dataset.i,t).catch(reportActionError)}};
const phoneInput=$("#ph");
if(phoneInput){phoneInput.oninput=()=>{S.phone=phoneInput.value;syncPhoneVerificationUI()};syncPhoneVerificationUI()}
const locationInput=$("#loc");
if(locationInput)locationInput.oninput=()=>{S.loc=locationInput.value};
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
body:JSON.stringify({action:"invite",email:$("#staffEmail").value,name:$("#staffName").value,role:$("#staffRole").value})
});
const result=await response.json();
if(!response.ok)throw new Error(result.error||"Could not send the staff invitation.");
message.textContent=result.message;inviteForm.reset();
}catch(error){
console.error("Could not invite Barizi staff member.",error);
message.textContent="We couldn't send the invitation. Check the email and your connection, then try again. If it continues, contact the administrator.";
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
const partialDeletion=String(error&&error.message||"").match(/^Deleted \d+ other Auth account\(s\), but another account could not be removed\./);
message.textContent=partialDeletion?error.message:"We couldn't complete the account reset. Check the current account list before retrying, and contact the owner administrator if the problem continues.";
}finally{button.disabled=false}
};
const c=$("#cin");if(c)c.onkeydown=e=>{if(e.key=="Enter")act("chat").catch(reportActionError)};const l=$(".chat");if(l)l.scrollTop=1e5}
/* CUSTOMER */
function vCust(){const phoneVerified=Boolean(phoneTrustToken&&verifiedPhoneNumber===normalizePhone(S.phone));const T=tabs([["menu","Menu"],["cart","My order ("+S.cart.length+")"],["track","Orders & tracking"],["chat","Ask the diet assistant"],["offers","Events & offers"],["more","Other services"]]);
if(S.tab=="menu")return T+`<section class="customer-menu-background">`+(S.kitchenClosed?`<p class="alert">Kitchen is on partial closure. Wait-up dishes may be limited.</p>`:"")+`<h2>Ready now · 10-minute delivery</h2><div class="grid">${S.menu.filter(m=>m.t=="ready").map(card).join("")}</div><h2>Wait-up menu · cooked for you</h2><p class="mut">Orders are sent to the kitchen only after Safaricom confirms the STK payment. Wait-up dishes require 80% upfront and the remaining 20% by STK at delivery.</p><div class="grid">${S.menu.filter(m=>m.t=="wait").map(card).join("")}</div></section>`;
if(S.tab=="cart"){const tot=S.cart.reduce((s,c)=>s+c.p,0),w=S.cart.some(c=>c.t=="wait"),wt=S.cart.filter(c=>c.t=="wait").reduce((s,c)=>s+c.p,0),pay=P(S.cart.reduce((s,c)=>s+(c.t=="wait"?c.p*.8:c.p),0));
return T+`<section class="customer-order-background">`+(S.cart.length?`<div class="card">${S.cart.map((c,i)=>`<div class="row sp"><span>${esc(c.n)} <span class="tag ${c.t=="ready"?"fast":""}">${c.t=="ready"?"10 min":esc(c.range)}</span></span><span>${KES(c.p)} <button type="button" data-a="rm" data-i="${i}">Remove</button></span></div>`).join("")}<hr><p>Order total <b>${KES(tot)}</b><br>STK deposit now <b>${KES(pay)}</b>${w?`<br>Remaining 20% of wait-up dishes by STK at delivery <b>${KES(wt*.2)}</b>`:""}</p>
<label>Verified Kenyan mobile number for M-Pesa STK and phone verification<br><input id="ph" type="tel" autocomplete="tel" value="${esc(S.phone)}" placeholder="07XXXXXXXX or +2547XXXXXXXX" required></label>
<div id="phoneVerificationControls" ${phoneVerified?"hidden":""}>
<p><button type="button" data-a="sendPhoneCode">Send phone verification code by SMS</button></p>
<label>6-digit phone verification code<br><input id="phoneCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"></label>
<p><button type="button" data-a="verifyPhoneCode">Verify phone</button></p>
</div>
<p id="phoneVerificationMessage" role="status" aria-live="polite">${phoneVerified?"This browser is verified for this account and phone.":"Verify your phone before placing the order."}</p>
<p><label>Delivery location<br><input id="loc" value="${esc(S.loc)}" placeholder="Type your location or use GPS" size="30"></label> <button data-a="gps">Use my GPS</button></p>
<label>Special request (custom meal goes to chef)<br><input id="cus" size="36" placeholder="e.g. no pepper, less salt"></label>
<p><label><input id="inAppNotifications" type="checkbox"> Send me in-app notifications about this order’s payment and status changes.</label></p>
<p class="mut">Notifications appear in Barizi while you are signed in. Phone verification is the only Barizi SMS; Safaricom may send its own STK payment confirmation SMS. The kitchen receives an order only after Safaricom confirms payment. No cash or card payments are accepted.</p>
<button class="p" data-a="pay" ${phoneVerified?"":"disabled"}>Place order &amp; request STK · ${KES(pay)}</button></div>`:`<p>Your order is empty. Pick something from the menu.</p>`)+"</section>"}
if(S.tab=="track"){const own=S.orders.filter(o=>o.customerUsername==sessionUser().id);return T+notificationPanel(S.notifications,"No in-app updates yet.")+`<section class="customer-tracking-background">`+(own.length?own.map(o=>{const paymentText=o.paymentStatus=="received"?"Paid by STK":o.paymentStatus=="partial"?"STK deposit paid; balance due at delivery":o.paymentStatus=="pending_initial"?"Awaiting STK deposit":"Payment not confirmed";return `<div class="card" style="margin-bottom:10px"><div class="row sp"><b>Order ${esc(o.id)}</b><span class="tag ${o.status=="cancelled"?"bad":"ok"}">${st[o.status]||esc(o.status)}</span></div><div class="mut">${o.items.map(i=>esc(i.n)).join(", ")} · ${paymentText} · Paid ${KES(o.paid)}${o.due?` · Remaining ${KES(o.due)}`:""}</div><div class="mut">Delivering to: ${esc(o.loc||"not set")}</div>
${o.status=="awaiting_payment"?`<p>Approve the M-Pesa STK prompt on ${esc(o.phone)}. The kitchen will receive the order after Safaricom confirms payment.</p><button class="p" data-a="initialStk" data-i="${esc(o.id)}">Request STK deposit again</button>`:""}
${o.status=="arrived"&&o.due?`<p>Your rider has arrived. Pay the remaining balance using the STK prompt sent by the rider.</p>`:""}
${o.refundStatus=="manual_review"?`<p class="alert">Accounts is reviewing the M-Pesa refund. Refunds are not automatic.</p>`:""}
${o.refundStatus=="processed"?`<p>Refund reference: ${esc(o.refundReference)}</p>`:""}
${o.status=="enroute"||o.status=="arrived"?`<p class="mut">Rider: ${esc(o.rider)} · Delivery status updates refresh automatically.</p>`:o.status=="packed"?`<p class="mut">Your paid order is packed and waiting at the gate.</p>`:""}
${o.status=="delivered"?`<button class="p" data-a="confirm" data-i="${esc(o.id)}">I received my order</button>`:""}</div>`}).join(""):`<p>No orders yet.</p>`)+`</section>`}
if(S.tab=="chat")return T+`<section class="customer-advisor-background"><div class="chat">${S.chat.map(m=>`<div class="m ${m.b?"b":"u"}">${m.b?m.t:esc(m.t)}</div>`).join("")}</div><div class="row" style="margin-top:8px"><input id="cin" placeholder="Ask about the menu, a price, or your order status" style="flex:1"><button class="p" data-a="chat">Send</button></div><p class="mut">I can check this app’s current menu, prices, availability, preparation times and your own order status. Your preferences are saved in this browser profile. Allergy ingredients and cross-contact are not verified here; please check with the chef. I don’t provide medical advice.</p></section>`;
if(S.tab=="offers")return T+`<h2>Events &amp; offers</h2><div class="grid">${S.offers.map((offer,i)=>{const visual=OFFER_VISUALS[i];if(!visual)return `<div class="card">${esc(offer)}</div>`;const details=String(offer).replace(/^[^,:]+[:,]\s*/,"");return `<article class="card offer-card"><h3>${visual.title}</h3><img src="${visual.image}" alt="${visual.alt}"><p>${esc(details)}</p></article>`}).join("")}</div>`;
return T+`<h2>More from Barizi Bristo</h2><div class="grid">${S.services.map((service,i)=>{const visual=SERVICE_VISUALS[i];if(!visual)return `<div class="card"><b>${esc(service)}</b><p class="mut">Contact reception directly to enquire or book.</p></div>`;return `<article class="card offer-card service-card"><h3>${esc(service)}</h3><img src="${visual.image}" alt="${visual.alt}"><div class="service-card-details"><p class="mut">Contact reception directly to enquire or book.</p></div></article>`}).join("")}</div>`}
function card(m){const off=!m.ok||(S.kitchenClosed&&m.t=="wait");return `<div class="card"><div class="row sp"><b>${esc(m.n)}</b><span class="price">${KES(m.p)}</span></div><div>${m.tags.split(",").map(t=>`<span class="tag">${esc(t)}</span>`).join("")}</div><div class="row sp" style="margin-top:6px"><span class="tag ${m.t=="ready"?"fast":""}">${m.t=="ready"?"Ready · 10 min":"Cooked in "+esc(m.range)}</span>${off?`<span class="tag bad">Unavailable</span>`:`<button data-a="add" data-i="${m.id}">Add</button>`}</div></div>`}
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
if(time)return `${esc(time.n)} takes about ${esc(time.range)}. ${time.t=="ready"?"It is ready now.":"It is cooked fresh for you."}`;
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
let intro=p.conditions.length||p.allergies.length? "Based on your remembered preferences and safety checks": "Here are my top picks";
let r=intro+":";
r+=scored.map((x,i)=>{const m=x.m,detail=x.why.length?x.why.join(" and "):("suitable for your request");return `<br>${i+1}. <b>${esc(m.n)}</b> — ${KES(m.p)}; ${esc(detail)}. ${m.t=="ready"?"Ready for 10-minute delivery.":"Time range: "+esc(m.range)+"."}`}).join("");
if(p.conditions.includes("diabetes")||p.conditions.includes("hypertension")||p.conditions.includes("ckd"))r+="<br><br><b>Safety note:</b> this is general food guidance; confirm restrictions with a clinician or dietitian.";
if(/pregnan/.test(q)||/eating disorder|calorie/.test(q))r+="<br><br><b>Please confirm with a clinician:</b> pregnancy and eating-disorder needs require individual professional advice.";
if(/allerg|no |without|less|extra|custom|add/.test(q))r+="<br>Add this as a special request when you place the order so the kitchen can review it. Ask the chef to confirm allergens and cross-contact.";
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
saveState();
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
function vChef(){const T=tabs([["orders","Orders"],["menu","Menu & availability"]]),queue=S.orders.filter(o=>["placed","preparing"].includes(o.status)&&["partial","received"].includes(o.paymentStatus));
if(S.tab=="menu")return T+`<label class="row"><input type="checkbox" data-a="kc" ${S.kitchenClosed?"checked":""}> Kitchen partial closure (hides wait-up menu from customers)</label><div class="scroll"><table><tr><th>Dish</th><th>Type</th><th>Time range</th><th>Available</th></tr>${S.menu.map(m=>`<tr><td>${esc(m.n)}</td><td>${esc(m.t)}</td><td><input size="9" value="${esc(m.range)}" data-a="rng" data-i="${m.id}"></td><td><input type="checkbox" ${m.ok?"checked":""} data-a="av" data-i="${m.id}"></td></tr>`).join("")}</table></div>`;
return T+(queue.length?queue.map(o=>`<div class="card" style="margin:10px 0"><div class="row sp"><b>${esc(o.id)}</b><span class="tag">${st[o.status]}</span></div><div class="mut">${o.items.map(i=>esc(i.n)).join(", ")}${o.custom?" · NOTE: "+esc(o.custom):""}</div><p class="mut">Payment confirmed · ${KES(o.paid)} received${o.due?` · ${KES(o.due)} remains due by STK at delivery`:""}</p><div class="row" style="margin-top:6px">
${o.status=="placed"?`<button class="p" data-a="prep" data-i="${esc(o.id)}">Start preparing</button>`:""}
${o.status=="preparing"?`<button class="p" data-a="pack" data-i="${esc(o.id)}">Pack &amp; send to gate</button>`:""}
${["placed","preparing"].includes(o.status)?`<button class="d" data-a="cancel" data-i="${esc(o.id)}">Cancel order</button>`:""}</div></div>`).join(""):`<p>No paid orders are waiting for the kitchen.</p>`)}
/* GATE */
function vGate(){const l=S.orders.filter(o=>o.status=="packed");return `<h2>Gate dispatch</h2><p class="mut">Assign an active Supabase rider account to each packed, paid order. Only that authenticated rider can update its delivery.</p>${l.length?l.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> · ${o.items.map(i=>esc(i.n)).join(", ")}<p class="mut">STK payment confirmed · ${KES(o.paid)} received${o.due?` · balance ${KES(o.due)} due at delivery`:""}</p><div class="row" style="margin-top:6px"><select id="rd${esc(o.dbId)}" required><option value="">Choose an active rider</option>${S.staffRiders.map(r=>`<option value="${esc(r.id)}">${esc(r.name)} · ${esc(r.email)}</option>`).join("")}</select><button class="p" data-a="dispatch" data-i="${esc(o.id)}"${S.staffRiders.length?"":" disabled"}>Assign &amp; dispatch</button></div></div>`).join(""):`<p>Nothing waiting at the gate.</p>`}${S.staffRiders.length?"":`<p class="alert">No active rider accounts are available. An administrator must invite a staff member with the rider role.</p>`}`}
/* RIDER */
function vRider(){const user=sessionUser(),jobs=S.orders.filter(o=>o.assignedRiderId==user.id&&["enroute","arrived"].includes(o.status));return `<h2>Rider app · ${esc(user.name)}</h2><p class="mut">Only orders assigned to your authenticated rider account appear here.</p><h3>My deliveries</h3>${jobs.length?jobs.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> · ${o.items.map(i=>esc(i.n)).join(", ")}<p>${esc(o.loc||"Customer location")} · ${st[o.status]}</p><p class="mut">STK paid ${KES(o.paid)}${o.due?` · remaining ${KES(o.due)}`:""}</p>${o.status=="enroute"?`<button class="p" data-a="arrive" data-i="${esc(o.id)}">Mark arrival at customer</button>`:""}${o.status=="arrived"&&o.paymentStatus=="partial"?`<button class="p" data-a="balanceStk" data-i="${esc(o.id)}">Request remaining STK payment</button>`:""}${o.status=="arrived"&&o.paymentStatus=="received"?`<button class="p" data-a="deliver" data-i="${esc(o.id)}">Confirm paid handoff</button>`:""}</div>`).join(""):`<p>No deliveries are assigned to your account.</p>`}`}
/* ACCOUNTANT */
function vAcc(){const T=tabs([["ledger","Ledger"],["rev","Reversals"],["notifications","Notifications"],["ai","AI fraud watch"]]);
if(S.tab=="rev"){const refunds=S.orders.filter(o=>o.refundStatus=="manual_review");return T+(refunds.length?`<p class="mut">Issue the customer refund through your Safaricom business channel first, then record its M-Pesa receipt below. Refunds are not automatic.</p><table><tr><th>Order</th><th>Customer</th><th>Refund review</th><th>Action</th></tr>${refunds.map(o=>`<tr><td>${esc(o.id)}</td><td>${esc(o.customerName)}</td><td>${KES(o.paid)} received</td><td><button class="p" data-a="refundProcessed" data-i="${esc(o.id)}">Record processed refund</button></td></tr>`).join("")}</table>`:`<p>No refunds are awaiting accounts review.</p>`)};
if(S.tab=="notifications")return T+notificationPanel(S.notifications,"No in-app payment notifications yet.");
if(S.tab=="ai"){const f=checkFraud();return T+`<h2>Order activity review</h2><p class="mut">Simple review flags only: large paid orders and repeated verified-phone activity. These are not an automated fraud determination.</p>${f.length?f.map(x=>`<div class="alert"><b>${x[0]}</b>: ${x[1]}</div>`).join(""):`<p>No activity flags detected.</p>`}`}
const successful=S.payments.filter(p=>p.status=="succeeded"),total=successful.reduce((sum,p)=>sum+Number(p.amount),0),pending=S.payments.filter(p=>p.status=="pending").length;
return T+`<div class="row"><div class="card">Confirmed M-Pesa receipts <b>${KES(total)}</b></div><div class="card">Successful transactions <b>${successful.length}</b></div><div class="card">Pending STK requests <b>${pending}</b></div></div>${mpesaPaymentsTable(S.payments)}`}
/* ADMIN */
function mpesaPaymentsTable(payments){return payments.length?`<div class="scroll"><table><thead><tr><th>Time</th><th>Order</th><th>Stage</th><th>Phone</th><th>Amount</th><th>M-Pesa receipt</th><th>Status</th><th>Provider result</th></tr></thead><tbody>${payments.map(p=>`<tr><td>${p.completed_at?esc(new Date(p.completed_at).toLocaleString()):esc(new Date(p.created_at).toLocaleString())}</td><td>${esc(p.orders&&p.orders.order_number||p.order_id)}</td><td>${esc(p.stage)}</td><td>${esc(p.phone)}</td><td>${KES(p.amount)}</td><td>${esc(p.receipt_number||"-")}</td><td>${esc(p.status)}</td><td>${esc(p.result_description||"-")}</td></tr>`).join("")}</tbody></table></div>`:`<p>No M-Pesa attempts have been recorded.</p>`}
function vAdmin(){const T=tabs([["over","Overview"],["users","Users & rights"],["riders","Riders"],["q","Advisor activity"],["ledger","Transaction ledger"],["notifications","Notifications"]]);
if(S.tab=="ledger")return T+`<h2>Safaricom M-Pesa transaction ledger</h2><p class="mut">Entries are recorded from server-side STK callbacks; failed and pending attempts are shown separately from confirmed receipts.</p>${mpesaPaymentsTable(S.payments)}`;
if(S.tab=="notifications")return T+notificationPanel(S.notifications,"No in-app payment notifications yet.");
if(S.tab=="users")return T+`<div class="card">
<h2>Staff accounts</h2>
<p>Invite staff through Supabase Auth. They set their own passwords; roles are assigned securely by the server.</p>
<form id="staffInviteForm">
<label>Staff name<br><input id="staffName" maxlength="80" autocomplete="name" required></label>
<p>
<label>Staff email<br><input id="staffEmail" type="email" autocomplete="email" maxlength="254" required></label>
</p>
<p><label>Role<br><select id="staffRole" required><option value="chef">Chef / Kitchen</option><option value="gate">Gate</option><option value="rider">Rider</option><option value="accountant">Accountant</option><option value="admin">Admin</option></select></label></p>
<button class="p" type="submit">Send invitation</button>
</form>
<p id="staffInviteMessage" role="status" aria-live="polite"></p>
<p class="mut">Roles activate only after the invitee accepts the email, creates a password, and signs in. Self-registration always creates a customer account.</p>
<hr>
<h3>Remove other sign-in accounts</h3>
<p class="alert">This removes every Supabase Auth account except the allowlisted owner and deletes the associated profiles. Order records and items are retained, with customer access detached. Menu items and settings are unchanged. This action cannot be undone.</p>
<form id="resetAuthForm">
<label>Type <code>DELETE OTHER AUTH USERS</code> to confirm<br><input id="resetAuthConfirmation" autocomplete="off" required></label>
<p><button class="d" type="submit">Remove other Auth accounts</button></p>
</form>
<p id="resetAuthMessage" role="status" aria-live="polite"></p>
</div>`;
if(S.tab=="riders")return T+`<h2>Active rider accounts</h2><table><tr><th>Name</th><th>Email</th></tr>${S.staffRiders.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td></tr>`).join("")||"<tr><td colspan=\"2\">No active rider accounts.</td></tr>"}</table><p class="mut">These are real invited Supabase Auth accounts with the active rider role.</p>`;
if(S.tab=="q")return T+`<p class="alert">Advisor questions are not delivered to staff. This page does not provide a shared customer-support inbox.</p>`;
const f=checkFraud();return T+`<div class="row"><div class="card">Orders <b>${S.orders.length}</b></div><div class="card">Active <b>${S.orders.filter(o=>!["done","cancelled"].includes(o.status)).length}</b></div><div class="card">Cancelled <b>${S.orders.filter(o=>o.status=="cancelled").length}</b></div><div class="card">Alerts <b>${f.length}</b></div></div><h3>Alerts</h3>${f.length?f.map(x=>`<div class="alert"><b>${x[0]}</b>: ${x[1]}</div>`).join(""):"<p>All clear.</p>"}`}
/* ACTIONS */
async function act(a,i,el){
const user=sessionUser();if(!user)return;
if(a=="logout"){
saveState();const {error}=await DB.auth.signOut();if(error)throw error;
AUTH_USER=null;window.bariziNavigateWithinSystem("login.html",true);return
}
if(a=="readNotification"){
const {error}=await DB.from("barizi_notifications").update({read_at:new Date().toISOString()}).eq("id",i);
if(error)throw error;
await loadRemoteState();render();return
}
if(user.role=="customer"&&i&&O(i)&&O(i).customerUsername!=user.id){toast("You can only view or update your own orders.");return}
const o=O(i);
if(a=="add"){S.cart.push({...S.menu.find(m=>m.id==i)});toast("Added to your order")}
if(a=="rm")S.cart.splice(i,1);
if(a=="gps"){S.loc=$("#loc").value;saveState();navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>{S.loc=p.coords.latitude.toFixed(4)+", "+p.coords.longitude.toFixed(4);saveState();render()},()=>toast("GPS blocked. Please type your location.")):0;return}
if(a=="sendPhoneCode"){
const phone=$("#ph").value;
if(!normalizePhone(phone)){toast("Enter a valid Kenyan mobile number.");return}
S.phone=phone;saveState();
const result=await apiPost("/api/phone-verification",{action:"send-code",phone});
$("#phoneVerificationMessage").textContent=result.message;
toast(result.message);return
}
if(a=="verifyPhoneCode"){
const phone=$("#ph").value,code=$("#phoneCode").value.trim();
if(!normalizePhone(phone)){toast("Enter a valid Kenyan mobile number.");return}
const result=await apiPost("/api/phone-verification",{action:"verify-code",phone,code});
if(!/^[a-f0-9]{64}$/.test(result.trustedDeviceToken||""))throw new Error("Phone verification succeeded, but this browser could not be trusted. Please try again.");
phoneTrustToken=result.trustedDeviceToken;
verifiedPhoneNumber=result.phone;
const saved=savePhoneTrustToken(user.id,result.phone,phoneTrustToken);
$("#phoneVerificationMessage").textContent=result.message;
syncPhoneVerificationUI();
toast(saved?result.message:"Phone verified for this session. Browser storage is unavailable, so you may need another SMS code next time.");return
}
if(a=="pay"){
if(checkoutInProgress)return;
S.phone=$("#ph").value;S.loc=$("#loc").value;
if(!S.cart.length){toast("Add at least one menu item first.");return}
if(verifiedPhoneNumber!==normalizePhone(S.phone)||!phoneTrustToken){toast("Verify the phone number by SMS before placing the order.");return}
if(!S.loc.trim()){toast("Add your delivery location first.");return}
checkoutInProgress=true;
if(el)el.disabled=true;
try{
const orderId=await createRemoteOrder([...S.cart],verifiedPhoneNumber,S.loc,$("#cus").value.trim(),$("#inAppNotifications").checked,phoneTrustToken);
S.cart=[];S.tab="track";saveState();
try{
const result=await apiPost("/api/mpesa",{action:"start",orderId,stage:"initial"});
toast(result.message||"Approve the STK prompt on your phone.");
}catch(error){
console.error("The order was saved but the STK prompt could not be started.",error);
toast("Your order was saved, but we couldn't start the M-Pesa payment. Check your connection, then try STK again from Orders & tracking. If a prompt arrives later, don't start another request.");
}
await loadRemoteState();render();return
}catch(error){
if(/Verify this phone number by SMS/.test(error&&error.message||"")){
clearPhoneTrustToken(user.id,verifiedPhoneNumber);
phoneTrustToken="";verifiedPhoneNumber="";
render();toast("This browser's saved phone verification is no longer valid. Verify again by SMS.");return
}
throw error
}finally{
checkoutInProgress=false;
if(el&&el.isConnected)el.disabled=false;
}
}
if(["initialStk","balanceStk"].includes(a)&&o){
const stage=a=="initialStk"?"initial":"balance";
const result=await apiPost("/api/mpesa",{action:"start",orderId:o.dbId,stage});
toast(result.message);return
}
if(["confirm","prep","pack","dispatch","arrive","deliver","cancel"].includes(a)&&o){
let action={confirm:"customer_confirm",prep:"start_preparing",pack:"pack",dispatch:"dispatch",arrive:"arrive",deliver:"deliver",cancel:"cancel"}[a];
const extra={};
if(a=="dispatch"){
extra.riderId=$("#rd"+o.dbId).value;
if(!extra.riderId){toast("Choose an active rider before dispatching.");return}
}
if(a=="cancel"&&!window.confirm("Cancel this order? Any STK deposit will require manual accounts review; it will not be refunded automatically."))return;
await transitionOrder(o,action,extra);return
}
if(a=="refundProcessed"&&o){
const refundReference=window.prompt("Enter the M-Pesa receipt reference after sending the refund outside Barizi:");
if(!refundReference||refundReference.trim().length<3)return;
await transitionOrder(o,"refund_processed",{refundReference:refundReference.trim()});return
}
if(a=="advisorOrder"){if(user.role!="customer"){toast("Only customers can add recommendations to My order.");return}const m=S.menu.find(x=>String(x.id)==String(i)),profile=advisorProfile();if(!m||!m.ok||(S.kitchenClosed&&m.t=="wait")){toast("That dish is no longer available. Please choose another recommendation.");return}if(profile.allergies.length){toast("Please ask the chef to confirm allergy ingredients and cross-contact before ordering.");return}S.cart.push({...m});S.tab="cart";toast("Added to My order. Review your details to continue to order.")}
if(a=="chat"){const v=$("#cin").value.trim();if(!v)return;S.chat.push({t:v});S.chat.push({b:1,t:bot(v)})}
if(a=="kc")S.kitchenClosed=el.checked;
if(a=="rng")S.menu.find(m=>m.id==i).range=el.value;
if(a=="av")S.menu.find(m=>m.id==i).ok=el.checked?1:0;
if(a=="perm"||a=="adduser"||a=="addrider"){toast("Manage staff accounts and roles through Supabase Auth, not browser-stored passwords.");return}
if(a=="kc")await persistKitchenSetting();
if(a=="rng"||a=="av")await persistMenuItem(S.menu.find(m=>m.id==i));
saveState();render()
}
document.addEventListener("change",e=>{const t=e.target;if(t.dataset&&t.dataset.a&&(t.type=="checkbox"||t.tagName=="INPUT")&&["kc","rng","av"].includes(t.dataset.a))act(t.dataset.a,t.dataset.i,t).catch(reportActionError)});
initialize();
