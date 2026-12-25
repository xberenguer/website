import { ActivityPanel } from './activity.js?v=20261202.4';
import { renderPhoenixNotes } from './phoenix-notes.js';
import { loadSignedCatalog, RELEASE_KEY_FINGERPRINT } from './signing.js?v=20261225.1';
import { fetchReleaseStatus, describeReleaseStatus, pinRelease } from './release-status.js?v=20261225.1';
import { fetchFiles, inspectInstallation, prepare, encodeBackup, decodeBackup, installTransaction, restoreTransaction, requireThat } from './core.js?v=20261225.1';
import { DeviceConnection } from './serial.js?v=20261225.1';
import { hasProjectPreview, showProjectPreview } from './project-preview.js?v=20261225.1';
import { BLOOD_PROJECT } from './blackjack.js?v=20261225.1';
import { manualProjects, projectRepository } from './project-directory.js?v=20261129.11';

const $ = id => document.getElementById(id);
const supportsUSB = isSecureContext && !!navigator.serial && !!crypto.subtle;
let catalog, releaseStatus, selectedDevice, device, release, connection, identity, plan, recoveryPlan, inspection, downloadedFiles;
let busy = false, mutating = false, saved = false, closingUSB;
const verifiedPorts = new Map();
const previewProjects = new Map();
const parameters = new URL(location.href).searchParams;
const bloodLink = parameters.get('project') === BLOOD_PROJECT;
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
  if(closingUSB&&event.type==='progress')return;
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
    $('install').disabled=!supportsUSB||!!recoveryPlan;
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
    $('backup-offer-hint').textContent='A recovery backup is optional.';
    return;
  }
  $('backup-offer-title').textContent=plan?.backupCaptured?'Recovery backup ready':'Storage layout will change';
  $('backup-offer-message').textContent=inspection.switchesToPhoenix?
    'Phoenix Link reuses space reserved for Blackjack session recovery. Save a backup to restore the dual boot later.':
    'Save a backup if you want to restore the previous firmware and layout.';
  $('offer-backup').textContent=plan?.backupCaptured?'Save backup':'Back up first';
  $('backup-offer-hint').textContent='You can install without saving a backup.';
}
function errorMessage(error) {
  return error?.name === 'NotFoundError' ? 'Connection cancelled. No flash was written.' : String(error?.message || error);
}
function unsupportedPartitionLayout(error) {
  return error?.name==='UnsupportedLayout'||/^(?:Unrecognized partition table|Incomplete partition table|Partition checksum mismatch|Invalid partition checksum record|Unexpected data after partition|Invalid partition label|Partition outside flash capacity|Unaligned partition|Duplicate or overlapping partitions|Missing partition table terminator|Factory partition map differs)/.test(error?.message);
}
const usbCleanupHint='Unplug your device, reconnect it, then reload the flasher.';
function renderDevices() {
  $('devices').replaceChildren(...catalog.devices.map(d => {
    const b = el('button',undefined,'device'); b.type = 'button'; b.dataset.device=d.id; b.setAttribute('aria-pressed',String(selectedDevice?.id === d.id)); b.setAttribute('aria-label',`Select ${d.name}`);
    const frame = el('span',undefined,'device-image');
    frame.dataset.device=d.id;
    const available=catalog.releases.filter(r=>r.device===d.id&&hasProjectPreview(r));
    const selected=available.find(r=>r.project===previewProjects.get(d.id))||available.find(r=>r.project==='seeder')||available[0];
    if(selected)previewProjects.set(d.id,selected.project);
    showProjectPreview(frame,d,selected).then(shown=>{
      if(shown!==false||!selected)return;
      previewProjects.delete(d.id);
      syncPreviewButtons(d.id);
    });
    const text = el('span',undefined,'device-text'); text.append(el('strong',d.name),el('small',d.model)); b.append(frame,text,el('span','✓','device-mark'));
    b.onclick=()=>{
      selectedDevice=d;
      $('catalog-error').hidden=true;
      for(const card of $('devices').querySelectorAll('.device')){
        card.setAttribute('aria-pressed',String(card.dataset.device===d.id));
      }
      renderProjects();
    };
    return b;
  }));
}
function pendingBlood() {
  // The installer can go live before its first signed catalog update.
  const pending=el('p','A signed build of Blackjack Trainer in Blood is not available for this selection yet. ','muted');
  pending.append(link('View the project on GitHub','https://github.com/xberenguer/blackjack-trainer-blood'));
  return pending;
}
function renderProjects() {
  if(!selectedDevice){
    $('selection-label').textContent='';
    $('release-check-status').hidden=true;
    const waiting=bloodLink&&!catalog.releases.some(r=>r.project===BLOOD_PROJECT);
    $('projects').replaceChildren(waiting?pendingBlood():el('p','Select a device above to see its builds.','muted'));
    return;
  }
  $('selection-label').textContent=selectedDevice.name;
  const releases=catalog.releases.filter(r=>r.device === selectedDevice.id);
  // Keep the linked port first so it cannot be confused with the original.
  if(bloodLink)releases.sort((a,b)=>Number(b.project===BLOOD_PROJECT)-Number(a.project===BLOOD_PROJECT));
  const cards=releases.map(r=>{
    const p=catalog.projects.find(p=>p.id===r.project); const card=el('article',undefined,'project');
    card.dataset.project=r.project;
    card.append(el('h3',p.name),el('p',r.description),el('p',r.version,'version'));
    card.dataset.release=r.id;
    const qualification=el('p',undefined,'qualification');
    qualification.hidden=true;
    card.append(qualification);
    const bottom=el('div',undefined,'project-bottom');
    if(hasProjectPreview(r)){
      card.classList.add('project-has-preview');
      const preview=el('button',undefined,'project-preview');
      preview.type='button';
      preview.dataset.project=r.project;
      preview.dataset.action='preview';
      preview.setAttribute('aria-label',`View screen for ${p.name}`);
      preview.setAttribute('aria-pressed',String(previewProjects.get(r.device)===r.project));
      preview.onclick=event=>previewProject(r,event.detail>0);
      bottom.append(preview);
    }
    const repositoryUrl=projectRepository(r,p);
    if(repositoryUrl){
      const repository=link('View on GitHub',repositoryUrl);
      repository.className='project-repository';
      repository.dataset.action='repository';
      bottom.append(repository);
    }
    const button=el('button','Install…');
    button.type='button';
    button.className='project-install';
    button.dataset.action='install';
    button.setAttribute('aria-haspopup','dialog');
    button.onclick=()=>openInstaller(r);
    bottom.append(button);
    card.append(bottom);
    return card;
  });
  for(const entry of manualProjects.filter(p=>p.devices.includes(selectedDevice.id)&&!catalog.releases.some(r=>r.project===p.id&&r.device===selectedDevice.id))){
    const project=link('',entry.url);
    project.className='project project-reference';
    project.dataset.project=entry.id;
    project.dataset.action='repository';
    project.append(el('h3',entry.name),el('p',entry.description));
    const bottom=el('div',undefined,'project-bottom');
    bottom.append(el('span','View on GitHub','project-reference-link'));
    project.append(bottom);
    cards.push(project);
  }
  if(bloodLink&&!releases.some(r=>r.project===BLOOD_PROJECT))cards.unshift(pendingBlood());
  if(!cards.length)cards.push(el('p','No browser installs are available for this device yet.','muted'));
  $('projects').replaceChildren(...cards);
  refreshProjectStatus();
}
function refreshProjectStatus() {
  let unavailable=false;
  for(const card of $('projects').querySelectorAll('[data-release]')){
    const entry=catalog.releases.find(r=>r.id===card.dataset.release);
    const state=describeReleaseStatus(releaseStatus,entry).state;
    const qualification=card.querySelector('.qualification');
    qualification.textContent=state==='blocked'?'Release update blocked':'';
    qualification.hidden=state!=='blocked';
    unavailable ||= state==='unavailable';
  }
  $('release-check-status').hidden=!unavailable;
}
function syncPreviewButtons(board,project) {
  if(selectedDevice?.id!==board)return;
  for(const button of $('projects').querySelectorAll('.project-preview')){
    button.setAttribute('aria-pressed',String(button.dataset.project===project));
  }
}
async function previewProject(entry,reveal) {
  const board=catalog.devices.find(d=>d.id===entry.device);
  const frame=$('devices').querySelector(`.device-image[data-device="${board.id}"]`);
  const bounds=frame.getBoundingClientRect();
  if(reveal&&(bounds.top<0||bounds.bottom>innerHeight)){
    frame.closest('.device').scrollIntoView({
      block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'
    });
  }
  const shown=await showProjectPreview(frame,board,entry);
  if(shown===undefined)return;
  if(!shown){
    if(selectedDevice?.id===board.id)$('preview-status').textContent='Screen preview unavailable.';
    return;
  }
  previewProjects.set(board.id,entry.project);
  syncPreviewButtons(board.id,entry.project);
  if(selectedDevice?.id===board.id)$('preview-status').textContent=`Showing ${catalog.projects.find(p=>p.id===entry.project).name} on ${board.name}.`;
}
function panelOpen() {
  return $('installer').open;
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
  if(closingUSB){
    const error=new Error(usbCleanupHint);error.name='USBClosing';throw error;
  }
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
    activity.start('check','Checking the device partition layout');
    status('Checking partition layout','Leave the USB cable connected.');
    inspection=await inspectInstallation(connection.loader,release,device,catalog,onEvent);
    if(inspection.wantedBootIncompatible){
      const error=new Error('This Waveshare has an unrecognized bootloader. No flash was written.');
      error.name='UnsupportedLayout';
      throw error;
    }
    if(device.id==='waveshare175c'&&inspection.reason==='layout'&&!inspection.wantedCompatible){
      const error=new Error('This firmware cannot use the connected Waveshare layout. No flash was written.');
      error.name='UnsupportedLayout';
      throw error;
    }
    if(inspection.reason==='project')activity.log.add('The selected release replaces a different application.');
    if(inspection.reason==='unknown')activity.log.add('Existing application could not be identified.');
  }
}
async function disconnectDevice(reset=false) {
  const current=connection;
  connection=null;identity=null;inspection=null;plan=null;downloadedFiles=null;saved=false;
  if(!current)return;
  let timer;
  closingUSB=Promise.resolve().then(()=>current.close(reset)).finally(()=>{closingUSB=null;});
  try{
    await Promise.race([closingUSB,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('USB did not close in time. '+usbCleanupHint)),4000);
    })]);
  }finally{clearTimeout(timer);}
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
  activity.fail();
  const unsupported=!mutating&&unsupportedPartitionLayout(error);
  const cleanupPending=error.name==='USBClosing';
  const cause=errorMessage(error);
  const noWrite=cause.includes('No flash was written.')?cause:cause+' No flash was written.';
  const heading=cancelled?'USB selection cancelled':unsupported?'Unsupported partition layout':cleanupPending?'USB is still closing':title;
  const message=cancelled?'Click again to select your device.':
    unsupported?noWrite+' Choose compatible firmware or see the project manual for recovery.':
    cleanupPending?cause:connected?(mutating?'Reconnect in flashing mode to retry. See the console for details.':noWrite):
    $('recovery-guide').textContent;
  if(!cancelled)activity.log.add(cause,'error');
  status(heading,message,'error');
  $(retry).textContent='Try again';
  $('backup-offer').hidden=true;
  actions(retry);
  try{await disconnectDevice(connected&&!mutating);}catch(closeError){
    verifiedPorts.delete(device.id);
    activity.log.add(String(closeError),'warning','USB');
    if(closingUSB)$('status').textContent=message+' '+usbCleanupHint;
  }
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
      status(saved?'Backup saved':'Backup download requested',saved?'You can now install the firmware.':'Keep the recovery file if you want to restore this firmware later.');
    }
    activity.finish(0,'Optional backup ready');backupOffer();
  }catch(e){activity.fail();status(e.name==='AbortError'?'Backup save cancelled':'Backup could not be saved',e.name==='AbortError'?'Click Save recovery file to try again.':errorMessage(e),'warning');}
  finally{lock(false);}
};
async function runFirmware(mode) {
  if(busy||!supportsUSB||(mode==='restore')!==!!recoveryPlan)return;
  lock(true);
  actions();
  $('backup-offer').hidden=true;
  try{
    if(!connection){
      await connectDevice();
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
    requireThat(file.size<=32*1024*1024+65536,'Recovery file is too large.');const recovered=await decodeBackup(new Uint8Array(await file.arrayBuffer()),catalog);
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
    const selected=selectedDevice?.id;
    const changed=JSON.stringify(next)!==JSON.stringify(catalog);
    const focused=document.activeElement;
    const focusDevice=focused?.closest('.device')?.dataset.device;
    const focusProject=focused?.closest('.project')?.dataset.project;
    const focusAction=focused?.dataset.action;
    catalog=next;releaseStatus=nextStatus;
    selectedDevice=catalog.devices.find(d=>d.id===selected);
    $('catalog-error').hidden=true;
    renderPhoenixNotes(catalog);
    if(changed){
      renderDevices();
      renderProjects();
      let replacement;
      if(focusDevice){
        replacement=$('devices').querySelector(`.device[data-device="${CSS.escape(focusDevice)}"]`);
      }else if(focusProject&&focusAction){
        const card=$('projects').querySelector(`[data-project="${CSS.escape(focusProject)}"]`);
        replacement=card?.dataset.action===focusAction?card:card?.querySelector(`[data-action="${CSS.escape(focusAction)}"]`);
      }
      replacement?.focus({preventScroll:true});
    }else if(selectedDevice){
      refreshProjectStatus();
    }
  } catch(e) {
    if(busy||connection||panelOpen())return;
    releaseStatus=null;
    $('catalog-error').hidden=false;
    $('catalog-error').textContent='Release refresh failed. Showing previously verified versions; latest release not confirmed. '+errorMessage(e);
    if(selectedDevice)refreshProjectStatus();
  } finally {refreshing=false;}
}
setInterval(refreshCatalog,5*60000);
// Recompute the age label even if a sync service has stopped producing updates.
setInterval(()=>{if(selectedDevice&&!busy&&!connection&&!panelOpen())refreshProjectStatus();},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCatalog();});
try{[catalog,releaseStatus]=await Promise.all([loadSignedCatalog(),fetchReleaseStatus()]); $('signature-status').textContent='Release catalog signature verified · Ed25519'; $('signature-fingerprint').textContent=RELEASE_KEY_FINGERPRINT; renderPhoenixNotes(catalog); renderDevices();
  $('other-projects').replaceChildren(...catalog.otherProjects.map(p=>{const a=link('',projectHomeLinks.get(p.name)||p.url);a.append(el('strong',p.name),el('span','↗'),el('small',p.detail));return a;}));
  $('unsupported').hidden=supportsUSB;
  const project=parameters.get('project');
  const board=parameters.get('device');
  const matches=catalog.releases.filter(r=>r.project===project&&(!board||r.device===board));
  if(project){
    for(const entry of matches)if(hasProjectPreview(entry))previewProjects.set(entry.device,entry.project);
    renderDevices();
  }
  const initial=matches.length===1?matches[0]:null;
  selectedDevice=catalog.devices.find(d=>d.id===(initial?.device||board));
  if(selectedDevice){renderDevices();renderProjects();}
  if(initial){
    openInstaller(initial);
  }else if(matches.length>1){
    $('projects').replaceChildren(el('p',`Choose a device above for ${catalog.projects.find(p=>p.id===project).name}.`,'muted'));
  }else if(bloodLink&&(!board||selectedDevice)){
    if(!selectedDevice)renderProjects();
  }else if(project||board&&!selectedDevice){
    $('catalog-error').hidden=false;
    $('catalog-error').textContent='That device and project combination is unavailable. Choose a supported device above.';
  }
}catch(e){
  if(!catalog)$('signature-status').textContent='Release signature not verified — installation unavailable';
  $('catalog-error').hidden=false;
  $('catalog-error').textContent=errorMessage(e);
}
