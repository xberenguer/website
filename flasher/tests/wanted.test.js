import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodeBackup, encodeBackup, inspectInstallation, installTransaction, md5Hex,
  prepare, restoreTransaction, roundUp, sha256, validateParts } from '../core.js';
import { validateCatalog } from '../release-status.js';
import { WANTED_APP, WANTED_APP_CAPACITY, WANTED_OTA, WANTED_PARTITIONS, WANTED_PROJECT,
  WANTED_STORE, WANTED_STORE_BYTES, WANTED_TABLE, WANTED_TABLE_SHA256,
  STOCK_WAVESHARE_TABLE_SHA256, wantedSelector } from '../wanted.js';

const catalog = JSON.parse(await readFile(new URL('../catalog.json',import.meta.url)));
const stock = catalog.releases.find(r => r.device==='waveshare175c' && r.project==='stopwatch');
const device = catalog.devices.find(d => d.id===stock.device);
const identity = {chip:'ESP32-S3',imageChipId:9,capacity:device.flashBytes,mac:'12:34:56:78:9a:bc'};
const identify = async () => identity;
const noop = () => {};
const options = {backup:false};
const packageRoot = process.env.WANTED_TEST_PACKAGE;
const published = catalog.releases.find(r=>r.project===WANTED_PROJECT);
let release = published;
if (packageRoot) {
  const {releases:[bundle]} = JSON.parse(await readFile(resolve(packageRoot,'flasher-release.json')));
  release = {...stock,...bundle,id:'wanted-fixture',project:WANTED_PROJECT,
    files:bundle.files.map(f=>({...f,url:`firmware/${f.id}`}))};
}
release ??= JSON.parse(await readFile(new URL('./fixtures/wanted-release.json',import.meta.url)));
const fixture = {...catalog, projects:[...catalog.projects.filter(p=>p.id!==WANTED_PROJECT),
  {id:WANTED_PROJECT,name:'Wanted',category:'Games'}],
  releases:[...catalog.releases.filter(r=>r.project!==WANTED_PROJECT),release]};
const files = new Map();
for(const file of release.files) {
  const path=packageRoot?resolve(packageRoot,file.id):new URL('../'+file.url,import.meta.url);
  files.set(file.id,new Uint8Array(await readFile(path)));
}
const partData = address => files.get(release.parts.find(p=>p.address===address).file);
const fromHex = hex => Uint8Array.from(Buffer.from(hex,'hex'));
const encoder = new TextEncoder();

function partitionTable(rows) {
  const bytes = new Uint8Array(4096).fill(255);
  const view = new DataView(bytes.buffer);
  for(const [i,row] of rows.entries()){
    const at=i*32;
    view.setUint16(at,0x50aa,true);
    bytes[at+2]=row.type;
    bytes[at+3]=row.subtype;
    view.setUint32(at+4,row.offset,true);
    view.setUint32(at+8,row.size,true);
    bytes.fill(0,at+12,at+28);
    bytes.set(encoder.encode(row.label),at+12);
    view.setUint32(at+28,row.flags,true);
  }
  const at=rows.length*32;
  view.setUint16(at,0xebeb,true);
  bytes.set(fromHex(md5Hex(bytes.subarray(0,at))),at+16);
  return bytes;
}
const voxelRows = [
  [1,2,0x9000,0x6000,'nvs'],[1,1,0xf000,0x1000,'phy_init'],
  [0,0,0x10000,0x500000,'factory'],[1,129,0x510000,0x1af0000,'storage']
].map(([type,subtype,offset,size,label])=>({type,subtype,offset,size,label,flags:0}));
const stockTable = partitionTable(stock.partitions);
const voxelTable = partitionTable(voxelRows);
const wantedTable = partData(WANTED_TABLE);

class Stub {
  constructor(table) {
    this.memory=new Uint8Array(device.flashBytes).fill(71);
    this.memory.set(table,WANTED_TABLE);
    this.writes=[];
    this.IS_STUB=true;
    this.ESP_READ_FLASH=0xd2;
    this.bootMd5=table===voxelTable?'e4408f3b729475d4bd8ea51abc1fcd79':'e92f95cea5a574a1e99450ab48c8e1ec';
    this.packets=[];
    this.transport={read:async()=>this.packets.shift(),write:async()=>{}};
  }
  async checkCommand(_name,op,request) {
    assert.equal(op,this.ESP_READ_FLASH);
    const view=new DataView(request.buffer,request.byteOffset);
    const start=view.getUint32(0,true), size=view.getUint32(4,true), packet=view.getUint32(8,true);
    const bytes=this.memory.slice(start,start+size);
    this.packets=[];
    for(let i=0;i<size;i+=packet)this.packets.push(bytes.subarray(i,i+packet));
    this.packets.push(fromHex(md5Hex(bytes)));
    return 0;
  }
  async flashMd5sum(address,length) {
    // A synthetic device reports its own bootloader digest. Keep physical
    // backup bytes out of this public transport fixture.
    if(address===0 && length===WANTED_TABLE)return this.bootMd5;
    return md5Hex(this.memory.subarray(address,address+length));
  }
  async writeFlash(write) {
    assert.equal(write.eraseAll,false);
    this.writes.push(write.fileArray.map(f=>f.address));
    for(const part of write.fileArray){
      this.memory.set(part.data,part.address);
      if(part.address===this.failAt){
        this.failAt=null;
        throw new Error('Synthetic interrupted write');
      }
    }
  }
  seedParts(except=[]) {
    for(const part of release.parts)if(!except.includes(part.address)){
      this.memory.set(files.get(part.file),part.address);
    }
  }
}

test('Wanted catalog grants only its checked Waveshare layout, slices and selector',async()=>{
  validateCatalog(fixture);
  assert.deepEqual(release.partitions,WANTED_PARTITIONS);
  assert.equal(await sha256(wantedTable),WANTED_TABLE_SHA256);
  assert.deepEqual(partData(WANTED_OTA),wantedSelector());
  assert.equal(validateParts(release,device,files).length,14);
  const bad=structuredClone(release);
  bad.parts.find(p=>p.address===0x800000).address=0x9000;
  assert.throws(()=>validateCatalog({...fixture,releases:fixture.releases.map(r=>r===release?bad:r)}),/Wanted firmware slice/);
  assert.throws(()=>validateParts({...stock,wantedLayout:1},device,new Map()),/belongs to Wanted/);
  const corrupted=new Map(files);
  const data=partData(WANTED_OTA).slice();
  data[28]^=1;
  corrupted.set(release.parts.find(p=>p.address===WANTED_OTA).file,data);
  assert.throws(()=>validateParts(release,device,corrupted),/Invalid Wanted OTA0 selector/);
  const app=partData(WANTED_APP).slice();
  app[256]^=1;
  corrupted.set(release.parts.find(p=>p.address===WANTED_OTA).file,partData(WANTED_OTA));
  corrupted.set(release.parts.find(p=>p.address===WANTED_APP).file,app);
  const loader=new Stub(stockTable);
  await assert.rejects(prepare(loader,release,device,identity,corrupted,noop,noop,options),/Wanted operation payload checksum differs/);
  assert.equal(loader.writes.length,0);
});

test('stock migration writes verified payloads before boot metadata and preserves protected spans',async()=>{
  const loader=new Stub(stockTable);
  const protectedSpans=[[0,0x8000],[0x9000,0x10d000],[0x10f000,0x200000],
    [0x770000,0x800000],[0xd60000,0x1000000]];
  const before=await Promise.all(protectedSpans.map(([a,b])=>sha256(loader.memory.subarray(a,b))));
  const inspection=await inspectInstallation(loader,release,device,fixture);
  assert.equal(inspection.reason,'layout');
  assert.equal(inspection.wantedMigration,true);
  assert.equal(inspection.wantedCompatible,true);
  const plan=await prepare(loader,release,device,identity,files,noop,noop,options);
  assert.equal(plan.replacingMap,true);
  assert.equal(plan.backupCaptured,false);
  assert.equal(loader.writes.length,0);
  assert.equal(plan.ranges.length,14);
  const assets=release.parts.filter(p=>p.kind==='assets').map(p=>p.address);
  assert.equal((await installTransaction(loader,plan,identify)).installed,true);
  assert.deepEqual(loader.writes,[assets,[WANTED_APP],[WANTED_TABLE],[WANTED_OTA]]);
  assert.deepEqual(await Promise.all(protectedSpans.map(([a,b])=>sha256(loader.memory.subarray(a,b)))),before);
  for(const p of release.parts){
    const end=p.address+roundUp(p.length);
    assert.ok(loader.memory.subarray(p.address+p.length,end).every(b=>b===71));
  }
  const current=await inspectInstallation(loader,release,device,fixture);
  assert.equal(current.currentProject,WANTED_PROJECT);
  assert.equal(current.wantedLayout,true);
  assert.equal((await prepare(loader,release,device,identity,files,noop,noop,options)).ranges.length,0);
});

test('layout replacement requires a recognized retained bootloader and unchanged device',async()=>{
  const loader=new Stub(voxelTable);
  assert.equal((await inspectInstallation(loader,release,device,fixture)).wantedMigration,true);
  const boot=loader.bootMd5;
  loader.bootMd5='0'.repeat(32);
  const unrecognized=await inspectInstallation(loader,release,device,fixture);
  assert.equal(unrecognized.wantedCompatible,false);
  assert.equal(unrecognized.wantedBootIncompatible,true);
  await assert.rejects(prepare(loader,release,device,identity,files,noop,noop,options),/Unrecognized retained Waveshare bootloader/);
  loader.bootMd5=boot;
  const plan=await prepare(loader,release,device,identity,files,noop,noop,options);
  await assert.rejects(installTransaction(loader,plan,async()=>({...identity,mac:'12:34:56:78:9a:bd'})),/device changed/i);
  loader.bootMd5='0'.repeat(32);
  await assert.rejects(installTransaction(loader,plan,identify),/bootloader changed after preparation/);
  await assert.rejects(prepare(loader,release,device,{...identity,capacity:0x800000},files),/capacity does not match/);
  await assert.rejects(prepare(loader,release,device,{...identity,chip:'ESP32-C3'},files),/Only ESP32-S3/);
  assert.equal(loader.writes.length,0);
});

test('migration backup restores exact custom map bytes and rolls back before activation',async()=>{
  const smallAsset=0x1000000;
  const customTable=partitionTable(voxelRows.map(row=>row.label==='storage'?{...row,label:'other-layout'}:row));
  const loader=new Stub(customTable);
  assert.equal((await inspectInstallation(loader,release,device,fixture)).wantedMigration,true);
  loader.seedParts([WANTED_TABLE,WANTED_OTA,smallAsset]);
  const original=await sha256(loader.memory);
  const plan=await prepare(loader,release,device,identity,files);
  assert.equal(plan.ranges.find(r=>r.address===WANTED_STORE).backupOnly,true);
  const backup=await encodeBackup(plan);
  const restoredPlan=await decodeBackup(backup,fixture);
  const forged=await encodeBackup({...plan,ranges:[...plan.ranges,{address:0x9000,before:new Uint8Array(4096)}]});
  await assert.rejects(decodeBackup(forged,fixture),/unsupported address/i);
  const wrongBase=await encodeBackup({...plan,tableSha256:await sha256(voxelTable)});
  await assert.rejects(decodeBackup(wrongBase,fixture),/verified original partition table/);
  loader.failAt=smallAsset;
  const failed=await installTransaction(loader,plan,identify);
  assert.equal(failed.restored,true);
  assert.deepEqual(loader.writes,[[smallAsset],[smallAsset]]);
  assert.equal(await sha256(loader.memory),original);
  assert.equal((await installTransaction(loader,plan,identify)).installed,true);
  assert.ok(loader.writes.every(group=>!group.includes(WANTED_STORE)));
  // Wanted's game may write this storage after boot. Only explicit restore
  // may write the old bytes captured as part of the selected recovery backup.
  loader.memory.fill(0,WANTED_STORE,WANTED_STORE+WANTED_STORE_BYTES);
  // An interrupted metadata write can leave a corrupt but physically readable table.
  loader.memory[WANTED_TABLE]=0;
  await restoreTransaction(loader,restoredPlan,device,identify);
  assert.equal(await sha256(loader.memory),original);
});

test('known bootloader repairs an erased table with verified stock payloads and bounded writes',async()=>{
  const file=stock.files[0];
  const app=new Uint8Array(await readFile(new URL('../'+file.url,import.meta.url)));
  const signed=new Map([[file.id,app]]);
  const erased=new Uint8Array(4096).fill(255);
  const loader=new Stub(erased);
  const inspection=await inspectInstallation(loader,stock,device,fixture);
  assert.equal(inspection.wantedMigration,true);
  assert.equal(inspection.wantedCompatible,true);
  const changed=app.slice();changed[256]^=1;
  await assert.rejects(prepare(loader,stock,device,identity,new Map([[file.id,changed]])),/payload checksum differs/);
  assert.deepEqual(loader.writes,[]);
  const protectedSpans=[[0,WANTED_TABLE],[0x9000,WANTED_OTA],[WANTED_OTA+8192,WANTED_APP],
    [WANTED_APP+roundUp(app.length),device.flashBytes]];
  const protectedDigests=()=>Promise.all(protectedSpans.map(([a,b])=>sha256(loader.memory.subarray(a,b))));
  const before=await protectedDigests();
  const plan=await prepare(loader,stock,device,identity,signed,noop,noop,options);
  assert.equal(plan.replacingMap,true);
  assert.equal(plan.backupCaptured,false);
  assert.deepEqual(plan.ranges.map(r=>r.address).sort((a,b)=>a-b),[WANTED_TABLE,WANTED_OTA,WANTED_APP]);
  assert.equal((await installTransaction(loader,plan,identify)).installed,true);
  assert.deepEqual(loader.writes,[[WANTED_APP],[WANTED_TABLE],[WANTED_OTA]]);
  assert.equal(await sha256(loader.memory.subarray(WANTED_TABLE,WANTED_TABLE+4096)),STOCK_WAVESHARE_TABLE_SHA256);
  assert.deepEqual(await protectedDigests(),before);
});

test('custom-to-stock repair with an optional backup rolls back failure and can later restore',async()=>{
  const loader=new Stub(partitionTable(voxelRows.map(row=>row.label==='storage'?{...row,label:'custom-data'}:row)));
  const file=stock.files[0];
  const app=new Uint8Array(await readFile(new URL('../'+file.url,import.meta.url)));
  const input=new Map([[file.id,app]]);
  const original=await sha256(loader.memory);
  const plan=await prepare(loader,stock,device,identity,input);
  const decoded=await decodeBackup(await encodeBackup(plan),fixture);
  loader.failAt=WANTED_TABLE;
  const failed=await installTransaction(loader,plan,identify);
  assert.equal(failed.restored,true);
  assert.deepEqual(loader.writes,[[WANTED_APP],[WANTED_TABLE],[WANTED_APP],[WANTED_TABLE]]);
  assert.equal(await sha256(loader.memory),original);
  assert.equal((await installTransaction(loader,plan,identify)).installed,true);
  const installedWrites=loader.writes.length;
  const boot=loader.bootMd5;
  loader.bootMd5='0'.repeat(32);
  await assert.rejects(restoreTransaction(loader,decoded,device,identify),/Unrecognized retained Waveshare bootloader/);
  loader.bootMd5=boot;
  loader.memory.set(wantedTable,WANTED_TABLE);
  await assert.rejects(restoreTransaction(loader,decoded,device,identify),/partition layout changed/);
  assert.equal(loader.writes.length,installedWrites);
  loader.memory.set(stockTable,WANTED_TABLE);
  await restoreTransaction(loader,decoded,device,identify);
  assert.equal(await sha256(loader.memory),original);
});

test('signed stock apps restore the exact factory map and preserve Wanted assets for switching back',async()=>{
  const apps=catalog.releases.filter(r=>r.device===device.id && ['seeder','stopwatch','blackjack'].includes(r.project));
  assert.equal(apps.length,3);
  for(const r of apps){
    const loader=new Stub(wantedTable);
    loader.seedParts();
    const assets=await sha256(loader.memory.subarray(0x770000));
    const file=r.files[0];
    const input=new Map([[file.id,new Uint8Array(await readFile(new URL('../'+file.url,import.meta.url)))]]);
    assert.ok(roundUp(r.parts[0].length)<=WANTED_APP_CAPACITY);
    const inspection=await inspectInstallation(loader,r,device,fixture);
    assert.equal(inspection.wantedLayout,true);
    assert.equal(inspection.reason,'layout');
    assert.equal(inspection.wantedCompatible,true);
    const backup=r.project==='stopwatch';
    const plan=await prepare(loader,r,device,identity,input,noop,noop,{backup});
    assert.equal(plan.replacingMap,true);
    assert.equal((await installTransaction(loader,plan,identify)).installed,true);
    assert.deepEqual(loader.writes,[[WANTED_APP],[WANTED_TABLE],[WANTED_OTA]]);
    assert.equal(await sha256(loader.memory.subarray(WANTED_TABLE,WANTED_TABLE+4096)),STOCK_WAVESHARE_TABLE_SHA256);
    assert.deepEqual(loader.memory.subarray(WANTED_OTA,WANTED_OTA+8192),new Uint8Array(8192).fill(255));
    assert.equal(await sha256(loader.memory.subarray(0x770000)),assets);
    if(backup){
      const saved=await decodeBackup(await encodeBackup(plan),fixture);
      await restoreTransaction(loader,saved,device,identify);
      assert.equal(await sha256(loader.memory.subarray(WANTED_TABLE,WANTED_TABLE+4096)),WANTED_TABLE_SHA256);
      assert.deepEqual(loader.memory.subarray(WANTED_OTA,WANTED_OTA+8192),wantedSelector());
      assert.equal((await installTransaction(loader,plan,identify)).installed,true);
    }
    const returnPlan=await prepare(loader,release,device,identity,files,noop,noop,options);
    assert.deepEqual(returnPlan.ranges.map(r=>r.address).sort((a,b)=>a-b),[WANTED_TABLE,WANTED_OTA,WANTED_APP]);
    assert.equal((await installTransaction(loader,returnPlan,identify)).installed,true);
    assert.equal(await sha256(loader.memory.subarray(WANTED_TABLE,WANTED_TABLE+4096)),WANTED_TABLE_SHA256);
    assert.equal(await sha256(loader.memory.subarray(0x770000)),assets);
    assert.deepEqual(loader.memory.subarray(WANTED_OTA,WANTED_OTA+8192),wantedSelector());
  }
});
