let beginRosterWork = () => () => {};
let requireApproval, staffService;
let listedStaff = [];
let rosterTeamRole='owner';
let rosterUsesStaffDirectory=false;
const storageKey = 'weekly-shift-schedule/v1';
const byId = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

const rosterLocalDate = new Intl.DateTimeFormat('en-CA', {dateStyle: 'short'});
function dateKey(value) {
  const parts = Object.fromEntries(rosterLocalDate.formatToParts(value).map(({type, value}) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

const utcDate = key => new Date(key + 'T00:00:00Z');
function shiftDay(key, days) {
  const date = utcDate(key);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function opTable(headers, rows) {
  return '<div class="roster-table-wrap"><table aria-label="Weekly roster" role="table"><thead role="rowgroup"><tr role="row">' +
    headers.map(header => '<th scope="col" role="columnheader">' + header + '</th>').join('') +
    '</tr></thead><tbody role="rowgroup">' + rows.map(([person, ...cells]) =>
      '<tr role="row"><th scope="row" role="rowheader">' + person + '</th>' +
      cells.map(cell => '<td role="cell">' + cell + '</td>').join('') + '</tr>'
    ).join('') + '</tbody></table></div>';
}

function selectField(label, name, options, selected) {
  return '<label>' + label + '<select name="' + name + '">' + options.map(([id, text]) =>
    '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(text) + '</option>'
  ).join('') + '</select></label>';
}

function timeField(label, name) {
  return '<label>' + label + '<input name="' + name + '" type="time" required></label>';
}

function readRoster() {
  if (localStorage.getItem(storageKey+'/imported')) return {people:[],days:{}};
  return JSON.parse(localStorage.getItem(storageKey)) ?? {people: [], days: {}};
}

async function rosterData(week, update) {
  if (update) await requireApproval();
  if (!update) {
    const hours = [], daysOff = [];
    const {people,entries,teamName} = await staffService({action:'week',week});
    const combined = {};
    for (const {id,days} of entries) {
      for (const [index,value] of Object.entries(days)) combined[id+'/'+shiftDay(week,Number(index))] = value;
    }
    const lastDay = shiftDay(week, 6);
    for (const [key, shift] of Object.entries(combined)) {
      if (shift === null) continue;
      const [staff_id, day] = key.split('/');
      if (day < week || day > lastDay) continue;
      if (typeof shift === 'string') daysOff.push({staff_id, day, kind:shift});
      else hours.push({staff_id, day, ...shift});
    }
    const shared = people.map(person => ({...person, shared:true}));
    return {teamName,people:shared,hours,daysOff};
  }
  const {id,start_time,end_time,workingDays,offDays,leaveDays,clearDays}=update;
  if(!listedStaff.some(person=>person.id===id))throw new Error('Select a staff member.');
  if(workingDays.length&&start_time===end_time)throw new Error('Choose different start and end times.');
  const days={};
  for(const day of workingDays)days[day]={start_time,end_time};
  for(const day of offDays)days[day]='weekly';
  for(const day of leaveDays)days[day]='leave';
  for(const day of clearDays)days[day]=null;
  return staffService({action:'save-week',id,week,days});
}

let rosterAlertTimer;

function showRosterAlert(message,error=false){
  const alert=byId('roster-alert');
  if(!alert)return;
  clearTimeout(rosterAlertTimer);
  alert.hidden=false;
  alert.dataset.kind=error?'error':'success';
  byId('roster-alert-icon').textContent=error?'!':'✓';
  byId('roster-alert-message').textContent=message;
  const progress=byId('roster-alert-progress');
  progress.hidden=error;
  progress.replaceChildren(document.createElement('span'));
  if(!error)rosterAlertTimer=setTimeout(()=>{alert.hidden=true;},5000);
}

function bindRosterImport() {
  const button = byId('roster-import');
  const roster = readRoster();
  button.hidden = !roster.people.length && !Object.keys(roster.days).length;
  button.onclick = async () => {
    if (!confirm('Share the names and shifts saved in this browser with people who have access to this team roster? Existing shared shifts take priority.')) return;
    button.disabled = true;
    const finishWork = beginRosterWork('Importing saved roster…');
    try {
      const local = readRoster();
      const {people} = await staffService();
      const ids = new Map(people.map(person => [person.id,person.id]));
      for (const {id,name} of local.people) {
        const imported = await staffService({action:'import-person',id,name});
        ids.set(id,imported.id);
      }
      const weeks = new Map();
      for (const [key,shift] of Object.entries(local.days)) {
        const [localId,day] = key.split('/');
        const id = ids.get(localId);
        if (!id) continue;
        const index = (utcDate(day).getUTCDay()+6)%7;
        const week = shiftDay(day,-index);
        const weekKey = id+'/'+week;
        if (!weeks.has(weekKey)) weeks.set(weekKey,{id,week,days:{}});
        weeks.get(weekKey).days[index] = shift;
      }
      for (const entry of weeks.values()) await staffService({action:'import-week',...entry});
      localStorage.setItem(storageKey+'/imported','1');
      button.hidden = true;
      await loadShiftRoster();
      showRosterAlert('Roster imported');
    } catch (error) {
      showRosterAlert(error.message || 'Could not finish importing. Try again.',true);
    } finally {
      finishWork();
      button.disabled = false;
    }
  };
}

const staffIcons = {
  Edit: 'M12 20h9M16 4a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z',
  Delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5'
};

function staffActionButton(action, path, id, name, label='') {
  return '<button type="button" data-action="'+action+'" data-id="'+esc(id)+'" aria-label="'+
    esc((label||action)+' '+name)+'">'+
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" '+
    'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>'+
    label+'</button>';
}

function rosterStaffMenu({id,name}) {
  const menu='roster-actions-'+esc(id);
  return '<button type="button" class="roster-actions-trigger" popovertarget="'+menu+
    '" aria-label="'+esc('Actions for '+name)+'">⋮</button>'+
    '<div id="'+menu+'" class="roster-actions-menu" popover>'+
    staffActionButton('Edit',staffIcons.Edit,id,name,'Edit name')+
    staffActionButton('Delete',staffIcons.Delete,id,name,'Delete employee')+'</div>';
}

function bindStaffEditor() {
  const form = byId('add-person');
  const add = byId('roster-add-member');
  const input = form.elements.name;
  const submit = form.querySelector('button[type=submit]');
  const close = byId('roster-close-add');
  let cancelRename;
  let saving = false;

  function resetAddForm() {
    form.reset();
    form.hidden = true;
    add.hidden = false;
  }

  function editName(person, trigger) {
    cancelRename?.();
    const nameButton = trigger.closest('tr').querySelector('.roster-person');
    const editor = document.createElement('form');
    editor.className = 'roster-inline-name';
    editor.innerHTML = '<input name="name" aria-label="Employee name" autocomplete="off" maxlength="80" required>'+
      '<button type="submit" aria-label="Save name" title="Save name">✓</button>'+
      '<button type="button" aria-label="Cancel edit" title="Cancel edit">×</button>';
    const field = editor.elements.name;
    field.value = person.name;
    nameButton.replaceWith(editor);
    cancelRename = () => {
      editor.replaceWith(nameButton);
      cancelRename = undefined;
      nameButton.focus();
    };
    editor.querySelector('button[type=button]').onclick = () => {
      if (!saving) cancelRename?.();
    };
    editor.onkeydown = event => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        cancelRename?.();
      }
    };
    editor.onsubmit = async event => {
      event.preventDefault();
      if (saving) return;
      const name = field.value.trim();
      if (!name) {
        field.setCustomValidity('Enter an employee name.');
        field.reportValidity();
        return;
      }
      if (name === person.name) {
        cancelRename?.();
        return;
      }
      const controls = [...editor.elements];
      controls.forEach(control => { control.disabled = true; });
      if (!await changeStaff(person.id,name)) {
        controls.forEach(control => { control.disabled = false; });
        field.focus();
      }
    };
    field.oninput = () => field.setCustomValidity('');
    field.focus();
    field.select();
  }

  async function changeStaff(id, name) {
    saving = true;
    const finishWork = beginRosterWork(name === null ? 'Removing employee…' : 'Saving employee…');
    submit.disabled = true;
    close.disabled = true;
    try {
      const person = listedStaff.find(member => member.id === id);
      if (id && !person) throw new Error('This staff member is no longer in the roster.');
      const action=name===null?'delete':id?'edit':'add';
      const result=await staffService({action,id,name});
      id=result.id;
      if (!person) resetAddForm();
      cancelRename = undefined;
      showRosterAlert(name === null ? person.name + ' removed' : name + (person ? ' updated' : ' added'));
      await loadShiftRoster(name === null ? '' : id,'',true);
      const renamed = person && name !== null
        ? [...byId('roster-content').querySelectorAll('.roster-person')].find(button=>button.dataset.rosterPerson===id)
        : null;
      (renamed ?? add).focus();
      return true;
    } catch (error) {
      showRosterAlert(error.message || 'Could not update staff in this browser.',true);
      return false;
    } finally {
      finishWork();
      saving = false;
      submit.disabled = false;
      close.disabled = false;
    }
  }

  add.onclick = () => {
    resetAddForm();
    form.hidden = false;
    add.hidden = true;
    input.focus();
  };
  close.onclick=()=>{
    if(saving)return;
    resetAddForm();
    add.focus();
  };
  form.onkeydown=event=>{
    if(event.key==='Escape'&&!saving){
      event.preventDefault();
      close.click();
    }
  };
  const handleAction = event => {
    const button = event.target.closest('button[data-action]');
    if (!button || saving) return;
    button.closest('[popover]')?.hidePopover();
    try {
      const person = listedStaff.find(member => member.id === button.dataset.id);
      if (!person) throw new Error('This staff member is no longer in the roster.');
      if (button.dataset.action === 'Edit') {
        editName(person,button);
      } else if (confirm('Remove ' + person.name + ' and their shifts from this team roster?')) {
        changeStaff(person.id, null);
      }
    } catch (error) {
      showRosterAlert(error.message,true);
    }
  };
  byId('roster-content').onclick = handleAction;
  form.onsubmit = event => {
    event.preventDefault();
    if (saving) return;
    const name = input.value.trim();
    if (!name) {
      showRosterAlert('Enter an employee name.',true);
      input.focus();
      return;
    }
    changeStaff(null, name);
  };
}

async function showRosterWelcome(){
  const schedule=byId('schedule');
  try{
    const {seen,liked}=await staffService({action:'welcome-status'});
    if(seen||schedule!==byId('schedule')||!schedule.isConnected||document.querySelector('dialog[open]'))return;
    const dialog=document.createElement('dialog');
    dialog.className='roster-save-dialog roster-welcome';
    dialog.setAttribute('aria-labelledby','roster-welcome-title');
    dialog.innerHTML='<header><h2 id="roster-welcome-title">Welcome to Employee Roster</h2>'+
      '<form method="dialog"><button class="roster-save-close" aria-label="Close welcome">×</button></form></header>'+
      '<p class="roster-welcome-credit">Curated by Mehak</p>'+
      '<p>If you enjoy using it, give it a thumbs up. Your suggestions are always welcome.</p>'+
      '<div class="roster-welcome-actions"><button type="button" data-like>👍 Give a thumbs up</button>'+
      '<button type="button" data-feedback>Share feedback</button></div>'+
      '<form data-suggestion hidden><label>Your suggestion<textarea name="message" maxlength="400" required></textarea></label>'+
      '<button type="submit">Send feedback</button></form>'+
      '<p data-welcome-status role="status"></p><form method="dialog"><button class="primary">Continue to roster</button></form>';
    const status=dialog.querySelector('[data-welcome-status]');
    const like=dialog.querySelector('[data-like]');
    const feedback=dialog.querySelector('[data-feedback]');
    const suggestion=dialog.querySelector('[data-suggestion]');
    const setLiked=()=>{like.textContent='👍 Thumbs up given';like.disabled=true;};
    if(liked)setLiked();
    like.onclick=async()=>{
      like.disabled=true;
      try{
        await staffService({action:'welcome-like'});
        setLiked();
        status.textContent='Thanks for the thumbs up!';
      }catch(error){
        like.disabled=false;
        status.textContent=error.message;
      }
    };
    feedback.onclick=()=>{
      suggestion.hidden=!suggestion.hidden;
      if(!suggestion.hidden)suggestion.elements.message.focus();
    };
    const send=suggestion.querySelector('button');
    let feedbackId=crypto.randomUUID();
    suggestion.elements.message.oninput=()=>{feedbackId=crypto.randomUUID();};
    suggestion.onsubmit=async event=>{
      event.preventDefault();
      if(send.disabled)return;
      send.disabled=true;
      try{
        await staffService({action:'welcome-feedback',feedbackId,message:suggestion.elements.message.value});
        suggestion.reset();
        suggestion.hidden=true;
        feedbackId=crypto.randomUUID();
        status.textContent='Thanks for sharing your feedback!';
      }catch(error){
        status.textContent=error.message;
      }finally{
        send.disabled=false;
      }
    };
    dialog.addEventListener('close',()=>{
      dialog.remove();
      staffService({action:'welcome-dismiss'}).catch(()=>{});
    },{once:true});
    schedule.append(dialog);
    dialog.showModal();
  }catch{
    // The roster remains usable when feedback is unavailable.
  }
}

export function startRoster(requireAccess, requestStaff, showProgress, team={id:'',role:'owner'}) {
  rosterTeamRole=team.role;
  rosterUsesStaffDirectory=!!team.staffDirectory;
  if (showProgress) beginRosterWork = showProgress;
  requireApproval = requireAccess;
  staffService = requestStaff;
  byId('people')?.closest('.team')?.remove();
  (team.mount ?? byId('schedule')).innerHTML = renderShiftRoster();
  byId('roster-alert-close').onclick=()=>{
    clearTimeout(rosterAlertTimer);
    byId('roster-alert').hidden=true;
  };
  if(team.role!=='viewer'&&!rosterUsesStaffDirectory)bindStaffEditor();
  else byId('roster-add-member').hidden=true;
  if(team.role==='owner')bindRosterTeamName();
  else byId('roster-team-name').hidden=true;
  if(team.id==='legacy'&&team.role==='owner')bindRosterImport();
  bindShiftRoster();
  if(!rosterUsesStaffDirectory)showRosterWelcome();
  return () => {
    if (!byId('roster-form')?.contains(document.activeElement) &&
        byId('add-person')?.hidden &&
        !byId('roster-team-name')?.contains(document.activeElement) &&
        !document.activeElement?.closest('.roster-inline-name')) loadShiftRoster();
  };
}
