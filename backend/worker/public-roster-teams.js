async function rosterHome(db,accessId){
  let home=await db.prepare('SELECT id FROM public_roster_teams WHERE home_owner_id=?').bind(accessId).first();
  if(home)return home.id;
  const id=crypto.randomUUID();
  await db.batch([
    db.prepare('INSERT INTO public_roster_teams (id,home_owner_id) VALUES (?,?) ON CONFLICT(home_owner_id) DO NOTHING').bind(id,accessId),
    db.prepare("INSERT INTO public_roster_memberships (team_id,access_id,role) SELECT id,?,'owner' FROM public_roster_teams WHERE home_owner_id=? ON CONFLICT DO NOTHING").bind(accessId,accessId)
  ]);
  home=await db.prepare('SELECT id FROM public_roster_teams WHERE home_owner_id=?').bind(accessId).first();
  return home.id;
}

async function rosterProfile(db,id){
  const home=await rosterHome(db,id);
  const user=await db.prepare('SELECT name,email,phone FROM public_roster_access WHERE id=?').bind(id).first();
  const {results:teams}=await db.prepare(`SELECT t.id,t.name,m.role FROM public_roster_memberships m
    JOIN public_roster_teams t ON t.id=m.team_id WHERE m.access_id=?
    ORDER BY t.id='legacy' DESC,t.id=? DESC,t.name,t.id`).bind(id,home).all();
  return {user,teams,defaultTeam:teams[0]?.id??home};
}

async function rosterMembership(db,accessId,selected){
  if(selected){
    return db.prepare('SELECT team_id,role FROM public_roster_memberships WHERE access_id=? AND team_id=?')
      .bind(accessId,selected).first();
  }
  const home=await rosterHome(db,accessId);
  return db.prepare('SELECT team_id,role FROM public_roster_memberships WHERE access_id=? AND team_id=?')
    .bind(accessId,home).first();
}

async function rosterRedeemInvite(db,accessId,code){
  const invalid={status:404,error:'This invitation is invalid, expired, or for a different email address.'};
  if(typeof code!=='string'||!(/^[a-f0-9]{48}$/.test(code)))return invalid;
  const hash=await rosterDigest(code);
  const now=Date.now();
  const invite=await db.prepare(`SELECT i.team_id FROM public_roster_invites i
    JOIN public_roster_access a ON lower(a.email)=i.email WHERE i.code_hash=? AND i.expires_at>? AND a.id=? AND a.status='approved'`)
    .bind(hash,now,accessId).first();
  if(!invite)return invalid;
  const [accepted]=await db.batch([
    db.prepare(`INSERT INTO public_roster_memberships(team_id,access_id,role)
      SELECT i.team_id,a.id,i.role FROM public_roster_invites i JOIN public_roster_access a ON lower(a.email)=i.email
      WHERE i.code_hash=? AND i.expires_at>? AND a.id=? AND a.status='approved'
      ON CONFLICT(team_id,access_id) DO UPDATE SET role=CASE WHEN role='owner' THEN role ELSE excluded.role END`)
      .bind(hash,now,accessId),
    db.prepare('DELETE FROM public_roster_invites WHERE code_hash=? AND changes()=1').bind(hash)
  ]);
  return accepted.meta.changes?{teamId:invite.team_id}:invalid;
}

async function rosterTeamSharing(db,membership,fields){
  if(membership.role!=='owner')return {status:403,error:'Only the team owner can manage sharing.'};
  const teamId=membership.team_id;
  if(fields.action==='team-members'){
    const {results:members}=await db.prepare(`SELECT a.id,a.name,a.email,m.role FROM public_roster_memberships m
      JOIN public_roster_access a ON a.id=m.access_id WHERE m.team_id=? ORDER BY m.role,a.name`).bind(teamId).all();
    const {results:invites}=await db.prepare('SELECT email,role FROM public_roster_invites WHERE team_id=? AND expires_at>? ORDER BY email')
      .bind(teamId,Date.now()).all();
    return {members,invites};
  }
  if(fields.action==='revoke-invite'){
    await db.prepare('DELETE FROM public_roster_invites WHERE team_id=? AND email=?').bind(teamId,String(fields.email??'')).run();
    return {ok:true};
  }
  if(fields.action==='remove-member'){
    await db.prepare("DELETE FROM public_roster_memberships WHERE team_id=? AND access_id=? AND role<>'owner'")
      .bind(teamId,String(fields.id??'')).run();
    return {ok:true};
  }
  if(!['viewer','editor'].includes(fields.role))return {status:400,error:'Choose Viewer or Editor.'};
  if(fields.action==='change-member-role'){
    await db.prepare("UPDATE public_roster_memberships SET role=? WHERE team_id=? AND access_id=? AND role<>'owner'")
      .bind(fields.role,teamId,String(fields.id??'')).run();
    return {ok:true};
  }
  const email=typeof fields.email==='string'?fields.email.trim().toLowerCase():'';
  if(email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return {status:400,error:'Enter a valid email address.'};
  const code=rosterHex(crypto.getRandomValues(new Uint8Array(24)));
  await db.prepare(`INSERT INTO public_roster_invites (code_hash,team_id,email,role,expires_at) VALUES (?,?,?,?,?)
    ON CONFLICT(team_id,email) DO UPDATE SET code_hash=excluded.code_hash,role=excluded.role,expires_at=excluded.expires_at`)
    .bind(await rosterDigest(code),teamId,email,fields.role,Date.now()+7*24*60*60*1000).run();
  return {url:publicRosterOrigin+'/#invite='+code};
}

async function publicRosterAdminTeams(db,search){
  const {results}=await db.prepare(`SELECT t.id,t.name,a.name AS owner FROM public_roster_teams t
    LEFT JOIN public_roster_access a ON a.id=t.home_owner_id
    WHERE instr(lower(t.name),lower(?))>0 OR instr(lower(COALESCE(a.name,'')),lower(?))>0 OR instr(lower(COALESCE(a.email,'')),lower(?))>0
    ORDER BY t.id='legacy' DESC,t.created_at DESC LIMIT 200`).bind(search,search,search).all();
  const rows=results.map(team=>'<li><a href="/admin/roster-team?team='+encodeURIComponent(team.id)+'">'+
    htmlEscape(team.name||(team.id==='legacy'?'Original roster':'Untitled roster'))+'</a>'+
    (team.owner?' · '+htmlEscape(team.owner):'')+'</li>').join('');
  const legacy=await db.prepare("SELECT 1 FROM public_roster_memberships WHERE team_id='legacy' AND role='owner'").first();
  const claim=legacy?'':'<p>The original roster is private to Platform Admin until you assign its owner.</p>'+
    '<form method="post" action="/admin/roster-assign-original"><label>Roster account email<input type="email" name="email" required maxlength="254"></label><button>Assign original roster owner</button></form>';
  return '<section><h2>Team rosters</h2><ul>'+rows+'</ul>'+claim+'</section>';
}

async function publicRosterAssignOriginal(db,request){
  const email=String((await request.formData()).get('email')??'').trim().toLowerCase();
  const {results}=await db.prepare(`SELECT a.id FROM public_roster_access a JOIN public_roster_passwords p ON p.access_id=a.id
    WHERE p.email=? AND a.status='approved'`).bind(email).all();
  if(results.length!==1)return page('<p>Choose an active roster account with a password.</p><a href="/admin/roster-dashboard">Back to Platform Admin</a>',400);
  await db.prepare(`INSERT INTO public_roster_memberships (team_id,access_id,role)
    SELECT 'legacy',?,'owner' WHERE NOT EXISTS (SELECT 1 FROM public_roster_memberships WHERE team_id='legacy' AND role='owner')
    ON CONFLICT(team_id,access_id) DO UPDATE SET role='owner'`).bind(results[0].id).run();
  return redirect('/admin/roster-dashboard');
}

async function publicRosterAdminTeam(db,teamId,week){
  const team=await db.prepare('SELECT name FROM public_roster_teams WHERE id=?').bind(teamId).first();
  if(!team)return page('<p>Team roster unavailable.</p><a href="/admin/roster-dashboard">Back to Platform Admin</a>',404);
  const today=new Date();
  today.setUTCDate(today.getUTCDate()-((today.getUTCDay()+6)%7));
  const date=week&&/^\d{4}-\d{2}-\d{2}$/.test(week)?new Date(week+'T00:00:00Z'):today;
  if(!Number.isFinite(date.getTime()))return page('<p>Select a valid week.</p>',400);
  date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
  const monday=date.toISOString().slice(0,10);
  const {people,entries}=await publicRosterWeekAction(db,{action:'week',week:monday},teamId);
  const shifts=new Map(entries.map(entry=>[entry.id,entry.days]));
  const rows=people.map(person=>{
    const days=shifts.get(person.id)??{};
    const explicit=Object.values(days).includes('weekly');
    let weeklyShown=explicit;
    return '<tr><th scope="row">'+htmlEscape(person.name)+'</th>'+Array.from({length:7},(_,index)=>{
      const shift=days[index];
      let value='—';
      if(shift==='off'){value=weeklyShown?'On leave':'Weekly off';weeklyShown=true;}
      else if(shift==='weekly')value='Weekly off';
      else if(shift==='leave')value='On leave';
      else if(shift)value=shift.start_time+' – '+shift.end_time;
      return '<td>'+htmlEscape(value)+'</td>';
    }).join('')+'</tr>';
  }).join('');
  return page('<style>main{max-width:1000px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #dce3ee;padding:8px;text-align:left}.admin-roster-grid{overflow:auto}</style>'+
    '<a href="/admin/roster-dashboard">Back to Platform Admin</a><h1>'+htmlEscape(team.name||'Employee Roster')+'</h1>'+
    '<form method="get"><input type="hidden" name="team" value="'+htmlEscape(teamId)+'"><label>Week <input type="date" name="week" value="'+monday+'"></label><button>View week</button></form>'+
    '<div class="admin-roster-grid"><table><thead><tr><th>Employee</th>'+
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,index)=>{const cell=new Date(date);cell.setUTCDate(cell.getUTCDate()+index);return '<th>'+day+' '+cell.toISOString().slice(5,10)+'</th>';}).join('')+
    '</tr></thead><tbody>'+(rows||'<tr><td colspan="8">No employees yet.</td></tr>')+'</tbody></table></div>');
}
