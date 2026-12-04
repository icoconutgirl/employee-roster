const publicRosterOrigin = 'https://weekly-shift-roster-mehak.pristinetarragon1.chatgpt.site';

async function publicRosterAccess(request, db, pathname, env, ctx) {
  if (request.headers.get('Origin') !== publicRosterOrigin) return json({error:'Invalid request origin.'}, 403);
  const headers = {
    'Access-Control-Allow-Origin': publicRosterOrigin,
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff'
  };
  const reply = (body, status = 200) => Response.json(body, {status, headers});
  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204, headers: {
      ...headers,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Roster-Team'
    }});
  }
  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if (!token) return reply({error:'Invalid browser credential.'}, 401);
    const credentialId=await rosterDigest(token);
    const session=await db.prepare('SELECT access_id FROM public_roster_sessions WHERE id=? AND expires_at>?')
      .bind(credentialId,Date.now()).first();
    const id=session?.access_id??credentialId;
    const findStatus = () => db.prepare('SELECT status FROM public_roster_access WHERE id=? AND (session_required=0 OR ?=1)').bind(id,Number(!!session)).first();

    if (request.method === 'POST' && pathname === '/api/public-roster/access') {
      const fields = await readPublicRosterFields(request);
      if(fields?.action){
        const result=await publicRosterPasswordAction(db,request,fields,id,credentialId,!!session,env,ctx);
        return reply(result,result.statusCode??200);
      }
      const existing = await findStatus();
      if (existing) return reply(existing);
      const name = typeof fields?.name === 'string' ? fields.name.trim() : '';
      const email = typeof fields?.email === 'string' ? fields.email.trim().toLowerCase() : '';
      const phone = typeof fields?.phone === 'string' ? fields.phone.trim() : '';
      if(!/^\+[1-9]\d{5,14}$/.test(phone)) {
        return reply({error:'Enter a contact number with its country calling code.'},400);
      }
      if (!name || name.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply({error:'Enter a name and valid email address.'}, 400);
      }
      const password=fields?.password;
      if(!validRosterPassword(password))return reply({error:'Use a password of at least 8 characters and up to 72 bytes.'},400);
      const conflict={error:'An access request already exists for this email. Sign in or check approval in the original browser.'};
      if(await db.prepare('SELECT 1 FROM public_roster_access WHERE lower(email)=?').bind(email).first())return reply(conflict,409);
      const ip=request.headers.get('CF-Connecting-IP');
      const window=Math.floor(Date.now()/rosterLoginWindow);
      if(ip&&!await takeRosterLoginAttempt(db,'signup-ip:'+ip,window,15))return reply({error:'Too many access requests. Try again in 15 minutes.'},429);
      const passwordHash=await rosterBcrypt.hash(password,rosterPasswordCost);
      const [created]=await db.batch([
        db.prepare(`INSERT INTO public_roster_access (id,name,email,phone,status,session_required)
          SELECT ?,?,?,?,'approved',1 WHERE NOT EXISTS (SELECT 1 FROM public_roster_access WHERE lower(email)=?)
          ON CONFLICT(id) DO NOTHING`).bind(id,name,email,phone,email),
        db.prepare(`INSERT INTO public_roster_passwords (email,access_id,password_hash)
          SELECT ?,id,? FROM public_roster_access WHERE id=? AND email=? AND changes()=1`).bind(email,passwordHash,id,email)
      ]);
      if(!created.meta.changes){
        const existing=await findStatus();
        return reply(existing??conflict,existing?200:409);
      }
      return reply({status:'approved',passwordEnabled:true,signedIn:true,...await rosterProfile(db,id),...await issueRosterSession(db,id)},201);
    }

    if (request.method === 'GET' && pathname === '/api/public-roster/access') {
      const access=await findStatus();
      if(access?.status!=='approved')return reply(access?{...access,signedIn:!!session}:{status:'unregistered'});
      const password=await db.prepare('SELECT 1 FROM public_roster_passwords WHERE access_id=? OR email=(SELECT lower(trim(email)) FROM public_roster_access WHERE id=?)').bind(id,id).first();
      return reply({status:'approved',passwordEnabled:!!password,signedIn:!!session,...await rosterProfile(db,id)});
    }
    if (request.method === 'GET' && pathname === '/api/public-roster/editor') {
      if ((await findStatus())?.status !== 'approved') return reply({error:'Roster approval required.'}, 403);
      await db.prepare("UPDATE public_roster_access SET last_active=CURRENT_TIMESTAMP WHERE id=? AND (last_active IS NULL OR last_active<datetime('now','-15 minutes'))").bind(id).run();
      return new Response(PUBLIC_ROSTER_EDITOR, {headers:{...headers, 'Content-Type':'text/javascript; charset=utf-8'}});
    }
    if (pathname === '/api/public-roster/staff') {
      if ((await findStatus())?.status !== 'approved') return reply({error:'Roster approval required.'}, 403);
      const fields=request.method==='POST'?await readPublicRosterFields(request):null;
      const {action,id:staffId,name}=fields??{};
      if(['welcome-status','welcome-dismiss','welcome-like','welcome-feedback'].includes(action)){
        const result=await publicRosterEngagement(db,id,fields);
        return reply(result,result.status??200);
      }
      if(action==='redeem-invite'){
        const result=await rosterRedeemInvite(db,id,fields.code);
        return reply(result,result.status??200);
      }
      const membership=await rosterMembership(db,id,request.headers.get('X-Roster-Team'));
      if(!membership)return reply({error:'You do not have access to this team roster.'},403);
      const teamId=membership.team_id;
      const activity=async(action,result)=>{
        if((result.status??200)<400){
          await db.prepare('INSERT INTO public_roster_activity(access_id,team_id,action) VALUES (?,?,?)')
            .bind(id,teamId,action).run();
        }
        return reply(result,result.status??200);
      };
      if(request.method==='GET')return reply({people:await publicRosterStaff(db,teamId)});
      if(action==='week'){
        const result=await publicRosterWeekAction(db,fields,teamId);
        return reply(result,result.status??200);
      }
      if(action==='export')return activity('Downloaded roster',{ok:true});
      if(['team-members','create-invite','remove-member','change-member-role','revoke-invite'].includes(action)){
        if(action==='team-members'){
          const result=await rosterTeamSharing(db,membership,fields);
          return reply(result,result.status??200);
        }
        return activity('Updated team sharing',await rosterTeamSharing(db,membership,fields));
      }
      if(membership.role==='viewer')return reply({error:'You have view-only access to this roster.'},403);
      if(action==='save-team-name'&&membership.role!=='owner')return reply({error:'Only the team owner can rename the roster.'},403);
      if(['save-week','import-week','import-person','save-team-name'].includes(action)){
        const label={'save-week':'Saved shifts','import-week':'Imported shifts','import-person':'Imported employee','save-team-name':'Renamed team'};
        return activity(label[action],await publicRosterWeekAction(db,fields,teamId));
      }
      const label={add:'Added employee',edit:'Renamed employee',delete:'Removed employee'};
      return activity(label[action],await changePublicRosterStaff(db,action,staffId,name,teamId));
    }
    return reply({error:'Not found.'}, 404);
  } catch (error) {
    console.error('Public roster access failed', error.name);
    return reply({error:'Roster access is temporarily unavailable.'}, 503);
  }
}

async function publicRosterEngagement(db,id,fields){
  if(fields.action==='welcome-status'){
    const member=await db.prepare('SELECT welcomed_at,liked_at FROM public_roster_access WHERE id=?').bind(id).first();
    return {seen:!!member.welcomed_at,liked:!!member.liked_at};
  }
  if(fields.action==='welcome-dismiss'){
    await db.prepare('UPDATE public_roster_access SET welcomed_at=COALESCE(welcomed_at,CURRENT_TIMESTAMP) WHERE id=?').bind(id).run();
  }else if(fields.action==='welcome-like'){
    await db.prepare('UPDATE public_roster_access SET liked_at=COALESCE(liked_at,CURRENT_TIMESTAMP) WHERE id=?').bind(id).run();
  }else{
    const message=typeof fields.message==='string'?fields.message.trim():'';
    if(!message||message.length>400)return {status:400,error:'Enter a suggestion up to 400 characters.'};
    if(typeof fields.feedbackId!=='string'||!/^[-0-9a-f]{36}$/.test(fields.feedbackId))return {status:400,error:'Invalid feedback reference.'};
    await db.prepare('INSERT INTO public_roster_feedback (id,access_id,message) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').bind(fields.feedbackId,id,message).run();
  }
  return {ok:true};
}

async function publicRosterDashboard(db,search){
  const totals=await db.prepare(`SELECT
    COUNT(DISTINCT LOWER(email)) AS registered,
    COUNT(DISTINCT CASE WHEN status='approved' AND last_active>=datetime('now','-7 days') THEN LOWER(email) END) AS active,
    COUNT(DISTINCT CASE WHEN liked_at IS NOT NULL THEN LOWER(email) END) AS likes
    FROM public_roster_access`).first();
  const {results:users}=await db.prepare(`SELECT id,name,email,phone,status,last_active FROM public_roster_access
    WHERE instr(lower(name),lower(?))>0 OR instr(lower(email),lower(?))>0
    ORDER BY COALESCE(last_active,requested_at) DESC,id LIMIT 200`).bind(search,search).all();
  const {results:feedback}=await db.prepare(`SELECT a.name,a.email,f.message,f.created_at FROM public_roster_feedback f
    JOIN public_roster_access a ON a.id=f.access_id ORDER BY f.created_at DESC,f.id LIMIT 100`).all();
  const teams=await db.prepare('SELECT COUNT(*) AS count FROM public_roster_teams').first();
  const {results:activity}=await db.prepare(`SELECT u.name,a.action,a.created_at,t.name AS team FROM public_roster_activity a
    JOIN public_roster_access u ON u.id=a.access_id JOIN public_roster_teams t ON t.id=a.team_id ORDER BY a.id DESC LIMIT 100`).all();
  const activityRows=activity.map(item=>'<li>'+htmlEscape(item.name)+' · '+htmlEscape(item.action)+' · '+
    htmlEscape(item.team||'Untitled roster')+' · '+htmlEscape(item.created_at)+' UTC</li>').join('');
  const metrics=[['Registered users',totals.registered],['Active in last 7 days',totals.active],['Teams',teams.count],['Thumbs up',totals.likes]];
  const cards=metrics.map(([label,value])=>'<div class="roster-admin-card">'+label+'<strong>'+value+'</strong></div>').join('');
  const rows=users.map(user=>{
    const phone=user.phone?'<details><summary>•••• '+htmlEscape(user.phone.replace(/\D/g,'').slice(-4))+'</summary>'+htmlEscape(user.phone)+'</details>':'—';
    const suspended=user.status==='declined';
    const manage='<form method="post" action="/admin/roster-decision"><input type="hidden" name="id" value="'+htmlEscape(user.id)+
      '"><input type="hidden" name="return" value="dashboard"><button name="status" value="'+(suspended?'approved':'declined')+
      '">'+(suspended?'Restore access':'Suspend')+'</button></form>';
    return '<tr><td>'+htmlEscape(user.name)+'</td><td>'+htmlEscape(user.email)+'</td><td>'+phone+'</td><td>'+
      (suspended?'Suspended':'Active')+'</td><td>'+htmlEscape(user.last_active?user.last_active+' UTC':'—')+'</td><td>'+manage+'</td></tr>';
  }).join('');
  const suggestions=feedback.map(item=>'<article><strong>'+htmlEscape(item.name)+'</strong> · '+htmlEscape(item.email)+
    '<p>'+htmlEscape(item.message)+'</p><small>'+htmlEscape(item.created_at)+' UTC</small></article>').join('');
  return page('<style>main{max-width:1060px}.roster-admin-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin:18px 0}.roster-admin-card{padding:16px;border:1px solid #dce3ee;border-radius:12px;background:#fff}.roster-admin-card strong{display:block;font-size:24px}.roster-admin-table{overflow:auto}table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:10px;border-bottom:1px solid #dce3ee}article{padding:10px 0;border-bottom:1px solid #dce3ee}</style>'+
    '<a href="/admin">Access requests</a><h1>Platform Admin</h1><div class="roster-admin-metrics">'+cards+'</div>'+
    '<section><h2>Users</h2><form method="get"><label>Search users <input name="q" maxlength="100" value="'+htmlEscape(search)+'"></label><button>Search</button></form>'+
    '<div class="roster-admin-table"><table><thead><tr><th>Name</th><th>Email</th><th>Contact number</th><th>Status</th><th>Last active</th><th>Manage</th></tr></thead><tbody>'+
    (rows||'<tr><td colspan="6">No users found.</td></tr>')+'</tbody></table></div></section>'+
    '<section><h2>Feedback</h2>'+(suggestions||'<p>No suggestions yet.</p>')+'</section>'+await publicRosterResetQueue(db)+await publicRosterAdminTeams(db,search)+'<section><h2>Recent activity</h2>'+(activityRows?'<ul>'+activityRows+'</ul>':'<p>No roster activity yet.</p>')+'</section>');
}

async function readPublicRosterFields(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let payload = '';
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2048) {
      await reader.cancel();
      return null;
    }
    payload += decoder.decode(value, {stream:true});
  }
  try { return JSON.parse(payload + decoder.decode()); }
  catch { return null; }
}

async function publicRosterStaff(db,teamId='legacy') {
  const {results} = await db.prepare('SELECT id,name FROM public_roster_staff WHERE team_id=? ORDER BY name COLLATE NOCASE,id').bind(teamId).all();
  return results;
}

async function changePublicRosterStaff(db, action, id, rawName,teamId='legacy') {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!['add','edit','delete'].includes(action) ||
      (action !== 'delete' && (!name || name.length > 80)) ||
      (action !== 'add' && (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)))) {
    return {status:400,error:'Enter a valid staff name and action.'};
  }
  if (action === 'add') {
    id = crypto.randomUUID();
    await db.prepare('INSERT INTO public_roster_staff (id,name,team_id) VALUES (?,?,?)').bind(id,name,teamId).run();
    return {status:201,id,name};
  }
  const change = action === 'edit'
    ? db.prepare('UPDATE public_roster_staff SET name=? WHERE id=? AND team_id=?').bind(name,id,teamId)
    : db.prepare('DELETE FROM public_roster_staff WHERE id=? AND team_id=?').bind(id,teamId);
  if ((await change.run()).meta.changes !== 1) return {status:404,error:'That staff member is no longer on the shared list.'};
  return {status:200,id,name};
}

async function publicRosterWeekAction(db, {action,id,name,week,days},teamId) {
  if (action === 'save-team-name') {
    if (typeof name !== 'string' || name.trim().length > 60) return {status:400,error:'Use up to 60 characters for the team name.'};
    const teamName=name.trim();
    await db.prepare('UPDATE public_roster_teams SET name=? WHERE id=?').bind(teamName,teamId).run();
    return {teamName};
  }
  if (action === 'import-person') {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) {
      return {status:400,error:'Invalid employee name.'};
    }
    const people = await publicRosterStaff(db,teamId);
    const existing = people.find(person => person.id === id || person.name.toLowerCase() === name.trim().toLowerCase());
    if (existing) return {id:existing.id};
    const inserted=await db.prepare('INSERT INTO public_roster_staff (id,name,team_id) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id,name.trim(),teamId).run();
    if(inserted.meta.changes)return {id};
    return changePublicRosterStaff(db,'add',null,name,teamId);
  }
  const date = typeof week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(week) ? new Date(week+'T00:00:00Z') : null;
  if (date?.getUTCDay() !== 1 || date.toISOString().slice(0,10) !== week) return {status:400,error:'Choose a valid roster week.'};
  if (action === 'week') {
    const {results} = await db.prepare('SELECT w.staff_id,w.days FROM public_roster_weeks w JOIN public_roster_staff s ON s.id=w.staff_id WHERE w.week=? AND s.team_id=?').bind(week,teamId).all();
    const settings=await db.prepare('SELECT name FROM public_roster_teams WHERE id=?').bind(teamId).first();
    return {teamName:settings?.name??'',people:await publicRosterStaff(db,teamId),entries:results.map(row=>({id:row.staff_id,days:JSON.parse(row.days)}))};
  }
  const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (typeof id !== 'string' || !days || typeof days !== 'object' || Array.isArray(days) ||
      !Object.entries(days).every(([day,value]) => /^[0-6]$/.test(day) &&
      (value===null || ['off','weekly','leave'].includes(value) ||
       (time(value?.start_time) && time(value?.end_time) && value.start_time!==value.end_time)))) {
    return {status:400,error:'Invalid shift or absence.'};
  }
  if (!await db.prepare('SELECT id FROM public_roster_staff WHERE id=? AND team_id=?').bind(id,teamId).first()) {
    return {status:404,error:'This employee is no longer on the shared roster.'};
  }
  for(let attempt=0;attempt<4;attempt++){
    const row=await db.prepare('SELECT days,revision FROM public_roster_weeks WHERE staff_id=? AND week=?').bind(id,week).first();
    const existing=row?JSON.parse(row.days):{};
    const merged=action==='import-week'?{...days,...existing}:{...existing,...days};
    const weekly=Object.keys(merged).filter(day=>merged[day]==='weekly');
    if(weekly.length>1){
      if(action!=='import-week')return {status:400,error:'Only one weekly off is allowed. Change or clear the existing weekly off first.'};
      const keep=weekly.find(day=>existing[day]==='weekly')??weekly[0];
      for(const day of weekly)if(day!==keep)merged[day]='leave';
    }
    const payload=JSON.stringify(merged);
    const changed=row
      ? await db.prepare('UPDATE public_roster_weeks SET days=?,revision=revision+1 WHERE staff_id=? AND week=? AND revision=?').bind(payload,id,week,row.revision).run()
      : await db.prepare('INSERT INTO public_roster_weeks (staff_id,week,days,revision) VALUES (?,?,?,1) ON CONFLICT DO NOTHING').bind(id,week,payload).run();
    if(changed.meta.changes)return {saved:Object.keys(days).length};
  }
  return {status:409,error:'The roster changed on another device. Try saving again.'};
}

async function publicRosterStaffAdmin(request,db) {
  const fields = await request.formData();
  const result = await changePublicRosterStaff(db,'add',null,fields.get('name'));
  return result.error ? page('<p>'+htmlEscape(result.error)+'</p><a href="/admin">Back to requests</a>',result.status) : redirect('/admin');
}

async function publicRosterRequests(db) {
  const {results} = await db.prepare(`SELECT id,name,email,status FROM public_roster_access
    ORDER BY status='pending' DESC, requested_at DESC`).all();
  const rows = results.map(({id,name,email,status}) => {
    const approve = status === 'pending' ? '<button name="status" value="approved">Approve</button> ' : '';
    const decline = status === 'declined' ? '' :
      '<button name="status" value="declined">'+(status === 'approved' ? 'Revoke' : 'Decline')+'</button>';
    return '<li><strong>'+htmlEscape(name)+'</strong><br>'+htmlEscape(email)+' · '+htmlEscape(status)+
      (approve || decline ? '<form method="post" action="/admin/roster-decision"><input type="hidden" name="id" value="'+
        htmlEscape(id)+'">'+approve+decline+'</form>' : '')+'</li>';
  }).join('');
  return '<section><h2>Weekly Shift Schedule requests</h2>'+
    (rows ? '<ul>'+rows+'</ul>' : '<p>No roster access requests yet.</p>')+'</section>'+
    '<section><h2>Shared roster staff</h2><form method="post" action="/admin/roster-staff">'+
    '<label>Staff name <input name="name" required maxlength="80"></label><button>Add staff member</button></form>'+
    '<ul>'+(await publicRosterStaff(db)).map(person=>'<li>'+htmlEscape(person.name)+'</li>').join('')+'</ul></section>';
}

async function publicRosterDecision(request, db) {
  const values = await request.formData();
  const id = values.get('id');
  const status = values.get('status');
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || !['approved','declined'].includes(status)) {
    return json({error:'Invalid decision.'}, 400);
  }
  await db.prepare(`UPDATE public_roster_access SET status=? WHERE id=? AND
    (status='pending' OR (status='approved' AND ?='declined'))`).bind(status,id,status).run();
  return redirect(values.get('return')==='dashboard'?'/admin/roster-dashboard':'/admin');
}
