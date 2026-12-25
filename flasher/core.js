import { observe, hexAddress } from './events.js';
import { BLOOD_PROJECT, validateBlackjack, isBlackjack, isBlackjackStick, blackjackInitializations, recoveryAuthority } from './blackjack.js?v=20261225.1';
import { readFlashFramed } from './flash-read.js';
import { md5 } from './vendor/noble/legacy.js';
import { bytesToHex } from './vendor/noble/utils.js';
import { DUAL_STICK_PROJECT, DUAL_STICK_TABLE, DUAL_STICK_OTA, DUAL_STICK_TABLE_SHA256, PHOENIX_STICK_TABLE_SHA256,
  hasDualStickLayout, isDualStick, isDualStickMap, isDualStickMetadata, isStandalonePhoenix,
  protectDualStickStorage, validateDualStick } from './dual-stick.js?v=20261202.5';
import { WANTED_PROJECT, WANTED_APP, WANTED_TABLE, WANTED_OTA, WANTED_STORE, WANTED_STORE_BYTES,
  WANTED_TABLE_SHA256, STOCK_WAVESHARE_TABLE_SHA256,
  WANTED_PARTITIONS, isWanted, isWantedMap, isStockWaveshareMap, validateWanted,
  validWantedSelector, validateWantedApp, stockWaveshareTable, canSwitchFromWanted } from './wanted.js';

export const sector = 4096;
export const md5Hex = bytes => bytesToHex(md5(bytes));
export const sha256 = async bytes => bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
export function requireThat(ok, message) { if (!ok) throw new Error(message); }
export const roundUp = value => Math.ceil(value / sector) * sector;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const erased = bytes => bytes.every(b => b === 255);
const recoveryAuthorities = new WeakMap();
const wantedAuthorities = new WeakMap();
const dualStickAuthorities = new WeakMap();
const voxelFlightTableSha256 = '71282a988ac14b25b9f7521929a33b6c86cd17f4a70e47b1bc6c34be248f96c8';
const voxelFlightAppAddress = 0x10000;
const voxelFlightAppCapacity = 0x500000;
// Measured device boot prefixes, observed with the stock/Wanted and Voxel maps.
// These are hardware compatibility checks, not firmware signature checks.
const stockWaveshareBootMd5 = 'e92f95cea5a574a1e99450ab48c8e1ec';
const voxelFlightBootMd5 = 'e4408f3b729475d4bd8ea51abc1fcd79';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function parsePartitions(bytes, capacity) {
  requireThat(bytes instanceof Uint8Array && bytes.length === sector, 'Incomplete partition table.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const rows = []; let ended = false;
  for (let at = 0; at < bytes.length; at += 32) {
    const magic = view.getUint16(at, true);
    if (magic === 0xffff) {
      requireThat(erased(bytes.subarray(at)), 'Unexpected data after partition terminator.');
      ended = true; break;
    }
    if (magic === 0xebeb) {
      requireThat(erased(bytes.subarray(at + 2, at + 16)), 'Invalid partition checksum record.');
      requireThat(bytesToHex(bytes.subarray(at + 16, at + 32)) === md5Hex(bytes.subarray(0, at)), 'Partition checksum mismatch.');
      requireThat(erased(bytes.subarray(at + 32)), 'Unexpected data after partition checksum.');
      ended = true; break;
    }
    requireThat(magic === 0x50aa, 'Unrecognized partition table.');
    const labelBytes = bytes.subarray(at + 12, at + 28);
    const zero = labelBytes.indexOf(0);
    const name = zero < 0 ? labelBytes : labelBytes.subarray(0, zero);
    requireThat(name.length > 0 && name.every(b => b >= 32 && b <= 126), 'Invalid partition label.');
    requireThat(zero < 0 || labelBytes.subarray(zero).every(b => b === 0), 'Invalid partition label padding.');
    const row = { type: bytes[at + 2], subtype: bytes[at + 3], offset: view.getUint32(at + 4, true), size: view.getUint32(at + 8, true), label: decoder.decode(name), flags: view.getUint32(at + 28, true) };
    requireThat(row.offset >= 0x9000 && row.size > 0 && row.offset + row.size <= capacity, 'Partition outside flash capacity.');
    requireThat(row.offset % sector === 0 && row.size % sector === 0, 'Unaligned partition.');
    requireThat(!rows.some(r => r.label === row.label || (row.offset < r.offset + r.size && r.offset < row.offset + row.size)), 'Duplicate or overlapping partitions.');
    rows.push(row);
  }
  requireThat(ended && rows.length > 0, 'Missing partition table terminator.');
  return rows;
}
export function samePartitions(actual, expected) {
  return actual.length === expected.length && actual.every((row, i) => ['type','subtype','offset','size','label','flags'].every(k => row[k] === expected[i][k]));
}
export function validateIdentity(identity, device) {
  requireThat(identity.chip === 'ESP32-S3' && identity.imageChipId === 9, 'Only ESP32-S3 is supported.');
  requireThat(identity.capacity === device.flashBytes, 'Flash capacity does not match this device. Check the selected model.');
  requireThat(/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(identity.mac) && identity.mac !== '00:00:00:00:00:00' && identity.mac !== 'ff:ff:ff:ff:ff:ff', 'Could not identify the connected device.');
}
export function checkSameDevice(current, saved) {
  requireThat(['chip','imageChipId','capacity','mac'].every(k => current[k] === saved[k]), 'The connected device changed. Reconnect the device used for this operation.');
}
export function permittedRange(device, address, length) {
  if (!integer(address) || !integer(length) || !length || address % sector || length % sector) return false;
  const end = address + length;
  if (end > device.flashBytes) return false;
  return device.id === 'waveshare175c' ? address >= 0x200000 && end <= 0x800000 :
    device.id === 'sticks3' && ((address >= 0 && end <= 0x9000) || (address >= 0xe000 && end <= 0x7f0000));
}
// The signed release must explicitly authorize this exact alternate layout.
// The sector hash pins all four rows, their MD5 record and erased padding.
export function voxelFlightAppRange(release, device) {
  const scenic = release.project === 'scenic-flight';
  if (!scenic && release.voxelFlightLayout === undefined) return null;
  const part = release.parts?.[0], file = release.files?.[0];
  const expectedAddress = scenic ? voxelFlightAppAddress : 0x200000;
  requireThat(release.voxelFlightLayout === true && (scenic || release.project === 'seeder')
    && release.device === 'waveshare175c' && device.id === release.device && device.flashBytes === 0x2000000
    && release.parts.length === 1 && release.files.length === 1 && part && file
    && part.kind === 'application' && part.address === expectedAddress && part.sourceOffset === 0
    && part.file === file.id && part.length === file.bytes && integer(part.length)
    && part.length > 256 && roundUp(part.length) <= voxelFlightAppCapacity,
    scenic ? 'Invalid Scenic Flight application contract.' : 'Invalid Seeder Voxel Flight application contract.');
  return { address:voxelFlightAppAddress, length:roundUp(part.length) };
}
export function validateParts(release, device, files) {
  validateBlackjack(release, device, files);
  const dualStick = validateDualStick(release, device);
  const wanted = validateWanted(release,device);
  requireThat(release.device === device.id, 'Release and device do not match.');
  const scenicRange = release.project === 'scenic-flight' ? voxelFlightAppRange(release,device) : null;
  const parts = release.parts.map(p => {
    const source = files.get(p.file);
    requireThat(source instanceof Uint8Array && integer(p.sourceOffset) && integer(p.length) && p.length > 0 && p.sourceOffset + p.length <= source.length, 'Invalid firmware slice.');
    requireThat(wanted || scenicRange || permittedRange(device, p.address, roundUp(p.length)), 'Firmware would touch a protected or unsupported region.');
    const data = source.slice(p.sourceOffset, p.sourceOffset + p.length);
    if (p.kind === 'application' || p.kind === 'bootloader') {
      requireThat(data.length > 256 && data[0] === 0xe9 && data[12] === 9 && data[13] === 0, 'Firmware is not an ESP32-S3 application/bootloader.');
    }
    return { ...p, data };
  });
  const sorted = [...parts].sort((a,b) => a.address - b.address);
  requireThat(sorted.every((p,i) => !i || p.address >= sorted[i-1].address + roundUp(sorted[i-1].length)), 'Firmware slices overlap.');
  if (isBlackjackStick(release)) requireThat(samePartitions(parsePartitions(parts.find(p => p.kind === 'partitions').data,device.flashBytes),release.partitions), 'Blackjack binary partition table differs.');
  if (dualStick) {
    const table = new Uint8Array(sector).fill(255);
    table.set(parts.find(p => p.address === DUAL_STICK_TABLE).data);
    requireThat(isDualStickMap(parsePartitions(table, device.flashBytes)), 'Dual-boot binary partition table differs.');
    for (const part of parts.filter(p => p.kind === 'application' || p.kind === 'bootloader'))
      requireThat(part.data[3] >> 4 === 3, 'Dual boot requires an ESP32-S3 8 MiB image.');
  }
  if (wanted) {
    validateWantedApp(parts.find(p => p.address === WANTED_APP).data,release);
    requireThat(samePartitions(parsePartitions(parts.find(p => p.address === WANTED_TABLE).data,device.flashBytes),WANTED_PARTITIONS), 'Wanted binary partition table differs.');
    requireThat(validWantedSelector(parts.find(p => p.address === WANTED_OTA).data), 'Invalid Wanted OTA0 selector.');
  } else if (device.id === 'waveshare175c') requireThat(parts.length === 1 && parts[0].address === (scenicRange?.address ?? 0x200000) && parts[0].kind === 'application', 'Waveshare requires an application-only image.');
  return parts;
}
function wantedPath(release,device,rows,digest) {
  if (device.id !== 'waveshare175c') return null;
  if (digest===voxelFlightTableSha256 && voxelFlightAppRange(release,device)) return null;
  if (isWantedMap(rows,digest)) {
    if (isWanted(release)) return 'update';
    if (canSwitchFromWanted(release,device)) return 'switch';
  }
  // A verified board bootloader can boot the selected, checked target map.
  // Existing app labels, app addresses and OTA slots do not grant or deny this
  // replacement. The bounded release contract defines every writable range.
  if (isWanted(release)) return 'migrate';
  if (canSwitchFromWanted(release,device) && !samePartitions(rows,release.partitions)) return 'switch';
  return null;
}
function installationRows(table,release,device) {
  try { return parsePartitions(table,device.flashBytes); }
  catch (error) {
    // Recovery of an erased/interrupted table still requires the independently
    // checked retained bootloader below. Other firmware gets no such grant.
    if (device.id==='waveshare175c' && (isWanted(release)||canSwitchFromWanted(release,device))) return [];
    throw error;
  }
}
function allowedWantedBoot(digest,tableSha256) {
  // A transition back to stock retains either previously approved bootloader.
  return digest===voxelFlightBootMd5 || (tableSha256!==voxelFlightTableSha256&&digest===stockWaveshareBootMd5);
}
async function wantedBootMd5(loader) {
  return (await loader.flashMd5sum(0,WANTED_TABLE)).toLowerCase();
}
function guardExistingNvs(rows,parts,message) {
  requireThat(!rows.some(r => r.type === 1 && r.subtype === 2
    && parts.some(p => p.address < r.offset+r.size && r.offset < p.address+roundUp(p.length))),message);
}
function phoenixFromDualStick(release,device,rows,tableSha256) {
  if(device.id!=='sticks3'||release.project!=='phoenix'||!hasDualStickLayout(rows))return false;
  requireThat(tableSha256===DUAL_STICK_TABLE_SHA256&&isDualStickMap(rows)&&isStandalonePhoenix(release,device),
    'Unrecognized partition table for this Phoenix Link switch.');
  return true;
}
export async function fetchFiles(release, fetcher = fetch, notify = () => {}, listener = () => {}) {
  const files = new Map();
  const totalBytes=release.files.reduce((n,f)=>n+f.bytes,0);let completed=0;
  for (const file of release.files) {
    requireThat(/^firmware\/[a-zA-Z0-9._-]+\.bin$/.test(file.url), 'Invalid firmware URL.');
    requireThat(integer(file.bytes) && file.bytes>0,'Invalid firmware length.');
    notify('Downloading firmware',file.id);
    observe(listener,{type:'log',source:'DOWNLOAD',message:`GET ${file.url} · ${file.bytes} bytes expected`});
    const update=done=>observe(listener,{type:'progress',phase:'download',label:'Downloading firmware',id:file.id,done,total:file.bytes,overallDone:completed+done,overallTotal:totalBytes});
    update(0);
    const response = await fetcher(file.url, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
    requireThat(response.ok, `Could not download ${file.id}.`);
    notify('Reading download',file.id);
    let data;
    if(response.body?.getReader){
      const reader=response.body.getReader();data=new Uint8Array(file.bytes);let offset=0;
      try {
        for(;;){const {done,value}=await reader.read();if(done)break;
          requireThat(value instanceof Uint8Array && offset+value.length<=file.bytes,`Integrity check failed for ${file.id}: download exceeds signed length. No flash was written.`);
          data.set(value,offset);offset+=value.length;update(offset);
        }
        requireThat(offset===file.bytes,`Integrity check failed for ${file.id}: incomplete download. No flash was written.`);
      }catch(error){try{await reader.cancel();}catch{}throw error;}finally{reader.releaseLock();}
    }else{data=new Uint8Array(await response.arrayBuffer());update(data.length);}
    notify('Checking download SHA-256',file.id);
    observe(listener,{type:'progress',phase:'check',label:'Checking download SHA-256'});
    const digest=await sha256(data);
    requireThat(data.length === file.bytes && digest === file.sha256, `Integrity check failed for ${file.id}. No flash was written.`);
    observe(listener,{type:'log',source:'VERIFY',level:'success',message:`SHA-256 OK · ${file.id} · ${digest}`});
    files.set(file.id, data);completed+=data.length;
  }
  return files;
}

// The framed reader owns every cumulative ACK and the trailing stub digest.
// Verify the complete assembled range once more with the device MD5 command.
export async function readVerified(loader, address, length, progress = () => {}, listener = () => {}) {
  requireThat(loader.IS_STUB === true && integer(length) && length > 0, 'A running flash stub is required.');
  observe(listener,{type:'log',source:'READ',message:`Reading ${hexAddress(address)} · ${length} bytes`});
  const result = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65536) {
    const size = Math.min(65536, length - offset);
    const data=await readFlashFramed(loader,address+offset,size,{
      // Even a fully escaped payload stays below 512 wire bytes on native USB.
      md5Hex,packetSize:128,maxInflight:1,
      onStage:s=>{if(s.stage==='ack')progress((offset+s.received)/length);}
    });
    result.set(data, offset); progress((offset + size) / length);
  }
  requireThat((await loader.flashMd5sum(address, length)).toLowerCase() === md5Hex(result), 'Device read verification failed.');
  observe(listener,{type:'log',source:'VERIFY',level:'success',message:`Read MD5 OK · ${hexAddress(address)} · ${length} bytes`});
  return result;
}
// Metadata is a backup recommendation only; it never grants write authority.
export async function inspectInstallation(loader, release, device, catalog, listener = () => {}) {
  validateWanted(release,device);
  const dualStick=validateDualStick(release,device);
  const table=await readVerified(loader,0x8000,sector,()=>{},listener);
  const rows=installationRows(table,release,device);
  const tableSha256=await sha256(table);
  const switchesToPhoenix=phoenixFromDualStick(release,device,rows,tableSha256);
  const matchingMap=samePartitions(rows,release.partitions)&&(!dualStick||tableSha256===DUAL_STICK_TABLE_SHA256);
  const voxelFlightLayout=!!voxelFlightAppRange(release,device)&&tableSha256===voxelFlightTableSha256;
  const path=wantedPath(release,device,rows,tableSha256);
  const bootIncompatible=!!path&&!allowedWantedBoot(await wantedBootMd5(loader),tableSha256);
  const wanted=bootIncompatible?null:path;
  let currentProject=null;
  if(dualStick&&matchingMap) currentProject=DUAL_STICK_PROJECT;
  else if(matchingMap||wanted){
    const app=release.parts.find(p=>p.kind==='application');
    const address=wanted==='migrate'&&tableSha256===voxelFlightTableSha256?voxelFlightAppAddress:app.address;
    const header=await readVerified(loader,address,sector,()=>{},listener);
    if(header[0]===0xe9&&bytesToHex(header.subarray(32,36))==='3254cdab'){
      const raw=header.subarray(80,112);const end=raw.indexOf(0);const name=raw.subarray(0,end<0?raw.length:end);
      if(name.every(b=>b>=32&&b<=126)){
        const projectName=decoder.decode(name);
        if(['stardust-sticks3','stardust-waveshare175c'].includes(projectName))currentProject='blackjack';
        else if(projectName===`bj-blood-${device.id}`)currentProject=BLOOD_PROJECT;
        else if(projectName==='stopwatch-firmware')currentProject='stopwatch';
        else if(projectName==='scenic-flight-waveshare')currentProject='scenic-flight';
        else if(projectName==='wanted-waveshare')currentProject=WANTED_PROJECT;
        else if(projectName==='arduino-lib-builder'){
          if(wanted==='switch'||wanted==='update')currentProject='seeder';
          const candidates=new Set(catalog.releases.filter(r=>r.device===device.id&&['seeder','phoenix'].includes(r.project)&&samePartitions(rows,r.partitions)).map(r=>r.project));
          if(candidates.size===1)currentProject=[...candidates][0];
        }
      }
    }
  }
  const compatible=(!isWanted(release)&&matchingMap)||wanted==='update';
  const reason=voxelFlightLayout?'voxel-flight':!compatible?'layout':currentProject&&currentProject!==release.project?'project':!currentProject?'unknown':null;
  return {matchingMap,voxelFlightLayout,currentProject,reason,tableSha256,switchesToPhoenix,
    wantedCompatible:!!wanted,wantedMigration:wanted==='migrate'||wanted==='switch',
    wantedLayout:wanted==='switch'||wanted==='update',wantedBootIncompatible:bootIncompatible};
}

export async function prepare(loader, release, device, identity, files, progress = () => {}, listener = () => {}, options = { backup: true }) {
  validateIdentity(identity, device);
  let parts = validateParts(release, device, files);
  const dualStick = isDualStick(release);
  progress('Reading partition table',0);
  observe(listener,{type:'progress',phase:'check',label:'Reading partition table'});
  const table = await readVerified(loader, 0x8000, sector,()=>{},listener);
  const rows = installationRows(table,release,device);
  const tableSha256 = await sha256(table);
  const switchesToPhoenix=phoenixFromDualStick(release,device,rows,tableSha256);
  const matchingMap = samePartitions(rows, release.partitions) && (!dualStick || tableSha256 === DUAL_STICK_TABLE_SHA256);
  const alternateRange = voxelFlightAppRange(release,device);
  const voxelFlightLayout = !!alternateRange && tableSha256 === voxelFlightTableSha256;
  const wanted=wantedPath(release,device,rows,tableSha256);
  const bootMd5=wanted?await wantedBootMd5(loader):null;
  if(wanted)requireThat(allowedWantedBoot(bootMd5,tableSha256),'Unrecognized retained Waveshare bootloader. No flash was written.');
  const layoutMessage=wanted==='migrate'?'automatic game layout replacement':wanted==='switch'?'automatic factory layout repair':wanted?'verified game layout':voxelFlightLayout?'Voxel Flight layout, app only':matchingMap?'matching layout':'different layout';
  observe(listener,{type:'log',source:'CHECK',message:`Partition table checked · ${layoutMessage}`});
  if (release.project === 'scenic-flight') requireThat(voxelFlightLayout && matchingMap, 'Scenic Flight requires the verified Voxel Flight partition table.');
  if (device.id === 'waveshare175c') requireThat((!isWanted(release)&&matchingMap) || voxelFlightLayout || wanted, 'Factory partition map differs. This release does not support the connected Waveshare partition layout.');
  if (voxelFlightLayout && !wanted) parts = [{...parts[0],address:alternateRange.address}];
  if (isWanted(release)||wanted==='switch') {
    // The layout grant is narrow enough to reject even a caller-supplied payload
    // that bypassed the normal signed download pipeline.
    for (const part of parts) {
      const file = release.files.find(f => f.id === part.file);
      requireThat(await sha256(part.data) === file.sha256, `Wanted operation payload checksum differs for ${file.id}.`);
    }
  }
  if (wanted==='update') {
    parts=parts.filter(p=>p.address!==WANTED_TABLE);
  } else if (wanted==='switch') {
    const data=stockWaveshareTable();
    requireThat(await sha256(data)===STOCK_WAVESHARE_TABLE_SHA256,'Stock Waveshare table generation differs.');
    parts.push({address:WANTED_TABLE,length:data.length,kind:'partitions',data},
      {address:WANTED_OTA,length:8192,kind:'ota',data:new Uint8Array(8192).fill(255)});
  }
  // A layout replacement can reuse an old project's app/settings storage.
  // Its fixed target never touches the board's factory data or bootloader.
  if (isBlackjack(release)) {
    parts = matchingMap ? parts.filter(p => p.kind === 'application') : [...parts,...blackjackInitializations(release,rows)];
    if (!wanted) guardExistingNvs(rows,parts,'Blackjack installation would overlap existing NVS. Use manual recovery.');
  }
  if(device.id==='sticks3'&&release.project==='phoenix')
    guardExistingNvs(rows,parts,'Phoenix Link installation would overlap existing NVS.');
  if (device.id === 'sticks3' && (dualStick || hasDualStickLayout(rows)))
    protectDualStickStorage(rows, parts.map(p => ({address: p.address, length: roundUp(p.length)})),switchesToPhoenix);
  if(switchesToPhoenix){
    requireThat(await sha256(parts.find(p=>p.address===DUAL_STICK_TABLE).data)===PHOENIX_STICK_TABLE_SHA256,
      'The Phoenix Link partition table differs from the approved layout.');
    for(const file of release.files)
      requireThat(await sha256(files.get(file.id))===file.sha256,`Phoenix Link payload checksum differs for ${file.id}.`);
  }
  if (dualStick) {
    const digests = new Map(release.files.map(file => [file.id, file.sha256]));
    for (const part of parts)
      requireThat(await sha256(part.data) === digests.get(part.file), `Dual-boot payload checksum differs for ${part.file}.`);
  }
  const changed = [];
  for (const part of parts) {
    progress('Comparing '+part.kind,0);
    const differs=(await loader.flashMd5sum(part.address, part.data.length)).toLowerCase() !== md5Hex(part.data);
    if(differs)changed.push(part);
    observe(listener,{type:'log',source:'CHECK',message:`${part.kind} @ ${hexAddress(part.address)} · ${part.data.length} bytes · ${differs?'update required':'already matches; skipped'}`});
  }
  const ranges = [];const captureBackup=options.backup!==false;
  const preserveStore=wanted==='migrate'&&captureBackup;
  const backupBytes=changed.reduce((n,p)=>n+roundUp(p.data.length),preserveStore?WANTED_STORE_BYTES:0);let backedUp=0;
  for (let i = 0; i < changed.length; i++) {
    const part = changed[i];const length=roundUp(part.data.length);
    let before=null,after,md5;
    if(captureBackup){
      progress(`Backing up ${part.kind}`, i / changed.length);
      before=await readVerified(loader,part.address,length,p=>{progress(`Backing up ${part.kind}`,(i+p)/changed.length);observe(listener,{type:'progress',phase:'backup',label:'Preparing recovery backup',id:`${part.kind} @ ${hexAddress(part.address)}`,done:Math.round(p*length),total:length,overallDone:backedUp+Math.round(p*length),overallTotal:backupBytes});},listener);
      backedUp+=length;after=before.slice();md5=md5Hex(before);
    }else{
      observe(listener,{type:'progress',phase:'check',label:'Checking flash ranges'});
      md5=(await loader.flashMd5sum(part.address,length)).toLowerCase();
      requireThat(/^[0-9a-f]{32}$/.test(md5),'Device range digest is invalid.');
      after=new Uint8Array(length);
      // Preserve the untouched tail with one sector read, not a full-app backup.
      const used=part.data.length%sector;
      if(used&&!(dualStick&&part.address===DUAL_STICK_TABLE)){const tail=await readVerified(loader,part.address+length-sector,sector,()=>{},listener);after.set(tail.subarray(used),part.data.length);}
      observe(listener,{type:'log',source:'CHECK',message:`Range checked without recovery backup · ${part.kind} @ ${hexAddress(part.address)} · ${length} bytes`});
    }
    if(dualStick&&part.address===DUAL_STICK_TABLE)after.fill(255);
    after.set(part.data);
    ranges.push({address:part.address,before,after,...(before?{sha256:await sha256(before)}:{}),md5,kind:part.kind});
  }
  if(preserveStore){
    const before=await readVerified(loader,WANTED_STORE,WANTED_STORE_BYTES,p=>{
      observe(listener,{type:'progress',phase:'backup',label:'Capturing prior storage for recovery',
        id:`Recovery only @ ${hexAddress(WANTED_STORE)}`,done:Math.round(p*WANTED_STORE_BYTES),
        total:WANTED_STORE_BYTES,overallDone:backedUp+Math.round(p*WANTED_STORE_BYTES),overallTotal:backupBytes});
    },listener);
    ranges.push({address:WANTED_STORE,before,after:before,sha256:await sha256(before),md5:md5Hex(before),
      kind:'prior storage',backupOnly:true});
  }
  const plan = { identity: { ...identity }, release: release.id, device: device.id, tableSha256, replacingMap: wanted?wanted!=='update':!matchingMap&&!voxelFlightLayout, backupCaptured:captureBackup, ranges };
  const authority=wanted?parts.map(p=>({address:p.address,length:roundUp(p.length)})):voxelFlightLayout?[alternateRange]:recoveryAuthority(release,device);
  if(preserveStore)authority.push({address:WANTED_STORE,length:WANTED_STORE_BYTES});
  recoveryAuthorities.set(plan,authority);
  if(wanted)wantedAuthorities.set(plan,{mode:wanted,tableSha256,bootMd5});
  if(dualStick||switchesToPhoenix)dualStickAuthorities.set(plan,{tableSha256,migration:!matchingMap,switchesToPhoenix});
  const extra=preserveStore?' plus prior storage for recovery':'';
  observe(listener,{type:'log',source:captureBackup?'BACKUP':'CHECK',level:'success',message:captureBackup?`${changed.length} changed ranges backed up and verified${extra} · ${backupBytes} bytes. No flash written.`:`${ranges.length} changed ranges checked. Recovery backup skipped; no flash written.`});
  return plan;
}

function wantedRecovery(release,device,tableSha256,hasOriginalTable=false) {
  if (validateWanted(release,device)) {
    requireThat(/^[0-9a-f]{64}$/.test(tableSha256),'Invalid Wanted recovery base table digest.');
    const mode=tableSha256===WANTED_TABLE_SHA256?'update':'migrate';
    const authority=release.parts.filter(p=>mode==='migrate'||p.address!==WANTED_TABLE)
      .map(p=>({address:p.address,length:roundUp(p.length)}));
    if(mode==='migrate')authority.push({address:WANTED_STORE,length:WANTED_STORE_BYTES});
    return {mode,tableSha256,authority};
  }
  if (hasOriginalTable && tableSha256!==STOCK_WAVESHARE_TABLE_SHA256 && canSwitchFromWanted(release,device)) {
    return {mode:'switch',tableSha256,authority:[
      {address:WANTED_APP,length:roundUp(release.parts[0].length)},
      {address:WANTED_TABLE,length:4096}, {address:WANTED_OTA,length:8192}
    ]};
  }
  return null;
}
async function checkWantedRecoveryTable(ranges,device,wanted) {
  if (wanted.mode==='update') return;
  const data=ranges.find(r=>r.address===WANTED_TABLE)?.before;
  requireThat(data instanceof Uint8Array && await sha256(data)===wanted.tableSha256,'Wanted recovery requires its verified original partition table.');
  // Exact original bytes may be a custom or interrupted layout. Recovery is
  // confined to the release's pinned ranges and rechecks the board bootloader.
  requireThat(data.length===sector,'Incomplete original Waveshare recovery table.');
}

async function checkDualStickRecoveryTable(ranges, device, original) {
  requireThat(/^[a-f0-9]{64}$/.test(original.tableSha256), 'Invalid dual-boot recovery table digest.');
  const table = ranges.find(r => r.address === DUAL_STICK_TABLE)?.before;
  if (!original.migration && !table) return;
  requireThat(table && await sha256(table) === original.tableSha256, 'Dual-boot recovery requires the verified original partition table.');
  protectDualStickStorage(parsePartitions(table, device.flashBytes), ranges.map(r => ({address:r.address,length:r.before.length})),original.switchesToPhoenix);
}

const backupMagic = encoder.encode('BFLASH1\0');
export async function encodeBackup(plan) {
  requireThat(plan.ranges.length>0&&plan.ranges.every(r=>r.before instanceof Uint8Array),'Create a recovery backup first.');
  const ranges = [];
  for (const range of plan.ranges) ranges.push({ address: range.address, length: range.before.length, sha256: await sha256(range.before), md5: md5Hex(range.before) });
  const manifest = encoder.encode(JSON.stringify({ format:1, device:plan.device, release:plan.release, identity:plan.identity, tableSha256:plan.tableSha256, ranges }));
  const bytes = new Uint8Array(12 + manifest.length + ranges.reduce((n,r) => n + r.length, 0));
  bytes.set(backupMagic); new DataView(bytes.buffer).setUint32(8, manifest.length, true); bytes.set(manifest, 12);
  let at = 12 + manifest.length;
  for (const range of plan.ranges) { bytes.set(range.before, at); at += range.before.length; }
  return bytes;
}
export async function decodeBackup(bytes, catalog) {
  requireThat(bytes instanceof Uint8Array && bytes.length >= 12 && bytesToHex(bytes.subarray(0,8)) === bytesToHex(backupMagic), 'Not a flasher recovery file.');
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8,true);
  requireThat(size > 0 && size <= 65536 && 12+size < bytes.length, 'Invalid recovery manifest.');
  const manifest = JSON.parse(decoder.decode(bytes.subarray(12,12+size)));
  const device = catalog.devices.find(d => d.id === manifest.device);
  // A saved recovery file must remain usable after its release leaves the UI.
  const release = [...catalog.releases, ...(catalog.recoveryReleases || [])]
    .find(r => r.id === manifest.release && r.device === manifest.device);
  const alternate = release && device ? voxelFlightAppRange(release,device) : null;
  const usesAlternate = !!alternate && manifest.tableSha256 === voxelFlightTableSha256;
  const wanted = release && device ? wantedRecovery(release,device,manifest.tableSha256,
    Array.isArray(manifest.ranges) && manifest.ranges.some(r=>r.address===WANTED_TABLE)) : null;
  const dualStick = release && device && validateDualStick(release,device);
  const authority = wanted?.authority ?? (usesAlternate ? [alternate] : release && device ? recoveryAuthority(release,device) : []);
  requireThat(manifest.format === 1 && device && release && Array.isArray(manifest.ranges) && manifest.ranges.length > 0 && manifest.ranges.length <= authority.length, 'Unsupported recovery file.');
  validateIdentity(manifest.identity, device);
  let at = 12+size; const used = new Set(); const ranges = [];
  for (const r of manifest.ranges) {
    requireThat(integer(r.address) && integer(r.length) && !used.has(r.address) && authority.some(p => p.address === r.address && p.length === r.length) && (wanted || usesAlternate || permittedRange(device,r.address,r.length) || (isBlackjackStick(release) && r.address === 0x7f0000 && r.length === 0x2000)), 'Recovery file requests an unsupported address.');
    used.add(r.address);
    requireThat(at+r.length <= bytes.length, 'Truncated recovery data.');
    const before = bytes.slice(at,at+r.length); at += r.length;
    requireThat(await sha256(before) === r.sha256 && md5Hex(before) === r.md5, 'Recovery data checksum mismatch.');
    ranges.push({ ...r, before });
  }
  requireThat(at === bytes.length, 'Unexpected recovery data.');
  const plan = { ...manifest, ranges };
  recoveryAuthorities.set(plan,authority);
  if(wanted){
    await checkWantedRecoveryTable(ranges,device,wanted);
    wantedAuthorities.set(plan,wanted);
  }
  const switchesToPhoenix=manifest.tableSha256===DUAL_STICK_TABLE_SHA256&&isStandalonePhoenix(release,device);
  if(dualStick||switchesToPhoenix){
    const original={tableSha256:manifest.tableSha256,migration:switchesToPhoenix||manifest.tableSha256!==DUAL_STICK_TABLE_SHA256,switchesToPhoenix};
    await checkDualStickRecoveryTable(ranges,device,original);
    dualStickAuthorities.set(plan,original);
  }
  return plan;
}

export async function writeRanges(loader, ranges, field, progress = () => {}, listener = () => {}, phase = 'write') {
  requireThat(loader.IS_STUB === true, 'Flash stub is not running.');
  const totalBytes=ranges.reduce((n,r)=>n+r[field].length,0);const offsets=[];let previous=0;
  for(const r of ranges){offsets.push(previous);previous+=r[field].length;observe(listener,{type:'log',source:'FLASH',message:`${phase==='rollback'?'Rollback':phase==='restore'?'Restore':'Write'} ${r.kind||'range'} @ ${hexAddress(r.address)} · ${r[field].length} bytes`});}
  await loader.writeFlash({ fileArray: ranges.map(r => ({ address:r.address, data:r[field] })), flashMode:'keep', flashFreq:'keep', flashSize:'keep', eraseAll:false, compress:true, calculateMD5Hash:md5Hex,
    reportProgress:(i,done,total) => {
      const fraction=Math.max(0,Math.min(1,done/Math.max(total,1)));progress((i+fraction)/ranges.length);
      const r=ranges[i];if(!r)return;
      observe(listener,{type:'progress',phase,label:phase==='rollback'?'Restoring previous firmware':phase==='restore'?'Restoring recovery backup':'Writing flash · compressed transfer',id:`${r.kind||'range'} @ ${hexAddress(r.address)}`,done,total,overallDone:offsets[i]+fraction*r[field].length,overallTotal:totalBytes});
    } });
  let verified=0;
  for (const r of ranges) {
    const id=`${r.kind||'range'} @ ${hexAddress(r.address)}`;
    observe(listener,{type:'progress',phase:'verify',label:phase==='rollback'?'Verifying automatic recovery':phase==='restore'?'Verifying restored flash':'Verifying written flash',id,done:0,total:1,unit:'ranges',overallDone:verified,overallTotal:totalBytes});
    requireThat((await loader.flashMd5sum(r.address,r[field].length)).toLowerCase() === md5Hex(r[field]), 'Final flash verification failed.');
    verified+=r[field].length;
    observe(listener,{type:'log',source:'VERIFY',level:'success',message:`Flash MD5 OK · ${hexAddress(r.address)} · ${r[field].length} bytes`});
    observe(listener,{type:'progress',phase:'verify',label:phase==='rollback'?'Verifying automatic recovery':phase==='restore'?'Verifying restored flash':'Verifying written flash',id,done:1,total:1,unit:'ranges',overallDone:verified,overallTotal:totalBytes});
  }
}
async function writeVerifiedGroups(loader,groups,field,progress,listener,phase,attempt=()=>{}) {
  const total=groups.flat().reduce((n,r)=>n+r[field].length,0);let completed=0;
  for(const group of groups){
    if(!group.length)continue;
    const size=group.reduce((n,r)=>n+r[field].length,0);
    attempt(group);
    await writeRanges(loader,group,field,p=>progress((completed+p*size)/total),event=>{
      if(event.type==='progress'&&typeof event.overallDone==='number'){
        observe(listener,{...event,overallDone:completed+event.overallDone,overallTotal:total});
      }else observe(listener,event);
    },phase);
    completed+=size;
  }
}
// Finish and verify applications and assets before activating boot metadata.
function writeWantedRanges(loader,ranges,field,progress,listener,phase,attempt) {
  return writeVerifiedGroups(loader,[
    ranges.filter(r=>r.address!==WANTED_APP&&r.address!==WANTED_TABLE&&r.address!==WANTED_OTA),
    ranges.filter(r=>r.address===WANTED_APP),
    ranges.filter(r=>r.address===WANTED_TABLE),
    ranges.filter(r=>r.address===WANTED_OTA)
  ],field,progress,listener,phase,attempt);
}
function writeDualStickRanges(loader,ranges,field,progress,listener,phase,attempt) {
  return writeVerifiedGroups(loader,[
    ranges.filter(r=>!isDualStickMetadata(r.address)),
    ranges.filter(r=>r.address===0),
    ranges.filter(r=>r.address===DUAL_STICK_TABLE),
    ranges.filter(r=>r.address===DUAL_STICK_OTA)
  ],field,progress,listener,phase,attempt);
}
function checkPinnedRanges(plan,field,message) {
  const authority=recoveryAuthorities.get(plan);
  const addresses=new Set(plan.ranges.map(r=>r.address));
  requireThat(addresses.size===plan.ranges.length && plan.ranges.every(r=>r[field] instanceof Uint8Array
    && authority?.some(p=>p.address===r.address&&p.length===r[field].length)),message);
}
export async function installTransaction(loader, plan, identify, progress = () => {}, listener = () => {}) {
  observe(listener,{type:'progress',phase:'check',label:'Rechecking device and flash before writing'});
  checkSameDevice(await identify(), plan.identity);
  const wanted=wantedAuthorities.get(plan);
  const dualStick=dualStickAuthorities.get(plan);
  if(wanted)checkPinnedRanges(plan,'after','Invalid Wanted flash ranges.');
  else if(dualStick)checkPinnedRanges(plan,'after','Invalid StickS3 dual-boot flash ranges.');
  else if (plan.device==='waveshare175c' && plan.ranges.some(r=>r.address===voxelFlightAppAddress)) {
    const [range]=plan.ranges;
    const authority=recoveryAuthorities.get(plan);
    requireThat(plan.ranges.length===1 && authority?.length===1
      && authority[0].address===range.address && authority[0].length===range.after.length
      && (range.before instanceof Uint8Array
        ? range.before.length===range.after.length && md5Hex(range.before)===range.md5
        : plan.backupCaptured===false && /^[0-9a-f]{32}$/.test(range.md5))
      && plan.tableSha256===voxelFlightTableSha256,
      'A verified Voxel Flight application plan is required.');
  } else if(plan.device==='waveshare175c'){
    requireThat(plan.ranges.every(r=>permittedRange({id:plan.device,flashBytes:plan.identity.capacity},r.address,r.after.length)),
      'Waveshare install requests an unsupported address.');
  }
  // Detect an unexpected mutation between preparing and writing. No write on failure.
  for (const r of plan.ranges) requireThat((await loader.flashMd5sum(r.address,r.after.length)).toLowerCase() === r.md5, 'Flash changed after preparation. Prepare a new installation.');
  const currentTable = await readVerified(loader,0x8000,sector,()=>{},listener);
  requireThat(await sha256(currentTable) === (dualStick?.tableSha256 ?? plan.tableSha256), 'Partition table changed after preparation.');
  if(wanted)requireThat(wanted.bootMd5===await wantedBootMd5(loader),'Waveshare bootloader changed after preparation.');
  observe(listener,{type:'log',source:'CHECK',level:'success',message:'Same device, prepared ranges and partition table verified. Starting bounded writes.'});
  const attempted=[];
  try {
    const report=p=>progress('Installing',p);
    if(wanted)await writeWantedRanges(loader,plan.ranges.filter(r=>r.address!==WANTED_STORE),'after',report,listener,'write',group=>attempted.push(...group));
    else if(dualStick)await writeDualStickRanges(loader,plan.ranges,'after',report,listener,'write',group=>attempted.push(...group));
    else await writeRanges(loader,plan.ranges,'after',report,listener);
    return { installed:true };
  } catch (error) {
    const recoverable=plan.ranges.every(r=>r.before instanceof Uint8Array);
    observe(listener,{type:'log',source:'FLASH',level:'error',message:`Install failed: ${error.message}. ${recoverable?'Attempting automatic recovery.':'No recovery backup was prepared.'}`});
    if(!recoverable)throw new Error('Installation stopped without a recovery backup. Reconnect in flashing mode and retry the installation. '+error.message);
    try {
      checkSameDevice(await identify(),plan.identity);
      const report=p=>progress('Restoring previous firmware',p);
      if(wanted)await writeWantedRanges(loader,attempted,'before',report,listener,'rollback');
      else if(dualStick)await writeDualStickRanges(loader,attempted,'before',report,listener,'rollback');
      else await writeRanges(loader,plan.ranges,'before',report,listener,'rollback');
      return { installed:false, restored:true, error };
    } catch {
      throw new Error('Installation stopped and automatic recovery could not be verified. Keep the saved recovery file, reconnect in flashing mode and use Restore backup.');
    }
  }
}
export async function restoreTransaction(loader, plan, device, identify, progress = () => {}, listener = () => {}) {
  validateIdentity(plan.identity,device);
  checkSameDevice(await identify(),plan.identity);
  const authority=recoveryAuthorities.get(plan);
  const wanted=wantedAuthorities.get(plan);
  const dualStick=dualStickAuthorities.get(plan);
  const usesAlternate=device.id==='waveshare175c' && authority?.length===1 && authority[0].address===voxelFlightAppAddress;
  if(wanted)checkPinnedRanges(plan,'before','Invalid Wanted flash ranges.');
  if(dualStick)checkPinnedRanges(plan,'before','Invalid StickS3 dual-boot flash ranges.');
  requireThat(plan.ranges.length > 0 && plan.ranges.every(r => authority?.some(p => p.address === r.address && p.length === r.before.length) && (wanted || usesAlternate || permittedRange(device,r.address,r.before.length) || (device.id === 'sticks3' && r.address === 0x7f0000 && r.before.length === 0x2000)) && md5Hex(r.before) === r.md5), 'Invalid recovery ranges.');
  if (usesAlternate) {
    const table=await readVerified(loader,0x8000,sector,()=>{},listener);
    requireThat(await sha256(table)===voxelFlightTableSha256, 'The Voxel Flight partition layout changed. No recovery data was written.');
  }
  if(wanted){
    await checkWantedRecoveryTable(plan.ranges,device,wanted);
    requireThat(allowedWantedBoot(await wantedBootMd5(loader),wanted.tableSha256),'Unrecognized retained Waveshare bootloader. No recovery data was written.');
    const table=await readVerified(loader,WANTED_TABLE,sector,()=>{},listener);
    const digest=await sha256(table);
    const targetDigest=wanted.mode==='switch'?STOCK_WAVESHARE_TABLE_SHA256:WANTED_TABLE_SHA256;
    let damaged=false;
    try{parsePartitions(table,device.flashBytes);}catch{damaged=true;}
    requireThat(digest===wanted.tableSha256 || digest===targetDigest
      || (damaged && wanted.mode!=='update'),'The partition layout changed. No Wanted recovery data was written.');
  }
  if(device.id==='sticks3'){
    const table=await readVerified(loader,DUAL_STICK_TABLE,sector,()=>{},listener);
    let rows;
    try{rows=parsePartitions(table,device.flashBytes);}catch{}
    const digest=await sha256(table);
    if(rows&&hasDualStickLayout(rows))protectDualStickStorage(rows,plan.ranges.map(r=>({address:r.address,length:r.before.length})),
      dualStick?.switchesToPhoenix&&digest===DUAL_STICK_TABLE_SHA256);
    if(dualStick){
      await checkDualStickRecoveryTable(plan.ranges,device,dualStick);
      const target=dualStick.switchesToPhoenix?PHOENIX_STICK_TABLE_SHA256:DUAL_STICK_TABLE_SHA256;
      requireThat(digest===dualStick.tableSha256 || digest===target || (!rows&&dualStick.migration),
        'The partition layout changed. No dual-boot recovery data was written.');
    }
  }
  observe(listener,{type:'log',source:'CHECK',level:'success',message:'Recovery identity, range authority and backup checksums accepted.'});
  // Ordinary recovery also handles prior releases that changed the table itself.
  if(wanted)await writeWantedRanges(loader,plan.ranges,'before',progress,listener,'restore');
  else if(dualStick)await writeDualStickRanges(loader,plan.ranges,'before',progress,listener,'restore');
  else await writeRanges(loader,plan.ranges,'before',progress,listener,'restore');
}
