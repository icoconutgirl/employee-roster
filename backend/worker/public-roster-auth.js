const rosterPasswordCost=10;
const rosterLoginWindow=15*60*1000;
const rosterSessionLifetime=30*24*60*60*1000;
const rosterDummyHash='$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

const rosterHex=bytes=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
async function rosterDigest(value){
  return rosterHex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
}

function validRosterPassword(password){
  return typeof password==='string'&&[...password].length>=12&&new TextEncoder().encode(password).length<=72;
}

async function takeRosterLoginAttempt(db,key,window,limit){
  const bucket=await rosterDigest(key);
  const result=await db.prepare(`INSERT INTO public_roster_login_limits (bucket,window,attempts) VALUES (?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN window=excluded.window THEN attempts+1 ELSE 1 END,window=excluded.window
    WHERE window<>excluded.window OR attempts<?`).bind(bucket,window,limit).run();
  return result.meta.changes===1;
}

async function issueRosterSession(db,id){
  const token=rosterHex(crypto.getRandomValues(new Uint8Array(32)));
  const now=Date.now();
  await db.batch([
    db.prepare('DELETE FROM public_roster_sessions WHERE expires_at<=?').bind(now),
    db.prepare('INSERT INTO public_roster_sessions (id,access_id,expires_at) VALUES (?,?,?)').bind(await rosterDigest(token),id,now+rosterSessionLifetime)
  ]);
  return {token};
}

async function publicRosterPasswordAction(db,request,fields,id,credentialId,signedIn,env,ctx){
  const {action,password}=fields;
  if(action==='sign-out'){
    if(signedIn)await db.prepare('DELETE FROM public_roster_sessions WHERE id=?').bind(credentialId).run();
    return {ok:true};
  }
  if(action==='request-reset'||action==='reset-password')return publicRosterReset(db,request,fields,env,ctx);
  if(!['sign-in','set-password'].includes(action))return {statusCode:400,error:'Invalid account action.'};
  const size=typeof password==='string'?new TextEncoder().encode(password).length:0;
  if(action==='set-password'){
    const access=await db.prepare('SELECT status,email FROM public_roster_access WHERE id=? AND (session_required=0 OR ?=1)').bind(id,Number(signedIn)).first();
    if(access?.status!=='approved')return {statusCode:403,error:'Set your password from an approved browser.'};
    if(!validRosterPassword(password))return {statusCode:400,error:'Use a password of at least 12 characters and up to 72 bytes.'};
    const email=access.email.trim().toLowerCase();
    const existing=await db.prepare('SELECT 1 FROM public_roster_passwords WHERE email=? OR access_id=?').bind(email,id).first();
    if(existing)return {statusCode:409,error:'A password already exists for this email. Sign in with it instead.'};
    const passwordHash=await rosterBcrypt.hash(password,rosterPasswordCost);
    const saved=await db.prepare('INSERT INTO public_roster_passwords (email,access_id,password_hash) VALUES (?,?,?) ON CONFLICT DO NOTHING')
      .bind(email,id,passwordHash).run();
    if(!saved.meta.changes)return {statusCode:409,error:'A password already exists for this email. Sign in with it instead.'};
    return issueRosterSession(db,id);
  }

  const email=typeof fields.email==='string'?fields.email.trim().toLowerCase():'';
  const invalid={statusCode:401,error:'Email or password is incorrect.'};
  if(!email||email.length>254||size===0||size>72)return invalid;
  const window=Math.floor(Date.now()/rosterLoginWindow);
  const ip=request.headers.get('CF-Connecting-IP');
  if(ip&&!await takeRosterLoginAttempt(db,'ip:'+ip,window,60))return {statusCode:429,error:'Too many sign-in attempts. Try again in 15 minutes.'};
  if(!await takeRosterLoginAttempt(db,'email:'+email,window,8))return {statusCode:429,error:'Too many sign-in attempts. Try again in 15 minutes.'};
  const account=await db.prepare(`SELECT p.access_id,p.password_hash,a.status FROM public_roster_passwords p
    JOIN public_roster_access a ON a.id=p.access_id WHERE p.email=?`).bind(email).first();
  const valid=await rosterBcrypt.compare(password,account?.password_hash??rosterDummyHash);
  if(!valid||!account)return invalid;
  if(account.status==='declined')return {statusCode:403,error:'Roster access is unavailable. Contact the owner.'};
  await db.prepare('DELETE FROM public_roster_login_limits WHERE window<?').bind(window-4).run();
  return issueRosterSession(db,account.access_id);
}

async function publicRosterReset(db,request,{action,email:rawEmail,password,code},env,ctx){
  const email=typeof rawEmail==='string'?rawEmail.trim().toLowerCase():'';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return {statusCode:400,error:'Enter a valid email address.'};
  const window=Math.floor(Date.now()/rosterLoginWindow);
  const ip=request.headers.get('CF-Connecting-IP');
  if((ip&&!await takeRosterLoginAttempt(db,'reset-ip:'+ip,window,40))||
     !await takeRosterLoginAttempt(db,'reset-email:'+email,window,8)){
    return {statusCode:429,error:'Too many reset attempts. Try again in 15 minutes.'};
  }
  if(action==='request-reset'){
    await db.prepare(`INSERT INTO public_roster_password_resets (email,requested_at)
      SELECT p.email,? FROM public_roster_passwords p JOIN public_roster_access a ON a.id=p.access_id
      WHERE p.email=? AND a.status='approved'
      ON CONFLICT(email) DO UPDATE SET requested_at=excluded.requested_at,code_hash=NULL,expires_at=NULL
      WHERE expires_at IS NOT NULL AND expires_at<=excluded.requested_at`).bind(Date.now(),email).run();
    const emailEnabled=!!(env?.ROSTER_RESEND_API_KEY&&env.ROSTER_RESET_FROM);
    if(emailEnabled){
      const delivery=sendRosterResetEmail(db,env,email);
      if(ctx?.waitUntil)ctx.waitUntil(delivery);
      else await delivery;
    }
    return {ok:true,delivery:emailEnabled?'email':'owner'};
  }
  const invalid={statusCode:400,error:'The reset code is invalid or expired. Request a new code and contact the roster owner.'};
  const normalized=typeof code==='string'?code.trim().replace(/-/g,'').toLowerCase():'';
  if(!/^[a-f0-9]{32}$/.test(normalized))return invalid;
  if(!validRosterPassword(password)){
    return {statusCode:400,error:'Use a password of at least 12 characters and up to 72 bytes.'};
  }
  const hash=await rosterDigest(normalized);
  const row=await db.prepare(`SELECT p.access_id FROM public_roster_password_resets r
    JOIN public_roster_passwords p ON p.email=r.email JOIN public_roster_access a ON a.id=p.access_id
    WHERE r.email=? AND r.code_hash=? AND r.expires_at>? AND a.status='approved'`).bind(email,hash,Date.now()).first();
  if(!row)return invalid;
  const passwordHash=await rosterBcrypt.hash(password,rosterPasswordCost);
  const now=Date.now();
  const condition='EXISTS (SELECT 1 FROM public_roster_password_resets WHERE email=? AND code_hash=? AND expires_at>?)';
  const [changed]=await db.batch([
    db.prepare('UPDATE public_roster_passwords SET password_hash=? WHERE email=? AND '+condition+
      " AND EXISTS (SELECT 1 FROM public_roster_access WHERE id=? AND status='approved')").bind(passwordHash,email,email,hash,now,row.access_id),
    db.prepare('DELETE FROM public_roster_sessions WHERE access_id=? AND '+condition).bind(row.access_id,email,hash,now),
    db.prepare('DELETE FROM public_roster_password_resets WHERE email=? AND code_hash=? AND expires_at>?').bind(email,hash,now)
  ]);
  return changed.meta.changes?{ok:true}:invalid;
}

async function sendRosterResetEmail(db,env,email){
  const code=rosterHex(crypto.getRandomValues(new Uint8Array(16)));
  const hash=await rosterDigest(code);
  try{
    const result=await db.prepare(`UPDATE public_roster_password_resets SET code_hash=?,expires_at=?
      WHERE email=? AND (expires_at IS NULL OR expires_at<=?)
      AND EXISTS (SELECT 1 FROM public_roster_passwords p JOIN public_roster_access a ON a.id=p.access_id
        WHERE p.email=? AND a.status='approved')`).bind(hash,Date.now()+30*60*1000,email,Date.now(),email).run();
    if(!result.meta.changes)return;
    const response=await fetch('https://api.resend.com/emails',{
      method:'POST',
      headers:{Authorization:'Bearer '+env.ROSTER_RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'roster-reset-'+hash},
      signal:AbortSignal.timeout(10000),
      body:JSON.stringify({
        from:env.ROSTER_RESET_FROM,to:[email],subject:'Employee Roster password reset',
        text:'Your one-time Employee Roster reset code is '+code.match(/.{4}/g).join('-')+
          '. Enter it under Forgot password at '+publicRosterOrigin+'. It expires in 30 minutes. If you did not request a reset, ignore this email.'
      })
    });
    if(!response.ok)throw new Error('Email provider rejected delivery');
  }catch{
    await db.prepare('UPDATE public_roster_password_resets SET code_hash=NULL,expires_at=NULL WHERE email=? AND code_hash=?').bind(email,hash).run();
    console.error('Roster reset email could not be sent');
  }
}

async function publicRosterResetQueue(db){
  const {results}=await db.prepare(`SELECT a.name,p.email,r.expires_at FROM public_roster_password_resets r
    JOIN public_roster_passwords p ON p.email=r.email JOIN public_roster_access a ON a.id=p.access_id
    WHERE a.status='approved' ORDER BY r.requested_at DESC LIMIT 100`).all();
  const rows=results.map(({name,email,expires_at})=>'<li><strong>'+htmlEscape(name)+'</strong> · '+htmlEscape(email)+
    (expires_at>Date.now()?' <small>Code issued</small>':'')+
    '<form method="post" action="/admin/roster-reset-code"><input type="hidden" name="email" value="'+htmlEscape(email)+
    '"><button>Generate reset code</button></form></li>').join('');
  return '<section><h2>Password reset requests</h2><p>Verify the requester through a contact method you already trust before sharing a code.</p>'+
    (rows?'<ul>'+rows+'</ul>':'<p>No reset requests.</p>')+'</section>';
}

async function publicRosterIssueResetCode(db,request){
  const email=(await request.formData()).get('email');
  if(typeof email!=='string'||email.length>254)return json({error:'Invalid reset request.'},400);
  const code=rosterHex(crypto.getRandomValues(new Uint8Array(16)));
  const result=await db.prepare(`UPDATE public_roster_password_resets SET code_hash=?,expires_at=?
    WHERE email=? AND EXISTS (SELECT 1 FROM public_roster_passwords p JOIN public_roster_access a
    ON a.id=p.access_id WHERE p.email=? AND a.status='approved')`).bind(await rosterDigest(code),Date.now()+30*60*1000,email,email).run();
  if(!result.meta.changes)return page('<p>Reset request unavailable.</p><a href="/admin/roster-dashboard">Back to Platform Admin</a>',404);
  return page('<a href="/admin/roster-dashboard">Back to Platform Admin</a><h1>Password reset code</h1>'+
    '<p>For '+htmlEscape(email)+'. Valid for 30 minutes and usable once.</p><p><code>'+code.match(/.{4}/g).join('-')+
    '</code></p><p>Share this code privately after verifying the requester.</p>');
}
