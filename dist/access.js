import {dialingCodes} from './dialing-codes.js';

const api = 'https://store-handover-mehak.pristinetarragon1.chatgpt.site/api/public-roster/';
const browserKey = 'weekly-shift-schedule-access/v1';
const accessPanel = document.getElementById('access');
const statusText = document.getElementById('access-status');
const registration = document.getElementById('registration');
const checkButton = document.getElementById('check-access');
const editor = document.getElementById('editor');
const signIn = document.getElementById('password-sign-in');
const reset = document.getElementById('password-reset');
const createAccount = document.getElementById('show-create-account');
const backToAccess = document.getElementById('back-to-access');
const signupView = new URLSearchParams(location.search).get('view') === 'create-account';
for(const link of [createAccount,backToAccess])link.hash=location.hash;
const account = document.getElementById('roster-account');
const setup = document.getElementById('password-setup');
const showSetup = document.getElementById('show-password-setup');
const signOut = document.getElementById('roster-sign-out');
const accountStatus = document.getElementById('roster-account-status');
const teamPicker=document.getElementById('team-picker');
const shareRoster=document.getElementById('roster-share-team');
const sharing=document.getElementById('roster-sharing');
const privacyDialog=document.getElementById('roster-privacy-dialog');
const shareStatus=document.getElementById('roster-share-status');
const inviteForm=document.getElementById('roster-invite-form');
const inviteResult=document.getElementById('roster-invite-result');
const inviteLink=document.getElementById('roster-invite-link');
const teamSelectionKey='employee-roster-team';
let activeTeam;
let mountedTeam;
let inviteCode=new URLSearchParams(location.hash.slice(1)).get('invite');
let loading = false;
let refreshRoster;

function browserCredential() {
  let token = localStorage.getItem(browserKey);
  if (!/^[0-9a-f]{64}$/.test(token ?? '')) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    localStorage.setItem(browserKey, token);
  }
  return token;
}

const countryNames = new Intl.DisplayNames(['en'], {type:'region'});
const codeSelect = registration.elements.dialingCode;
const countries = Object.entries(dialingCodes).map(([region,code])=>({region,code,name:countryNames.of(region)}));
countries.sort((a,b)=>a.name.localeCompare(b.name,'en'));
for (const country of countries) codeSelect.add(new Option(country.name+' (+'+country.code+')',country.region));
try {
  const region = new Intl.Locale(navigator.language).region;
  if (dialingCodes[region]) codeSelect.value = region;
} catch {
  // The visitor can choose their country from the list.
}

const loader = document.getElementById('roster-loader');
const loaderLabel = document.getElementById('roster-loader-label');
const pendingRosterWork = new Map();

function beginRosterWork(label) {
  const operation = Symbol();
  pendingRosterWork.set(operation,label);
  loaderLabel.textContent = label;
  loader.hidden = false;
  return () => {
    pendingRosterWork.delete(operation);
    loader.hidden = pendingRosterWork.size === 0;
    if (!loader.hidden) loaderLabel.textContent = [...pendingRosterWork.values()].at(-1);
  };
}

async function request(path, fields, teamId) {
  const headers = {Authorization: 'Bearer ' + browserCredential()};
  if(teamId)headers['X-Roster-Team']=teamId;
  const options = {headers, credentials: 'omit', redirect: 'error'};
  if (fields) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(fields);
  }
  const response = await fetch(api + path, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw Object.assign(new Error(detail?.error || 'Could not check roster access. Please try again.'), {status:response.status});
  }
  return response;
}

function showAccess(status) {
  document.body.classList.add('roster-signed-out');
  if(sharing.open)sharing.close();
  if(privacyDialog.open)privacyDialog.close();
  mountedTeam=undefined;
  activeTeam=undefined;
  editor.replaceChildren();
  accessPanel.hidden = false;
  account.hidden = true;
  const showSignup=status==='unregistered'&&signupView;
  signIn.hidden=showSignup;
  reset.hidden=true;
  registration.hidden=!showSignup;
  checkButton.hidden = status === 'unregistered' || status === 'declined';
  const messages = {
    unregistered: showSignup?'Create your private roster':'Sign in to your roster',
    pending: 'Your request is waiting for approval. You can sign in with your email and password to check its status.',
    declined: 'Roster access is unavailable. Contact the Stockroom owner if you need access.',
    unavailable: 'Could not check roster access. Please try again.'
  };
  statusText.textContent = messages[status] ?? messages.unavailable;
}

async function accessStatus(fields) {
  return (await request('access',fields)).json();
}

async function requireApproval() {
  const {status} = await accessStatus();
  if (status !== 'approved') {
    showAccess(status);
    throw new Error('Roster approval required.');
  }
}

async function refresh(fields) {
  if (loading) return;
  loading = true;
  const finishWork = beginRosterWork(fields ? 'Submitting access request…' : 'Checking roster access…');
  checkButton.disabled = true;
  const submit = registration.querySelector('button');
  submit.disabled = true;
  try {
    let {status,passwordEnabled,signedIn,token,user,teams,defaultTeam} = await accessStatus(fields);
    if(token)localStorage.setItem(browserKey,token);
    if(fields&&status==='pending')registration.reset();
    if (status !== 'approved') {
      showAccess(status);
      return;
    }
    if(fields)registration.reset();
    if(passwordEnabled&&!signedIn){
      returnToSignIn(user?.email);
      return;
    }
    let inviteError='';
    if(inviteCode){
      try{
        const invite=await (await request('staff',{action:'redeem-invite',code:inviteCode})).json();
        localStorage.setItem(teamSelectionKey,invite.teamId);
        ({teams,defaultTeam}=await accessStatus());
        inviteCode=null;
        history.replaceState(null,'',location.pathname);
      }catch(error){
        inviteError=error.message;
      }
    }
    const selected=localStorage.getItem(teamSelectionKey);
    activeTeam=teams.find(team=>team.id===selected)??teams.find(team=>team.id===defaultTeam);
    if(!activeTeam)throw new Error('No roster is available.');
    showSetup.hidden = !!passwordEnabled || !setup.hidden;
    signOut.hidden = false;
    account.hidden = false;
    document.getElementById('roster-profile-name').textContent=user.name;
    document.getElementById('roster-profile-display-name').textContent=user.name;
    document.getElementById('roster-profile-avatar').textContent=Array.from(user.name.trim())[0]?.toUpperCase()??'';
    document.getElementById('roster-profile-email').textContent=user.email;
    document.getElementById('roster-profile-phone').textContent=user.phone??'';
    if(inviteError){
      accountStatus.textContent=inviteError;
      document.getElementById('roster-profile-menu').open=true;
    }
    teamPicker.replaceChildren(...teams.map(team=>new Option(team.name||
      (team.id==='legacy'?'Original roster':'My roster'),team.id)));
    teamPicker.value=activeTeam.id;
    document.getElementById('team-picker-label').hidden=teams.length<2;
    shareRoster.hidden=activeTeam.role!=='owner';
    if (editor.hasChildNodes()&&mountedTeam?.id===activeTeam.id&&mountedTeam.role===activeTeam.role) {
      refreshRoster?.();
      return;
    }
    editor.replaceChildren();
    const source = await (await request('editor')).text();
    const moduleUrl = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    try {
      const {startRoster} = await import(moduleUrl);
      editor.append(document.getElementById('editor-template').content.cloneNode(true));
      const team=activeTeam;
      refreshRoster = startRoster(requireApproval, async fields => (await request('staff',fields,team.id)).json(), beginRosterWork,team);
      mountedTeam=team;
      accessPanel.hidden = true;
      document.body.classList.remove('roster-signed-out');
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
  } catch (error) {
    if (fields) {
      statusText.textContent = error.message || 'Could not submit your request. Please try again.';
    } else {
      showAccess('unavailable');
      statusText.textContent=error.message||'Could not open the roster.';
    }
  } finally {
    finishWork();
    loading = false;
    submit.disabled = false;
    checkButton.disabled = false;
  }
}

async function runPasswordAction(form,fields,label){
  const button=form.querySelector('[type=submit]');
  if(button.disabled)return;
  button.disabled=true;
  const finish=beginRosterWork(label);
  try{
    const {token} = await (await request('access',fields)).json();
    localStorage.setItem(browserKey,token);
    form.reset();
    form.hidden=true;
    if(form===setup)accountStatus.textContent='Password saved. You can now sign in on other devices.';
    await refresh();
  }catch(error){
    if(form===setup&&error.status===409){
      returnToSignIn(document.getElementById('roster-profile-email').textContent);
      return;
    }
    (form===setup?accountStatus:statusText).textContent=error.message;
  }finally{
    button.disabled=false;
    finish();
  }
}

function showSignIn(){
  registration.hidden=true;
  checkButton.hidden=true;
  signIn.hidden=false;
  statusText.textContent='Sign in to the roster';
  signIn.elements.email.focus();
}
signIn.onsubmit=event=>{
  event.preventDefault();
  const {email,password}=Object.fromEntries(new FormData(signIn));
  runPasswordAction(signIn,{action:'sign-in',email,password},'Signing in…');
};

document.getElementById('show-password-reset').onclick=()=>{
  reset.elements.email.value=signIn.elements.email.value;
  signIn.hidden=true;
  reset.hidden=false;
  statusText.textContent='Request a one-time reset code, then enter it below.';
  reset.elements.email.focus();
};
document.getElementById('back-to-sign-in').onclick=()=>{
  signIn.elements.email.value=reset.elements.email.value;
  reset.reset();
  reset.hidden=true;
  showSignIn();
};

const requestCode=document.getElementById('request-reset-code');
const resetSubmit=reset.querySelector('[type=submit]');
async function submitReset(fields,message){
  if(requestCode.disabled||resetSubmit.disabled)return false;
  requestCode.disabled=true;
  resetSubmit.disabled=true;
  const finish=beginRosterWork(message);
  try{
    return (await request('access',fields)).json();
  }catch(error){
    statusText.textContent=error.message;
    return false;
  }finally{
    requestCode.disabled=false;
    resetSubmit.disabled=false;
    finish();
  }
}
requestCode.onclick=async()=>{
  const email=reset.elements.email;
  if(!email.reportValidity())return;
  const result=await submitReset({action:'request-reset',email:email.value},'Requesting reset code…');
  if(result)statusText.textContent=result.delivery==='email'
    ?'If this email has a roster account, check your inbox for the reset code. If it does not arrive, contact the owner.'
    :'If this email has a roster account, the owner can now issue a reset code. Contact the owner to get it.';
};
reset.onsubmit=async event=>{
  event.preventDefault();
  const {email,code,password,confirmation}=Object.fromEntries(new FormData(reset));
  if(password!==confirmation){
    statusText.textContent='The passwords do not match.';
    reset.elements.confirmation.focus();
    return;
  }
  if(await submitReset({action:'reset-password',email,code,password},'Resetting password…')){
    reset.reset();
    reset.hidden=true;
    showSignIn();
    signIn.elements.email.value=email;
    signIn.elements.password.value='';
    statusText.textContent='Password reset. Sign in with your new password.';
    signIn.elements.password.focus();
  }
};

showSetup.onclick=()=>{
  showSetup.hidden=true;
  setup.hidden=false;
  setup.elements.password.focus();
};
document.getElementById('cancel-password-setup').onclick=()=>{
  setup.reset();
  setup.hidden=true;
  showSetup.hidden=false;
  accountStatus.textContent='';
  showSetup.focus();
};
setup.onsubmit=event=>{
  event.preventDefault();
  const {password,confirmation}=Object.fromEntries(new FormData(setup));
  if(password!==confirmation){
    accountStatus.textContent='The passwords do not match.';
    setup.elements.confirmation.focus();
    return;
  }
  const length=new TextEncoder().encode(password).length;
  if(length>72){
    accountStatus.textContent='Use a shorter password. Some characters take more than one byte.';
    return;
  }
  runPasswordAction(setup,{action:'set-password',password},'Saving password…');
};
function returnToSignIn(email='') {
  localStorage.removeItem(browserKey);
  localStorage.removeItem(teamSelectionKey);
  setup.reset();
  setup.hidden=true;
  signIn.reset();
  signIn.elements.email.value=email;
  document.getElementById('roster-profile-menu').open=false;
  accountStatus.textContent='';
  showAccess('unregistered');
  showSignIn();
  (email ? signIn.elements.password : signIn.elements.email).focus();
}

signOut.onclick=async()=>{
  signOut.disabled=true;
  const finish=beginRosterWork('Signing out…');
  try{
    await request('access',{action:'sign-out'});
    returnToSignIn(document.getElementById('roster-profile-email').textContent);
  }catch(error){
    accountStatus.textContent=error.message;
  }finally{
    signOut.disabled=false;
    finish();
  }
};

teamPicker.onchange=()=>{
  localStorage.setItem(teamSelectionKey,teamPicker.value);
  refresh();
};
window.addEventListener('hashchange',()=>{
  inviteCode=new URLSearchParams(location.hash.slice(1)).get('invite');
  if(inviteCode)refresh();
});

function sharingItem(text,actions){
  const row=document.createElement('li');
  const label=document.createElement('span');
  label.textContent=text;
  row.append(label);
  for(const [caption,run] of actions){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=caption;
    button.onclick=run;
    row.append(button);
  }
  return row;
}

async function refreshSharing(teamId){
  const {members,invites}=await (await request('staff',{action:'team-members'},teamId)).json();
  if(!sharing.open||activeTeam?.id!==teamId)return;
  const list=document.createElement('ul');
  const mutate=fields=>async event=>{
    event.currentTarget.disabled=true;
    try{
      await request('staff',fields,teamId);
      await refreshSharing(teamId);
    }catch(error){shareStatus.textContent=error.message;}
    finally{event.target.disabled=false;}
  };
  for(const member of members){
    const actions=member.role==='owner'?[]:[
      [member.role==='viewer'?'Make editor':'Make viewer',mutate({action:'change-member-role',id:member.id,role:member.role==='viewer'?'editor':'viewer'})],
      ['Remove',mutate({action:'remove-member',id:member.id})]
    ];
    list.append(sharingItem(member.name+' · '+member.email+' · '+member.role,actions));
  }
  for(const invite of invites){
    list.append(sharingItem(invite.email+' · '+invite.role+' · invited',[
      ['Revoke invite',mutate({action:'revoke-invite',email:invite.email})]
    ]));
  }
  document.getElementById('roster-share-members').replaceChildren(list);
}

shareRoster.onclick=async()=>{
  inviteResult.hidden=true;
  inviteLink.value='';
  shareStatus.textContent='';
  document.getElementById('roster-share-members').replaceChildren();
  sharing.showModal();
  try{await refreshSharing(activeTeam.id);}
  catch(error){shareStatus.textContent=error.message;}
};
inviteForm.onsubmit=async event=>{
  event.preventDefault();
  const fields=Object.fromEntries(new FormData(inviteForm));
  const teamId=activeTeam.id;
  const button=inviteForm.querySelector('button');
  button.disabled=true;
  try{
    const {url}=await (await request('staff',{action:'create-invite',...fields},teamId)).json();
    inviteLink.value=url;
    inviteResult.hidden=false;
    shareStatus.textContent='Invitation is ready. It expires in seven days.';
    await refreshSharing(teamId);
  }catch(error){shareStatus.textContent=error.message;}
  finally{button.disabled=false;}
};
document.getElementById('roster-copy-invite').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(inviteLink.value);
    shareStatus.textContent='Invitation link copied.';
  }catch{
    inviteLink.focus();
    inviteLink.select();
  }
};

const privacyForm=document.getElementById('roster-privacy-form');
const privacyStatus=document.getElementById('roster-privacy-status');
let privacyRequestId=crypto.randomUUID();
privacyForm.elements.message.oninput=()=>{privacyRequestId=crypto.randomUUID();};
document.getElementById('roster-privacy-request').onclick=()=>{
  privacyStatus.textContent='';
  privacyDialog.showModal();
};
privacyForm.onsubmit=async event=>{
  event.preventDefault();
  const button=privacyForm.querySelector('button[type=submit]');
  if(button.disabled)return;
  const message=privacyForm.elements.message.value.trim();
  if(!message){
    privacyStatus.textContent='Enter your request.';
    privacyForm.elements.message.focus();
    return;
  }
  button.disabled=true;
  try{
    await request('staff',{action:'welcome-feedback',feedbackId:privacyRequestId,message:'Privacy request: '+message});
    privacyForm.reset();
    privacyRequestId=crypto.randomUUID();
    privacyStatus.textContent='Request sent to the platform administrator.';
  }catch(error){
    privacyStatus.textContent=error.message;
  }finally{
    button.disabled=false;
  }
};

registration.addEventListener('submit', event => {
  event.preventDefault();
  const {name,email,phone,dialingCode,password,confirmation} = Object.fromEntries(new FormData(registration));
  if(password!==confirmation){
    statusText.textContent='The passwords do not match.';
    registration.elements.confirmation.focus();
    return;
  }
  if(new TextEncoder().encode(password).length>72){
    statusText.textContent='Use a shorter password. Some characters take more than one byte.';
    registration.elements.password.focus();
    return;
  }
  const nationalNumber = phone.trim().replace(/[ ()-]/g,'');
  const code = dialingCodes[dialingCode];
  const internationalNumber = '+' + code + nationalNumber;
  if (!code || !/^\d{4,14}$/.test(nationalNumber) || !/^\+[1-9]\d{5,14}$/.test(internationalNumber)) {
    statusText.textContent = 'Choose a country code and enter a valid contact number.';
    registration.elements.phone.focus();
    return;
  }
  refresh({name,email,phone:internationalNumber,password});
});
function dismissRosterControls(target,keyboard=false){
  const dismiss=(panel,close,keepOpen)=>{
    if(!panel||panel.hidden||(!keyboard&&(panel.contains(target)||target.closest(keepOpen))))return;
    const previousFocus=document.activeElement;
    close?.click();
    if(!keyboard&&previousFocus instanceof HTMLElement&&previousFocus.isConnected&&!panel.contains(previousFocus)){
      previousFocus.focus({preventScroll:true});
    }
  };
  for(const panel of document.querySelectorAll('#roster-picker[open], #roster-profile-menu[open]')){
    if(keyboard||!panel.contains(target)){
      panel.open=false;
      if(keyboard)panel.querySelector('summary')?.focus();
    }
  }
  dismiss(document.getElementById('add-person'),document.getElementById('roster-close-add'),'#roster-add-member');
  dismiss(document.getElementById('roster-shift-editor'),document.getElementById('roster-close-shifts'),'#roster-edit-shifts, [data-roster-person]');
  const inlineName=document.querySelector('.roster-table-wrap .roster-inline-name');
  dismiss(inlineName,inlineName?.querySelector('[type=button]'),'.roster-actions-trigger, [data-action="Edit"]');
  const teamName=document.querySelector('#roster-team-name.is-dirty');
  dismiss(teamName,teamName?.querySelector('[type=button]'),'#roster-team-name');
}

document.addEventListener('click',event=>{
  if(!(event.target instanceof Element))return;
  const dialog=event.target.closest('dialog[open]');
  if(dialog){
    if(event.target===dialog&&event.detail>0){
      const {left,right,top,bottom}=dialog.getBoundingClientRect();
      if(event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom)dialog.close();
    }
    return;
  }
  if(!document.querySelector('dialog[open]')&&!loader.contains(event.target)){
    dismissRosterControls(event.target);
  }
},true);

document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open], :popover-open'))return;
  dismissRosterControls(null,true);
});

checkButton.addEventListener('click', () => refresh());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && registration.hidden && signIn.hidden && reset.hidden && setup.hidden &&
      document.getElementById('add-person')?.hidden !== false) refresh();
});
refresh();


for (const input of document.querySelectorAll('input[type="password"]')) {
  const field = document.createElement('span');
  field.className = 'password-field';
  input.before(field);
  field.append(input);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'password-visibility';
  toggle.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/><path class="password-visibility-slash" d="m4 4 16 16"/></svg>';
  const setVisibility = visible => {
    input.type = visible ? 'text' : 'password';
    const fieldLabel = input.name === 'confirmation' ? 'password confirmation' : 'password';
    toggle.setAttribute('aria-label', (visible ? 'Hide ' : 'Show ') + fieldLabel);
    toggle.title = toggle.getAttribute('aria-label');
  };
  setVisibility(false);
  toggle.onclick = () => setVisibility(input.type === 'password');
  input.form.addEventListener('reset', () => setVisibility(false));
  field.append(toggle);
}
