const rosterWeekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const rosterDate=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
const rosterWeekLabel=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
let rosterWeek='',rosterRequest=0;

const rosterColors = {
  morning: {label:'Morning', hours:'07:00/19:00', background:'#FFF3EB', accent:'#F5AA80', text:'#17243A'},
  night: {label:'Night', hours:'19:00/07:00', background:'#F5F1FF', accent:'#BFA8F5', text:'#17243A'},
  evening: {label:'Evening', hours:'18:00/02:00', background:'#FFF9E7', accent:'#F4D57D', text:'#17243A'},
  day: {label:'Day', hours:'10:00/19:00', background:'#EDF7FF', accent:'#92C7F3', text:'#17243A'},
  lateNight: {label:'Late night', hours:'19:00/04:00', background:'#EAF8F8', accent:'#83C9CC', text:'#17474D'},
  midnight: {label:'Midnight', hours:'19:00/00:00', background:'#FDF0FA', accent:'#D99ACB', text:'#17243A'},
  off: {label:'Weekly off', background:'#ECF8EE', accent:'#8BCB9B', text:'#24603A'},
  leave: {label:'On leave', background:'#FFF0F0', accent:'#E5A0A0', text:'#972D37'}
};
const rosterOffPath = 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-12 5h6';
const rosterOffIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="'+rosterOffPath+'"/></svg>';

function rosterAbsences(daysOff){
  const seen=new Set(daysOff.filter(day=>day.kind==='weekly').map(day=>day.staff_id));
  const absences=new Map();
  for(const {staff_id,day,kind} of [...daysOff].sort((a,b)=>a.day.localeCompare(b.day))){
    const weekly=kind==='weekly'||(kind!=='leave'&&!seen.has(staff_id));
    absences.set(staff_id+'/'+day,weekly?rosterColors.off:rosterColors.leave);
    if(weekly)seen.add(staff_id);
  }
  return absences;
}

function rosterColor(shift, absence){
  if(absence)return absence;
  if(!shift)return undefined;
  const {start_time:start,end_time:end}=shift;
  const preset=Object.values(rosterColors).find(color=>color.hours===start+'/'+end);
  if(preset)return preset;

  // Use time bands for custom shifts so the same schedule has the same color everywhere.
  if(end<=start)return rosterColors.night;
  if(start<'10:00')return rosterColors.morning;
  if(start<'16:00')return rosterColors.day;
  return rosterColors.evening;
}

function rosterTag(text,color){
  if(!color)return esc(text);
  return '<span class="roster-tag" style="--shift-bg:'+color.background+';--shift-accent:'+color.accent+
    ';--shift-text:'+color.text+'">'+(color===rosterColors.off?rosterOffIcon:'')+esc(text)+'</span>';
}

let rosterView='week', rosterSelectedDate, pickerMonth;
const rosterMonthLabel=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});

function rosterWeekStart(day){
  return shiftDay(day,-((utcDate(day).getUTCDay()+6)%7));
}

function rosterWeekRange(week){
  return rosterWeekLabel.formatRange(utcDate(week),utcDate(shiftDay(week,6)));
}

function moveRosterMonth(month, offset){
  const date=utcDate(month+'-01');
  date.setUTCMonth(date.getUTCMonth()+offset);
  return date.toISOString().slice(0,7);
}

function rosterMonthDates(month){
  const first=rosterWeekStart(month+'-01');
  const next=moveRosterMonth(month,1)+'-01';
  const last=shiftDay(rosterWeekStart(shiftDay(next,-1)),6);
  const dates=[];
  for(let day=first;day<=last;day=shiftDay(day,1))dates.push(day);
  return dates;
}

function renderRosterPicker(){
  const picker=byId('roster-picker-grid');
  byId('roster-picker-month').textContent=rosterMonthLabel.format(utcDate(pickerMonth+'-01'));
  picker.innerHTML=rosterWeekdays.map(day=>'<span>'+day.slice(0,3)+'</span>').join('')+
    rosterMonthDates(pickerMonth).map(day=>{
      const selected=rosterView==='week'?rosterWeekStart(day)===rosterWeek:day.startsWith(rosterSelectedDate.slice(0,7));
      return '<button type="button" data-pick-date="'+day+'" aria-label="'+
        esc(rosterWeekLabel.format(utcDate(day)))+'" aria-pressed="'+selected+'"'+
        (day.startsWith(pickerMonth)?'':' class="outside-month"')+'>'+Number(day.slice(-2))+'</button>';
    }).join('');
}

function renderRosterMonth(dates,people,shifts,off,month){
  const header=rosterWeekdays.map(day=>'<strong class="roster-month-heading">'+day.slice(0,3)+'</strong>').join('');
  return '<div class="roster-month-grid">'+header+dates.map(day=>{
    if(!day.startsWith(month))return '<div class="roster-month-outside" aria-hidden="true"></div>';
    const assignments=people.map(person=>{
      const key=person.id+'/'+day;
      const shift=shifts.get(key), absence=off.get(key);
      if(!shift&&!absence)return '';
      return '<div class="roster-month-assignment"><strong>'+esc(person.name)+'</strong>'+
        rosterTag(absence?.label??rosterHours(shift),rosterColor(shift,absence))+'</div>';
    }).join('');
    return '<div class="roster-month-day"><button type="button" data-open-week="'+day+
      '" aria-label="'+esc('Open week of '+rosterWeekLabel.format(utcDate(day)))+'">'+Number(day.slice(-2))+
      '</button><small>'+rosterWeekdays[(utcDate(day).getUTCDay()+6)%7].slice(0,3)+'</small>'+assignments+'</div>';
  }).join('')+'</div>';
}

function rosterTime(time){
  const [hour,minute]=time.split(':').map(Number);
  return (hour%12||12)+(minute?':'+time.slice(3):'')+(hour>=12?' PM':' AM');
}

function rosterHours(shift){
  return rosterTime(shift.start_time)+' – '+rosterTime(shift.end_time);
}

let rosterTeamName='';
let rosterTeamRevision=0;

function rosterTitle(){
  return rosterTeamName?rosterTeamName+' Employee Roster':'Employee Roster';
}

function showRosterTeamName(name){
  const input=byId('roster-team-name').elements.name;
  if(input.value===rosterTeamName)input.value=name;
  rosterTeamName=name;
  byId('shift-roster-title').setAttribute('aria-label',rosterTitle());
  if(rosterTeamRole!=='owner')byId('shift-roster-title').textContent=rosterTitle();
  input.form.classList.toggle('is-dirty',input.value.trim()!==rosterTeamName);
}

function bindRosterTeamName(){
  const form=byId('roster-team-name');
  rosterTeamName='';
  rosterTeamRevision=0;
  const input=form.elements.name;
  const save=form.querySelector('[type=submit]');
  input.oninput=()=>form.classList.toggle('is-dirty',input.value.trim()!==rosterTeamName);
  input.onkeydown=event=>{
    if(event.key==='Escape'&&!save.disabled){
      input.value=rosterTeamName;
      input.oninput();
    }
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const name=input.value.trim();
    if(save.disabled||name===rosterTeamName)return;
    save.disabled=true;
    input.readOnly=true;
    const finish=beginRosterWork('Saving team name…');
    try{
      const {teamName}=await staffService({action:'save-team-name',name});
      if(form!==byId('roster-team-name'))return;
      rosterTeamRevision++;
      input.value=teamName;
      showRosterTeamName(teamName);
      showRosterAlert(teamName?'Team name saved':'Team name cleared');
    }catch(error){
      showRosterAlert(error.message||'Could not save the team name.',true);
    }finally{
      save.disabled=false;
      input.readOnly=false;
      finish();
    }
  };
}

function renderShiftRoster(){
  return '<section class="shift-roster" aria-labelledby="shift-roster-title"><div class="bar">'+
    '<div id="roster-alert" class="roster-alert" hidden><span id="roster-alert-icon" aria-hidden="true"></span>'+
    '<span id="roster-alert-message" role="status"></span><button id="roster-alert-close" type="button" aria-label="Dismiss notification">×</button>'+
    '<span id="roster-alert-progress" aria-hidden="true"></span></div>'+
    '<div class="roster-title-line"><form id="roster-team-name" class="roster-inline-name">'+
    '<input name="name" aria-label="Team name" maxlength="60" placeholder="Write your team name">'+
    '<button type="submit" aria-label="Save team name" title="Save team name">✓</button></form>'+
    '<h1 id="shift-roster-title">Employee Roster</h1></div><div class="roster-navigation">'+
    '<div class="roster-view-toggle" role="group" aria-label="Schedule view">'+
    '<button type="button" id="roster-view-week" aria-pressed="true">Week</button>'+
    '<button type="button" id="roster-view-month" aria-pressed="false">Month</button></div>'+
    '<details class="roster-picker" id="roster-picker"><summary><span aria-hidden="true">'+rosterOffIcon+'</span><span id="roster-week-label"></span></summary>'+
    '<div class="roster-picker-panel"><div class="roster-picker-heading">'+
    '<button type="button" id="roster-prev" aria-label="Previous month">‹</button><strong id="roster-picker-month" aria-live="polite"></strong>'+
    '<button type="button" id="roster-next" aria-label="Next month">›</button></div>'+
    '<div id="roster-picker-grid" class="roster-picker-grid"></div></div></details>'+
    '<label class="roster-export"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>'+
    '<select id="roster-download" aria-label="Download roster" disabled><option value="" disabled selected>Download</option>'+
    '<option value="pdf">As PDF</option><option value="jpeg">As JPEG</option><option value="portrait-pdf">As portrait PDF</option><option value="portrait-jpeg">As portrait JPEG</option></select></label></div></div>'+
    '<div id="roster-content"></div>'+
    '<div class="roster-member-tools"><div class="roster-member-buttons">'+
    (rosterUsesStaffDirectory?'<button type="button" data-tab="Staff Directory">Staff Directory</button>':'')+
    '<button id="roster-import" type="button" hidden>Import saved roster</button>'+
    '<button id="roster-add-member" class="primary" type="button">+ Add member</button>'+
    '<form id="add-person" hidden><input name="name" aria-label="Employee name" placeholder="Employee name" autocomplete="off" maxlength="80" required>'+
    '<button type="submit" class="primary">Add member</button>'+
    '<button id="roster-close-add" type="button" aria-label="Close add member" title="Close add member">×</button></form>'+
    '<button id="roster-edit-shifts" type="button" aria-controls="roster-shift-editor" aria-expanded="false" hidden>Edit shifts</button></div></div>'+
    '<div id="roster-shift-editor" hidden></div>'+
    '</section>';
}

function bindShiftRoster(){
  rosterSelectedDate??=dateKey(Date.now());
  rosterWeek=rosterWeekStart(rosterSelectedDate);
  pickerMonth=rosterSelectedDate.slice(0,7);
  for(const view of ['week','month']){
    byId('roster-view-'+view).onclick=()=>{
      rosterView=view;
      byId('roster-picker').open=false;
      loadShiftRoster();
    };
  }
  byId('roster-picker').ontoggle=()=>{
    if(!byId('roster-picker')?.open)return;
    pickerMonth=rosterSelectedDate.slice(0,7);
    renderRosterPicker();
  };
  for(const [id,step] of [['roster-prev',-1],['roster-next',1]]){
    byId(id).onclick=()=>{
      pickerMonth=moveRosterMonth(pickerMonth,step);
      renderRosterPicker();
    };
  }
  byId('roster-picker-grid').onclick=event=>{
    const day=event.target.closest('[data-pick-date]')?.dataset.pickDate;
    if(!day)return;
    rosterSelectedDate=day;
    rosterWeek=rosterWeekStart(day);
    byId('roster-picker').open=false;
    loadShiftRoster();
    byId('roster-picker').querySelector('summary').focus();
  };
  byId('roster-picker').onkeydown=event=>{
    if(event.key==='Escape'){
      byId('roster-picker').open=false;
      byId('roster-picker').querySelector('summary').focus();
    }
  };
  loadShiftRoster();
}

async function loadShiftRoster(preferredId='',message='',keepVisible=false){
  const panel=byId('roster-content');
  const shiftEditor=byId('roster-shift-editor');
  const editShifts=byId('roster-edit-shifts');
  const request=++rosterRequest;
  const teamRevision=rosterTeamRevision;
  const week=rosterWeek;
  const endpoint=week;
  const dates=rosterWeekdays.map((_,index)=>shiftDay(week,index));
  const label=rosterWeekRange(week);
  const month=rosterSelectedDate.slice(0,7);
  const monthView=rosterView==='month';
  const monthDates=monthView?rosterMonthDates(month):null;
  const monthLabel=rosterMonthLabel.format(utcDate(month+'-01'));
  byId('roster-view-week').setAttribute('aria-pressed',String(!monthView));
  byId('roster-view-month').setAttribute('aria-pressed',String(monthView));
  byId('roster-week-label').textContent=monthView?monthLabel:label;
  const download=byId('roster-download');
  download.disabled=true;
  if(!keepVisible)panel.replaceChildren();
  panel.setAttribute('aria-busy','true');
  const finishWork=keepVisible?()=>{}:beginRosterWork('Loading schedule…');
  shiftEditor.hidden=true;
  shiftEditor.replaceChildren();
  editShifts.hidden=true;
  editShifts.setAttribute('aria-expanded','false');
  try{
    const weeks=monthView?monthDates.filter((_,index)=>index%7===0):[week];
    const schedules=await Promise.all(weeks.map(week=>rosterData(week)));
    const {people,teamName}=schedules[0];
    if(request!==rosterRequest||panel!==byId('roster-content'))return;
    if(teamRevision===rosterTeamRevision)showRosterTeamName(teamName??'');
    listedStaff=people;
    if(!people.length){
      panel.textContent=rosterUsesStaffDirectory?'Add employees in Staff Directory to start scheduling shifts.':rosterTeamRole==='viewer'?'No employees have been added to this roster.':'Add an employee to start scheduling shifts.';
      return;
    }
    const shifts=new Map(schedules.flatMap(schedule=>schedule.hours).map(shift=>[shift.staff_id+'/'+shift.day,shift]));
    const off=new Map(schedules.flatMap(schedule=>[...rosterAbsences(schedule.daysOff)]));
    if(monthView){
      panel.innerHTML=renderRosterMonth(monthDates,people,shifts,off,month);
      panel.querySelectorAll('[data-open-week]').forEach(button=>{
        button.onclick=()=>{
          rosterView='week';
          rosterSelectedDate=button.dataset.openWeek;
          rosterWeek=rosterWeekStart(rosterSelectedDate);
          loadShiftRoster();
        };
      });
      bindRosterDownload(download,request,()=>({
        period:month,label:monthLabel,dates:monthDates,people,shifts,off,month
      }));
      return;
    }
    const headers=rosterWeekdays.map((day,index)=>day+'<small>'+rosterDate.format(utcDate(dates[index]))+'</small>');
    const editable=rosterTeamRole!=='viewer';
    const rows=people.map(person=>{
      const name=editable?'<button type="button" class="roster-person" data-roster-person="'+esc(person.id)+'">'+esc(person.name)+'</button>':esc(person.name);
      const days=dates.map((day,index)=>{
        const key=person.id+'/'+day;
        const shift=shifts.get(key);
        const color=rosterColor(shift,off.get(key));
        const text=off.has(key)?color.label:shift?rosterHours(shift):'—';
        const label=person.name+', '+rosterWeekdays[index]+', '+(shift||off.has(key)?text:'Unscheduled');
        const mobileDay='<span class="roster-mobile-day" aria-hidden="true">'+headers[index]+'</span>';
        if(!editable)return mobileDay+rosterTag(text,color);
        return mobileDay+
          '<button type="button" class="roster-cell"'+(shift?' title="'+esc(rosterHours(shift))+'"':'')+
          ' data-roster-person="'+esc(person.id)+
          '" data-roster-day="'+index+'"'+(off.has(key)?' data-roster-off':'')+
          ' aria-label="'+esc(label)+'">'+rosterTag(text,color)+'</button>';
      });
      return [name,...days,editable&&!rosterUsesStaffDirectory?rosterStaffMenu(person):''];
    });
    panel.innerHTML=opTable(['Employee name',...headers,'<span aria-label="Employee actions"></span>'],rows);
    if(!editable){
      bindRosterDownload(download,request,()=>({period:week,label,dates,people,shifts,off}));
      return;
    }
    shiftEditor.innerHTML=
      '<form id="roster-form" aria-labelledby="roster-shift-heading">'+
      '<header class="roster-shift-heading"><h2 id="roster-shift-heading">Edit shifts</h2>'+
      '<button type="button" id="roster-close-shifts" aria-label="Close shift editor" title="Close shift editor">×</button></header>'+
      '<div class="roster-fields">'+
      selectField('Employee name','person',people.map(person=>[person.id,person.name+(person.staff_code?' · '+person.staff_code:'')]),preferredId||people[0].id)+
      timeField('Shift start','start_time')+timeField('Shift end','end_time')+'</div>'+
      rosterDayOptions('Working days','workingDays')+rosterDayOptions('Weekly off','offDays')+rosterDayOptions('On leave','leaveDays')+
      '<details><summary>Clear scheduled days</summary>'+rosterDayOptions('Days to clear','clearDays')+'</details>'+
      '<footer><button type="submit" class="primary">Save schedule</button></footer></form>';
    panel.querySelectorAll('.roster-actions-trigger').forEach(trigger=>{
      const menu=trigger.popoverTargetElement;
      menu.addEventListener('beforetoggle',event=>{
        if(event.newState!=='open')return;
        const anchor=trigger.getBoundingClientRect();
        menu.style.right=Math.max(8,document.documentElement.clientWidth-anchor.right)+'px';
        menu.style.top=Math.max(8,anchor.bottom+6+105>window.innerHeight?anchor.top-111:anchor.bottom+6)+'px';
      });
    });
    const openEditor=()=>{
      shiftEditor.hidden=false;
      editShifts.setAttribute('aria-expanded','true');
    };
    editShifts.hidden=false;
    editShifts.onclick=()=>{
      openEditor();
      byId('roster-form').elements.person.focus();
    };
    byId('roster-close-shifts').onclick=()=>{
      shiftEditor.hidden=true;
      editShifts.setAttribute('aria-expanded','false');
      editShifts.focus();
    };
    bindRosterEditor(panel,endpoint,shifts,off,dates,openEditor);
    bindRosterDownload(download,request,()=>({period:week,label,dates,people,shifts,off}));
    if(message)editShifts.focus();
  }catch(error){
    if(request===rosterRequest&&panel===byId('roster-content'))panel.textContent=error.message;
  }finally{
    if(request===rosterRequest)panel.removeAttribute('aria-busy');
    finishWork();
  }
}

function bindRosterDownload(download,request,details){
  download.disabled=false;
  download.onchange=async()=>{
    const format=download.value;
    download.value='';
    if(!format)return;
    const finishWork=beginRosterWork(format.endsWith('pdf')?'Preparing PDF…':'Preparing image…');
    download.disabled=true;
    try{
      await requireApproval();
      if(request===rosterRequest){
        await staffService({action:'export'});
        if(request===rosterRequest)await downloadRoster({...details(),title:rosterTitle()},format);
      }
    }catch(error){
      showRosterAlert(error.message||'Could not export the roster.',true);
    }finally{
      finishWork();
      if(request===rosterRequest)download.disabled=false;
    }
  };
}

function rosterDayOptions(label,name){
  return '<fieldset class="roster-days"><legend>'+label+'</legend>'+rosterWeekdays.map((day,index)=>
    '<label><input type="checkbox" name="'+name+'" value="'+index+'">'+day+'</label>').join('')+'</fieldset>';
}

function bindRosterEditor(panel,endpoint,shifts,off,dates,openEditor){
  const form=byId('roster-form');
  const submit=form.querySelector('[type="submit"]');
  const {person,start_time:start,end_time:end}=form.elements;
  const checkboxes=[...form.querySelectorAll('input[type="checkbox"]')];
  const updateTimes=()=>{
    const working=checkboxes.some(box=>box.name==='workingDays'&&box.checked);
    start.required=working;
    end.required=working;
  };
  checkboxes.forEach(box=>{
    box.onchange=()=>{
      if(box.checked)checkboxes.forEach(other=>{
        if(other!==box&&(other.value===box.value||(box.name==='offDays'&&other.name==='offDays')))other.checked=false;
      });
      updateTimes();
    };
  });
  const clearEditor=()=>{
    checkboxes.forEach(box=>{box.checked=false;});
    start.value='';
    end.value='';
    updateTimes();
  };
  person.onchange=clearEditor;
  updateTimes();
  panel.querySelectorAll('[data-roster-person]').forEach(button=>{
    button.onclick=()=>{
      person.value=button.dataset.rosterPerson;
      const index=button.dataset.rosterDay;
      const key=person.value+'/'+dates[index];
      const shift=shifts.get(key);
      const group=off.get(key)===rosterColors.leave?'leaveDays':off.has(key)?'offDays':'workingDays';
      checkboxes.forEach(box=>{box.checked=box.name===group&&box.value===index;});
      start.value=shift?.start_time||'';
      end.value=shift?.end_time||'';
      updateTimes();
      openEditor();
      form.scrollIntoView({block:'nearest'});
      (checkboxes.find(box=>box.checked)||person).focus();
    };
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    const groups=Object.fromEntries(['workingDays','offDays','leaveDays','clearDays'].map(name=>[name,
      checkboxes.filter(box=>box.name===name&&box.checked).map(box=>Number(box.value))]));
    if(!checkboxes.some(box=>box.checked)){showRosterAlert('Select at least one day.',true);checkboxes[0].focus();return;}
    const finishWork=beginRosterWork('Saving schedule…');
    submit.disabled=true;
    const download=byId('roster-download');
    download.disabled=true;
    try{
      const {saved}=await rosterData(endpoint,{id:person.value,...groups,start_time:start.value,end_time:end.value});
      showRosterAlert('Schedule saved');
      if(form===byId('roster-form'))await loadShiftRoster(person.value,'Saved schedule for '+saved+(saved===1?' day.':' days.'));
    }catch(error){
      showRosterAlert(error.message,true);
    }finally{
      finishWork();
      submit.disabled=false;
      if(form===byId('roster-form'))download.disabled=false;
    }
  };
}
