import { ActivityPanel } from './activity.js';
import { renderPhoenixNotes } from './phoenix-notes.js';
import { loadSignedCatalog, RELEASE_KEY_FINGERPRINT } from './signing.js';
import { fetchReleaseStatus, describeReleaseStatus, pinRelease } from './release-status.js';
import { fetchFiles, inspectInstallation, prepare, encodeBackup, decodeBackup, installTransaction, restoreTransaction, requireThat } from './core.js';
import { DeviceConnection } from './serial.js';
import { hasProjectPreview, renderProjectPreview } from './project-preview.js?v=20261129.6';

const $ = id => document.getElementById(id);
const supportsUSB = isSecureContext && !!navigator.serial && !!crypto.subtle;
let catalog, releaseStatus, device, release, connection, identity, plan, recoveryPlan, inspection, downloadedFiles;
let busy = false, mutating = false, saved = false;
const verifiedPorts = new Map();
const projectHomeLinks = new Map([
  ['Video Poker','https://github.com/xberenguer/videopoker'],
  ['Dino','https://github.com/xberenguer/seedsigner-dino']
]);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
const link = (text,url) => { const n = el('a',text); n.href = url; if(url.startsWith('#')) n.onclick=async()=>{ if(busy)return false; await disconnectAndClose(); const target=document.querySelector(url); if(target?.tagName==='DETAILS')target.open=true; target?.scrollIntoView(); }; return n; };
const activity = new ActivityPanel();
const status = (title,message,level='info') => { $('stage').textContent = title; $('status').textContent = message; activity.log.add(title+(message?' — '+message:''),level); };
const phaseTitles = {
  connect:'Connecting', download:'Downloading firmware', check:'Checking firmware',
  backup:'Creating backup', save:'Saving backup', write:'Installing firmware',
  restore:'Restoring backup', verify:'Verifying firmware', rollback:'Restoring previous firmware'
};
const onEvent = event => {
  activity.event(event);
  if(event.type!=='progress')return;
  const title=phaseTitles[event.phase];
  if(!title||$('stage').textContent===title)return;
  $('stage').textContent=title;
  $('status').textContent=event.phase==='connect'?'Choose the USB port if your browser asks.':'Leave the USB cable connected.';
};
function lock(value) {
  busy=value;
  for(const id of ['close-dialog','install','prepare','save','restore','restore-open','offer-backup'])$(id).disabled=value;
  if(!value){
    $('install').disabled=!supportsUSB||!!recoveryPlan||(inspection?.voxelFlightLayout&&!saved);
    $('restore').disabled=!supportsUSB||!recoveryPlan;
    $('prepare').disabled=!supportsUSB||!!recoveryPlan;
    $('save').disabled=!plan?.backupCaptured;
  }
  $('prepare').hidden=!!recoveryPlan;
  $('save').hidden=!plan?.backupCaptured;
}
function actions(...ids){for(const id of ['install','restore'])$(id).hidden=!ids.includes(id);}
function firmwareAction(){return recoveryPlan?'restore':'install';}
function backupOffer(){
  const reason=inspection?.reason;const show=(reason==='layout'||reason==='voxel-flight')&&!saved&&!recoveryPlan;
  $('backup-offer').hidden=!show;if(!show)return;
  if(inspection.voxelFlightLayout){
    $('backup-offer-title').textContent=plan?.backupCaptured?'Recovery backup ready':'Voxel Flight layout detected';
    $('backup-offer-message').textContent='The installer replaces only the current app. The partition table and storage stay in place.';
    $('offer-backup').textContent=plan?.backupCaptured?'Save backup':'Create backup';
    $('backup-offer-hint').textContent='Save a recovery file before installing.';
    return;
  }
  $('backup-offer-title').textContent=plan?.backupCaptured?'Recovery backup ready':'Storage layout will change';
  $('backup-offer-message').textContent='Save a backup if you want to restore the previous firmware and layout.';
  $('offer-backup').textContent=plan?.backupCaptured?'Save backup':'Back up first';
  $('backup-offer-hint').textContent='You can install without saving a backup.';
}
function errorMessage(error) {
  return error?.name === 'NotFoundError' ? 'Connection cancelled. No flash was written.' : String(error?.message || error);
}
function renderDevices() {
  $('devices').replaceChildren(...catalog.devices.map(d => {
    const b = el('button',undefined,'device'); b.type = 'button'; b.setAttribute('aria-pressed',String(device?.id === d.id)); b.setAttribute('aria-label',`Select ${d.name}`);
    const frame = el('span',undefined,'device-image'); const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox',d.viewBox); svg.setAttribute('role','img'); svg.setAttribute('aria-label',d.name); const clip=document.createElementNS('http://www.w3.org/2000/svg','clipPath'); clip.id='photo-'+d.id; const rect=document.createElementNS('http://www.w3.org/2000/svg','rect'); const box=d.viewBox.split(' '); ['x','y','width','height'].forEach((key,i)=>rect.setAttribute(key,box[i])); clip.append(rect); const defs=document.createElementNS('http://www.w3.org/2000/svg','defs'); defs.append(clip); svg.append(defs); const img=document.createElementNS('http://www.w3.org/2000/svg','image'); img.setAttribute('href',d.image); img.setAttribute('width','1774'); img.setAttribute('height','887'); img.setAttribute('clip-path','url(#photo-'+d.id+')'); svg.append(img); frame.append(svg);
    const text = el('span',undefined,'device-text'); text.append(el('strong',d.name),el('small',d.model)); b.append(frame,text,el('span','✓','device-mark'));
    b.onclick=()=>{ device=d; renderDevices(); renderProjects(); }; return b;
  }));
}
function renderProjects() {
  $('selection-label').textContent=device.name;
  const cards=catalog.releases.filter(r=>r.device === device.id).map(r=>{
    const p=catalog.projects.find(p=>p.id===r.project); const card=el('article',undefined,'project');
    card.append(el('h3',p.name),el('p',r.description),el('p',r.version,'version'));
    const sync=describeReleaseStatus(releaseStatus,r);
    if(sync.state!=='current')card.append(el('p',sync.state==='blocked'?'Release update blocked':'Latest release unconfirmed','qualification'));
    const bottom=el('div',undefined,'project-bottom');
    if(hasProjectPreview(r)){
      card.classList.add('project-has-preview');
      const preview=el('button','View screen','project-preview');
      preview.type='button';
      preview.setAttribute('aria-label',`View screen for ${p.name}`);
      preview.setAttribute('aria-haspopup','dialog');
      preview.onclick=()=>openProjectPreview(device,r,p.name);
      bottom.append(preview);
    }
    const button=el('button','Install…');
    button.type='button';
    button.className='project-install';
    button.setAttribute('aria-haspopup','dialog');
    button.onclick=()=>openInstaller(r);
    bottom.append(button);
    card.append(bottom);
    return card;
  });
  if(device.id==='waveshare175c'){
    const project=link('','https://github.com/xberenguer/wanted-dead-or-a-wild');
    project.className='project project-reference';
    project.append(el('h3','Wanted Dead or a Wild'),el('p','Offline slot simulator for the round Waveshare.'));
    const bottom=el('div',undefined,'project-bottom');
    bottom.append(el('span','View on GitHub ↗','project-reference-link'));
    project.append(bottom);
    cards.push(project);
  }
  $('projects').replaceChildren(...cards);
}
function openProjectPreview(board,entry,title) {
  const dialog=$('project-preview');
  $('preview-title').textContent=title;
  $('preview-device').textContent=board.name;
  $('preview-stage').replaceChildren(renderProjectPreview(board,entry));
  $('preview-install').onclick=()=>{
    dialog.close();
    openInstaller(entry);
  };
  dialog.showModal();
}
$('close-preview').onclick=()=>$('project-preview').close();
function panelOpen() {
  return $('installer').open||$('project-preview').open;
}
function openInstaller(r,restore) {
  r=pinRelease(r); release=r; recoveryPlan=restore||null; device=catalog.devices.find(d=>d.id===r.device); plan=null; saved=false; identity=null; inspection=null;downloadedFiles=null;
  $('install-title').textContent=restore?'Restore previous firmware':catalog.projects.find(p=>p.id===r.project).name;
  const model=device.id==='waveshare175c'?'C model':'K150';
  $('install-subtitle').textContent=`${device.name} / ${model} · ${restore?'Recovery backup':r.version}`;
  const info=$('release-info');
  info.replaceChildren(el('span',r.status==='Preview'?'Installer preview':r.status,'badge'+(r.status==='Preview'?' preview':'')),el('p',restore?'Restore your saved sectors to the same device.':r.description));
  info.append(link('Project manual',r.manual),document.createTextNode(' · '),link('Source',r.source));
  const details=el('details');details.append(el('summary','Release details & firmware files'),el('p',restore?'This restores the saved flash sectors to the same physical device.':r.qualification));
  if(!restore){const sync=describeReleaseStatus(releaseStatus,r);details.append(el('p',sync.message));if(sync.releaseUrl)details.append(link('GitHub release',sync.releaseUrl));
    const list=el('ul');for(const f of r.files){const item=el('li');item.append(link(f.id,f.url),el('p',`${f.bytes.toLocaleString()} bytes`),el('code',f.sha256));list.append(item);}details.append(list);
  }
  info.append(details);
  $('recovery-guide').textContent=r.voxelFlightLayout?'Hold BOOT while powering or resetting, then release BOOT. The installer checks the existing partition layout before writing.':device.recovery;
  $('installer-advanced').open=false;
  $('backup-offer').hidden=true;
  $('replace-warning').textContent=restore?'Replaces the current firmware with your backup.':r.project==='seeder'?'Replaces the current firmware. Save any active seed first.':'Replaces the firmware on the selected device.';
  $('install').textContent='Install firmware';
  $('restore').textContent='Restore backup';
  activity.reset(r,!!restore);
  actions(firmwareAction());
  status('Ready',supportsUSB?'Connect your device with a USB data cable.':'Open this page in desktop Chrome or Edge to install over USB.');
  lock(false);
  if(!$('installer').open)$('installer').showModal();
}
async function connectDevice() {
  activity.start('connect','Connecting to device');
  status('Connecting','Choose the USB port if your browser asks.');
  const serial=navigator.serial;
  const known=verifiedPorts.get(device.id);
  const ports=known?await serial.getPorts():[];
  const port=ports.length===1&&ports[0]===known?known:await serial.requestPort();
  connection=new DeviceConnection(onEvent);
  identity=await connection.connect(port,device);
  verifiedPorts.set(device.id,port);
  if(!recoveryPlan){
    inspection=await inspectInstallation(connection.loader,release,device,catalog,onEvent);
    if(device.id==='waveshare175c'&&inspection.reason==='layout'){
      const error=new Error('This firmware cannot use the connected Waveshare layout. No flash was written.');
      error.name='UnsupportedLayout';
      throw error;
    }
    if(inspection.reason==='project')activity.log.add('The selected release replaces a different application.');
    if(inspection.reason==='unknown')activity.log.add('Existing application could not be identified.');
  }
}
async function disconnectDevice(reset=false) {
  try{await connection?.close(reset);}
  finally{connection=null;identity=null;inspection=null;plan=null;downloadedFiles=null;saved=false;}
}
async function finishVerified(title,message,verified,level='success') {
  status('Restarting device','Keep USB connected until the installer finishes.');
  try{
    await disconnectDevice(true);
    activity.finish(2,verified);
    status(title,message,level);
  }catch(error){
    activity.log.add(String(error),'warning','USB');
    activity.finish(2,verified);
    status('Restart needed',verified+'. Press the device’s reset button or reconnect power.','warning');
  }
}
async function stopOperation(error,title,retry) {
  const connected=!!identity;
  const cancelled=!connection&&error.name==='NotFoundError';
  if(!connected)verifiedPorts.delete(device.id);
  try{await disconnectDevice(connected&&!mutating);}catch(closeError){activity.log.add(String(closeError),'warning','USB');}
  activity.fail();
  const unsupported=error.name==='UnsupportedLayout';
  activity.log.add(cancelled?errorMessage(error):String(error.message||error),'error');
  status(cancelled?'USB selection cancelled':unsupported?'Unsupported partition layout':title,
    cancelled?'Click again to select your device.':unsupported?error.message:
    connected?(mutating?'Reconnect in flashing mode to retry. See the console for details.':'Check the console for details. No flash was written.'):
    $('recovery-guide').textContent,'error');
  $(retry).textContent='Try again';
  $('backup-offer').hidden=true;
  actions(retry);
}
async function prepareInstallation(backup){
  if(plan&&(!backup||plan.backupCaptured))return plan;
  if(!downloadedFiles)downloadedFiles=await fetchFiles(release,fetch,(step,file)=>activity.log.add(step+' · '+file,'info','DOWNLOAD'),onEvent);
  plan=await prepare(connection.loader,release,device,identity,downloadedFiles,()=>{},onEvent,{backup});
  requireThat(!inspection||plan.tableSha256===inspection.tableSha256,'Partition table changed since connection. Reconnect before flashing.');
  return plan;
}
$('prepare').onclick=async()=>{
  if(busy||recoveryPlan||!supportsUSB)return;
  lock(true);
  actions();
  $('backup-offer').hidden=true;
  $('installer-advanced').open=true;
  saved=false;
  try{
    if(!connection)await connectDevice();
    activity.start('backup','Creating recovery backup');
    await prepareInstallation(true);
    if(!plan.ranges.length){
      await finishVerified('Already up to date','Device restarted.','Firmware already matches');
      return;
    }
    activity.finish(0,'Recovery data ready');
    status('Backup ready','Save the file, then install.');
    $('install').textContent='Install firmware';
    actions('install');
    backupOffer();
  }catch(error){await stopOperation(error,'Backup stopped','install');}
  finally{lock(false);}
};
$('offer-backup').onclick=()=>{if(busy)return;$('installer-advanced').open=true;(plan?.backupCaptured?$('save'):$('prepare')).click();};
$('save').onclick=async()=>{
  if(busy||!plan?.backupCaptured||!plan.ranges.length)return;
  const name=`${device.id}-recovery.bflash`;
  const handlePromise=window.showSaveFilePicker?window.showSaveFilePicker({suggestedName:name,types:[{description:'Firmware recovery backup',accept:{'application/octet-stream':['.bflash']}}]}):null;
  lock(true);activity.start('save','Saving recovery backup');
  try{
    const handle=handlePromise?await handlePromise:null;const bytes=await encodeBackup(plan);
    if(handle){const writer=await handle.createWritable();await writer.write(bytes);await writer.close();saved=true;status('Backup saved','The recovery file was saved on your computer.');}
    else{
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));const a=link('',url);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
      if(inspection?.voxelFlightLayout) saved=window.confirm('Has the recovery file downloaded? Confirm only after saving it to your computer.');
      status(saved?'Backup saved':'Backup download requested',saved?'You can now install the firmware.':'Keep the recovery file if you want to restore this firmware later.');
    }
    activity.finish(0,'Optional backup ready');backupOffer();
  }catch(e){activity.fail();status(e.name==='AbortError'?'Backup save cancelled':'Backup could not be saved',e.name==='AbortError'?'Click Save recovery file to try again.':errorMessage(e),'warning');}
  finally{lock(false);}
};
async function runFirmware(mode) {
  if(busy||!supportsUSB||(mode==='restore')!==!!recoveryPlan||(inspection?.voxelFlightLayout&&!saved))return;
  lock(true);
  actions();
  $('backup-offer').hidden=true;
  try{
    if(!connection){
      await connectDevice();
      if(inspection?.reason==='layout'||inspection?.voxelFlightLayout){
        activity.finish(0,'Device connected');
        status('Device connected','Review the backup option before installing.');
        $('install').textContent=inspection.voxelFlightLayout?'Install firmware':'Install without backup';
        actions('install');
        backupOffer();
        return;
      }
    }
    if(mode==='restore'){
      activity.start('restore','Checking recovery backup');
      mutating=true;
      await restoreTransaction(connection.loader,recoveryPlan,device,()=>connection.identify(),()=>{},onEvent);
      await finishVerified('Backup restored','Device restarted and USB disconnected.','Recovery written and verified');
      return;
    }
    activity.start('write','Checking firmware before flashing');
    await prepareInstallation(false);
    requireThat(!inspection?.voxelFlightLayout||plan.backupCaptured,'Save a recovery file before installing.');
    if(!plan.ranges.length){
      await finishVerified('Already up to date','Device restarted and USB disconnected.','Firmware already matches');
      return;
    }
    mutating=true;
    const result=await installTransaction(connection.loader,plan,()=>connection.identify(),()=>{},onEvent);
    if(result.installed)await finishVerified('Installed & verified','Device restarted and USB disconnected.','Flash written and verified');
    else await finishVerified('Previous firmware restored','The install failed. Your previous firmware restarted.','Recovery written and verified','warning');
  }catch(error){await stopOperation(error,mode==='restore'?'Recovery not verified':'Installation stopped',mode);}
  finally{mutating=false;lock(false);}
}
$('install').onclick=()=>runFirmware('install');
$('restore').onclick=()=>runFirmware('restore');
async function disconnectAndClose(){
  if(busy)return;
  lock(true);
  try{await disconnectDevice(true);}
  catch(error){activity.log.add(String(error),'warning','USB');}
  finally{recoveryPlan=null;lock(false);$('installer').close();}
}
$('close-dialog').onclick=disconnectAndClose;
$('installer').addEventListener('cancel',e=>{e.preventDefault();if(!busy)disconnectAndClose();});
$('recovery-open').onclick=$('restore-open').onclick=()=>{if(!busy)$('backup-file').click();};
$('backup-file').onchange=async()=>{
  const file=$('backup-file').files[0];$('backup-file').value='';if(!file||busy)return;lock(true);
  try{
    requireThat(file.size<9*1024*1024,'Recovery file is too large.');const recovered=await decodeBackup(new Uint8Array(await file.arrayBuffer()),catalog);
    const archived=[...catalog.releases,...(catalog.recoveryReleases||[])];
    if(connection)await disconnectDevice(false);
    $('catalog-error').hidden=true;openInstaller(archived.find(r=>r.id===recovered.release&&r.device===recovered.device),recovered);
  }catch(e){$('catalog-error').hidden=false;$('catalog-error').textContent='Recovery file not accepted: '+errorMessage(e)+' No flash was written.';lock(false);}
};
window.addEventListener('beforeunload',e=>{if(mutating){e.preventDefault();e.returnValue='';}});
// A background refresh never changes an open installer's pinned release.
let refreshing=false;
async function refreshCatalog() {
  if(refreshing||busy||connection||panelOpen()||!catalog||document.hidden)return;
  refreshing=true;
  try {
    const [next,nextStatus]=await Promise.all([loadSignedCatalog(),fetchReleaseStatus()]);
    // Keep a panel's release and the opener that receives focus on close stable.
    if(busy||connection||panelOpen())return;
    const selected=device?.id;
    catalog=next;releaseStatus=nextStatus;
    device=catalog.devices.find(d=>d.id===selected);
    $('catalog-error').hidden=true;renderPhoenixNotes(catalog);renderDevices();
    if(device)renderProjects();
  } catch(e) {
    if(busy||connection||panelOpen())return;
    releaseStatus=null;
    $('catalog-error').hidden=false;
    $('catalog-error').textContent='Release refresh failed. Showing previously verified versions; latest release not confirmed. '+errorMessage(e);
    if(device)renderProjects();
  } finally {refreshing=false;}
}
setInterval(refreshCatalog,5*60000);
// Recompute the age label even if a sync service has stopped producing updates.
setInterval(()=>{if(device&&!busy&&!connection&&!panelOpen())renderProjects();},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCatalog();});
try{[catalog,releaseStatus]=await Promise.all([loadSignedCatalog(),fetchReleaseStatus()]); $('signature-status').textContent='Release catalog signature verified · Ed25519'; $('signature-fingerprint').textContent=RELEASE_KEY_FINGERPRINT; renderPhoenixNotes(catalog); renderDevices();
  $('other-projects').replaceChildren(...catalog.otherProjects.map(p=>{const a=link('',projectHomeLinks.get(p.name)||p.url);a.append(el('strong',p.name),el('span','↗'),el('small',p.detail));return a;}));
  $('unsupported').hidden=supportsUSB;
  const project=new URL(location.href).searchParams.get('project');
  const initial=catalog.releases.find(r=>r.project===project);
  if(initial){device=catalog.devices.find(d=>d.id===initial.device);renderDevices();renderProjects();openInstaller(initial);}
}catch(e){$('signature-status').textContent='Release signature not verified — installation unavailable';$('catalog-error').hidden=false;$('catalog-error').textContent=errorMessage(e);}
