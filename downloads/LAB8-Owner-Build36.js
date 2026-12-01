// LAB8 Owner for Scriptable — local booking management
const OWNER_BUILD="36";
const fm = FileManager.local();
const path = fm.joinPath(fm.documentsDirectory(), "LAB8-owner-bookings.json");
const plans = [{name:"Starter",days:7,price:500},{name:"Standard",months:1,price:950},{name:"Gold",months:6,price:3500},{name:"Signature",months:18,price:6000}];
const planCodes={Starter:"7d",Standard:"1m",Gold:"6m",Signature:"18m"};
function normalizeEmail(v){return String(v||"").trim().toLowerCase();}
function normalizeDevice(v){const m=String(v||"").toUpperCase().match(/LAB8(?:-[0-9A-F]{4}){4}/);return m?m[0]:"";}
function extractInvite(v){const s=String(v||"").trim();const labeled=s.match(/Invitation Public Key\s*:\s*([A-Za-z0-9+/_=-]{80,512})/i);if(labeled)return labeled[1].replace(/\s/g,"");const tokens=s.match(/[A-Za-z0-9+/_=-]{80,512}/g)||[];return (tokens.find(x=>x.length>=80)||"").replace(/\s/g,"");}
function validIdentity(email,device){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))&&/^LAB8(-[0-9A-F]{4}){4}$/.test(normalizeDevice(device));}
function validActivationCode(v){return /^LB8\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(String(v||"").trim());}
function bookingState(r){return r.cancelled?( "cancelled"):(validActivationCode(r.activationCode)||r.legacyCodeIssued)?"codeIssued":r.paid?"paid":r.paymentPending?"paymentPending":"booked";}
function queryBookings(rows,q,state){q=q.trim().toLowerCase();return rows.filter(r=>(!state||bookingState(r)===state)&&[r.email,r.device,r.id,r.plan,planCodes[r.plan],bookingState(r)].some(x=>String(x).toLowerCase().includes(q))).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.id.localeCompare(b.id));}
function importSwift(r){if(!r.status||!planCodes||!Object.values(planCodes).includes(r.plan))return r;const plan=Object.keys(planCodes).find(k=>planCodes[k]===r.plan);return {id:r.id.toLowerCase(),email:r.email,device:r.device,plan,price:plans.find(p=>p.name===plan).price,createdAt:new Date((r.created+978307200)*1000).toISOString(),paid:["paid","codeIssued"].includes(r.status),paymentPending:r.status==="paymentPending",cancelled:r.status==="cancelled",legacyCodeIssued:r.status==="codeIssued"};}
async function editBooking(rows,r){if(r.paid){await note("Locked","Paid identity cannot be changed without reissuing activation.");return;}const a=new Alert();a.title="Edit booking";a.addTextField("Email",r.email);a.addTextField("Device",r.device);a.addAction("Continue");a.addCancelAction("Back");if(await a.presentAlert()<0)return;const email=a.textFieldValue(0).trim().toLowerCase(),device=a.textFieldValue(1).trim().toUpperCase();if(!validIdentity(email,device)||rows.some(x=>x.id!==r.id&&x.device===device&&!x.cancelled&&status(x)!=="Expired")){await note("Invalid","Invalid identity or duplicate device");return;}const i=await choose("Plan",plans.map(p=>p.name));if(i<0)return;Object.assign(r,{email,device,plan:plans[i].name,price:plans[i].price});save(rows);}
async function changeState(rows,r){if(r.paid){await note("Locked","Paid records are retained.");return;}const i=await choose("Booking status",["Booked","Payment pending","Cancelled"]);if(i<0)return;r.paymentPending=i===1;r.cancelled=i===2;save(rows);}

function sameCustomerRecord(x,r){return !!x&&(x.id===r.id||normalizeDevice(x.device)===normalizeDevice(r.device));}
function purgeCustomerFromFile(file,r){
  try{
    if(!fm.fileExists(file))return;
    const data=JSON.parse(fm.readString(file));
    if(!Array.isArray(data))return;
    const clean=data.filter(x=>!sameCustomerRecord(x,r));
    fm.writeString(file,JSON.stringify(clean,null,2));
  }catch(e){}
}
async function purgeDeviceIdEverywhere(rows){
  const a=new Alert();
  a.title="PURGE DEVICE ID";
  a.message="Enter the Android Device ID to permanently remove every matching customer record from the main database and all local recovery copies on this iPhone.";
  a.addTextField("LAB8-XXXX-XXXX-XXXX-XXXX");
  a.addAction("Continue");
  a.addCancelAction("Cancel");
  if(await a.presentAlert()<0)return false;
  const device=normalizeDevice(a.textFieldValue(0));
  if(!device){await note("Invalid Device ID","Enter a valid LAB8 Device ID.");return false;}
  const matches=rows.filter(x=>normalizeDevice(x.device)===device);
  if(!matches.length){
    purgeCustomerFromFile(path+".bak",{id:"",device});
    purgeCustomerFromFile(path+".before-recovery",{id:"",device});
    await note("No Active Record","No main customer record matched this Device ID. Recovery copies were checked and purged.");
    return true;
  }
  const c=new Alert();
  c.title="CONFIRM DEVICE PURGE";
  c.message="This will permanently delete "+matches.length+" matching record(s) for "+device+" from the owner database and local recovery copies.";
  c.addTextField("Type DELETE");
  c.addDestructiveAction("PURGE DEVICE");
  c.addCancelAction("Cancel");
  if(await c.presentAlert()<0)return false;
  if(c.textFieldValue(0).trim().toUpperCase()!=="DELETE"){await note("Not Deleted","Confirmation word did not match.");return false;}
  for(let i=rows.length-1;i>=0;i--)if(normalizeDevice(rows[i].device)===device)rows.splice(i,1);
  fm.writeString(path,JSON.stringify(rows,null,2));
  purgeCustomerFromFile(path+".bak",{id:"",device});
  purgeCustomerFromFile(path+".before-recovery",{id:"",device});
  try{
    const clip=Pasteboard.pasteString()||"";
    if(clip.includes(device))Pasteboard.copyString("");
  }catch(e){}
  await note("Device Purged",device+" was removed from the main database and local recovery copies. Restart LAB8 Owner before creating the customer again.");
  return true;
}

async function deleteCustomerCompletely(rows,r){
  const a=new Alert();
  a.title="DELETE CUSTOMER COMPLETELY";
  a.message="This permanently deletes this customer, Device ID, saved activation code and local history from the LAB8 Owner database and local recovery copies on this iPhone. This cannot be undone.";
  a.addTextField("Type DELETE to confirm");
  a.addDestructiveAction("DELETE PERMANENTLY");
  a.addCancelAction("Cancel");
  if(await a.presentAlert()<0)return false;
  if(a.textFieldValue(0).trim().toUpperCase()!=="DELETE"){await note("Not Deleted","Confirmation word did not match.");return false;}
  const idx=rows.findIndex(x=>sameCustomerRecord(x,r));
  if(idx>=0)rows.splice(idx,1);
  fm.writeString(path,JSON.stringify(rows,null,2));
  purgeCustomerFromFile(path+".bak",r);
  purgeCustomerFromFile(path+".before-recovery",r);
  try{
    const clip=Pasteboard.pasteString()||"";
    if(clip.includes(r.device)||clip===r.activationCode)Pasteboard.copyString("");
  }catch(e){}
  await note("Customer Deleted","Customer record, Device ID, activation code and local recovery copies were removed from this iPhone.");
  return true;
}

const authority="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEIjH05CZOItIzyMEQhUFpHyOCBMaI5i8o2VRtzYuJlAzzaNIs9JimqqpJU6P5Be9U6YNHV98RK7WQ83wHQwTPeg==";
const ANDROID_TRUSTED_AUTHORITY="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEgks5Hlo2tNimD3mNqettkPfcN5hzuCXtVQOBCYA5IIbeVRgxjWLn8asb7O2vQEqYTp1yCzbUNYSaKXy+Qt/56g==";
const keySlot="LAB8.owner.authority.p256hex";
const authoritySlot="LAB8.owner.authority.spki";
const authorityReadySlot="LAB8.owner.authority.android.ready";
function activeAuthority(){return Keychain.contains(authoritySlot)?Keychain.get(authoritySlot):authority;}
function usingNewAuthority(){return Keychain.contains(authoritySlot)&&Keychain.get(authoritySlot)!==authority;}
function androidAuthorityReady(){return activeAuthority()===ANDROID_TRUSTED_AUTHORITY;}

// Pure JavaScript P-256 implementation for Scriptable.
// Scriptable's WKWebView does not expose WebCrypto (crypto.subtle), so owner key
// generation and signing run directly in JavaScriptCore and the private scalar
// stays only in iPhone Keychain.
const P256_P=0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_A=P256_P-3n;
const P256_N=0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_G={
 x:0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
 y:0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n
};
const P256_SPKI_PREFIX="3059301306072a8648ce3d020106082a8648ce3d030107034200";
function mod(a,m){const r=a%m;return r>=0n?r:r+m;}
function inv(a,m){let x=mod(a,m),b=m,u=0n,v=1n;while(x){const q=b/x;[u,v]=[v,u-q*v];[b,x]=[x,b-q*x];}if(b!==1n)throw Error("Invalid P-256 inverse");return mod(u,m);}
function padd(p,q){
 if(!p)return q;if(!q)return p;
 if(p.x===q.x&&mod(p.y+q.y,P256_P)===0n)return null;
 const l=p.x===q.x?mod((3n*p.x*p.x+P256_A)*inv(2n*p.y,P256_P),P256_P):mod((q.y-p.y)*inv(q.x-p.x,P256_P),P256_P);
 const x=mod(l*l-p.x-q.x,P256_P),y=mod(l*(p.x-x)-p.y,P256_P);
 return {x,y};
}
function pmul(k,p=P256_G){let n=mod(k,P256_N),r=null,q=p;while(n>0n){if(n&1n)r=padd(r,q);q=padd(q,q);n>>=1n;}return r;}
function hexBytes(h){if(h.length%2)h="0"+h;const out=[];for(let i=0;i<h.length;i+=2)out.push(parseInt(h.slice(i,i+2),16));return out;}
function bigBytes(n,len=32){let h=n.toString(16).padStart(len*2,"0");return hexBytes(h.slice(-len*2));}
function bytesBig(a){let h=a.map(x=>x.toString(16).padStart(2,"0")).join("");return BigInt("0x"+(h||"0"));}
function utf8(s){return Data.fromString(String(s)).getBytes();}
function b64(a){return Data.fromBytes(a).toBase64String();}
function b64url(a){return b64(a).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
function fromB64(s){let v=String(s||"").trim().replace(/-/g,"+").replace(/_/g,"/");while(v.length%4)v+="=";const d=Data.fromBase64String(v);if(!d)throw Error("Invalid base64 key");return d.getBytes();}
function sha256Bytes(msg){
 const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
 const rotr=(x,n)=>(x>>>n)|(x<<(32-n));
 const m=msg.slice(),bitLen=m.length*8;m.push(0x80);while((m.length%64)!==56)m.push(0);const hi=Math.floor(bitLen/0x100000000),lo=bitLen>>>0;
 m.push((hi>>>24)&255,(hi>>>16)&255,(hi>>>8)&255,hi&255,(lo>>>24)&255,(lo>>>16)&255,(lo>>>8)&255,lo&255);
 let H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
 for(let o=0;o<m.length;o+=64){
  const w=new Array(64);for(let i=0;i<16;i++){const j=o+i*4;w[i]=(((m[j]<<24)|(m[j+1]<<16)|(m[j+2]<<8)|m[j+3])>>>0);}
  for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2],s0=(rotr(x,7)^rotr(x,18)^(x>>>3))>>>0,s1=(rotr(y,17)^rotr(y,19)^(y>>>10))>>>0;w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}
  let [a,b,c,d,e,f,g,h]=H;
  for(let i=0;i<64;i++){const S1=(rotr(e,6)^rotr(e,11)^rotr(e,25))>>>0,ch=((e&f)^((~e)&g))>>>0,t1=(h+S1+ch+K[i]+w[i])>>>0,S0=(rotr(a,2)^rotr(a,13)^rotr(a,22))>>>0,maj=((a&b)^(a&c)^(b&c))>>>0,t2=(S0+maj)>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
  H=[(H[0]+a)>>>0,(H[1]+b)>>>0,(H[2]+c)>>>0,(H[3]+d)>>>0,(H[4]+e)>>>0,(H[5]+f)>>>0,(H[6]+g)>>>0,(H[7]+h)>>>0];
 }
 const out=[];for(const x of H)out.push((x>>>24)&255,(x>>>16)&255,(x>>>8)&255,x&255);return out;
}
function freshScalar(extra=""){
 const entropy=[UUID.string(),UUID.string(),UUID.string(),UUID.string(),UUID.string(),UUID.string(),Date.now(),extra].join("|");
 return 1n+(bytesBig(sha256Bytes(utf8(entropy)))%(P256_N-1n));
}
function publicSPKI(d){
 const q=pmul(d);if(!q)throw Error("Invalid private key");
 return b64(hexBytes(P256_SPKI_PREFIX).concat([4],bigBytes(q.x),bigBytes(q.y)));
}
function parsePrivateKey(v){
 const s=String(v||"");if(!s.startsWith("P256HEX:"))throw Error("Unsupported owner key format");
 const h=s.slice(8);if(!/^[0-9a-fA-F]{64}$/.test(h))throw Error("Invalid owner key");
 const d=BigInt("0x"+h);if(d<=0n||d>=P256_N)throw Error("Invalid owner key range");return d;
}
function validateInvite(spki){
 const a=fromB64(spki),prefix=hexBytes(P256_SPKI_PREFIX);
 if(a.length!==prefix.length+65||!prefix.every((v,i)=>a[i]===v)||a[prefix.length]!==4)throw Error("Invalid invitation public key");
 const x=bytesBig(a.slice(prefix.length+1,prefix.length+33)),y=bytesBig(a.slice(prefix.length+33));
 if(x>=P256_P||y>=P256_P||mod(y*y-(x*x*x+P256_A*x+0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn),P256_P)!==0n)throw Error("Invalid invitation point");
 return a;
}
function p256Sign(d,message){
 const z=bytesBig(sha256Bytes(utf8(message)));
 for(let attempt=0;attempt<8;attempt++){
  const k=freshScalar(message+"|"+attempt),q=pmul(k);if(!q)continue;
  const r=mod(q.x,P256_N);if(r===0n)continue;
  let s=mod(inv(k,P256_N)*(z+r*d),P256_N);if(s===0n)continue;
  if(s>P256_N/2n)s=P256_N-s;
  return bigBytes(r).concat(bigBytes(s));
 }
 throw Error("Could not create ECDSA signature");
}
function signedToken(d,p,prefix,domain){
 const body=b64url(utf8(JSON.stringify(p))),sig=b64url(p256Sign(d,domain+body));
 return prefix+"."+body+"."+sig;
}
async function cryptoCall(input){
 const d=parsePrivateKey(input.key),pub=publicSPKI(d);
 if(pub!==input.authority)throw Error("Wrong production authority");
 if(pub!==ANDROID_TRUSTED_AUTHORITY)throw Error("This owner signing key does not match the Android production authority");
 if(!input.payload)return {ok:true};
 let payload={...input.payload,...input.details};
 if(input.invite){
   const inviteBytes=validateInvite(input.invite);
   const grant=signedToken(d,{...input.payload,key:b64url(inviteBytes)},"L8G","LAB8.GRANT.1.");
   payload={...payload,grant};
 }
 const token=signedToken(d,payload,"LB8","LB8.1.");
 return {ok:true,token};
}
async function generateAuthority(){
 if(typeof BigInt!=="function")throw Error("This iPhone JavaScript engine does not support secure P-256 signing.");
 const d=freshScalar("LAB8 OWNER ROOT");
 const stored="P256HEX:"+d.toString(16).padStart(64,"0"),pub=publicSPKI(d);
 Keychain.set(keySlot,stored);Keychain.set(authoritySlot,pub);Keychain.set(authorityReadySlot,"0");
 Pasteboard.copyString(pub);
 await note("New Security Key Created","Done. The private signing key is stored only in this iPhone Keychain. The PUBLIC key is already copied to the clipboard. Send that public key to ChatGPT so Android can be updated.");
}
function repairStoredAuthority(){
 if(!Keychain.contains(keySlot))return false;
 try{
  const d=parsePrivateKey(Keychain.get(keySlot)),pub=publicSPKI(d);
  if(!Keychain.contains(authoritySlot)||Keychain.get(authoritySlot)!==pub){
    Keychain.set(authoritySlot,pub);
    Keychain.set(authorityReadySlot,"0");
    Pasteboard.copyString(pub);
    return true;
  }
 }catch(e){}
 return false;
}
async function securitySetup(){
 const repaired=repairStoredAuthority();
 if(repaired)await note("Security Key Repaired","The existing private key was kept. Its corrected PUBLIC key has been recalculated and copied to the clipboard. Send this public key to ChatGPT so Android can be updated.");
 if(!Keychain.contains(keySlot)){
  const i=await menuTable("Owner Security","The old private signing key is not available. Create a new key once on this iPhone.",[
   ["CREATE NEW KEY ON THIS IPHONE","Creates and stores the private key locally, then copies the public key"],
   ["CANCEL","Return without changing security"]
  ]);
  if(i===0)await generateAuthority();
  return;
 }
 const pub=activeAuthority();
 const i=await menuTable("Signing Authority","Owner signing key is stored securely on this iPhone.",[
  ["COPY PUBLIC KEY","Safe to send for Android configuration"],
  ["BACK","Return to settings"]
 ],[["ANDROID TRUST",androidAuthorityReady()?"READY":"UPDATE REQUIRED"],["ANDROID KEY MATCH",pub===ANDROID_TRUSTED_AUTHORITY?"MATCH":"MISMATCH"]]);
 if(i===0){Pasteboard.copyString(pub);await note("Public Key Copied","The PUBLIC key is copied. It is safe to send for Android configuration.");}
}
function utcDay(d){return new Date(Date.parse(new Date(d).toISOString().slice(0,10)+"T00:00:00Z"));}
function activationTerm(r){const last=(r.renewals||[]).slice(-1)[0],useRenewal=!!(r.pendingRenewal&&last);const start=utcDay(useRenewal?last.startsAt:r.paidAt||r.createdAt),today=utcDay(new Date());const early=useRenewal&&start>today;return {issued:(early?today:start).toISOString().slice(0,10),...(early?{renewalStart:start.toISOString().slice(0,10)}:{}),expires:new Date(+endDate(start,r.plan)-1000).toISOString().replace(/\.\d{3}Z$/,"Z")};}
async function issueActivation(rows,r){if(!r.paid||r.cancelled||expiry(r)<=new Date()||!validIdentity(r.email,r.device)){await note("Activation","Valid paid booking required.");return;}if(!Keychain.contains(keySlot)){await securitySetup();if(!Keychain.contains(keySlot))return;}if(!androidAuthorityReady()){await note("Android Key Mismatch","This iPhone signing key does not match the public key trusted by the Android app. No activation code was issued.");return;}const invite=String(r.invitationPublicKey||"").trim();const now=new Date(),pro=proStatus(r,now)==="Active",payload={v:1,id:r.id.toLowerCase(),device:r.device,plan:planCodes[r.plan],...activationTerm(r)};const details={email:r.email,pro,priceEGP:plans.find(p=>p.name===r.plan).price+(pro?proOffer(r.plan).price:0)};if(pro){const payment=(r.proPayments||[]).slice(-1)[0];details.proIssued=utcDay(payment?.startsAt||payment?.paidAt||r.paidAt).toISOString().slice(0,10);details.proMonths=payment?.months||proOffer(r.plan).months;details.proExpires=new Date(+utcDay(proExpiry(r))-1000).toISOString().replace(/\.\d{3}Z$/,"Z");}const result=await cryptoCall({key:Keychain.get(keySlot),authority:activeAuthority(),invite:invite||null,payload,details});r.activationCode=result.token;r.activationIssuedAt=now.toISOString();if(r.pendingRenewal)r.pendingRenewal=false;save(rows);Pasteboard.copyString(result.token);await note("Activation issued","Signed code copied.");}
async function quickActivation(rows){
  if(!Keychain.contains(keySlot)){await securitySetup();if(!Keychain.contains(keySlot))return;}
  if(!androidAuthorityReady()){await add(rows);return;}

  const i=await menuTable("Issue License","Step 1 of 4 — Choose the customer plan",plans.map(p=>[
    p.name.toUpperCase(),
    p.price+" EGP • "+(p.days?p.days+" days":p.months+" months")
  ]));
  if(i<0)return;

  const a=new Alert();
  a.title="Customer Details";
  a.message="Step 2 of 3 — Enter the customer name and email, then paste only the Android Device ID.";
  a.addTextField("Customer name (optional)");
  a.addTextField("Email");
  a.addTextField("Android Device ID");
  a.addAction("Continue");
  a.addCancelAction("Back");
  if(await a.presentAlert()<0)return;

  const customerName=a.textFieldValue(0).trim();
  const email=normalizeEmail(a.textFieldValue(1));
  const pasted=a.textFieldValue(2);
  const device=normalizeDevice(pasted);
  let invite="";

  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
    await note("Invalid Email","Enter a complete email address such as name@example.com.");
    return;
  }
  if(!device){
    await note("Invalid Device ID","In the Android app, tap Copy beside Device ID and paste it here. Expected format: LAB8-XXXX-XXXX-XXXX-XXXX.");
    return;
  }
  if(rows.some(r=>normalizeDevice(r.device)===device&&!r.cancelled&&status(r)!=="Expired")){
    await note("Device Already Registered","Open Customers and use the existing customer record to renew or reissue the activation code.");
    return;
  }

  const plan=plans[i],offer=proOffer(plan.name);
  const proChoice=await menuTable("LAB8 Intelligence","Step 3 of 3 — Choose the intelligence entitlement",[
    ["LITE","Included with the subscription"],
    ["LITE + PRO",offer.price+" EGP • Pro for "+offer.months+" months"]
  ],[["PLAN",plan.name+" • "+plan.price+" EGP"]]);
  if(proChoice<0)return;

  const total=plan.price+(proChoice===1?offer.price:0);
  if(await choose("Confirm payment received: "+total+" EGP",["CONFIRM & ISSUE LICENSE"])!==0)return;

  const now=new Date(),record={
    id:UUID.string(),name:customerName,email,device,plan:plan.name,price:plan.price,
    paid:true,createdAt:now.toISOString(),paidAt:now.toISOString(),
    expiresAt:endDate(now,plan.name).toISOString()
  };
  if(proChoice===1){
    const start=utcDay(now),end=new Date(+start),day=end.getUTCDate();
    end.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()+offer.months);
    end.setUTCDate(Math.min(day,new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate()));
    record.proPayments=[{price:offer.price,paidAt:now.toISOString(),startsAt:start.toISOString(),months:offer.months,expiresAt:end.toISOString()}];
    record.pro={expiresAt:end.toISOString()};
  }

  rows.push(record);save(rows);
  try{
    const pro=proChoice===1,payload={v:1,id:record.id.toLowerCase(),device:record.device,plan:planCodes[record.plan],...activationTerm(record)};
    const details={email:record.email,pro,priceEGP:total};
    if(pro){
      const payment=record.proPayments[0];
      details.proIssued=utcDay(payment.startsAt).toISOString().slice(0,10);
      details.proMonths=payment.months;
      details.proExpires=new Date(+utcDay(record.pro.expiresAt)-1000).toISOString().replace(/\.\d{3}Z$/,"Z");
    }
    const result=await cryptoCall({key:Keychain.get(keySlot),authority:activeAuthority(),invite:null,payload,details});
    record.activationCode=result.token;record.activationIssuedAt=now.toISOString();save(rows);
    Pasteboard.copyString(result.token);
    await note("License Issued","Customer saved and activation code copied to the clipboard.");
  }catch(e){
    record.activationError=String(e);save(rows);
    await note("Activation Failed","The customer was saved, but signing failed:\n"+String(e)+"\n\nOpen Backup & Settings > Signing Authority and verify the security key.");
  }
}

const pinSlot="LAB8.owner.pin", lockSlot="LAB8.owner.lock";
async function pinPrompt(title,confirm=false){const w=new WebView();await w.loadHTML('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#101014;color:#f7f2f4;font:17px -apple-system;padding:28px}h1{font-size:34px}small{color:#c7b6bf}input,button{box-sizing:border-box;width:100%;padding:17px;margin-top:16px;border-radius:12px;font:inherit}input{background:#211820;color:white;border:1px solid #63233d}button{background:#63233d;color:white;border:0}#error{color:#ffb4bf}</style><small>LAB8 / OWNER</small><h1>'+title+'</h1><p>Enter your private management PIN.</p><form id="form"><input id="pin" type="password" inputmode="numeric" maxlength="12" placeholder="6–12 digits" autocomplete="off">'+(confirm?'<input id="repeat" type="password" inputmode="numeric" maxlength="12" placeholder="Repeat PIN" autocomplete="off">':'')+'<p id="error"></p><button type="submit">Continue</button><button type="button" id="exit">Exit</button></form><script>window.result=null;document.getElementById("form").onsubmit=e=>{e.preventDefault();const p=document.getElementById("pin").value,r=document.getElementById("repeat");if(!/^\\d{6,12}$/.test(p)||(r&&r.value!==p)){document.getElementById("error").textContent="Use 6–12 matching digits.";return;}window.result=p;document.getElementById("pin").value="";if(r)r.value="";document.getElementById("form").innerHTML="<p>PIN ready. Tap × at the top-left to continue.</p>"};document.getElementById("exit").onclick=()=>{window.result=null;document.getElementById("form").innerHTML="<p>Cancelled. Tap × at the top-left to exit.</p>"};</script>');await w.present(true);return await w.evaluateJavaScript("window.result",false);}
async function unlockOwner(){if(!Keychain.contains(pinSlot)){const p=await pinPrompt("Create owner PIN",true);if(!p)return false;Keychain.set(pinSlot,p);return true;}let state=Keychain.contains(lockSlot)?JSON.parse(Keychain.get(lockSlot)):{count:0,until:0};if(state.until>Date.now()){await note("Locked","Try again after "+new Date(state.until).toLocaleTimeString());return false;}const p=await pinPrompt("Unlock LAB8 Owner");if(p===null)return false;if(p===Keychain.get(pinSlot)){Keychain.set(lockSlot,JSON.stringify({count:0,until:0}));return true;}state.count++;if(state.count>=5){state.until=Date.now()+300000;state.count=0;}Keychain.set(lockSlot,JSON.stringify(state));await note("Access denied","Incorrect PIN.");return false;}
async function changePIN(){const old=await pinPrompt("Current PIN");if(old!==Keychain.get(pinSlot))return;const p=await pinPrompt("New PIN",true);if(p){Keychain.set(pinSlot,p);await note("Security","PIN changed.");}}

function load(){if(!fm.fileExists(path))return [];const v=JSON.parse(fm.readString(path));return mergeRows([],v);}
function save(rows){if(fm.fileExists(path))fm.writeString(path+".bak",fm.readString(path));fm.writeString(path,JSON.stringify(rows,null,2));}
function expiry(r){if(!r.paid||r.cancelled)return null;if(r.expiresAt)return new Date(r.expiresAt);return endDate(r.paidAt||r.createdAt,r.plan);}
function endDate(start,plan){const d=new Date(start),p=plans.find(x=>x.name===plan);if(!p||!Number.isFinite(+d))throw Error("Invalid subscription");if(p.days)d.setUTCDate(d.getUTCDate()+p.days);else{const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+p.months);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));}return d;}
function status(r,now=new Date()){const e=expiry(r);return r.cancelled?"Cancelled":!e?"Pending":e<=now?"Expired":e-now<=7*86400000?"Expiring":"Active";}
function mergeRows(existing,incoming){if(!Array.isArray(incoming))throw Error("Backup must contain an array");const ids=new Set(existing.map(r=>r.id));const result=existing.slice();for(const raw of incoming){const r=importSwift(raw);if(!r||typeof r.id!=="string"||!r.id||typeof r.email!=="string"||!r.email.includes("@")||typeof r.device!=="string"||!r.device||!plans.some(p=>p.name===r.plan)||typeof r.paid!=="boolean"||!Number.isFinite(r.price)||r.price<0||!Number.isFinite(Date.parse(r.createdAt)))throw Error("Invalid backup record");if(r.paid&&!r.cancelled&&(!expiry(r)||!Number.isFinite(+expiry(r))))throw Error("Invalid expiry");if(r.renewals!==undefined&&(!Array.isArray(r.renewals)||r.renewals.some(x=>!x||!Number.isFinite(x.price)||x.price<0)))throw Error("Invalid renewal history");validateExtras(r);if(!ids.has(r.id)){result.push(r);ids.add(r.id);}}return result;}
async function restore(rows){const files=await DocumentPicker.open(["public.json"]);if(!files||!files.length)return;const incoming=JSON.parse(fm.readString(files[0]));const merged=mergeRows(rows,incoming);const n=merged.length-rows.length;if(await choose("Restore "+n+" new records? Existing records will be kept.",["Restore"])!==0)return;save(merged);await note("Restore complete",n+" records added.");}
async function renew(rows,r){if(!r.paid||r.cancelled){await note("Renewal","Confirm initial payment first.");return;}const i=await menuTable("Renew subscription",r.email,plans.map(p=>[p.name,p.price+" EGP • "+(p.days?p.days+" days":p.months+" months")]),[["CURRENT PLAN",r.plan],["EXPIRES",expiry(r)?.toISOString().slice(0,10)||"Pending"]]);if(i<0)return;const p=plans[i],now=new Date(),old=expiry(r),start=old>now?old:now,end=endDate(start,p.name);if(await choose("Confirm payment of "+p.price+" EGP",["Confirm renewal"])!==0)return;r.renewals=(r.renewals||[]).concat([{plan:p.name,price:p.price,paidAt:now.toISOString(),startsAt:start.toISOString(),expiresAt:end.toISOString()}]);r.pendingRenewal=true;r.plan=p.name;r.expiresAt=end.toISOString();save(rows);await note("Renewed",r.expiresAt);}
function revenue(r){return paymentHistory(r).reduce((s,x)=>s+x.price,0); }
function proOffer(plan){return plan==="Signature"?{price:1500,months:18}:{price:1000,months:12};}
function proExpiry(r){return r.pro?.expiresAt?new Date(r.pro.expiresAt):null;}
async function buyPro(rows,r){if(!r.paid||r.cancelled||expiry(r)<=new Date()){await note("Pro","Active paid subscription required.");return;}const p=proOffer(r.plan),now=new Date(),old=proExpiry(r),start=old&&old>now?old:now;const end=endDate(start,p.months===18?"Signature":"Standard");if(p.months===12){end.setTime(+start);const day=end.getUTCDate();end.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()+12);end.setUTCDate(Math.min(day,new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate()));}if(await choose("Confirm Pro payment: "+p.price+" EGP",["Confirm"])!==0)return;r.proPayments=(r.proPayments||[]).concat([{price:p.price,paidAt:now.toISOString(),startsAt:start.toISOString(),months:p.months,expiresAt:end.toISOString()}]);r.pro={expiresAt:end.toISOString()};save(rows);await note("Pro recorded","Expires "+r.pro.expiresAt+"; activation code still required.");}
function inviteLimit(plan){return ({Starter:1,Standard:2,Gold:5,Signature:10})[plan]||0;}
async function inviteLedger(rows,r){if(!r.paid||expiry(r)<=new Date()){await note("Invitations","Active paid subscription required.");return;}const entries=r.inviteRequests||[];const remaining=Math.max(0,inviteLimit(r.plan)-entries.length);const i=await menuTable("Invitations",r.email,[["Record request","Create a pending invitation request"],["View requests","Review existing requests"]],[["AVAILABLE",remaining+" / "+inviteLimit(r.plan)],["RECORDED",String(entries.length)]]);if(i===1){await menuTable("Invitation history",entries.length+" requests",[],entries.map(x=>[x.state||"Pending",x.id+" • "+x.createdAt.slice(0,10)]));return;}if(i!==0||!remaining)return;r.inviteRequests=entries.concat([{id:UUID.string(),createdAt:new Date().toISOString(),state:"awaiting-signature"}]);save(rows);await note("Request saved","Not an activation code. Signing is required.");}
async function overview(rows){await menuTable("Overview","Subscription status",[],["Active","Expiring","Expired","Pending","Cancelled"].map(s=>[s,String(rows.filter(r=>status(r)===s).length)]));}
function paymentHistory(r){return (r.paid?[{kind:"Base",price:r.price,paidAt:r.paidAt||r.createdAt}]:[]).concat((r.renewals||[]).map(x=>({...x,kind:"Renewal"})),(r.proPayments||[]).map(x=>({...x,kind:"Pro"})));}
function proStatus(r,now=new Date()){const e=proExpiry(r);return !e?"Not purchased":e<=now?"Expired":"Active";}
function validateExtras(r){for(const key of ["proPayments","inviteRequests"]){if(r[key]!==undefined&&!Array.isArray(r[key]))throw Error("Invalid "+key);}for(const p of r.proPayments||[]){if(!p||!Number.isFinite(p.price)||p.price<0||!Number.isFinite(Date.parse(p.paidAt))||!Number.isFinite(Date.parse(p.expiresAt)))throw Error("Invalid Pro payment");}if(r.pro&& !Number.isFinite(Date.parse(r.pro.expiresAt)))throw Error("Invalid Pro expiry");for(const x of r.inviteRequests||[]){if(!x||typeof x.id!=="string"||!Number.isFinite(Date.parse(x.createdAt)))throw Error("Invalid invitation request");}}
async function showHistory(r){await menuTable("Payment history",r.email,[],[["TOTAL",paymentHistory(r).reduce((s,x)=>s+x.price,0).toLocaleString()+" EGP"],...paymentHistory(r).map(x=>[x.kind+" • "+x.price+" EGP",String(x.paidAt||"Unknown").slice(0,10)])]);}
async function exportPayments(rows){const quote=x=>'"'+String(x??"").replace(/"/g,'""').replace(/^[=+@-]/,m=>"'"+m)+'"';const lines=[["Customer","Device","Kind","EGP","Date"].map(quote).join(",")];for(const r of rows)for(const p of paymentHistory(r))lines.push([r.email,r.device,p.kind,p.price,p.paidAt].map(quote).join(","));const file=fm.joinPath(fm.temporaryDirectory(),"LAB8-payments.csv");fm.writeString(file,lines.join("\n"));await ShareSheet.present([file]);}
async function choose(title,items){return await menuTable(title,"Select an option",items.map(x=>[x]));}
async function note(title,message){const a=new Alert();a.title=title;a.message=message;a.addAction("OK");await a.presentAlert();}
async function add(rows){
 const i=await menuTable("New Customer","Choose a customer plan",plans.map(p=>[p.name,p.price+" EGP • "+(p.days?p.days+" days":p.months+" months")+" • "+inviteLimit(p.name)+" invitations"]));
 if(i<0)return;
 const a=new Alert();a.title="New Customer";a.message="Create the customer now. The activation code can be issued later after payment and Android signing are ready.";a.addTextField("Customer name (optional)");a.addTextField("Customer email");a.addTextField("Device ID or Device Info");a.addAction("Save Customer");a.addCancelAction("Cancel");if(await a.presentAlert()<0)return;
 const name=a.textFieldValue(0).trim(),email=normalizeEmail(a.textFieldValue(1)),device=normalizeDevice(a.textFieldValue(2));
 if(!validIdentity(email,device)){await note("Invalid Customer","Enter a valid email and Android Device ID in the format LAB8-XXXX-XXXX-XXXX-XXXX.");return;}
 if(rows.some(r=>normalizeDevice(r.device)===device&&!r.cancelled&&status(r)!=="Expired")){await note("Device Already Registered","Open Customers and use the existing record.");return;}
 rows.push({id:UUID.string(),name,email,device,plan:plans[i].name,price:plans[i].price,paid:false,createdAt:new Date().toISOString()});save(rows);
 await note("Customer Saved",androidAuthorityReady()?"Customer created. Open Customers to confirm payment and issue the activation code.":"Customer created successfully. Android signing is still being updated, so the activation code can be issued later from Customers.");
}
async function customers(rows){
  if(!rows.length){await note("Customers","No customer records yet. Use Issue License to create the first one.");return;}
  const a=new Alert();a.title="Customers";a.message="Leave search empty to show all customers.";a.addTextField("Email, Device ID or customer name");a.addAction("Show");a.addCancelAction("Back");
  if(await a.presentAlert()<0)return;
  const q=a.textFieldValue(0).trim().toLowerCase();
  const matches=rows.filter(r=>!q||[r.name,r.email,r.device,r.plan,status(r)].some(x=>String(x||"").toLowerCase().includes(q))).sort((x,y)=>Date.parse(y.createdAt)-Date.parse(x.createdAt));
  if(!matches.length){await note("Customers","No matching customers.");return;}
  const i=await menuTable("Customers",matches.length+" customer record"+(matches.length===1?"":"s"),matches.map(r=>[
    (r.name?r.name+" • ":"")+r.email,
    r.plan+" • "+status(r)+" • "+r.device
  ]));
  if(i<0)return;
  const r=matches[i];

  const action=await menuTable(r.name||r.email,r.email,[
    ["COPY ACTIVATION CODE",validActivationCode(r.activationCode)?"Code ready":"Reissue required"],
    ["RENEW","Renew subscription"],
    ["INTELLIGENCE PRO",proStatus(r)],
    ["DETAILS","Plan, device and expiry"],
    ["MORE","Payment, edit, invitations and reissue"]
  ],[["DEVICE",r.device],["SUBSCRIPTION",r.plan+" • "+(expiry(r)?.toISOString().slice(0,10)||"Pending")]]);

  if(action===0){
    if(validActivationCode(r.activationCode)){Pasteboard.copyString(r.activationCode.trim());await note("Copied","Activation code copied to the clipboard.");}
    else if(r.paid&&!r.cancelled&&expiry(r)>new Date()){await issueActivation(rows,r);}
    else await note("No Activation Code","This saved record has no valid LB8 activation code. Confirm payment or renewal, then reissue activation.");
  }
  if(action===1)await renew(rows,r);
  if(action===2)await buyPro(rows,r);
  if(action===3)await note(r.name||r.email,"Email: "+r.email+"\nDevice: "+r.device+"\nPlan: "+r.plan+"\nPrice: "+r.price+" EGP\nStatus: "+status(r)+"\nExpires: "+(expiry(r)?.toISOString().slice(0,10)||"Pending")+"\nPro: "+proStatus(r));
  if(action===4){
    const more=await menuTable("Manage Customer",r.email,[
      ["CONFIRM PAYMENT",r.paid?"Already paid":r.price+" EGP"],
      ["ISSUE / REISSUE ACTIVATION","Signed activation code"],
      ["PAYMENT HISTORY","View customer payments"],
      ["INVITATION REQUESTS","Friend Pass"],
      ["COPY CUSTOMER DETAILS","Email + Device + Plan"],
      ["EDIT BOOKING","Available before payment"],
      ["CHANGE BOOKING STATUS","Booked / Pending / Cancelled"],
      ["DELETE CUSTOMER COMPLETELY","Permanently remove customer + Device ID + code"]
    ]);
    if(more===0&&!r.paid&&!r.cancelled){if(await choose("Confirm payment received: "+r.price+" EGP",["CONFIRM PAYMENT"])===0){r.paid=true;r.paymentPending=false;r.paidAt=new Date().toISOString();r.expiresAt=endDate(r.paidAt,r.plan).toISOString();save(rows);}}
    if(more===1)await issueActivation(rows,r);
    if(more===2)await showHistory(r);
    if(more===3)await inviteLedger(rows,r);
    if(more===4){Pasteboard.copyString((r.name?r.name+" | ":"")+r.email+" | "+r.device+" | "+r.plan+" | Pro: "+proStatus(r));await note("Copied","Customer details copied to the clipboard.");}
    if(more===5)await editBooking(rows,r);
    if(more===6)await changeState(rows,r);
    if(more===7){if(await deleteCustomerCompletely(rows,r))return;}
  }
}
async function recoverLocal(){if(!fm.fileExists(path+".bak")){await note("Recovery","No local backup");return;}const backup=mergeRows([],JSON.parse(fm.readString(path+".bak")));if(await choose("Recover "+backup.length+" records from local backup?",["Recover"])!==0)return;if(fm.fileExists(path))fm.writeString(path+".before-recovery",fm.readString(path));fm.writeString(path,JSON.stringify(backup,null,2));await note("Recovered","Previous database preserved separately.");}
const palette={bg:"#FFF9FB",panel:"#F8EAF0",accent:"#8A2347",accent2:"#6E1736",text:"#3E3038",muted:"#8A727E",line:"#E5C8D4",white:"#FFFFFF"};
async function menuTable(title,subtitle,items,metrics=[]){
 const t=new UITable();let selected=-1;
 function row(title,sub,bg,height,action,header=false){
  const r=new UITableRow();r.backgroundColor=new Color(bg);r.height=Math.max(height,(sub||"").length>65?90:60);r.cellSpacing=12;
  const cell=r.addText(title,sub||"");
  cell.titleColor=new Color(header?palette.white:palette.text);cell.subtitleColor=new Color(header?"#F7DDE7":palette.muted);
  cell.titleFont=header?Font.boldSystemFont(22):Font.semiboldSystemFont(17);cell.subtitleFont=Font.systemFont(12);
  if(action!==undefined){r.dismissOnSelect=true;r.onSelect=()=>{selected=action;};}
  t.addRow(r);
 }
 row(title,subtitle,palette.accent,82,undefined,true);
 for(const m of metrics)row(m[0],m[1],palette.panel,60);
 items.forEach((item,i)=>row(item[0]+"  ›",item[1]||"",palette.bg,66,i));
 row("‹ Back","Return to previous screen",palette.panel,56,-1);
 await t.present(true);return selected;
}
async function ownerDashboard(rows){
 const issued=rows.filter(r=>r.activationCode||r.legacyCodeIssued).length;
 const active=rows.filter(r=>status(r)==="Active").length;
 const expired=rows.filter(r=>status(r)==="Expired").length;
 const due=rows.filter(r=>["Expiring","Expired"].includes(status(r))).length;
 return menuTable("License Control","Issue device-locked activation codes. Manage clients, subscriptions and renewals.",[
   ["NEW CUSTOMER / ISSUE LICENSE",!Keychain.contains(keySlot)?"One-time security setup required first":(androidAuthorityReady()?"Create a customer and issue activation":"Create customer now • activation will be issued after Android update")],
   ["CUSTOMERS","Search, renew, manage Pro and copy activation codes"],
   ["BACKUP & SETTINGS","Backups, signing authority, reports and Owner PIN"],
   ["RENEWAL ALERTS",due?due+" customer"+(due===1?"":"s")+" need attention":"No renewals currently due"]
 ],[
   ["ISSUED",String(issued)],
   ["ACTIVE",String(active)],
   ["EXPIRED",String(expired)]
 ]);
}
async function moreTools(rows){
 const paid=rows.filter(r=>r.paid);
 const i=await menuTable("Backup & Settings","Owner tools and private local data controls",[
   ["REVENUE","Confirmed and pending payments"],
   ["OVERVIEW","Subscription status breakdown"],
   ["EXPORT BACKUP","Share a private JSON backup"],
   ["RESTORE BACKUP","Merge a saved backup"],
   ["EXPORT PAYMENT CSV","Share payment history"],
   ["RECOVER LOCAL BACKUP","Restore the previous local snapshot"],
   ["SIGNING AUTHORITY",Keychain.contains(keySlot)?"Security key ready":"Security setup required"],
   ["CHANGE PIN","Owner access settings"],
   ["NEW BOOKING ONLY","Create a booking without issuing a code"],
   ["PURGE DEVICE ID","Remove every local record for one Device ID"],
   ["LOCK & EXIT","Close the management session"]
 ]);
 if(i===0)await menuTable("Revenue","Payment overview",[],[["CONFIRMED",paid.reduce((s,r)=>s+revenue(r),0).toLocaleString()+" EGP"],["PENDING",rows.filter(r=>!r.paid&&!r.cancelled).reduce((s,r)=>s+r.price,0).toLocaleString()+" EGP"],["PAID CUSTOMERS",String(paid.length)]]);
 if(i===1)await overview(rows);
 if(i===2){const p=fm.joinPath(fm.temporaryDirectory(),"LAB8-owner-backup.json");fm.writeString(p,JSON.stringify(rows,null,2));await ShareSheet.present([p]);}
 if(i===3)await restore(rows);
 if(i===4)await exportPayments(rows);
 if(i===5)await recoverLocal();
 if(i===6)await securitySetup();
 if(i===7)await changePIN();
 if(i===8)await add(rows);
 if(i===9){await purgeDeviceIdEverywhere(rows);return null;}
 return i===10?"exit":null;
}


function escHtml(v){return String(v??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));}
function ownerWebHtml(rows,tab="issue",flash=""){
 const issued=rows.filter(r=>r.activationCode||r.legacyCodeIssued).length;
 const active=rows.filter(r=>status(r)==="Active").length;
 const expired=rows.filter(r=>status(r)==="Expired").length;
 const planCards=plans.map((p,i)=>'<button type="button" class="plan '+(i===0?'selected':'')+'" data-plan="'+i+'"><span>'+escHtml(p.name).toUpperCase()+'</span><b>'+(p.days?p.days+' Days':p.months+' Months')+'</b><strong>'+Number(p.price).toLocaleString()+' EGP</strong></button>').join("");
 const cards=rows.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).map(r=>{
   const st=status(r),cls=st==="Active"?"active":st==="Expired"?"expired":"pending",exp=expiry(r);
   return '<article class="customer" data-search="'+escHtml([r.name,r.email,r.device,r.plan,st].join(" ").toLowerCase())+'">'+
    '<div class="customerTop"><div><h3>'+escHtml(r.name||r.email)+'</h3><div class="muted">'+escHtml(r.email)+'</div></div><span class="pill '+cls+'">'+escHtml(st).toUpperCase()+'</span></div>'+
    '<div class="meta">'+escHtml(r.device)+'<br>'+escHtml(r.plan)+' • '+Number(r.price||0).toLocaleString()+' EGP • '+(exp?escHtml(exp.toISOString().slice(0,10)):"Pending")+'</div>'+
    '<div class="actions">'+
      '<button data-act="copy" data-id="'+escHtml(r.id)+'">'+(validActivationCode(r.activationCode)?'COPY CODE':'REISSUE CODE')+'</button>'+
      '<button data-act="renew" data-id="'+escHtml(r.id)+'">RENEW</button>'+
      '<button data-act="details" data-id="'+escHtml(r.id)+'">DETAILS</button>'+
      '<button data-act="manage" data-id="'+escHtml(r.id)+'">MORE</button>'+
    '</div></article>';
 }).join("")||'<div class="empty">No customer records yet.</div>';
 const trust=androidAuthorityReady();
 return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">'+
 '<style>'+
 ':root{--b:#842143;--b2:#6f1736;--rose:#f8edf1;--line:#e5c8d4;--text:#3f3038;--muted:#8a727e;--green:#187a4d;--red:#a9473b}*{box-sizing:border-box}body{margin:0;background:#fff9fb;color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",Arial,sans-serif;font-size:16px}.hero{background:linear-gradient(135deg,#8d254a,#842143);color:white;padding:34px 16px 28px;border-radius:0 0 24px 24px}.hero h1{font-size:31px;margin:0 0 8px}.hero p{margin:0;color:#f7dce6;font-size:16px;line-height:1.5}.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:24px}.metric{border:1px solid rgba(255,255,255,.32);background:rgba(255,255,255,.12);border-radius:18px;padding:15px 12px}.metric b{display:block;font-size:29px}.metric span{font-size:12px;letter-spacing:.04em}.tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:#f6e9ee;border:1px solid var(--line);padding:6px;margin:18px 10px;border-radius:18px}.tab{border:0;background:transparent;color:#805264;font-weight:800;padding:14px 4px;border-radius:14px;font-size:14px}.tab.on{background:white;color:#6f1736;box-shadow:0 2px 8px rgba(66,31,44,.08)}.wrap{padding:0 10px 38px}.panel{background:white;border:1px solid #ecd5de;border-radius:22px;padding:18px;margin-bottom:18px}.eyebrow{font-weight:900;letter-spacing:.16em;color:#7a2242;font-size:13px;margin:0 0 16px}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.plan{min-height:142px;text-align:left;padding:18px;border:2px solid var(--line);border-radius:20px;background:#fff;color:var(--text)}.plan.selected{border:3px solid #7c2142;box-shadow:inset 0 0 0 5px #f3eef0}.plan span{font-size:11px;letter-spacing:.18em;font-weight:900;display:block}.plan b{font-size:21px;display:block;margin:10px 0}.plan strong{font-size:23px}.field{margin-top:15px}.field label{font-weight:800;display:block;margin-bottom:7px}.field input,.field select,.field textarea{width:100%;border:1.5px solid #dfc2ce;border-radius:16px;padding:15px;background:white;color:var(--text);font:inherit}.field textarea{min-height:90px}.dates{display:grid;grid-template-columns:1fr 1fr;gap:10px}.primary{width:100%;border:0;border-radius:18px;background:#842143;color:#fff;font-weight:900;padding:18px;margin-top:18px;font-size:16px}.primary.disabled{background:#c9a5b3}.hint{color:#8d7480;line-height:1.45;font-size:14px;margin-top:10px}.warn{color:#a9473b}.flash{margin:0 10px 14px;padding:12px 14px;border-radius:14px;background:#f8edf1;border:1px solid #e5c8d4;color:#6f1736;font-weight:700}.search{display:grid;grid-template-columns:1fr 130px;gap:9px}.search input,.search select{border:1.5px solid #dfc2ce;border-radius:16px;padding:13px;font:inherit;background:white}.customer{border:1px solid #ead4dc;border-radius:20px;padding:16px;margin-top:14px}.customerTop{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}.customer h3{margin:0 0 4px;font-size:20px}.muted,.meta{color:#806b75}.meta{margin-top:9px;line-height:1.45}.pill{font-weight:900;font-size:12px;padding:7px 10px;border-radius:10px}.pill.active{background:#e4f4eb;color:#187a4d}.pill.expired{background:#f9e4e2;color:#a9473b}.pill.pending{background:#f5eedf;color:#8f6820}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.actions button,.tool{border:1.5px solid #dfc2ce;background:white;color:#7a2242;font-weight:850;border-radius:13px;padding:11px 13px}.tools{display:grid;grid-template-columns:1fr 1fr;gap:10px}.tool{min-height:70px;text-align:left}.empty{padding:28px;text-align:center;color:#8a727e}.footer{text-align:center;color:#a18b95;font-size:13px;padding:8px 12px 24px}@media(max-width:420px){.hero h1{font-size:28px}.plan strong{font-size:21px}.search{grid-template-columns:1fr}.tabs{font-size:12px}}'+
 '</style></head><body>'+
 '<section class="hero"><h1>License Control</h1><p>Build '+OWNER_BUILD+' • Issue device-locked activation codes. Manage clients, subscriptions and renewals.</p><div class="metrics"><div class="metric"><b>'+issued+'</b><span>ISSUED</span></div><div class="metric"><b>'+active+'</b><span>ACTIVE</span></div><div class="metric"><b>'+expired+'</b><span>EXPIRED</span></div></div></section>'+
 (flash?'<div class="flash">'+escHtml(flash)+'</div>':'')+
 '<nav class="tabs"><button class="tab '+(tab==="issue"?"on":"")+'" data-tab="issue">ISSUE LICENSE</button><button class="tab '+(tab==="customers"?"on":"")+'" data-tab="customers">CUSTOMERS</button><button class="tab '+(tab==="backup"?"on":"")+'" data-tab="backup">BACKUP</button></nav>'+
 '<main class="wrap"><div class="flash">OWNER BUILD '+OWNER_BUILD+' • Android trust: '+(trust?'READY':'UPDATE REQUIRED')+'</div>'+
 '<section id="issue" style="display:'+(tab==="issue"?"block":"none")+'"><div class="panel"><div class="eyebrow">02 / SUBSCRIPTION</div><div class="grid2">'+planCards+'</div>'+
 '<div class="field"><label>Customer name</label><input id="name" placeholder="Optional"></div><div class="field"><label>Email</label><input id="email" inputmode="email" placeholder="name@example.com"></div><div class="field"><label>Device ID or Device Info</label><textarea id="device" placeholder="LAB8-XXXX-XXXX-XXXX-XXXX"></textarea></div>'+
 '<div class="hint">Base activation requires only the Android Device ID. Friend Pass can be enabled later with an updated license if needed.</div>'+
 '<div class="dates"><div class="field"><label>Issue Date (UTC)</label><input id="issueDate" readonly></div><div class="field"><label>Expires (UTC)</label><input id="expires" readonly></div></div>'+
 '<div class="field"><label>LAB8 Intelligence</label><select id="pro"><option value="0">LITE — Included</option><option value="1">LITE + PRO</option></select></div>'+
 '<div class="field"><label>Payment Reference (optional)</label><input id="paymentRef" placeholder="InstaPay reference number"></div>'+
 '<div class="field"><label>Payment Status</label><select id="paid"><option value="1">Confirmed — Paid</option><option value="0">Pending — Not confirmed</option></select></div>'+
 '<div class="field"><label>Internal Notes (optional)</label><textarea id="notes" placeholder="Client notes, invoice, renewal notes..."></textarea></div>'+
 '<button id="saveIssue" class="primary '+(trust?"":"disabled")+'">'+(trust?"GENERATE & SAVE ACTIVATION KEY":"SAVE CUSTOMER — ANDROID UPDATE PENDING")+'</button>'+
 '<div class="hint '+(trust?"":"warn")+'">'+(trust?"Only issue a code after verifying payment.":"Customer records can be created now. Activation signing will be enabled after Android trusts the corrected public key.")+'</div></div></section>'+
 '<section id="customers" style="display:'+(tab==="customers"?"block":"none")+'"><div class="panel"><div class="eyebrow">CUSTOMER RECORDS & RENEWALS</div><div class="search"><input id="search" placeholder="Search email, customer, device"><select id="filter"><option>All licenses</option><option>Active</option><option>Expired</option><option>Pending</option></select></div><div id="customerList">'+cards+'</div></div></section>'+
 '<section id="backup" style="display:'+(tab==="backup"?"block":"none")+'"><div class="panel"><div class="eyebrow">BACKUP & SETTINGS</div><div class="tools"><button class="tool" data-tool="backup">EXPORT BACKUP</button><button class="tool" data-tool="restore">RESTORE BACKUP</button><button class="tool" data-tool="purge-device">PURGE DEVICE ID</button><button class="tool" data-tool="authority">SIGNING AUTHORITY</button><button class="tool" data-tool="pin">CHANGE PIN</button><button class="tool" data-tool="csv">PAYMENT CSV</button><button class="tool" data-tool="revenue">REVENUE</button></div><div class="hint warn">PURGE DEVICE ID permanently removes every local customer record for that Android device from the owner database and recovery copies.</div></div></section>'+
 '</main><div class="footer">LAB8 Studio • Offline License Manager • Private Owner Edition</div>'+
 '<script>'+
 'window.__lab8Action=null;let selectedPlan=0;const tabs=[...document.querySelectorAll(".tab")];function showTab(id){tabs.forEach(x=>x.classList.toggle("on",x.dataset.tab===id));["issue","customers","backup"].forEach(x=>document.getElementById(x).style.display=x===id?"block":"none");}tabs.forEach(x=>x.onclick=()=>showTab(x.dataset.tab));'+
 'const pc=[...document.querySelectorAll(".plan")];function calc(){const p='+JSON.stringify(plans.map(p=>({days:p.days||0,months:p.months||0})))+'[selectedPlan],d=new Date(),e=new Date(d);if(p.days)e.setUTCDate(e.getUTCDate()+p.days);else e.setUTCMonth(e.getUTCMonth()+p.months);document.getElementById("issueDate").value=d.toISOString().slice(0,10);document.getElementById("expires").value=new Date(e-1000).toISOString().slice(0,10);}pc.forEach(x=>x.onclick=()=>{selectedPlan=+x.dataset.plan;pc.forEach(y=>y.classList.toggle("selected",y===x));calc()});calc();'+
 'document.getElementById("saveIssue").onclick=()=>{window.__lab8Action={type:"saveIssue",plan:selectedPlan,name:document.getElementById("name").value,email:document.getElementById("email").value,device:document.getElementById("device").value,pro:document.getElementById("pro").value,paid:document.getElementById("paid").value,paymentRef:document.getElementById("paymentRef").value,notes:document.getElementById("notes").value}};'+
 'const search=document.getElementById("search"),filter=document.getElementById("filter");function apply(){const q=search.value.trim().toLowerCase(),f=filter.value.toLowerCase();document.querySelectorAll(".customer").forEach(c=>{const okQ=!q||c.dataset.search.includes(q),okF=f==="all licenses"||c.dataset.search.includes(f);c.style.display=okQ&&okF?"block":"none"})}search.oninput=apply;filter.onchange=apply;'+
 'document.querySelectorAll("[data-act]").forEach(b=>b.onclick=()=>window.__lab8Action={type:b.dataset.act,id:b.dataset.id});document.querySelectorAll("[data-tool]").forEach(b=>b.onclick=()=>window.__lab8Action={type:"tool",tool:b.dataset.tool});'+
 '</script></body></html>';
}
function waitMs(ms){return new Promise(resolve=>Timer.schedule(ms/1000,false,resolve));}
async function saveIssueFromWeb(rows,a){
 const plan=plans[Number(a.plan)||0],name=String(a.name||"").trim(),email=normalizeEmail(a.email),pasted=String(a.device||""),device=normalizeDevice(pasted),invite="",paid=String(a.paid)==="1",pro=String(a.pro)==="1";
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return "Enter a valid customer email.";
 if(!device)return "Paste a valid Android Device ID.";
 if(rows.some(r=>normalizeDevice(r.device)===device&&!r.cancelled&&status(r)!=="Expired"))return "This Android device is already registered.";
 const now=new Date(),record={id:UUID.string(),name,email,device,plan:plan.name,price:plan.price,paid,paymentPending:!paid,createdAt:now.toISOString(),paymentReference:String(a.paymentRef||"").trim(),notes:String(a.notes||"").trim()};
 if(paid){record.paidAt=now.toISOString();record.expiresAt=endDate(now,plan.name).toISOString();}
 if(pro&&paid){
   const offer=proOffer(plan.name),start=utcDay(now),end=new Date(+start),day=end.getUTCDate();end.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()+offer.months);end.setUTCDate(Math.min(day,new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate()));
   record.proPayments=[{price:offer.price,paidAt:now.toISOString(),startsAt:start.toISOString(),months:offer.months,expiresAt:end.toISOString()}];record.pro={expiresAt:end.toISOString()};
 }
 rows.push(record);save(rows);
 if(!paid)return "Customer saved as payment pending.";
 if(!androidAuthorityReady())return "Customer saved. Android signing is still being updated.";
 try{
   const payload={v:1,id:record.id.toLowerCase(),device:record.device,plan:planCodes[record.plan],...activationTerm(record)},details={email:record.email,pro,priceEGP:plan.price+(pro?proOffer(plan.name).price:0)};
   if(pro){const payment=record.proPayments[0];details.proIssued=utcDay(payment.startsAt).toISOString().slice(0,10);details.proMonths=payment.months;details.proExpires=new Date(+utcDay(record.pro.expiresAt)-1000).toISOString().replace(/\.\d{3}Z$/,"Z");}
   const result=await cryptoCall({key:Keychain.get(keySlot),authority:activeAuthority(),invite:null,payload,details});record.activationCode=result.token;record.activationIssuedAt=now.toISOString();save(rows);Pasteboard.copyString(result.token);
   return "License issued and activation code copied.";
 }catch(e){record.activationError=String(e);save(rows);return "Customer saved, but activation signing failed: "+String(e);}
}
async function ownerWebApp(initialRows){
 let rows=initialRows,tab="issue",flash="",open=true;
 const w=new WebView();await w.loadHTML(ownerWebHtml(rows,tab,flash));
 const shown=w.present(true);shown.then(()=>{open=false;}).catch(()=>{open=false;});
 while(open){
   await waitMs(250);
   let raw="";
   try{raw=await w.evaluateJavaScript('(()=>{const a=window.__lab8Action;if(!a)return "";window.__lab8Action=null;return JSON.stringify(a)})()',false);}catch(e){break;}
   if(!raw)continue;
   let a;try{a=JSON.parse(raw);}catch(e){continue;}
   flash="";
   if(a.type==="saveIssue"){flash=await saveIssueFromWeb(rows,a);tab="issue";}
   else{
     const r=rows.find(x=>x.id===a.id);
     if(a.type==="copy"){if(r&&validActivationCode(r.activationCode)){Pasteboard.copyString(r.activationCode.trim());flash="Activation code copied.";}else if(r&&r.paid&&!r.cancelled&&expiry(r)>new Date()){await issueActivation(rows,r);rows=load();flash=validActivationCode(rows.find(x=>x.id===r.id)?.activationCode)?"Fresh activation code issued and copied.":"Activation reissue failed. Open MORE > ISSUE / REISSUE ACTIVATION for details.";}else flash="No valid activation code is available for this record.";tab="customers";}
     if(a.type==="renew"&&r){await renew(rows,r);tab="customers";}
     if(a.type==="details"&&r){await note(r.name||r.email,"Email: "+r.email+"\nDevice: "+r.device+"\nPlan: "+r.plan+"\nPrice: "+r.price+" EGP\nStatus: "+status(r)+"\nExpires: "+(expiry(r)?.toISOString().slice(0,10)||"Pending")+"\nPro: "+proStatus(r));tab="customers";}
     if(a.type==="manage"&&r){const more=await menuTable("Manage Customer",r.email,[["CONFIRM PAYMENT",r.paid?"Already paid":r.price+" EGP"],["ISSUE / REISSUE ACTIVATION","Signed activation code"],["PAYMENT HISTORY","View customer payments"],["INTELLIGENCE PRO",proStatus(r)],["INVITATION REQUESTS","Friend Pass"],["EDIT BOOKING","Available before payment"],["DELETE CUSTOMER COMPLETELY","Permanently remove customer + Device ID + code"]]);if(more===0&&!r.paid&&!r.cancelled){if(await choose("Confirm payment received: "+r.price+" EGP",["CONFIRM PAYMENT"])===0){r.paid=true;r.paymentPending=false;r.paidAt=new Date().toISOString();r.expiresAt=endDate(r.paidAt,r.plan).toISOString();save(rows);}}if(more===1)await issueActivation(rows,r);if(more===2)await showHistory(r);if(more===3)await buyPro(rows,r);if(more===4)await inviteLedger(rows,r);if(more===5)await editBooking(rows,r);if(more===6)await deleteCustomerCompletely(rows,r);tab="customers";}
     if(a.type==="tool"){
       tab="backup";
       if(a.tool==="backup"){const p=fm.joinPath(fm.temporaryDirectory(),"LAB8-owner-backup.json");fm.writeString(p,JSON.stringify(rows,null,2));await ShareSheet.present([p]);}
       if(a.tool==="restore"){await restore(rows);rows=load();}
       if(a.tool==="purge-device"){await purgeDeviceIdEverywhere(rows);rows=load();}
       if(a.tool==="authority")await securitySetup();
       if(a.tool==="pin")await changePIN();
       if(a.tool==="csv")await exportPayments(rows);
       if(a.tool==="revenue"){const paidRows=rows.filter(r=>r.paid);await menuTable("Revenue","Payment overview",[],[["CONFIRMED",paidRows.reduce((s,r)=>s+revenue(r),0).toLocaleString()+" EGP"],["PENDING",rows.filter(r=>!r.paid&&!r.cancelled).reduce((s,r)=>s+r.price,0).toLocaleString()+" EGP"],["PAID CUSTOMERS",String(paidRows.length)]]);}
     }
   }
   try{rows=load();await w.loadHTML(ownerWebHtml(rows,tab,flash));}catch(e){break;}
 }
 try{await shown;}catch(e){}
}
async function main(){
 repairStoredAuthority();
 let rows;
 try{rows=load();}catch(e){await note("Database Error",String(e));await recoverLocal();rows=load();}
 await ownerWebApp(rows);
}

try{if(await unlockOwner())await main();}catch(e){await note("LAB8 Owner error",String(e));}
Script.complete();
