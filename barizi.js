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
{id:8,n:"Kenyan tea flask",t:"ready",p:250,tags:"drink,warm",ok:1,range:"10 min"},
{id:9,n:"Chilled Soda",t:"ready",p:50,tags:"Drink,vitamin,cold",ok:1,range:"5 min"},
{id:10,n:"Chrisps",t:"ready",p:50,tags:"Snack,carbohydrate,mild chilly",ok:1,range:"5 min"}],
orders:[],payments:[],notifications:[],alerts:[],
users:[],staffAccounts:[],customerLedger:[],offersList:[],customerOffers:[],publicReviews:[],adminReviews:[],staffPerformance:[],orderEvents:[],selectedOrderCode:"",
riderProfiles:[],riderLocations:[],riderConduct:[],riderEarnings:[],riderProfile:null,riderLocation:null,riderLocationStatus:"",
adminSearch:"",adminTierFilter:"all",selectedCustomerIds:[],reviewFilter:"all",reviewSearch:"",showDeletedReviews:false,auditSearch:"",selectedOfferId:"",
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
let remoteRefreshTimer=null;
let remoteRefreshErrorShown=false;
let staffRiderLoadErrorShown=false;
let checkoutInProgress=false;
let uiFeedback={};
let schemaExtrasMissing=false;
let riderLocationWatchId=null;
let riderLocationSharing=false;
function roleKey(role){return Object.keys(ROLE_NAMES).find(k=>ROLE_NAMES[k].toLowerCase()==String(role).toLowerCase()||k==String(role).toLowerCase())||""}
function sessionUser(){return AUTH_USER&&AUTH_USER.role==PAGE?AUTH_USER:null}
function normalizePhone(value){let phone=String(value||"").replace(/\D/g,"");if(phone.length<10||phone.length>13)return "";if(phone.startsWith("0"))phone="254"+phone.slice(1);return /^254[17]\d{8}$/.test(phone)?phone:""}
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
if(Array.isArray(saved.chat))S.chat=saved.chat.filter(message=>message&&typeof message.t==="string").slice(-50).map(message=>({b:message.b===1?1:0,t:message.t,safeHtml:false}));
if(saved.advisorProfile&&typeof saved.advisorProfile==="object"&&!Array.isArray(saved.advisorProfile))S.advisorProfile=saved.advisorProfile;
}catch(error){console.error("Could not load this customer's saved browser data.",error);toast("Saved customer preferences could not be loaded.")}
}
function saveState(){
try{if(!AUTH_USER||AUTH_USER.role!=="customer")return;const cached={cart:S.cart,phone:S.phone,loc:S.loc,chat:S.chat,advisorProfile:S.advisorProfile||null};localStorage.setItem("barizi-customer-state:"+AUTH_USER.id,JSON.stringify(cached))}
catch(error){console.error("Could not save this customer's browser data.",error);toast("Could not save your preferences in this browser.")}
}
loadState();
function mapMenuRow(row){return{id:Number(row.id),n:row.name,t:row.kind,p:Number(row.price),tags:row.tags||"",ok:row.available?1:0,range:row.time_range||""}}
function mapOrderRow(row){
return{id:row.order_number||row.id,dbId:row.id,items:(row.order_items||[]).map(item=>({n:item.item_name,p:Number(item.unit_price),t:item.item_kind||"wait",quantity:Number(item.quantity)})),total:Number(row.total_amount)||0,subtotal:row.subtotal_amount!=null?Number(row.subtotal_amount):Number(row.total_amount)||0,discount:Number(row.discount_amount)||0,paid:Number(row.amount_paid)||0,due:Math.max(0,Number(row.total_amount)-Number(row.amount_paid)),status:row.status,phone:row.phone||"",loc:row.delivery_address||"",custom:row.special_request||"",prog:Number(row.progress)||0,rider:row.rider_name||"",assignedRiderId:row.assigned_rider_id||"",preparedById:row.prepared_by_id||"",preparedByName:row.prepared_by_name||"",preparingStartedAt:row.preparing_started_at||null,packedById:row.packed_by_id||"",packedByName:row.packed_by_name||"",packedAt:row.packed_at||null,dispatchedById:row.dispatched_by_id||"",dispatchedByName:row.dispatched_by_name||"",dispatchedAt:row.dispatched_at||null,arrivedAt:row.arrived_at||null,deliveredAt:row.delivered_at||null,completedAt:row.completed_at||null,cancelledByName:row.cancelled_by_name||"",cancelledAt:row.cancelled_at||null,cancelReason:row.cancel_reason||"",refundStatus:row.refund_status||"not_required",refundReference:row.refund_reference||"",refundProcessedByName:row.refund_processed_by_name||"",inAppNotificationsEnabled:Boolean(row.in_app_notifications_enabled),createdAt:Date.parse(row.created_at),customerUsername:row.customer_id,customerName:row.customer_display_name||"Customer",paymentStatus:row.payment_status||"not_integrated"}
}
async function loadOptional(fn,fallback){try{const res=await fn();if(res&&res.error)throw res.error;return res&&res.data!==undefined?res.data:res}catch(err){if(/42P01|42703|PGRST202|PGRST205|does not exist|schema cache/i.test(String(err&&err.code||"")+" "+String(err&&err.message||""))){schemaExtrasMissing=true}else{console.warn("Optional Barizi data query failed.",err)}return fallback}}
async function loadRemoteState(){
if(AUTH_USER&&AUTH_USER.role==="customer"){
try{await apiPost("/api/mpesa-expire",{action:"expire-own"})}catch(error){console.warn("Could not clean up old unpaid orders.",error)}
}
const results=await Promise.all([
DB.from("menu_items").select("id,name,kind,price,tags,available,time_range").order("id"),
DB.from("restaurant_settings").select("kitchen_closed").eq("id",true).single(),
DB.from("orders").select("* ,order_items(item_name,item_kind,quantity,unit_price)").order("created_at",{ascending:false}).limit(300),
DB.from("barizi_notifications").select("id,order_id,event_key,title,message,created_at,read_at").order("created_at",{ascending:false}).limit(50)
]);
for(const result of results)if(result.error)throw result.error;
S.menu=results[0].data.map(mapMenuRow);
S.kitchenClosed=Boolean(results[1].data.kitchen_closed);
S.orders=results[2].data.map(mapOrderRow);
S.notifications=results[3].data;
schemaExtrasMissing=false;
if(["admin","accountant"].includes(AUTH_USER&&AUTH_USER.role)){
const {data:payments,error}=await DB.from("barizi_mpesa_payments").select("id,order_id,stage,amount,phone,status,receipt_number,result_description,created_at,completed_at,orders(order_number)").order("created_at",{ascending:false}).limit(300);
if(error)throw error;
S.payments=payments;
}else S.payments=[];
if(AUTH_USER&&AUTH_USER.role==="customer"){
const [pubRev,myOffers,myReviews]=await Promise.all([
loadOptional(()=>DB.from("barizi_public_reviews").select("id,order_number,customer_display_name,rider_first_name,rider_rating,service_rating,food_rating,comment,created_at").order("created_at",{ascending:false}).limit(100),[]),
loadOptional(()=>DB.from("barizi_customer_offers").select("id,offer_id,status,assigned_at,expires_at,redeemed_at,note,barizi_offers(title,description,code,discount_type,discount_value,min_order_amount,valid_until,is_active)").eq("customer_id",AUTH_USER.id).order("assigned_at",{ascending:false}),[]),
loadOptional(()=>DB.from("barizi_order_reviews").select("id,order_id,order_number,rider_rating,service_rating,food_rating,comment,created_at").eq("customer_id",AUTH_USER.id),[])
]);
S.publicReviews=Array.isArray(pubRev)?pubRev:[];
S.customerOffers=Array.isArray(myOffers)?myOffers:[];
S.ownReviews=Array.isArray(myReviews)?myReviews:[];
}else if(AUTH_USER&&AUTH_USER.role==="admin"){
const [ledger,offers,assignments,reviews,perf,events,riderProfiles,riderLocations,riderConduct,riderEarnings]=await Promise.all([
loadOptional(()=>DB.rpc("admin_get_customer_ledger",{p_search:S.adminSearch||"",p_tier:S.adminTierFilter||"all"}),[]),
loadOptional(()=>DB.from("barizi_offers").select("*").order("created_at",{ascending:false}),[]),
loadOptional(()=>DB.from("barizi_customer_offers").select("id,offer_id,customer_id,status,assigned_at,expires_at,redeemed_at,note,barizi_offers(title,discount_type,discount_value)").order("assigned_at",{ascending:false}).limit(200),[]),
loadOptional(()=>DB.from("barizi_order_reviews").select("*").order("created_at",{ascending:false}).limit(300),[]),
loadOptional(()=>DB.rpc("admin_get_staff_performance"),[]),
loadOptional(()=>DB.from("barizi_order_events").select("*").order("created_at",{ascending:false}).limit(300),[]),
loadOptional(()=>DB.from("barizi_rider_profiles").select("*").order("rider_id"),[]),
loadOptional(()=>DB.from("barizi_rider_locations").select("*").order("updated_at",{ascending:false}),[]),
loadOptional(()=>DB.from("barizi_rider_conduct").select("*").order("created_at",{ascending:false}).limit(300),[]),
loadOptional(()=>DB.from("barizi_rider_earnings").select("*").order("created_at",{ascending:false}).limit(300),[])
]);
S.customerLedger=Array.isArray(ledger)?ledger:[];
S.offersList=Array.isArray(offers)?offers:[];
S.customerOffers=Array.isArray(assignments)?assignments:[];
S.adminReviews=Array.isArray(reviews)?reviews:[];
S.staffPerformance=Array.isArray(perf)?perf:[];
S.orderEvents=Array.isArray(events)?events:[];
S.riderProfiles=Array.isArray(riderProfiles)?riderProfiles:[];
S.riderLocations=Array.isArray(riderLocations)?riderLocations:[];
S.riderConduct=Array.isArray(riderConduct)?riderConduct:[];
S.riderEarnings=Array.isArray(riderEarnings)?riderEarnings:[];
try{const acctRes=await apiPost("/api/staff-provision",{action:"list-users"});S.staffAccounts=acctRes.users||[]}catch(err){console.warn("Could not load full account list.",err)}
}else if(AUTH_USER&&AUTH_USER.role==="rider"){
const [riderProfile,riderLocation,riderConduct,riderEarnings]=await Promise.all([
loadOptional(()=>DB.from("barizi_rider_profiles").select("*").eq("rider_id",AUTH_USER.id).maybeSingle(),null),
loadOptional(()=>DB.from("barizi_rider_locations").select("*").eq("rider_id",AUTH_USER.id).maybeSingle(),null),
loadOptional(()=>DB.from("barizi_rider_conduct").select("*").eq("rider_id",AUTH_USER.id).order("created_at",{ascending:false}).limit(100),[]),
loadOptional(()=>DB.from("barizi_rider_earnings").select("*").eq("rider_id",AUTH_USER.id).order("created_at",{ascending:false}).limit(300),[])
]);
S.riderProfile=riderProfile&&typeof riderProfile==="object"?riderProfile:null;
S.riderLocation=riderLocation&&typeof riderLocation==="object"?riderLocation:null;
S.riderConduct=Array.isArray(riderConduct)?riderConduct:[];
S.riderEarnings=Array.isArray(riderEarnings)?riderEarnings:[];
}else{
S.publicReviews=await loadOptional(()=>DB.from("barizi_public_reviews").select("id,order_number,customer_display_name,rider_first_name,rider_rating,service_rating,food_rating,comment,created_at").order("created_at",{ascending:false}).limit(50),[]);
}
}
async function createRemoteOrder(items,phone,loc,custom,notificationsEnabled,customerOfferId){
const grouped=new Map();
for(const item of items){const id=item.id;grouped.set(id,(grouped.get(id)||0)+1)}
const pItems=Array.from(grouped.entries()).map(([item_id,quantity])=>({item_id,quantity}));
const params={
p_items:pItems,
p_phone:phone,
p_delivery_address:loc,
p_special_request:custom,
p_in_app_notifications_enabled:notificationsEnabled,
p_trusted_device_token:null
};
if(customerOfferId)params.p_customer_offer_id=customerOfferId;
const {data:orderId,error}=await DB.rpc("place_barizi_order_with_notifications",params);
if(error)throw error;
return orderId;
}
async function apiPost(path,payload){
const {data,error}=await DB.auth.getSession();
if(error)throw error;
let session=data&&data.session;
if(!session)throw new Error("Your session expired. Sign in again.");
const send=async token=>fetch(path,{
method:"POST",
headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},
body:JSON.stringify(payload)
});
let response=await send(session.access_token);
let result;
try{result=await response.json()}catch{throw new Error("The server returned an unreadable response.")}
if([401,403].includes(response.status)){
const refreshed=await DB.auth.refreshSession();
if(!refreshed.error&&refreshed.data&&refreshed.data.session){
response=await send(refreshed.data.session.access_token);
try{result=await response.json()}catch{throw new Error("The server returned an unreadable response.")}
}
}
if(!response.ok){
const requestError=new Error(result.error||"The server could not complete this request.");
requestError.status=response.status;
requestError.code=result.code||"";
throw requestError;
}
return result;
}
function checkoutOrderFailureMessage(error){
const message=String(error&&error.message||"");
const code=String(error&&error.code||"");
const codeLabel=/^[A-Z0-9]+$/.test(code)?` [${code}]`:"";
if(Number(error&&error.status)===401||/PGRST301|JWT expired|session.*expired/i.test(code+" "+message)){
return "Supabase authentication failed. Sign out and sign in again. The order was not confirmed and no STK request was started; check Orders & tracking before retrying.";
}
if(/^(A payment request is already|Choose |Enter |Only |Sign in is required|The kitchen|The selected account|One or more )/i.test(message)){
return `Supabase rejected the order: ${message}`;
}
return `Supabase could not save or confirm the order${codeLabel}. No STK request was started. Check Orders & tracking before retrying.`;
}
function checkoutPaymentFailureMessage(error){
const code=String(error&&error.code||"");
const codeLabel=/^[A-Z_]+$/.test(code)?` [${code}]`:"";
let message=String(error&&error.message||"");
if(/failed to fetch|networkerror|load failed/i.test(message)){
message="Barizi could not reach the M-Pesa payment endpoint.";
}
if(!message)message="The payment service returned no detail.";
return `The STK request failed${codeLabel}: ${message} The unpaid order was removed and your cart was kept. If an STK prompt arrives, do not request another one.`;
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
async function refreshCurrentRole(){
let result=await DB.auth.getUser();
if(result.error){
const refreshed=await DB.auth.refreshSession();
if(refreshed.error)throw refreshed.error;
result=await DB.auth.getUser();
}
if(result.error)throw result.error;
const user=result.data&&result.data.user;
if(!user||!AUTH_USER)return false;
const role=roleKey(user.app_metadata&&user.app_metadata.barizi_role||"customer")||"customer";
if(role===AUTH_USER.role)return false;
AUTH_USER.role=role;
S.role=role;
window.bariziNavigateWithinSystem(PAGE_TABS[role]?role+".html":"customer.html",true);
return true;
}
let liveRefreshInProgress=false;
async function refreshLiveState(){
if(liveRefreshInProgress)return;
liveRefreshInProgress=true;
try{
const roleChanged=await refreshCurrentRole();
if(roleChanged)return;
await loadRemoteState();
if(PAGE==="gate"||PAGE==="admin")await loadStaffRidersSafely();
remoteRefreshErrorShown=false;
render();
}catch(error){
console.error("Could not refresh Barizi data.",error);
if(!remoteRefreshErrorShown)toast("We couldn't refresh your data. Check your connection and try again.");
remoteRefreshErrorShown=true;
}finally{
liveRefreshInProgress=false;
}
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
   (PAGE==="customer"&&(S.tab==="cart"||S.tab==="track"))||
   (PAGE==="admin"&&S.tab==="users")||
   (typeof document.querySelector==="function"&&document.querySelector("dialog[open]"))||
   (activeElement&&/^(INPUT|TEXTAREA|SELECT)$/.test(activeElement.tagName)))return;
refreshLiveState();
},15000);
document.addEventListener("visibilitychange",()=>{
if(document.visibilityState==="visible")refreshLiveState();
});
window.addEventListener("focus",()=>refreshLiveState());
window.addEventListener("pageshow",()=>refreshLiveState());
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
function starIcons(n){const v=Math.max(0,Math.min(5,Math.round(Number(n)||0)));return `<span class="stars" aria-label="${v} out of 5 stars">${"★".repeat(v)}${"☆".repeat(5-v)}</span>`}
function fmtDuration(startIso,endIso){if(!startIso||!endIso)return "-";const m=Math.round((Date.parse(endIso)-Date.parse(startIso))/6000)/10;return Number.isFinite(m)&&m>=0?`${m} min`:"-"}
function csvCell(v){let s=String(v==null?"":v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return `"${s.replace(/"/g,'""')}"`}
function feedbackHtml(key){const fb=uiFeedback[key];return fb?`<p class="${fb.ok?"feedback-ok":"feedback-err"}" role="${fb.ok?"status":"alert"}">${esc(fb.text)}</p>`:""}
function offerLabel(offer){if(!offer)return"Offer";return offer.discount_type==="percentage"?`${Math.round(Number(offer.discount_value))}% off`:`${KES(offer.discount_value)} off`}
function calcOfferDiscount(subtotal,offer){if(!offer||subtotal<Number(offer.min_order_amount||0))return 0;let d=offer.discount_type==="percentage"?Math.round(subtotal*(Number(offer.discount_value)/100)):Math.round(Math.min(Number(offer.discount_value),subtotal));if(subtotal-d<1)d=Math.max(0,subtotal-1);return d}
function openReasonDialog(title,label,placeholder,confirmLabel,onSubmit){
let dlg=$("#bariziReasonDialog");if(dlg)dlg.remove();
dlg=document.createElement("dialog");dlg.id="bariziReasonDialog";dlg.className="barizi-dialog";
dlg.innerHTML=`<form method="dialog"><h3>${esc(title)}</h3><p><label>${esc(label)}<br><textarea id="bariziReasonInput" rows="3" maxlength="300" placeholder="${esc(placeholder)}"></textarea></label></p><div class="row sp"><button type="button" id="bariziReasonCancel">Cancel</button><button type="submit" class="d">${esc(confirmLabel)}</button></div></form>`;
document.body.append(dlg);
dlg.querySelector("#bariziReasonCancel").onclick=()=>dlg.close();
dlg.querySelector("form").onsubmit=ev=>{ev.preventDefault();const val=dlg.querySelector("#bariziReasonInput").value.trim();dlg.close();onSubmit(val)};
dlg.showModal();
}
function openRiderConductDialog(riderId,onSubmit){
let dlg=$("#bariziRiderConductDialog");if(dlg)dlg.remove();
dlg=document.createElement("dialog");dlg.id="bariziRiderConductDialog";dlg.className="barizi-dialog";
dlg.innerHTML=`<form method="dialog"><h3>Record rider conduct</h3><p><label>Category<br><select id="riderConductCategory"><option value="route_deviation">Route deviation</option><option value="late_delivery">Late delivery</option><option value="customer_conduct">Customer conduct</option><option value="safety">Safety</option><option value="other">Other</option></select></label></p><p><label>Severity<br><select id="riderConductSeverity"><option value="note">Note</option><option value="warning" selected>Warning</option><option value="serious">Serious</option></select></label></p><p><label><input id="riderConductRouteIssue" type="checkbox"> Route issue</label></p><p><label>Details<br><textarea id="riderConductNote" rows="4" maxlength="1000" required></textarea></label></p><div class="row sp"><button type="button" id="riderConductCancel">Cancel</button><button type="submit" class="d">Record conduct</button></div></form>`;
document.body.append(dlg);
dlg.querySelector("#riderConductCancel").onclick=()=>dlg.close();
dlg.querySelector("form").onsubmit=ev=>{
ev.preventDefault();
const values={
category:dlg.querySelector("#riderConductCategory").value,
severity:dlg.querySelector("#riderConductSeverity").value,
routeIssue:dlg.querySelector("#riderConductRouteIssue").checked,
note:dlg.querySelector("#riderConductNote").value.trim()
};
dlg.close();onSubmit(values);
};
dlg.showModal();
}
function openRiderIncentiveDialog(riderId,onSubmit){
let dlg=$("#bariziRiderIncentiveDialog");if(dlg)dlg.remove();
dlg=document.createElement("dialog");dlg.id="bariziRiderIncentiveDialog";dlg.className="barizi-dialog";
dlg.innerHTML=`<form method="dialog"><h3>Record rider incentive</h3><p><label>Amount (KES)<br><input id="riderIncentiveAmount" type="number" min="0.01" step="0.01" required></label></p><p><label>Period start<br><input id="riderIncentiveStart" type="date"></label></p><p><label>Period end<br><input id="riderIncentiveEnd" type="date"></label></p><p><label>Note<br><textarea id="riderIncentiveNote" rows="3" maxlength="300"></textarea></label></p><div class="row sp"><button type="button" id="riderIncentiveCancel">Cancel</button><button type="submit" class="p">Record incentive</button></div></form>`;
document.body.append(dlg);
dlg.querySelector("#riderIncentiveCancel").onclick=()=>dlg.close();
dlg.querySelector("form").onsubmit=ev=>{
ev.preventDefault();
const values={
amount:Number(dlg.querySelector("#riderIncentiveAmount").value),
periodStart:dlg.querySelector("#riderIncentiveStart").value||null,
periodEnd:dlg.querySelector("#riderIncentiveEnd").value||null,
note:dlg.querySelector("#riderIncentiveNote").value.trim()
};
dlg.close();onSubmit(values);
};
dlg.showModal();
}
const tabs=(l)=>`<div class="tabs">${l.map(x=>`<button class="${S.tab==x[0]?"on":""}" data-t="${x[0]}">${x[1]}</button>`).join("")}</div>`;
const O=id=>S.orders.find(o=>o.id==id),st={awaiting_payment:"Waiting for STK payment",placed:"Paid; sent to kitchen",preparing:"Being prepared",packed:"Packed; waiting at gate",enroute:"On the way",arrived:"Rider arrived",delivered:"Delivered; confirm receipt",done:"Completed",cancelled:"Cancelled by kitchen"};
function notificationPanel(notifications,emptyText){return `<section class="card"><h3>In-app notifications</h3>${notifications.length?notifications.map(notification=>`<article class="card" style="margin:8px 0"><div class="row sp"><b>${esc(notification.title)}</b><span class="tag ${notification.read_at?"":"fast"}">${notification.read_at?"Read":"New"}</span></div><p>${esc(notification.message)}</p><p class="mut">${esc(new Date(notification.created_at).toLocaleString())}</p>${notification.read_at?"":`<button data-a="readNotification" data-i="${esc(notification.id)}">Mark read</button>`}</article>`).join(""):`<p class="mut">${esc(emptyText)}</p>`}</section>`}
function checkFraud(){const f=[];const by={};
S.orders.filter(o=>o.paymentStatus=="partial"||o.paymentStatus=="received").forEach(o=>{by[o.phone]=(by[o.phone]||0)+1;if(o.total>15000)f.push(["Review","Large paid order "+o.id+" ("+KES(o.total)+") needs staff review"])});
Object.entries(by).forEach(([phone,count])=>{if(phone&&count>=4)f.push(["Review","Phone "+phone+" has "+count+" paid orders; verify the activity with the customer"])});
return f}
function render(){const user=sessionUser(),a=$("#app");if(!user){window.bariziNavigateWithinSystem("login.html",true);return}nav(user);a.innerHTML=({customer:vCust,chef:vChef,gate:vGate,rider:vRider,accountant:vAcc,admin:vAdmin})[PAGE]();
a.onclick=ev=>{const t=ev.target.closest("button");if(!t)return;if(t.dataset.t){S.tab=t.dataset.t;render()}else if(t.dataset.a){act(t.dataset.a,t.dataset.i,t).catch(reportActionError)}};
const phoneInput=$("#ph");
if(phoneInput)phoneInput.oninput=()=>{S.phone=phoneInput.value};
const locationInput=$("#loc");
if(locationInput)locationInput.oninput=()=>{S.loc=locationInput.value};
const inviteForm=$("#staffInviteForm");
if(inviteForm)inviteForm.onsubmit=async ev=>{
ev.preventDefault();
const button=inviteForm.querySelector('button[type="submit"]'),message=$("#staffInviteMessage");
button.disabled=true;message.className="mut";message.textContent="Sending invitation...";
try{
const result=await apiPost("/api/staff-provision",{action:"invite",email:$("#staffEmail").value.trim(),name:$("#staffName").value.trim(),role:$("#staffRole").value});
uiFeedback.invite={ok:true,text:result.message};
inviteForm.reset();
await loadRemoteState();render();
}catch(error){
console.error("Could not invite Barizi staff member.",error);
const code=error&&error.code?` [${error.code}]`:"";
const text=(error&&error.message||"We couldn't send the invitation.")+code;
uiFeedback.invite={ok:false,text};
message.className="feedback-err";message.textContent=text;
}finally{if(button.isConnected)button.disabled=false}
};
const resetForm=$("#resetAuthForm");
if(resetForm)resetForm.onsubmit=async ev=>{
ev.preventDefault();
const button=resetForm.querySelector('button[type="submit"]'),message=$("#resetAuthMessage");
button.disabled=true;message.className="mut";message.textContent="Removing other Auth accounts...";
try{
const result=await apiPost("/api/staff-provision",{action:"reset-auth-users",confirmation:$("#resetAuthConfirmation").value});
uiFeedback.reset={ok:true,text:result.message};
resetForm.reset();
await loadRemoteState();render();
}catch(error){
console.error("Could not remove other Barizi Auth accounts.",error);
const text=error&&error.message||"We couldn't complete the account reset.";
uiFeedback.reset={ok:false,text};
message.className="feedback-err";message.textContent=text;
}finally{if(button.isConnected)button.disabled=false}
};
const createOfferForm=$("#createOfferForm");
if(createOfferForm)createOfferForm.onsubmit=async ev=>{
ev.preventDefault();
const button=createOfferForm.querySelector('button[type="submit"]');
button.disabled=true;
try{
const validUntilVal=$("#offerValidUntil").value;
const {error}=await DB.rpc("admin_create_barizi_offer",{
p_title:$("#offerTitle").value.trim(),
p_description:$("#offerDesc").value.trim(),
p_code:$("#offerCode").value.trim()||null,
p_discount_type:$("#offerType").value,
p_discount_value:Number($("#offerValue").value),
p_min_order_amount:Number($("#offerMinOrder").value||0),
p_valid_until:validUntilVal?new Date(validUntilVal).toISOString():null
});
if(error)throw error;
uiFeedback.offer={ok:true,text:"Offer created. You can now assign it to frequent customers below."};
createOfferForm.reset();
await loadRemoteState();render();
}catch(error){
console.error("Could not create offer.",error);
uiFeedback.offer={ok:false,text:error&&error.message||"Could not create offer."};
render();
}finally{if(button.isConnected)button.disabled=false}
};
const assignOfferForm=$("#assignOfferForm");
if(assignOfferForm)assignOfferForm.onsubmit=async ev=>{
ev.preventDefault();
const offerId=$("#assignOfferSelect").value;
const note=$("#assignOfferNote").value.trim();
const expiresVal=$("#assignOfferExpires").value;
if(!offerId){toast("Choose an offer to assign.");return}
if(!S.selectedCustomerIds.length){toast("Select at least one customer from the Customer Ledger table above.");return}
const button=assignOfferForm.querySelector('button[type="submit"]');button.disabled=true;
try{
const {data:count,error}=await DB.rpc("admin_assign_offer_to_customers",{
p_offer_id:offerId,
p_customer_ids:S.selectedCustomerIds,
p_expires_at:expiresVal?new Date(expiresVal).toISOString():null,
p_note:note||null
});
if(error)throw error;
uiFeedback.offer={ok:true,text:`Assigned offer to ${count} customer(s). They will see it in Events & offers and at checkout.`};
S.selectedCustomerIds=[];
await loadRemoteState();render();
}catch(error){
console.error("Could not assign offer.",error);
uiFeedback.offer={ok:false,text:error&&error.message||"Could not assign offer."};
render();
}finally{if(button.isConnected)button.disabled=false}
};
const ledgerSearch=$("#ledgerSearch");
if(ledgerSearch)ledgerSearch.oninput=()=>{S.adminSearch=ledgerSearch.value};
const ledgerTier=$("#ledgerTier");
if(ledgerTier)ledgerTier.onchange=()=>{S.adminTierFilter=ledgerTier.value;loadRemoteState().then(render).catch(reportActionError)};
const auditSearch=$("#auditSearch");
if(auditSearch)auditSearch.oninput=()=>{S.auditSearch=auditSearch.value};
const revSearch=$("#reviewSearch");
if(revSearch)revSearch.oninput=()=>{S.reviewSearch=revSearch.value};
const revFilter=$("#reviewFilter");
if(revFilter)revFilter.onchange=()=>{S.reviewFilter=revFilter.value;render()};
const revShowDel=$("#showDeletedReviews");
if(revShowDel)revShowDel.onchange=()=>{S.showDeletedReviews=revShowDel.checked;render()};
const offerSel=$("#selectedOfferId");
if(offerSel)offerSel.onchange=()=>{S.selectedOfferId=offerSel.value;render()};
document.querySelectorAll("[data-pick-customer]").forEach(cb=>{
cb.onchange=()=>{const cid=cb.dataset.pickCustomer;if(cb.checked){if(!S.selectedCustomerIds.includes(cid))S.selectedCustomerIds.push(cid)}else{S.selectedCustomerIds=S.selectedCustomerIds.filter(x=>x!==cid)}const cnt=$("#selectedCustCount");if(cnt)cnt.textContent=`${S.selectedCustomerIds.length} selected`};
});
const c=$("#cin");if(c)c.onkeydown=e=>{if(e.key=="Enter")act("chat").catch(reportActionError)};const l=$(".chat");if(l)l.scrollTop=1e5}
/* CUSTOMER */
function activeCustomerOffers(){const now=Date.now();return (S.customerOffers||[]).filter(co=>co.status==="assigned"&&co.barizi_offers&&co.barizi_offers.is_active&&(!co.expires_at||Date.parse(co.expires_at)>now)&&(!co.barizi_offers.valid_until||Date.parse(co.barizi_offers.valid_until)>now))}
function vCustReviews(){
const list=S.publicReviews||[];
const avg=k=>list.length?(list.reduce((s,r)=>s+(Number(r[k])||0),0)/list.length).toFixed(1):"-";
const foodList=list.filter(r=>r.food_rating!=null);
const foodAvg=foodList.length?(foodList.reduce((s,r)=>s+Number(r.food_rating),0)/foodList.length).toFixed(1):"-";
return `<h2>Customer delivery reviews</h2><p class="mut">Read-only ratings submitted by verified customers after delivery. Only the administrator can moderate or remove reviews.</p>
<div class="stat-grid"><div class="stat-card"><small>Total reviews</small><b>${list.length}</b></div><div class="stat-card"><small>Avg rider rating</small><b>${avg("rider_rating")} / 5</b></div><div class="stat-card"><small>Avg service rating</small><b>${avg("service_rating")} / 5</b></div><div class="stat-card"><small>Avg food rating</small><b>${foodAvg} / 5</b></div></div>
${list.length?list.map(r=>`<article class="card review-card ${r.rider_rating<=2||r.service_rating<=2?"low":""}"><div class="row sp"><b>${esc(r.customer_display_name||"Customer")} · Order ${esc(r.order_number)}</b><span class="mut">${esc(new Date(r.created_at).toLocaleString())}</span></div><div class="row" style="margin:6px 0"><span>Rider${r.rider_first_name?` (${esc(r.rider_first_name)})`:""}: ${starIcons(r.rider_rating)}</span><span>Service: ${starIcons(r.service_rating)}</span>${r.food_rating!=null?`<span>Food: ${starIcons(r.food_rating)}</span>`:""}</div>${r.comment?`<p style="margin:4px 0">${esc(r.comment)}</p>`:`<p class="mut" style="margin:4px 0">No written comment.</p>`}</article>`).join(""):`<p class="mut">No customer reviews yet. Rate your next delivery from Orders &amp; tracking!</p>`}`;
}
function vCust(){const T=tabs([["menu","Menu"],["cart","My order ("+S.cart.length+")"],["track","Orders & tracking"],["reviews","Reviews"],["chat","Ask the diet assistant"],["offers","Events & offers"],["more","Other services"]]);
if(S.tab=="menu")return T+`<section class="customer-menu-background">`+(S.kitchenClosed?`<p class="alert">Kitchen is on partial closure. Wait-up dishes may be limited.</p>`:"")+`<h2>Ready now · 10-minute delivery</h2><div class="grid">${S.menu.filter(m=>m.t=="ready").map(card).join("")}</div><h2>Wait-up menu · cooked for you</h2><p class="mut">Orders are sent to the kitchen only after Safaricom confirms the STK payment. Wait-up dishes require 80% upfront and the remaining 20% by STK at delivery.</p><div class="grid">${S.menu.filter(m=>m.t=="wait").map(card).join("")}</div></section>`;
if(S.tab=="cart"){
const sub=S.cart.reduce((s,c)=>s+c.p,0),w=S.cart.some(c=>c.t=="wait");
const basePay=Math.round(S.cart.reduce((s,c)=>s+(c.t=="wait"?c.p*.8:c.p),0));
const eligibleOffers=activeCustomerOffers();
const chosen=eligibleOffers.find(co=>co.id===S.selectedOfferId)||null;
const discount=chosen?calcOfferDiscount(sub,chosen.barizi_offers):0;
const tot=sub-discount;
const pay=discount>0&&sub>0?Math.min(tot,Math.max(1,Math.round(basePay*(tot/sub)))):basePay;
const rem=Math.max(0,tot-pay);
return T+`<section class="customer-order-background">`+(S.cart.length?`<div class="card">${S.cart.map((c,i)=>`<div class="row sp"><span>${esc(c.n)} <span class="tag ${c.t=="ready"?"fast":""}">${c.t=="ready"?"10 min":esc(c.range)}</span></span><span>${KES(c.p)} <button type="button" data-a="rm" data-i="${i}">Remove</button></span></div>`).join("")}<hr>
${eligibleOffers.length?`<p><label>Apply a personal offer<br><select id="selectedOfferId"><option value="">No offer applied</option>${eligibleOffers.map(co=>{const o=co.barizi_offers;const ok=sub>=Number(o.min_order_amount||0);return `<option value="${esc(co.id)}"${co.id===S.selectedOfferId?" selected":""}${ok?"":" disabled"}>${esc(o.title)} · ${offerLabel(o)}${o.min_order_amount>0?` (min ${KES(o.min_order_amount)})`:""}</option>`}).join("")}</select></label></p>`:""}
<p>Subtotal <b>${KES(sub)}</b>${discount>0?`<br>Offer discount <b style="color:var(--ok)">-${KES(discount)}</b>`:""}<br>Order total <b>${KES(tot)}</b><br>STK deposit now <b>${KES(pay)}</b>${w&&rem>0?`<br>Remaining balance by STK at delivery <b>${KES(rem)}</b>`:""}</p>
<label>Kenyan M-Pesa-enabled mobile number for STK<br><input id="ph" type="tel" autocomplete="tel" value="${esc(S.phone)}" placeholder="07XXXXXXXX or +2547XXXXXXXX" required></label>
<p><label>Delivery location<br><input id="loc" value="${esc(S.loc)}" placeholder="Type your location or use GPS" size="30"></label> <button data-a="gps">Use my GPS</button></p>
<label>Special request (custom meal goes to chef)<br><input id="cus" size="36" placeholder="e.g. no pepper, less salt"></label>
<p><label><input id="inAppNotifications" type="checkbox"> Send me in-app notifications about this order’s payment and status changes.</label></p>
<p class="mut">Notifications appear in Barizi while you are signed in. Safaricom sends an STK prompt to this number; enter your M-Pesa PIN to authorize payment. The kitchen receives an order only after Safaricom confirms payment. No cash or card payments are accepted.</p>
<button class="p" data-a="pay">Place order &amp; request STK · ${KES(pay)}</button></div>`:`<p>Your order is empty. Pick something from the menu.</p>`)+"</section>"}
if(S.tab=="track"){
const own=S.orders.filter(o=>o.customerUsername==sessionUser().id&&o.status!="awaiting_payment");
const reviewedOrderIds=new Set((S.ownReviews||[]).map(r=>r.order_id));
return T+notificationPanel(S.notifications,"No in-app updates yet.")+`<section class="customer-tracking-background">`+(own.length?own.map(o=>{const paymentText=o.paymentStatus=="received"?"Paid by STK":o.paymentStatus=="partial"?"STK deposit paid; balance due at delivery":o.paymentStatus=="pending_initial"?"Awaiting STK deposit":"Payment not confirmed";
const canRate=["delivered","done"].includes(o.status)&&!reviewedOrderIds.has(o.dbId);
const myReview=(S.ownReviews||[]).find(r=>r.order_id===o.dbId);
return `<div class="card" style="margin-bottom:10px"><div class="row sp"><b>Order ${esc(o.id)}</b><span class="tag ${o.status=="cancelled"?"bad":"ok"}">${st[o.status]||esc(o.status)}</span></div><div class="mut">${o.items.map(i=>esc(i.n)+(i.quantity>1?` ×${i.quantity}`:"")).join(", ")} · ${paymentText} · Paid ${KES(o.paid)}${o.discount>0?` · Discount ${KES(o.discount)}`:""}${o.due?` · Remaining ${KES(o.due)}`:""}</div><div class="mut">Delivering to: ${esc(o.loc||"not set")}</div>
${o.status=="awaiting_payment"?`<p>Approve the M-Pesa STK prompt on ${esc(o.phone)}. The kitchen will receive the order after Safaricom confirms payment.</p><button class="p" data-a="initialStk" data-i="${esc(o.id)}">Request STK deposit again</button>`:""}
${o.status=="arrived"&&o.due?`<p>Your rider has arrived. Pay the remaining balance using the STK prompt sent by the rider.</p>`:""}
${o.refundStatus=="manual_review"?`<p class="alert">Accounts is reviewing the M-Pesa refund. Refunds are not automatic.</p>`:""}
${o.refundStatus=="processed"?`<p>Refund reference: ${esc(o.refundReference)}</p>`:""}
${o.status=="enroute"||o.status=="arrived"?`<p class="mut">Rider: ${esc(o.rider)} · Delivery status updates refresh automatically.</p>`:o.status=="packed"?`<p class="mut">Your paid order is packed and waiting at the gate.</p>`:""}
${o.status=="delivered"?`<button class="p" data-a="confirm" data-i="${esc(o.id)}">I received my order</button>`:""}
${myReview?`<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--line)"><span class="tag ok">Reviewed · ${esc(o.id)}</span> Rider: ${starIcons(myReview.rider_rating)} · Service: ${starIcons(myReview.service_rating)}${myReview.food_rating!=null?` · Food: ${starIcons(myReview.food_rating)}`:""}${myReview.comment?`<p class="mut" style="margin:4px 0">${esc(myReview.comment)}</p>`:""}</div>`:""}
${canRate?`<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)"><h4>Rate your delivery &amp; service (Order ${esc(o.id)})</h4><p class="mut">Your feedback is linked to order code ${esc(o.id)} to help us improve rider and kitchen quality. Reviews appear on the Reviews page and can only be deleted by an administrator.</p>
<div class="row" style="margin:6px 0">
<label>Rider rating<br><select id="revRider_${esc(o.dbId)}"><option value="5">5 ★ Excellent</option><option value="4">4 ★ Good</option><option value="3">3 ★ Okay</option><option value="2">2 ★ Poor</option><option value="1">1 ★ Very poor</option></select></label>
<label>Service rating<br><select id="revService_${esc(o.dbId)}"><option value="5">5 ★ Excellent</option><option value="4">4 ★ Good</option><option value="3">3 ★ Okay</option><option value="2">2 ★ Poor</option><option value="1">1 ★ Very poor</option></select></label>
<label>Food rating (optional)<br><select id="revFood_${esc(o.dbId)}"><option value="">Skip</option><option value="5">5 ★ Excellent</option><option value="4">4 ★ Good</option><option value="3">3 ★ Okay</option><option value="2">2 ★ Poor</option><option value="1">1 ★ Very poor</option></select></label>
</div>
<p><label>Comment (optional)<br><textarea id="revComment_${esc(o.dbId)}" rows="2" maxlength="1000" placeholder="Share how your food and delivery were..."></textarea></label></p>
<button class="p" type="button" data-a="submitReview" data-i="${esc(o.id)}">Submit review</button></div>`:""}
</div>`}).join(""):`<p>No orders yet.</p>`)+`</section>`}
if(S.tab=="reviews")return T+vCustReviews();
if(S.tab=="chat")return T+`<section class="customer-advisor-background"><div class="chat">${S.chat.map(m=>`<div class="m ${m.b?"b":"u"}">${m.b&&m.safeHtml?m.t:esc(m.t)}</div>`).join("")}</div><div class="row" style="margin-top:8px"><input id="cin" placeholder="Ask about the menu, a price, or your order status" style="flex:1"><button class="p" data-a="chat">Send</button></div><p class="mut">I can check this app’s current menu, prices, availability, preparation times and your own order status. Your preferences are saved in this browser profile. Allergy ingredients and cross-contact are not verified here; please check with the chef. I don’t provide medical advice.</p></section>`;
if(S.tab=="offers"){
const personal=S.customerOffers||[];
return T+(personal.length?`<h2>My personal offers</h2><div class="grid" style="margin-bottom:16px">${personal.map(co=>{const o=co.barizi_offers||{};return `<article class="card offer-personal"><div class="row sp"><b>${esc(o.title||"Offer")}</b><span class="tag ${co.status==="assigned"?"ok":""}">${esc(co.status)}</span></div><p style="margin:6px 0"><b>${offerLabel(o)}</b>${o.min_order_amount>0?` on orders ≥ ${KES(o.min_order_amount)}`:""}</p>${o.description?`<p class="mut">${esc(o.description)}</p>`:""}${co.note?`<p class="mut">Note: ${esc(co.note)}</p>`:""}${co.expires_at?`<p class="mut">Expires: ${esc(new Date(co.expires_at).toLocaleDateString())}</p>`:""}${co.status==="assigned"?`<p class="mut">Apply it from <b>My order</b> at checkout.</p>`:""}</article>`}).join("")}</div>`:"")+`<h2>Events &amp; offers</h2><div class="grid">${S.offers.map((offer,i)=>{const visual=OFFER_VISUALS[i];if(!visual)return `<div class="card">${esc(offer)}</div>`;const details=String(offer).replace(/^[^,:]+[:,]\s*/,"");return `<article class="card offer-card"><h3>${visual.title}</h3><img src="${visual.image}" alt="${visual.alt}"><p>${esc(details)}</p></article>`}).join("")}</div>`}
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
const own=S.orders.filter(o=>o.customerUsername==sessionUser().id&&o.status!="awaiting_payment").slice().sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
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
const details=[p.diet!="none"?esc(p.diet):null,p.allergies.length?"allergy flag(s): "+p.allergies.map(esc).join(", "):null,p.likes.length?"preferences: "+p.likes.map(esc).join(", "):null,p.dislikes.length?"avoid: "+p.dislikes.map(esc).join(", "):null,p.budget?"budget under "+KES(p.budget):null].filter(Boolean);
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
return T+(queue.length?queue.map(o=>`<div class="card" style="margin:10px 0"><div class="row sp"><b>${esc(o.id)}</b><span class="tag">${st[o.status]}</span></div><div class="mut">${o.items.map(i=>esc(i.n)+(i.quantity>1?` ×${i.quantity}`:"")).join(", ")}${o.custom?" · NOTE: "+esc(o.custom):""}</div><p class="mut">Payment confirmed · ${KES(o.paid)} received${o.due?` · ${KES(o.due)} remains due by STK at delivery`:""}${o.preparedByName?` · Started by ${esc(o.preparedByName)}`:""}</p><div class="row" style="margin-top:6px">
${o.status=="placed"?`<button class="p" data-a="prep" data-i="${esc(o.id)}">Start preparing</button>`:""}
${o.status=="preparing"?`<button class="p" data-a="pack" data-i="${esc(o.id)}">Pack &amp; send to gate</button>`:""}
${["placed","preparing"].includes(o.status)?`<button class="d" data-a="cancel" data-i="${esc(o.id)}">Cancel order</button>`:""}</div></div>`).join(""):`<p>No paid orders are waiting for the kitchen.</p>`)}
/* GATE */
function vGate(){const l=S.orders.filter(o=>o.status=="packed"),active=S.orders.filter(o=>["enroute","arrived"].includes(o.status));return `<h2>Gate dispatch</h2><p class="mut">Assign an active Supabase rider account to each packed, paid order. Only that authenticated rider can update its delivery.</p>${l.length?l.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> · ${o.items.map(i=>esc(i.n)+(i.quantity>1?` ×${i.quantity}`:"")).join(", ")}<p class="mut">STK payment confirmed · ${KES(o.paid)} received${o.due?` · balance ${KES(o.due)} due at delivery`:""}${o.packedByName?` · Packed by ${esc(o.packedByName)}`:""}</p><div class="row" style="margin-top:6px"><select id="rd${esc(o.dbId)}" required><option value="">Choose an active rider</option>${S.staffRiders.map(r=>`<option value="${esc(r.id)}">${esc(r.name)} · ${esc(r.email)}</option>`).join("")}</select><button class="p" data-a="dispatch" data-i="${esc(o.id)}"${S.staffRiders.length?"":" disabled"}>Assign &amp; dispatch</button></div></div>`).join(""):`<p>Nothing waiting at the gate.</p>`}${active.length&&S.staffRiders.length?`<div class="sub-section"><h3>Active deliveries (reassign if needed)</h3>${active.map(o=>`<div class="card" style="margin:8px 0"><div class="row sp"><b>${esc(o.id)}</b><span class="tag">${esc(st[o.status]||o.status)}</span></div><p class="mut">Current rider: ${esc(o.rider||"Unassigned")} · Destination: ${esc(o.loc||"-")}</p><div class="row"><select id="rr${esc(o.dbId)}">${S.staffRiders.map(r=>`<option value="${esc(r.id)}"${r.id===o.assignedRiderId?" selected":""}>${esc(r.name)}</option>`).join("")}</select><button type="button" data-a="reassignRider" data-i="${esc(o.id)}">Reassign rider</button></div></div>`).join("")}</div>`:""}${S.staffRiders.length?"":`<p class="alert">No active rider accounts are available. An administrator must assign or invite a staff member with the rider role.</p>`}`}
function riderProfileFor(riderId){return (S.riderProfiles||[]).find(profile=>profile.rider_id===riderId)||null}
function riderPerformanceFor(riderId){return (S.staffPerformance||[]).find(row=>row.staff_id===riderId)||null}
function riderLocationFor(riderId){return (S.riderLocations||[]).find(location=>location.rider_id===riderId)||null}
function riderModeLabel(mode){return {motorbike:"Motorbike",bicycle:"Bicycle",car:"Car",walking:"Walking",other:"Other"}[mode]||"Not set"}
function riderPaymentLabel(mode){return mode==="per_delivery"?"Per delivery":"Monthly payroll"}
function riderEarningsSummary(earnings){
const delivery=earnings.filter(entry=>entry.earning_type==="delivery").reduce((sum,entry)=>sum+Number(entry.amount||0),0);
const incentive=earnings.filter(entry=>entry.earning_type==="incentive").reduce((sum,entry)=>sum+Number(entry.amount||0),0);
const adjustment=earnings.filter(entry=>entry.earning_type==="adjustment").reduce((sum,entry)=>sum+Number(entry.amount||0),0);
return {delivery,incentive,adjustment,total:delivery+incentive+adjustment};
}
/* RIDER */
function vRider(){
const user=sessionUser(),jobs=S.orders.filter(o=>o.assignedRiderId==user.id&&["enroute","arrived"].includes(o.status));
const profile=S.riderProfile||{},earnings=S.riderEarnings||[],conduct=S.riderConduct||[];
const summary=riderEarningsSummary(earnings);
const location=S.riderLocation;
const locationText=location?`${Number(location.latitude).toFixed(6)}, ${Number(location.longitude).toFixed(6)} · ${esc(new Date(location.updated_at).toLocaleString())}`:"No location received yet.";
return `<h2>Rider app · ${esc(user.name)}</h2>
<p class="mut">Only orders assigned to your authenticated rider account appear here.</p>
${schemaExtrasMissing?`<p class="alert">Rider operations tables are not installed yet. Apply migration <code>20261225151500_rider_operations.sql</code> in Supabase.</p>`:""}
<section class="card" style="margin:10px 0">
<h3>Live location</h3>
<p class="mut">Share your location only while you are actively delivering. The administrator can view the latest position to help with obstructions or route issues.</p>
<p>${esc(locationText)}</p>
<div class="row"><button class="p" data-a="startLocationSharing"${riderLocationSharing?" disabled":""}>Start location sharing</button><button data-a="stopLocationSharing"${riderLocationSharing?"":" disabled"}>Stop location sharing</button></div>
<p class="mut" role="status">${esc(S.riderLocationStatus||"Location sharing is off.")}</p>
</section>
<h3>My deliveries</h3>${jobs.length?jobs.map(o=>`<div class="card" style="margin:8px 0"><b>${esc(o.id)}</b> · ${o.items.map(i=>esc(i.n)).join(", ")}<p>${esc(o.loc||"Customer location")} · ${st[o.status]}</p><p class="mut">STK paid ${KES(o.paid)}${o.due?` · remaining ${KES(o.due)}`:""}</p>${o.status=="enroute"?`<button class="p" data-a="arrive" data-i="${esc(o.id)}">Mark arrival at customer</button>`:""}${o.status=="arrived"&&o.paymentStatus=="partial"?`<button class="p" data-a="balanceStk" data-i="${esc(o.id)}">Request remaining STK payment</button>`:""}${o.status=="arrived"&&o.paymentStatus=="received"?`<button class="p" data-a="deliver" data-i="${esc(o.id)}">Confirm paid handoff</button>`:""}</div>`).join(""):`<p>No deliveries are assigned to your account.</p>`}
<section class="card" style="margin:10px 0">
<h3>My compensation</h3>
<p><b>${esc(riderPaymentLabel(profile.payment_mode))}</b> · ${esc(riderModeLabel(profile.transport_mode))}</p>
${profile.payment_mode==="per_delivery"?`<p>Per-delivery rate: <b>${KES(profile.per_delivery_rate||0)}</b></p>`:`<p>Monthly salary: <b>${KES(profile.monthly_salary||0)}</b></p>`}
<p>Configured incentive rate: <b>${KES(profile.incentive_rate||0)}</b></p>
<div class="stat-grid"><div class="stat-card"><small>Delivery earnings</small><b>${KES(summary.delivery)}</b></div><div class="stat-card"><small>Incentives</small><b>${KES(summary.incentive)}</b></div><div class="stat-card"><small>Adjustments</small><b>${KES(summary.adjustment)}</b></div><div class="stat-card"><small>Recorded total</small><b>${KES(summary.total)}</b></div></div>
${earnings.length?`<div class="scroll"><table><tr><th>Date</th><th>Type</th><th>Amount</th><th>Note</th></tr>${earnings.map(entry=>`<tr><td>${esc(new Date(entry.created_at).toLocaleString())}</td><td>${esc(entry.earning_type)}</td><td>${KES(entry.amount)}</td><td>${esc(entry.note||"-")}</td></tr>`).join("")}</table></div>`:`<p class="mut">No earnings entries have been recorded.</p>`}
</section>
<section class="card" style="margin:10px 0">
<h3>My conduct record</h3>
${conduct.length?conduct.map(entry=>`<article class="card" style="margin:8px 0"><div class="row sp"><b>${esc(entry.category.replace(/_/g," "))}</b><span class="tag ${entry.severity==="serious"?"bad":entry.severity==="warning"?"fast":""}">${esc(entry.severity)}</span></div><p>${esc(entry.note)}</p><p class="mut">${entry.route_issue?"Route issue · ":""}${esc(new Date(entry.created_at).toLocaleString())}</p></article>`).join(""):`<p class="mut">No conduct records are visible for your account.</p>`}
</section>`}
/* ACCOUNTANT */
function vAcc(){const T=tabs([["ledger","Ledger"],["rev","Reversals"],["notifications","Notifications"],["ai","AI fraud watch"]]);
if(S.tab=="rev"){const refunds=S.orders.filter(o=>o.refundStatus=="manual_review");return T+(refunds.length?`<p class="mut">Issue the customer refund through your Safaricom business channel first, then record its M-Pesa receipt below. Refunds are not automatic.</p><table><tr><th>Order</th><th>Customer</th><th>Refund review</th><th>Action</th></tr>${refunds.map(o=>`<tr><td>${esc(o.id)}</td><td>${esc(o.customerName)}</td><td>${KES(o.paid)} received</td><td><button class="p" data-a="refundProcessed" data-i="${esc(o.id)}">Record processed refund</button></td></tr>`).join("")}</table>`:`<p>No refunds are awaiting accounts review.</p>`)};
if(S.tab=="notifications")return T+notificationPanel(S.notifications,"No in-app payment notifications yet.");
if(S.tab=="ai"){const f=checkFraud();return T+`<h2>Order activity review</h2><p class="mut">Simple review flags only: large paid orders and repeated verified-phone activity. These are not an automated fraud determination.</p>${f.length?f.map(x=>`<div class="alert"><b>${esc(x[0])}</b>: ${esc(x[1])}</div>`).join(""):`<p>No activity flags detected.</p>`}`}
const successful=S.payments.filter(p=>p.status=="succeeded"),total=successful.reduce((sum,p)=>sum+Number(p.amount),0),pending=S.payments.filter(p=>p.status=="pending").length;
return T+`<div class="row"><div class="card">Confirmed M-Pesa receipts <b>${KES(total)}</b></div><div class="card">Successful transactions <b>${successful.length}</b></div><div class="card">Pending STK requests <b>${pending}</b></div></div>${mpesaPaymentsTable(S.payments,true)}`}
/* ADMIN */
function mpesaPaymentsTable(payments,canReconcile){return payments.length?`<div class="scroll"><table><thead><tr><th>Time</th><th>Order</th><th>Stage</th><th>Phone</th><th>Amount</th><th>M-Pesa receipt</th><th>Status</th><th>Provider result</th>${canReconcile?"<th>Action</th>":""}</tr></thead><tbody>${payments.map(p=>`<tr><td>${p.completed_at?esc(new Date(p.completed_at).toLocaleString()):esc(new Date(p.created_at).toLocaleString())}</td><td>${esc(p.orders&&p.orders.order_number||p.order_id)}</td><td>${esc(p.stage)}</td><td>${esc(p.phone)}</td><td>${KES(p.amount)}</td><td>${esc(p.receipt_number||"-")}</td><td>${esc(p.status)}</td><td>${esc(p.result_description||"-")}</td>${canReconcile?`<td>${["pending","initiating"].includes(p.status)&&p.id?`<button type="button" data-a="reconcilePayment" data-i="${esc(p.id)}">Reconcile</button>`:"-"}</td>`:""}</tr>`).join("")}</tbody></table></div>`:`<p>No M-Pesa attempts have been recorded.</p>`}
function vAdminUsers(){
const accts=S.staffAccounts||[];
const pending=accts.filter(a=>a.pendingRole);
return `<div class="card">
<h2>Accounts &amp; role assignment</h2>
<p class="mut">Promote or change the role of any existing account directly below. The account's dashboard updates automatically without signing out.</p>
${feedbackHtml("role")}
<div class="scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Current role</th><th>Status</th><th>Assign role</th></tr></thead><tbody>
${accts.length?accts.map(a=>`<tr><td>${esc(a.name)}</td><td>${esc(a.email)}</td><td><span class="tag ${a.role==="customer"?"":"ok"}">${esc(ROLE_NAMES[a.role]||a.role)}</span>${a.pendingRole?` <span class="tag fast">Pending: ${esc(a.pendingRole)}</span>`:""}</td><td>${a.emailConfirmed?"Verified":"Unverified"}</td><td><div class="row"><select id="roleSel_${esc(a.id)}">${Object.entries(ROLE_NAMES).map(([k,label])=>`<option value="${esc(k)}"${a.role===k?" selected":""}>${esc(label)}</option>`).join("")}</select><button type="button" class="p" data-a="assignRole" data-i="${esc(a.id)}">Save</button>${a.pendingRole?`<button type="button" class="d" data-a="cancelInvite" data-i="${esc(a.id)}">Cancel invite</button>`:""}</div></td></tr>`).join(""):`<tr><td colspan="5" class="mut">Could not load account list. Ensure SUPABASE_SERVICE_ROLE_KEY is configured in Vercel and click Refresh.</td></tr>`}
</tbody></table></div>
<p style="margin-top:8px"><button type="button" data-a="refreshAdminUsers">Refresh accounts</button></p>
<hr>
<h3>Invite new staff member</h3>
<p class="mut">Use this for someone who does <b>not</b> have a Barizi account yet. If they already registered as a customer, assign their role in the table above.</p>
<form id="staffInviteForm">
<label>Staff name<br><input id="staffName" maxlength="80" autocomplete="name" required></label>
<p><label>Staff email<br><input id="staffEmail" type="email" autocomplete="email" maxlength="254" required></label></p>
<p><label>Role<br><select id="staffRole" required><option value="chef">Chef / Kitchen</option><option value="gate">Gate</option><option value="rider">Rider</option><option value="accountant">Accountant</option><option value="admin">Admin</option></select></label></p>
<button class="p" type="submit">Send invitation</button>
</form>
<p id="staffInviteMessage" role="status" aria-live="polite" class="${uiFeedback.invite?(uiFeedback.invite.ok?"feedback-ok":"feedback-err"):""}">${uiFeedback.invite?esc(uiFeedback.invite.text):""}</p>
${pending.length?`<p class="mut">${pending.length} pending staff invitation(s) awaiting acceptance.</p>`:""}
<hr>
<h3>Remove other sign-in accounts</h3>
<p class="alert">Disabled in production by default (requires <code>BARIZI_ALLOW_DESTRUCTIVE_RESET=true</code>). Removes every Auth account except the allowlisted owner. Cannot be undone.</p>
<form id="resetAuthForm">
<label>Type <code>DELETE OTHER AUTH USERS</code> to confirm<br><input id="resetAuthConfirmation" autocomplete="off" required></label>
<p><button class="d" type="submit">Remove other Auth accounts</button></p>
</form>
<p id="resetAuthMessage" role="status" aria-live="polite" class="${uiFeedback.reset?(uiFeedback.reset.ok?"feedback-ok":"feedback-err"):""}">${uiFeedback.reset?esc(uiFeedback.reset.text):""}</p>
</div>`;
}
function vAdminCustomers(){
const ledger=S.customerLedger||[];
const offers=S.offersList||[];
const activeOffers=offers.filter(o=>o.is_active);
const assignments=S.customerOffers||[];
const nameById=new Map(ledger.map(c=>[c.customer_id,c.display_name||c.email||"Customer"]));
const tierClass=t=>t==="VIP"?"tier-vip":t==="Frequent"?"tier-frequent":t==="Regular"?"tier-regular":"tier-new";
const freqCount=ledger.filter(c=>c.tier==="Frequent"||c.tier==="VIP").length;
return `<h2>Customer ledger</h2>
${schemaExtrasMissing?`<p class="alert">Apply migration <code>20261222202500_admin_audit_ledger_offers_reviews.sql</code> in Supabase to enable the customer ledger and offers tables.</p>`:""}
<div class="stat-grid"><div class="stat-card"><small>Customers</small><b>${ledger.length}</b></div><div class="stat-card"><small>Frequent &amp; VIP</small><b>${freqCount}</b></div><div class="stat-card"><small>Offer templates</small><b>${activeOffers.length}</b></div><div class="stat-card"><small>Assigned offers</small><b>${assignments.filter(a=>a.status==="assigned").length}</b></div></div>
<div class="row" style="margin-bottom:10px">
<input id="ledgerSearch" placeholder="Search name, email or phone" value="${esc(S.adminSearch)}">
<select id="ledgerTier"><option value="all"${S.adminTierFilter==="all"?" selected":""}>All tiers</option><option value="frequent_plus"${S.adminTierFilter==="frequent_plus"?" selected":""}>Frequent &amp; VIP</option><option value="VIP"${S.adminTierFilter==="VIP"?" selected":""}>VIP</option><option value="Frequent"${S.adminTierFilter==="Frequent"?" selected":""}>Frequent</option><option value="Regular"${S.adminTierFilter==="Regular"?" selected":""}>Regular</option><option value="New"${S.adminTierFilter==="New"?" selected":""}>New</option></select>
<button type="button" class="p" data-a="filterLedger">Search</button>
<button type="button" data-a="exportLedgerCsv">Export CSV</button>
</div>
<div class="scroll"><table><thead><tr><th>Pick</th><th>Customer</th><th>Email / Phone</th><th>Tier</th><th>Orders (Paid/Cancel)</th><th>Total spent</th><th>Avg order</th><th>Last order</th><th>Offers</th></tr></thead><tbody>
${ledger.length?ledger.map(c=>`<tr><td><input type="checkbox" data-pick-customer="${esc(c.customer_id)}"${S.selectedCustomerIds.includes(c.customer_id)?" checked":""}></td><td><b>${esc(c.display_name)}</b></td><td>${esc(c.email)}${c.last_phone?`<br><span class="mut">${esc(c.last_phone)}</span>`:""}</td><td><span class="tier-badge ${tierClass(c.tier)}">${esc(c.tier)}</span></td><td>${c.total_orders} (${c.paid_orders} / ${c.cancelled_orders})</td><td>${KES(c.total_spent)}</td><td>${KES(c.avg_order_value)}</td><td>${c.last_order_at?esc(new Date(c.last_order_at).toLocaleDateString()):"-"}</td><td>${c.active_offers_count} active · ${c.redeemed_offers_count} used</td></tr>`).join(""):`<tr><td colspan="9" class="mut">No matching customers found.</td></tr>`}
</tbody></table></div>
<div class="sub-section">
<h3>Assign offers to frequent customers</h3>
<p class="mut">Create an offer template, then check one or more customers in the ledger above and assign it. Assigned offers notify the customer in-app and can be applied once at checkout.</p>
${feedbackHtml("offer")}
<div class="grid">
<div class="card">
<h4>1. Create offer template</h4>
<form id="createOfferForm">
<p><label>Offer title<br><input id="offerTitle" maxlength="100" placeholder="e.g. VIP 15% Loyalty Reward" required></label></p>
<p><label>Description<br><input id="offerDesc" maxlength="500" placeholder="Short message for the customer"></label></p>
<div class="row"><label>Type<br><select id="offerType"><option value="percentage">% Off</option><option value="fixed_kes">Fixed KES Off</option></select></label><label>Value<br><input id="offerValue" type="number" min="1" step="1" required style="width:100px"></label></div>
<div class="row" style="margin-top:8px"><label>Min order (KES)<br><input id="offerMinOrder" type="number" min="0" step="1" value="0" style="width:120px"></label><label>Code (optional)<br><input id="offerCode" maxlength="20" placeholder="VIP15" style="width:120px"></label></div>
<p><label>Valid until (optional)<br><input id="offerValidUntil" type="datetime-local"></label></p>
<button class="p" type="submit">Create offer</button>
</form>
</div>
<div class="card">
<h4>2. Assign offer to selected customers (<span id="selectedCustCount">${S.selectedCustomerIds.length} selected</span>)</h4>
<form id="assignOfferForm">
<p><label>Choose active offer<br><select id="assignOfferSelect" required><option value="">Select offer...</option>${activeOffers.map(o=>`<option value="${esc(o.id)}">${esc(o.title)} · ${offerLabel(o)}</option>`).join("")}</select></label></p>
<p><label>Personal note (optional)<br><input id="assignOfferNote" maxlength="300" placeholder="Thank you for being a loyal guest!"></label></p>
<p><label>Custom expiry (optional)<br><input id="assignOfferExpires" type="datetime-local"></label></p>
<button class="p" type="submit">Assign to selected customers</button>
</form>
<p style="margin-top:10px"><button type="button" data-a="selectFrequentCustomers">Select all Frequent &amp; VIP</button></p>
</div>
</div>
<h4 style="margin-top:14px">Assigned offers log</h4>
<div class="scroll"><table><thead><tr><th>Customer</th><th>Offer</th><th>Status</th><th>Assigned</th><th>Expires</th><th>Action</th></tr></thead><tbody>
${assignments.length?assignments.map(a=>`<tr><td>${esc(nameById.get(a.customer_id)||a.customer_id)}</td><td>${esc(a.barizi_offers&&a.barizi_offers.title||a.offer_id)} (${offerLabel(a.barizi_offers)})</td><td><span class="tag ${a.status==="assigned"?"ok":a.status==="redeemed"?"fast":""}">${esc(a.status)}</span></td><td>${esc(new Date(a.assigned_at).toLocaleDateString())}</td><td>${a.expires_at?esc(new Date(a.expires_at).toLocaleDateString()):"-"}</td><td>${a.status==="assigned"?`<button type="button" class="d" data-a="revokeOffer" data-i="${esc(a.id)}">Revoke</button>`:"-"}</td></tr>`).join(""):`<tr><td colspan="6" class="mut">No offers assigned yet.</td></tr>`}
</tbody></table></div>
</div>`;
}
function vAdminAudit(){
const perf=S.staffPerformance||[];
const kitchenPerf=perf.filter(p=>p.staff_role==="chef"||p.staff_role==="admin");
const riderPerf=perf.filter(p=>p.staff_role==="rider");
const q=String(S.auditSearch||"").trim().toLowerCase();
const reviewsByOrder=new Map((S.adminReviews||[]).filter(r=>!r.deleted_at).map(r=>[r.order_number,r]));
const filteredOrders=S.orders.filter(o=>{
if(!q)return true;
return [o.id,o.customerName,o.preparedByName,o.packedByName,o.dispatchedByName,o.rider,o.cancelledByName].some(v=>String(v||"").toLowerCase().includes(q));
}).slice(0,40);
return `<h2>Staff performance &amp; order execution audit</h2>
<p class="mut">Track which chef prepared and packed each order, delivery timing, cancellations, and customer reviews linked directly by order code.</p>
${schemaExtrasMissing?`<p class="alert">Apply migration <code>20261222202500_admin_audit_ledger_offers_reviews.sql</code> in Supabase to enable full staff attribution and audit events.</p>`:""}
<h3>Kitchen performance</h3>
<div class="scroll"><table><thead><tr><th>Staff</th><th>Role</th><th>Prepared</th><th>Packed</th><th>Cancelled</th><th>Avg prep</th><th>Reviews</th><th>Service avg</th><th>Food avg</th><th>1–2★ / 4–5★</th><th>Recent codes</th></tr></thead><tbody>
${kitchenPerf.length?kitchenPerf.map(p=>`<tr><td><b>${esc(p.staff_name)}</b><br><span class="mut">${esc(p.staff_email)}</span></td><td>${esc(p.staff_role)}</td><td>${p.orders_handled}</td><td>${p.orders_packed}</td><td>${p.orders_cancelled}</td><td>${p.avg_stage_minutes!=null?esc(p.avg_stage_minutes)+" min":"-"}</td><td>${p.review_count}</td><td>${p.avg_service_rating!=null?esc(p.avg_service_rating):"-"}</td><td>${p.avg_food_rating!=null?esc(p.avg_food_rating):"-"}</td><td><span style="color:var(--bad)">${p.low_rating_count}</span> / <span style="color:var(--ok)">${p.high_rating_count}</span></td><td>${(p.recent_order_codes||[]).map(c=>`<span class="tag">${esc(c)}</span>`).join("")||"-"}</td></tr>`).join(""):`<tr><td colspan="11" class="mut">No kitchen staff activity recorded yet.</td></tr>`}
</tbody></table></div>
<h3 style="margin-top:16px">Rider performance</h3>
<div class="scroll"><table><thead><tr><th>Rider</th><th>Completed</th><th>Avg delivery</th><th>Reviews</th><th>Rider avg</th><th>Service avg</th><th>1–2★ / 4–5★</th><th>Recent codes</th></tr></thead><tbody>
${riderPerf.length?riderPerf.map(p=>`<tr><td><b>${esc(p.staff_name)}</b><br><span class="mut">${esc(p.staff_email)}</span></td><td>${p.orders_handled}</td><td>${p.avg_stage_minutes!=null?esc(p.avg_stage_minutes)+" min":"-"}</td><td>${p.review_count}</td><td>${p.avg_rider_rating!=null?esc(p.avg_rider_rating):"-"}</td><td>${p.avg_service_rating!=null?esc(p.avg_service_rating):"-"}</td><td><span style="color:var(--bad)">${p.low_rating_count}</span> / <span style="color:var(--ok)">${p.high_rating_count}</span></td><td>${(p.recent_order_codes||[]).map(c=>`<span class="tag">${esc(c)}</span>`).join("")||"-"}</td></tr>`).join(""):`<tr><td colspan="8" class="mut">No rider activity recorded yet.</td></tr>`}
</tbody></table></div>
<div class="sub-section">
<h3>Order execution chain of custody</h3>
<div class="row" style="margin-bottom:10px"><input id="auditSearch" placeholder="Search order code (BB1001) or staff name" value="${esc(S.auditSearch)}" size="36"><button type="button" class="p" data-a="filterAudit">Filter</button></div>
${filteredOrders.length?filteredOrders.map(o=>{
const rev=reviewsByOrder.get(o.id);
const evs=(S.orderEvents||[]).filter(e=>e.order_number===o.id||e.order_id===o.dbId).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
return `<article class="card" style="margin:10px 0"><div class="row sp"><b>Order ${esc(o.id)} · ${esc(o.customerName)}</b><span class="tag ${o.status==="cancelled"?"bad":"ok"}">${esc(st[o.status]||o.status)}</span></div>
<p class="mut">Prepared by: <b>${esc(o.preparedByName||"-")}</b> · Packed by: <b>${esc(o.packedByName||"-")}</b> (Prep: ${fmtDuration(o.preparingStartedAt,o.packedAt)}) · Dispatched by: <b>${esc(o.dispatchedByName||"-")}</b> · Rider: <b>${esc(o.rider||"-")}</b> (Delivery: ${fmtDuration(o.dispatchedAt,o.arrivedAt)})${o.cancelledByName?` · Cancelled by: <b>${esc(o.cancelledByName)}</b> (${esc(o.cancelReason||"")})`:""}</p>
${rev?`<p style="margin:4px 0"><span class="tag ok">Linked Review ${esc(rev.order_number)}</span> Rider: ${starIcons(rev.rider_rating)} · Service: ${starIcons(rev.service_rating)}${rev.food_rating!=null?` · Food: ${starIcons(rev.food_rating)}`:""}${rev.comment?` — “${esc(rev.comment)}”`:""}</p>`:`<p class="mut" style="margin:4px 0">No review submitted for this order yet.</p>`}
${evs.length?`<div class="timeline">${evs.map(e=>`<div class="timeline-item"><b>${esc(e.action.replace(/_/g," "))}</b> · ${esc(e.actor_name)} (${esc(e.actor_role)}) <span class="mut">${esc(new Date(e.created_at).toLocaleString())}</span></div>`).join("")}</div>`:""}
</article>`;
}).join(""):`<p class="mut">No matching orders found.</p>`}
</div>`;
}
function vAdminChefActivity(){
const events=S.orderEvents||[];
const chefOrders=S.orders.filter(o=>{
const orderEvents=events.filter(e=>e.order_number===o.id||e.order_id===o.dbId);
return Boolean(o.preparedByName||o.packedByName||
  orderEvents.some(e=>e.actor_role==="chef"));
}).sort((a,b)=>Number(b.createdAt||0)-Number(a.createdAt||0));
return `<h2>Chef activity — read-only oversight</h2>
<p class="mut">Follow customer orders through chef preparation and packing, then onward to gate dispatch, rider delivery, and final completion. This view does not change chef actions.</p>
${chefOrders.length?chefOrders.map(o=>{
const evs=events.filter(e=>e.order_number===o.id||e.order_id===o.dbId)
  .sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
return `<article class="card" style="margin:10px 0">
<div class="row sp"><b>Order ${esc(o.id)} · ${esc(o.customerName)}</b><span class="tag ${o.status==="cancelled"?"bad":"ok"}">${esc(st[o.status]||o.status)}</span></div>
<p class="mut">${o.items.map(i=>esc(i.n)+(i.quantity>1?` ×${i.quantity}`:"")).join(", ")}</p>
<p class="mut">Customer order: ${esc(new Date(o.createdAt).toLocaleString())} · Payment: ${esc(o.paymentStatus||"not integrated")} · Total: ${KES(o.total)}</p>
<p>Prepared by: <b>${esc(o.preparedByName||"-")}</b>${o.preparingStartedAt?` · Started: ${esc(new Date(o.preparingStartedAt).toLocaleString())}`:""} · Packed by: <b>${esc(o.packedByName||"-")}</b>${o.packedAt?` · Packed: ${esc(new Date(o.packedAt).toLocaleString())}`:""} · Prep time: ${fmtDuration(o.preparingStartedAt,o.packedAt)}</p>
<p class="mut">Gate dispatch: <b>${esc(o.dispatchedByName||"-")}</b>${o.dispatchedAt?` · ${esc(new Date(o.dispatchedAt).toLocaleString())}`:""} · Rider: <b>${esc(o.rider||"-")}</b>${o.arrivedAt?` · Arrived: ${esc(new Date(o.arrivedAt).toLocaleString())}`:""} · Completed: ${o.completedAt?esc(new Date(o.completedAt).toLocaleString()):"-"}</p>
${evs.length?`<div class="timeline">${evs.map(e=>`<div class="timeline-item"><b>${esc(e.action.replace(/_/g," "))}</b> · ${esc(e.actor_name||"System")} (${esc(e.actor_role||"system")}) <span class="mut">${esc(new Date(e.created_at).toLocaleString())}</span></div>`).join("")}</div>`:`<p class="mut">No execution timeline recorded for this order.</p>`}
</article>`;
}).join(""):`<p class="mut">No chef activity has been recorded yet.</p>`}`;
}
function vAdminReviews(){
const all=S.adminReviews||[];
const q=String(S.reviewSearch||"").trim().toLowerCase();
const list=all.filter(r=>{
if(!S.showDeletedReviews&&r.deleted_at)return false;
if(S.reviewFilter==="low"&&!(r.rider_rating<=2||r.service_rating<=2||(r.food_rating!=null&&r.food_rating<=2)))return false;
if(S.reviewFilter==="high"&&!(r.rider_rating>=4&&r.service_rating>=4))return false;
if(q&&![r.order_number,r.customer_display_name,r.rider_name,r.prepared_by_name,r.packed_by_name,r.comment].some(v=>String(v||"").toLowerCase().includes(q)))return false;
return true;
});
return `<h2>Customer reviews &amp; moderation</h2>
<p class="mut">Every review is linked by its order code to the kitchen staff and rider who executed the order. Only the administrator can delete a review (soft-delete preserves your internal audit record).</p>
<div class="row" style="margin-bottom:10px">
<input id="reviewSearch" placeholder="Order code, customer, chef, rider..." value="${esc(S.reviewSearch)}" size="30">
<select id="reviewFilter"><option value="all"${S.reviewFilter==="all"?" selected":""}>All ratings</option><option value="low"${S.reviewFilter==="low"?" selected":""}>Low (1–2★ alerts)</option><option value="high"${S.reviewFilter==="high"?" selected":""}>Good (4–5★)</option></select>
<label><input type="checkbox" id="showDeletedReviews"${S.showDeletedReviews?" checked":""}> Show deleted</label>
<button type="button" data-a="filterReviews">Apply</button>
</div>
${list.length?list.map(r=>`<article class="card review-card ${r.rider_rating<=2||r.service_rating<=2?"low":""} ${r.deleted_at?"deleted":""}">
<div class="row sp"><b>Order ${esc(r.order_number)} · ${esc(r.customer_display_name)}</b><span class="mut">${esc(new Date(r.created_at).toLocaleString())}</span></div>
<div class="row" style="margin:6px 0"><span>Rider: ${starIcons(r.rider_rating)}</span><span>Service: ${starIcons(r.service_rating)}</span>${r.food_rating!=null?`<span>Food: ${starIcons(r.food_rating)}</span>`:""}</div>
<p class="mut" style="margin:4px 0">Linked staff — Kitchen prep: <b>${esc(r.prepared_by_name||"-")}</b> · Packed by: <b>${esc(r.packed_by_name||"-")}</b> · Rider: <b>${esc(r.rider_name||"-")}</b></p>
${r.comment?`<p style="margin:6px 0">${esc(r.comment)}</p>`:`<p class="mut">No written comment.</p>`}
${r.deleted_at?`<p class="alert">Deleted by admin on ${esc(new Date(r.deleted_at).toLocaleString())} · Reason: ${esc(r.delete_reason||"-")}</p>`:`<button type="button" class="d" data-a="deleteReview" data-i="${esc(r.id)}">Delete review (admin only)</button>`}
</article>`).join(""):`<p class="mut">No reviews match the selected filters.</p>`}`;
}
function vAdminRiders(){
const riders=S.staffRiders||[],profiles=S.riderProfiles||[],conduct=S.riderConduct||[],earnings=S.riderEarnings||[];
const assignable=S.orders.filter(order=>["packed","enroute","arrived"].includes(order.status));
const riderOptions=riders.map(rider=>{
const profile=riderProfileFor(rider.id),performance=riderPerformanceFor(rider.id);
return `<option value="${esc(rider.id)}">${esc(rider.name)} · ${esc(riderModeLabel(profile&&profile.transport_mode))} · ${performance&&performance.avg_rider_rating!=null?`${Number(performance.avg_rider_rating).toFixed(1)}★`:"No rating"} · ${performance?performance.orders_handled||0:"0"} deliveries</option>`;
}).join("");
return `<h2>Rider operations</h2>
<p class="mut">Assign orders by performance and transport mode, view the latest shared location, record route conduct, and control compensation.</p>
${schemaExtrasMissing?`<p class="alert">Rider operations tables are not installed yet. Apply migration <code>20261225151500_rider_operations.sql</code> in Supabase.</p>`:""}
<section class="card" style="margin:10px 0">
<h3>Assign or reassign an order</h3>
${assignable.length?`<div class="row"><select id="adminOrderSelect" aria-label="Order to assign"><option value="">Choose order</option>${assignable.map(order=>`<option value="${esc(order.id)}">${esc(order.id)} · ${esc(st[order.status]||order.status)} · ${esc(order.loc||"No address")}</option>`).join("")}</select><select id="adminRiderSelect" aria-label="Rider"><option value="">Choose rider</option>${riderOptions}</select><button class="p" data-a="assignAdminOrder">Assign selected rider</button></div><p class="mut">Packed orders are dispatched; active orders are reassigned. The action is recorded in the order audit trail.</p>`:`<p class="mut">No packed or active delivery is available to assign.</p>`}
</section>
<section class="card" style="margin:10px 0">
<h3>Performance and transport</h3>
<div class="scroll"><table><tr><th>Rider</th><th>Transport</th><th>Deliveries</th><th>Average arrival</th><th>Rider rating</th><th>Low ratings</th></tr>${riders.map(rider=>{
const profile=riderProfileFor(rider.id),performance=riderPerformanceFor(rider.id);
return `<tr><td>${esc(rider.name)}</td><td>${esc(riderModeLabel(profile&&profile.transport_mode))}</td><td>${performance?performance.orders_handled||0:0}</td><td>${performance&&performance.avg_stage_minutes!=null?`${Number(performance.avg_stage_minutes).toFixed(1)} min`:"-"}</td><td>${performance&&performance.avg_rider_rating!=null?`${Number(performance.avg_rider_rating).toFixed(2)} / 5`:"-"}</td><td>${performance?performance.low_rating_count||0:0}</td></tr>`;
}).join("")||'<tr><td colspan="6">No active riders.</td></tr>'}</table></div>
</section>
<section class="card" style="margin:10px 0">
<h3>Compensation settings</h3>
${riders.map(rider=>{
const profile=riderProfileFor(rider.id)||{};
return `<div class="card" style="margin:8px 0"><b>${esc(rider.name)}</b><div class="row" style="margin-top:8px"><label>Transport<select id="riderTransport_${esc(rider.id)}"><option value="motorbike"${profile.transport_mode==="motorbike"?" selected":""}>Motorbike</option><option value="bicycle"${profile.transport_mode==="bicycle"?" selected":""}>Bicycle</option><option value="car"${profile.transport_mode==="car"?" selected":""}>Car</option><option value="walking"${profile.transport_mode==="walking"?" selected":""}>Walking</option><option value="other"${profile.transport_mode==="other"||!profile.transport_mode?" selected":""}>Other</option></select></label><label>Payment<select id="riderPayMode_${esc(rider.id)}"><option value="monthly"${profile.payment_mode==="monthly"||!profile.payment_mode?" selected":""}>Monthly payroll</option><option value="per_delivery"${profile.payment_mode==="per_delivery"?" selected":""}>Per delivery</option></select></label><label>Monthly salary<input id="riderMonthly_${esc(rider.id)}" type="number" min="0" step="0.01" value="${esc(profile.monthly_salary||0)}"></label><label>Per-delivery rate<input id="riderPerDelivery_${esc(rider.id)}" type="number" min="0" step="0.01" value="${esc(profile.per_delivery_rate||0)}"></label><label>Incentive rate<input id="riderIncentive_${esc(rider.id)}" type="number" min="0" step="0.01" value="${esc(profile.incentive_rate||0)}"></label><button class="p" data-a="saveRiderCompensation" data-i="${esc(rider.id)}">Save compensation</button><button data-a="recordRiderIncentive" data-i="${esc(rider.id)}">Record incentive</button></div></div>`;
}).join("")||"<p>No active riders.</p>"}
</section>
<section class="card" style="margin:10px 0">
<h3>Latest shared locations</h3>
<div class="scroll"><table><tr><th>Rider</th><th>Coordinates</th><th>Accuracy</th><th>Updated</th><th>Map</th></tr>${riders.map(rider=>{
const location=riderLocationFor(rider.id);
if(!location)return `<tr><td>${esc(rider.name)}</td><td colspan="4" class="mut">No location shared.</td></tr>`;
const lat=Number(location.latitude),lng=Number(location.longitude);
return `<tr><td>${esc(rider.name)}</td><td>${lat.toFixed(6)}, ${lng.toFixed(6)}</td><td>${location.accuracy_meters!=null?`${Number(location.accuracy_meters).toFixed(0)} m`:"-"}</td><td>${esc(new Date(location.updated_at).toLocaleString())}</td><td><a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener noreferrer">Open map</a></td></tr>`;
}).join("")||'<tr><td colspan="5">No active riders.</td></tr>'}</table></div>
</section>
<section class="card" style="margin:10px 0">
<h3>Conduct and route issues</h3>
${riders.map(rider=>`<div class="row sp"><b>${esc(rider.name)}</b><button class="d" data-a="recordRiderConduct" data-i="${esc(rider.id)}">Record warning / route issue</button></div>`).join("")||"<p>No active riders.</p>"}
${conduct.length?conduct.map(entry=>`<article class="card" style="margin:8px 0"><div class="row sp"><b>${esc((riders.find(rider=>rider.id===entry.rider_id)||{}).name||"Rider")}</b><span class="tag ${entry.severity==="serious"?"bad":entry.severity==="warning"?"fast":""}">${esc(entry.severity)}</span></div><p>${esc(entry.note)}</p><p class="mut">${esc(entry.category.replace(/_/g," "))}${entry.route_issue?" · Route issue":""} · ${esc(new Date(entry.created_at).toLocaleString())}</p></article>`).join(""):`<p class="mut">No conduct records have been added.</p>`}
</section>
<section class="card" style="margin:10px 0">
<h3>Recorded earnings</h3>
${earnings.length?`<div class="scroll"><table><tr><th>Rider</th><th>Date</th><th>Type</th><th>Amount</th><th>Note</th></tr>${earnings.map(entry=>`<tr><td>${esc((riders.find(rider=>rider.id===entry.rider_id)||{}).name||"Rider")}</td><td>${esc(new Date(entry.created_at).toLocaleString())}</td><td>${esc(entry.earning_type)}</td><td>${KES(entry.amount)}</td><td>${esc(entry.note||"-")}</td></tr>`).join("")}</table></div>`:`<p class="mut">No earnings entries have been recorded.</p>`}
</section>`}
function vAdmin(){const T=tabs([["over","Overview"],["users","Users & rights"],["customers","Customers & offers"],["chef","Chef activity"],["audit","Staff audit"],["reviews","Reviews"],["riders","Riders"],["ledger","Transaction ledger"],["notifications","Notifications"]]);
if(S.tab=="ledger")return T+`<h2>Safaricom M-Pesa transaction ledger</h2><p class="mut">Entries are recorded from server-side STK callbacks; failed and pending attempts are shown separately from confirmed receipts.</p>${mpesaPaymentsTable(S.payments,true)}`;
if(S.tab=="notifications")return T+notificationPanel(S.notifications,"No in-app payment or review notifications yet.");
if(S.tab=="users")return T+vAdminUsers();
if(S.tab=="customers")return T+vAdminCustomers();
if(S.tab=="chef")return T+vAdminChefActivity();
if(S.tab=="audit")return T+vAdminAudit();
if(S.tab=="reviews")return T+vAdminReviews();
if(S.tab=="riders")return T+vAdminRiders();
const f=checkFraud();
const activeReviews=(S.adminReviews||[]).filter(r=>!r.deleted_at);
const lowReviews=activeReviews.filter(r=>r.rider_rating<=2||r.service_rating<=2).length;
return T+`<div class="stat-grid"><div class="stat-card"><small>Orders</small><b>${S.orders.length}</b></div><div class="stat-card"><small>Active</small><b>${S.orders.filter(o=>!["done","cancelled"].includes(o.status)).length}</b></div><div class="stat-card"><small>Cancelled</small><b>${S.orders.filter(o=>o.status=="cancelled").length}</b></div><div class="stat-card"><small>Customers</small><b>${(S.customerLedger||[]).length}</b></div><div class="stat-card"><small>Reviews (Low 1–2★)</small><b>${activeReviews.length} (${lowReviews})</b></div><div class="stat-card"><small>Alerts</small><b>${f.length}</b></div></div><h3>Alerts</h3>${f.length?f.map(x=>`<div class="alert"><b>${esc(x[0])}</b>: ${esc(x[1])}</div>`).join(""):"<p>All clear.</p>"}`}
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
if(a=="startLocationSharing"){
if(!navigator.geolocation){toast("This device does not support location sharing.");return}
if(riderLocationWatchId!==null){toast("Location sharing is already active.");return}
S.riderLocationStatus="Requesting location permission...";
render();
riderLocationSharing=true;
riderLocationWatchId=navigator.geolocation.watchPosition(async position=>{
try{
const {error}=await DB.rpc("rider_share_location",{
p_latitude:position.coords.latitude,
p_longitude:position.coords.longitude,
p_accuracy_meters:Number.isFinite(position.coords.accuracy)?position.coords.accuracy:null
});
if(error)throw error;
S.riderLocationStatus=`Location updated ${new Date().toLocaleTimeString()}.`;
await loadRemoteState();render();
}catch(error){
console.error("Could not update the rider location.",error);
S.riderLocationStatus="Location could not be updated. Check permission and connection.";
toast("Your location could not be updated. Check permission and connection.");
}
},error=>{
console.error("Location sharing failed.",error);
riderLocationSharing=false;
if(riderLocationWatchId!==null){
navigator.geolocation.clearWatch(riderLocationWatchId);
riderLocationWatchId=null;
}
S.riderLocationStatus=error&&error.code===1?"Location permission was denied.":"Location sharing could not start.";
render();
},{enableHighAccuracy:true,timeout:15000,maximumAge:10000});
return
}
if(a=="stopLocationSharing"){
if(riderLocationWatchId!==null)navigator.geolocation.clearWatch(riderLocationWatchId);
riderLocationWatchId=null;riderLocationSharing=false;
S.riderLocationStatus="Location sharing stopped. The last position remains visible.";
render();return
}
if(a=="saveRiderCompensation"&&user.role==="admin"){
const transportMode=$("#riderTransport_"+i).value,paymentMode=$("#riderPayMode_"+i).value;
const monthlySalary=Number($("#riderMonthly_"+i).value),perDeliveryRate=Number($("#riderPerDelivery_"+i).value),incentiveRate=Number($("#riderIncentive_"+i).value);
if(!Number.isFinite(monthlySalary)||!Number.isFinite(perDeliveryRate)||!Number.isFinite(incentiveRate)||monthlySalary<0||perDeliveryRate<0||incentiveRate<0){toast("Enter valid non-negative compensation values.");return}
const {error}=await DB.rpc("admin_set_rider_compensation",{p_rider_id:i,p_transport_mode:transportMode,p_payment_mode:paymentMode,p_monthly_salary:monthlySalary,p_per_delivery_rate:perDeliveryRate,p_incentive_rate:incentiveRate});
if(error)throw error;
toast("Rider compensation settings saved.");
await loadRemoteState();render();return
}
if(a=="recordRiderIncentive"&&user.role==="admin"){
openRiderIncentiveDialog(i,async values=>{
try{
const {error}=await DB.rpc("admin_record_rider_incentive",{p_rider_id:i,p_amount:values.amount,p_note:values.note,p_period_start:values.periodStart,p_period_end:values.periodEnd});
if(error)throw error;
toast("Rider incentive recorded.");
await loadRemoteState();render();
}catch(error){reportActionError(error)}
});
return
}
if(a=="recordRiderConduct"&&user.role==="admin"){
openRiderConductDialog(i,async values=>{
try{
const {error}=await DB.rpc("admin_record_rider_conduct",{p_rider_id:i,p_category:values.category,p_severity:values.severity,p_note:values.note,p_route_issue:values.routeIssue});
if(error)throw error;
toast("Rider conduct record saved.");
await loadRemoteState();render();
}catch(error){reportActionError(error)}
});
return
}
if(a=="assignAdminOrder"&&user.role==="admin"){
const orderId=$("#adminOrderSelect").value,riderId=$("#adminRiderSelect").value;
if(!orderId||!riderId){toast("Choose both an order and a rider.");return}
const selectedOrder=O(orderId);
if(!selectedOrder){toast("The selected order is no longer available.");return}
openReasonDialog("Assign order "+selectedOrder.id,"Reason or obstruction note (recorded in audit log)","e.g. Rider unavailable near the route","Confirm assignment",reason=>{
const action=selectedOrder.status==="packed"?"dispatch":"reassign_rider";
transitionOrder(selectedOrder,action,{riderId,reason:reason||"Assigned by administrator"}).catch(reportActionError);
});
return
}
if(user.role=="customer"&&i&&O(i)&&O(i).customerUsername!=user.id){toast("You can only view or update your own orders.");return}
const o=O(i);
if(a=="add"){S.cart.push({...S.menu.find(m=>m.id==i)});toast("Added to your order")}
if(a=="rm")S.cart.splice(i,1);
if(a=="gps"){S.loc=$("#loc").value;saveState();navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>{S.loc=p.coords.latitude.toFixed(4)+", "+p.coords.longitude.toFixed(4);saveState();render()},()=>toast("GPS blocked. Please type your location.")):0;return}
if(a=="pay"){
if(checkoutInProgress)return;
S.phone=$("#ph").value;S.loc=$("#loc").value;
if(!S.cart.length){toast("Add at least one menu item first.");return}
const paymentPhone=normalizePhone(S.phone);
if(!paymentPhone){toast("Enter a valid Kenyan mobile number with 10 to 13 digits for the M-Pesa STK prompt.");return}
if(!S.loc.trim()){toast("Add your delivery location first.");return}
checkoutInProgress=true;
if(el)el.disabled=true;
try{
let orderId;
try{
orderId=await createRemoteOrder([...S.cart],paymentPhone,S.loc,$("#cus").value.trim(),$("#inAppNotifications").checked,S.selectedOfferId||null);
}catch(error){
console.error("Supabase could not save or confirm the Barizi checkout order.",error);
toast(checkoutOrderFailureMessage(error));return
}
let paymentNotice="";
try{
const result=await apiPost("/api/mpesa",{action:"start",orderId,stage:"initial"});
paymentNotice=result.message||"STK prompt sent. Approve it on your phone.";
toast(paymentNotice);
S.cart=[];S.selectedOfferId="";S.tab="track";saveState();
if(typeof setTimeout==="function")setTimeout(async()=>{try{await apiPost("/api/mpesa-expire",{orderId});await loadRemoteState();render()}catch(error){console.warn("Could not clean up the unpaid order after five minutes.",error)}},5*60*1000);
}catch(error){
console.error("The M-Pesa STK request failed.",error);
paymentNotice=checkoutPaymentFailureMessage(error);
toast(paymentNotice);
}
try{
await loadRemoteState();render();
}catch(error){
console.error("Order/payment status could not be refreshed after checkout.",error);
toast(`${paymentNotice} Its latest status could not be refreshed. Check Orders & tracking before retrying.`);
}
return
}finally{
checkoutInProgress=false;
if(el&&el.isConnected)el.disabled=false;
}
}
if(["initialStk","balanceStk"].includes(a)&&o){
const stage=a=="initialStk"?"initial":"balance";
try{
const result=await apiPost("/api/mpesa",{action:"start",orderId:o.dbId,stage});
toast(result.message);
}catch(error){
console.error("Could not start the requested M-Pesa STK payment.",error);
toast(checkoutPaymentFailureMessage(error));
}
return
}
if(["confirm","prep","pack","dispatch","arrive","deliver","cancel"].includes(a)&&o){
let action={confirm:"customer_confirm",prep:"start_preparing",pack:"pack",dispatch:"dispatch",arrive:"arrive",deliver:"deliver",cancel:"cancel"}[a];
const extra={};
if(a=="dispatch"){
extra.riderId=$("#rd"+o.dbId).value;
if(!extra.riderId){toast("Choose an active rider before dispatching.");return}
}
if(a=="cancel"){
openReasonDialog("Cancel order "+o.id,"Reason for cancellation (optional; recorded in audit log)","e.g. Ingredient unavailable","Confirm cancel",reason=>{
transitionOrder(o,"cancel",{reason:reason||"Cancelled by kitchen"}).catch(reportActionError);
});
return
}
await transitionOrder(o,action,extra);return
}
if(a=="reassignRider"&&o){
const riderId=$("#rr"+o.dbId).value;
if(!riderId){toast("Choose an active rider.");return}
await transitionOrder(o,"reassign_rider",{riderId,reason:"Reassigned by "+user.name});
toast("Rider reassigned for "+o.id);return
}
if(a=="submitReview"&&o){
const riderRating=Number($("#revRider_"+o.dbId).value);
const serviceRating=Number($("#revService_"+o.dbId).value);
const foodRaw=$("#revFood_"+o.dbId).value;
const foodRating=foodRaw?Number(foodRaw):null;
const comment=$("#revComment_"+o.dbId).value.trim();
if(el)el.disabled=true;
try{
const {error}=await DB.rpc("submit_barizi_review",{p_order_id:o.dbId,p_rider_rating:riderRating,p_service_rating:serviceRating,p_food_rating:foodRating,p_comment:comment||null});
if(error)throw error;
toast("Thank you! Your review for "+o.id+" has been submitted.");
await loadRemoteState();render();
}finally{if(el&&el.isConnected)el.disabled=false}
return
}
if(a=="deleteReview"&&user.role==="admin"){
openReasonDialog("Delete review (admin only)","Reason for removing this review (kept in audit log)","e.g. Offensive language or duplicate feedback","Delete review",async reason=>{
try{
const {error}=await DB.rpc("admin_delete_barizi_review",{p_review_id:i,p_reason:reason||"Removed by administrator"});
if(error)throw error;
toast("Review removed from public view and logged in the audit trail.");
await loadRemoteState();render();
}catch(err){reportActionError(err)}
});
return
}
if(a=="assignRole"&&user.role==="admin"){
const sel=$("#roleSel_"+i);if(!sel)return;
if(el)el.disabled=true;
try{
const result=await apiPost("/api/staff-provision",{action:"assign-role",userId:i,role:sel.value});
uiFeedback.role={ok:true,text:result.message};
toast(result.message);
await loadRemoteState();render();
}catch(err){
uiFeedback.role={ok:false,text:err&&err.message||"Could not update role."};
render();
}finally{if(el&&el.isConnected)el.disabled=false}
return
}
if(a=="cancelInvite"&&user.role==="admin"){
if(!window.confirm("Cancel this pending staff invitation?"))return;
const result=await apiPost("/api/staff-provision",{action:"cancel-invite",userId:i});
uiFeedback.role={ok:true,text:result.message};
await loadRemoteState();render();return
}
if(a=="refreshAdminUsers"){await loadRemoteState();render();return}
if(a=="filterLedger"){const s=$("#ledgerSearch");if(s)S.adminSearch=s.value;await loadRemoteState();render();return}
if(a=="filterAudit"){const s=$("#auditSearch");if(s)S.auditSearch=s.value;render();return}
if(a=="filterReviews"){const s=$("#reviewSearch");if(s)S.reviewSearch=s.value;render();return}
if(a=="selectFrequentCustomers"){
S.selectedCustomerIds=(S.customerLedger||[]).filter(c=>c.tier==="Frequent"||c.tier==="VIP").map(c=>c.customer_id);
render();return
}
if(a=="revokeOffer"&&user.role==="admin"){
if(!window.confirm("Revoke this unredeemed customer offer?"))return;
const {error}=await DB.rpc("admin_revoke_customer_offer",{p_customer_offer_id:i});
if(error)throw error;
uiFeedback.offer={ok:true,text:"Offer assignment revoked."};
await loadRemoteState();render();return
}
if(a=="exportLedgerCsv"&&user.role==="admin"){
const rows=[["Customer","Email","Phone","Tier","Total Orders","Paid Orders","Cancelled","Total Spent (KES)","Avg Order (KES)","Last Order","Active Offers","Redeemed Offers"]];
(S.customerLedger||[]).forEach(c=>rows.push([c.display_name,c.email,c.last_phone,c.tier,c.total_orders,c.paid_orders,c.cancelled_orders,c.total_spent,c.avg_order_value,c.last_order_at||"",c.active_offers_count,c.redeemed_offers_count]));
const csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n");
const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
const url=URL.createObjectURL(blob);const link=document.createElement("a");
link.href=url;link.download="barizi-customer-ledger.csv";link.click();URL.revokeObjectURL(url);
return
}
if(a=="reconcilePayment"&&["admin","accountant"].includes(user.role)){
if(el)el.disabled=true;
try{
const result=await apiPost("/api/mpesa-reconcile",{paymentId:i});
toast(result.message);
await loadRemoteState();render();
}catch(err){toast(err&&err.message||"Could not reconcile payment.");}
finally{if(el&&el.isConnected)el.disabled=false}
return
}
if(a=="refundProcessed"&&o){
const refundReference=window.prompt("Enter the M-Pesa receipt reference after sending the refund outside Barizi:");
if(!refundReference||refundReference.trim().length<3)return;
await transitionOrder(o,"refund_processed",{refundReference:refundReference.trim()});return
}
if(a=="advisorOrder"){if(user.role!="customer"){toast("Only customers can add recommendations to My order.");return}const m=S.menu.find(x=>String(x.id)==String(i)),profile=advisorProfile();if(!m||!m.ok||(S.kitchenClosed&&m.t=="wait")){toast("That dish is no longer available. Please choose another recommendation.");return}if(profile.allergies.length){toast("Please ask the chef to confirm allergy ingredients and cross-contact before ordering.");return}S.cart.push({...m});S.tab="cart";toast("Added to My order. Review your details to continue to order.")}
if(a=="chat"){const v=$("#cin").value.trim();if(!v)return;S.chat.push({t:v,safeHtml:false});S.chat.push({b:1,t:bot(v),safeHtml:true})}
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
