// Isolated Chrome acceptance: real signed catalog/core/UI, simulated USB only.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http');
const {generateKeyPairSync,sign}=require('node:crypto');
const {chromium}=require(process.env.FLASHER_PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=path.resolve(__dirname,'../..');const catalog=JSON.parse(await fs.readFile(path.join(root,'flasher/catalog.json')));
 const {projectRepository}=await import(path.join(root,'flasher/project-directory.js'));
 assert.equal(projectRepository({source:'#old-release'},{url:'https://github.com/example/project'}),'https://github.com/example/project');
 assert.equal(projectRepository({source:'#old-release'},{url:'https://example.com'}),null);
 const waveSeeder=catalog.releases.find(r=>r.project==='seeder'&&r.device==='waveshare175c');
 waveSeeder.voxelFlightLayout=true;
 // Sign the explicitly opted-in fixture with a disposable key limited to this server.
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const fixtureKey=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex');
 const payload=Buffer.from(JSON.stringify(catalog));
 const envelope=JSON.stringify({format:1,catalog:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')});
 const serial=`import {md5Hex} from './core.js';
 const catalog=${JSON.stringify(catalog)};
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const unhex=s=>Uint8Array.from(s.match(/../g).map(x=>parseInt(x,16)));
 function table(rows){const b=new Uint8Array(4096).fill(255),v=new DataView(b.buffer);rows.forEach((r,i)=>{const o=i*32;v.setUint16(o,0x50aa,true);b[o+2]=r.type;b[o+3]=r.subtype;v.setUint32(o+4,r.offset,true);v.setUint32(o+8,r.size,true);b.fill(0,o+12,o+28);b.set(new TextEncoder().encode(r.label),o+12);v.setUint32(o+28,r.flags,true);});const o=rows.length*32;v.setUint16(o,0xebeb,true);b.set(unhex(md5Hex(b.subarray(0,o))),o+16);return b;}
 class Loader{
 constructor(device,release){this.memory=new Uint8Array(device.flashBytes).fill(77);const voxel={parts:[{kind:'application',address:0x10000}],project:'voxel-flight',partitions:[[1,2,0x9000,0x6000,'nvs'],[1,1,0xf000,0x1000,'phy_init'],[0,0,0x10000,0x500000,'factory'],[1,129,0x510000,0x1af0000,'storage']].map(([type,subtype,offset,size,label])=>({type,subtype,offset,size,label,flags:0}))};const prior=window.__voxelFlightLayout?voxel:window.__foreignLayout?catalog.releases.find(r=>r.project==='seeder'&&r.device===device.id):release;this.memory.set(table(prior.partitions),0x8000);const a=prior.parts.find(p=>p.kind==='application').address;this.memory[a]=0xe9;this.memory.set(unhex('3254cdab'),a+32);this.memory.fill(0,a+80,a+112);const names={seeder:'arduino-lib-builder',phoenix:'arduino-lib-builder',blackjack:'stardust-sticks3',stopwatch:'stopwatch-firmware'};this.memory.set(new TextEncoder().encode(window.__unknownApp?'custom-app':names[window.__currentProject||prior.project]),a+80);if(window.__damagedTable)this.memory.fill(0,0x8000,0x9000);this.IS_STUB=true;this.ESP_READ_FLASH=0xd2;this.packets=[];this.transport={read:async()=>this.packets.shift(),write:async()=>{}};}
 async checkCommand(_,op,r){const v=new DataView(r.buffer,r.byteOffset),at=v.getUint32(0,true),n=v.getUint32(4,true),size=v.getUint32(8,true),b=this.memory.slice(at,at+n);window.__readBytes=(window.__readBytes||0)+n;this.packets=[];for(let i=0;i<n;i+=size)this.packets.push(b.slice(i,i+size));this.packets.push(unhex(md5Hex(b)));return 0;}
 async flashMd5sum(at,n){if(this.wrote&&window.__pauseAfterWrite){window.__awaitingVerification=true;await new Promise(r=>window.__continueVerification=()=>{window.__pauseAfterWrite=false;r();});}return md5Hex(this.memory.subarray(at,at+n));}
 async writeFlash(options){window.__writeCalls=(window.__writeCalls||0)+1;window.__writeAddresses=options.fileArray.map(f=>f.address);for(let i=0;i<options.fileArray.length;i++){const f=options.fileArray[i];options.reportProgress(i,0,f.data.length);await wait(70);options.reportProgress(i,Math.floor(f.data.length/2),f.data.length);
 if(window.__failInstall&&!this.failed){this.failed=true;this.memory.set(f.data.subarray(0,Math.floor(f.data.length/2)),f.address);throw Error('Synthetic interrupted write');}
 if(window.__pauseMidWrite){window.__writingPaused=true;await new Promise(r=>window.__continueWrite=()=>{window.__pauseMidWrite=false;r();});}
 await wait(70);this.memory.set(f.data,f.address);options.reportProgress(i,f.data.length,f.data.length);}this.wrote=true;}
 }
 export class DeviceConnection{
   constructor(onEvent){this.onEvent=onEvent;}
   async connect(port,device){
     this.device=device;
     const project=new URL(location.href).searchParams.get('project');
     const release=catalog.releases.find(r=>r.project===project&&r.device===device.id);
     const installed=window.__installedDualBoot?catalog.releases.find(r=>r.project==='blackjack-phoenix-link'&&r.device===device.id):release;
     this.loader=new Loader(device,installed);
     if(window.__alreadyCurrent){
       for(const f of release.files){
         const bytes=new Uint8Array(await (await fetch(f.url)).arrayBuffer());
         for(const part of release.parts.filter(p=>p.file===f.id)){
           this.loader.memory.set(bytes.subarray(part.sourceOffset,part.sourceOffset+part.length),part.address);
         }
       }
     }
     this.onEvent({type:'terminal',text:'Synthetic USB fixture — no physical device',newline:true});
     this.onEvent({type:'terminal',text:'Chip: ESP32-S3',newline:true});
     return this.identify();
   }
   async identify(){return {chip:'ESP32-S3',imageChipId:9,capacity:this.device.flashBytes,mac:'12:34:56:78:9a:bc'};}
   async close(reset){
     (window.__disconnects??=[]).push(reset);
     if(window.__holdClose){
       this.onEvent({type:'progress',phase:'check',label:'Late USB event'});
       await new Promise(r=>window.__finishClose=()=>{window.__holdClose=false;r();});
     }
     if(window.__restartFails&&reset)throw Error('Synthetic reset failure');
   }
 }

 `;
 const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.bin':'application/octet-stream'};
 const server=http.createServer(async(req,res)=>{try{let name=new URL(req.url,'http://localhost').pathname;if(name.endsWith('/'))name+='index.html';const file=path.resolve(root,'.'+decodeURIComponent(name));assert(file.startsWith(root+path.sep));let data=name==='/flasher/serial.js'?serial:await fs.readFile(file);
 if(name==='/flasher/catalog.signed.json')data=envelope;
 if(name==='/flasher/signing.js')data=data.toString().replace(/(const TRUSTED_RELEASE_KEY = ')[0-9a-f]{64}/, (_,prefix)=>prefix+fixtureKey);
 if(name==='/flasher/index.html')data=data.toString().replace('<span class="eyebrow">USB INSTALLER</span>','<span class="eyebrow">SIMULATED USB TEST · NO DEVICE CONNECTED</span>');
 res.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream'});res.end(data);}catch(e){res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
 const out=process.env.BROWSER_TEST_OUTPUT;if(out)await fs.mkdir(out,{recursive:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:940}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(()=>{
   const port={};
   window.__portRequests=0;
   Object.defineProperty(navigator,'serial',{value:{
     getPorts:async()=>[port],
     requestPort:async()=>{window.__portRequests++;return port;}
   }});
   window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async bytes=>{window.__savedBackupBytes=bytes.length;},close:async()=>{}})});
   window.__pauseMidWrite=false;window.__pauseAfterWrite=false;
   const interval=window.setInterval;
   window.__intervals={};
   window.setInterval=(callback,delay,...args)=>{
    window.__intervals[delay]=()=>callback(...args);
    return interval(callback,delay,...args);
   };
  });
  const origin=`http://127.0.0.1:${server.address().port}`;
  await page.goto(origin+'/flasher/');
  const roundPicker=page.locator('#devices button[aria-label="Select Waveshare AMOLED 1.75C"]');
  const currentPreview=picker=>picker.locator('.project-preview-current');
  const waitPreview=(picker,project)=>picker.locator(`.project-preview-current[data-project="${project}"]`).waitFor();
  async function switchWithDelayedImage(pattern,picker,from,to,select){
   let releaseImage;
   const gate=new Promise(resolve=>{releaseImage=resolve;});
   await page.route(pattern,async route=>{await gate;await route.continue();});
   try{
    await select();
    const pending=picker.locator(`.project-preview-pending[data-project="${to}"]`);
    await pending.waitFor({state:'attached'});
    assert.equal(await pending.evaluate(image=>getComputedStyle(image).opacity),'0');
    assert.equal(await currentPreview(picker).getAttribute('data-project'),from);
    releaseImage();
    await waitPreview(picker,to);
   }finally{
    releaseImage();
    await page.unroute(pattern);
   }
  }
  await roundPicker.focus();
  await roundPicker.press('Enter');
  assert.equal(await roundPicker.evaluate(button=>document.activeElement===button),true);
  const wantedCard=page.locator('#projects > [data-project="wanted-dead-or-a-wild"]');
  assert.equal(await wantedCard.getByRole('link',{name:'View on GitHub',exact:true}).getAttribute('href'),'https://github.com/xberenguer/wanted-dead-or-a-wild');
  const stickPicker=page.locator('#devices button[aria-label="Select M5Stack StickS3"]');
  await Promise.all([waitPreview(roundPicker,'seeder'),waitPreview(stickPicker,'seeder')]);
  const originalViewBox=await currentPreview(roundPicker).getAttribute('viewBox');
  const scenicCard=page.locator('.project').filter({has:page.getByRole('heading',{name:'Scenic Flight',exact:true})});
  const previewButton=scenicCard.getByRole('button',{name:'View screen for Scenic Flight'});
  const installer=page.locator('#installer');
  const repository=scenicCard.getByRole('link',{name:'View on GitHub',exact:true});
  assert.equal(await repository.getAttribute('href'),'https://github.com/xberenguer/scenic-flight');
  await repository.scrollIntoViewIfNeeded();
  assert.equal(await repository.evaluate(link=>{
   const rect=link.getBoundingClientRect();
   return document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest('a')===link;
  }),true);
  const idleBorder=await scenicCard.evaluate(card=>getComputedStyle(card).borderColor);
  await scenicCard.hover();
  await page.waitForFunction(initial=>getComputedStyle(document.querySelector('.project-has-preview:hover')).borderColor!==initial,idleBorder);
  await switchWithDelayedImage('**/images/previews/scenic-flight-waveshare175c.webp*',roundPicker,'seeder','scenic-flight',()=>scenicCard.click({position:{x:40,y:35}}));
  assert.equal(await installer.isHidden(),true);
  assert.equal(await roundPicker.getByRole('img',{name:/Waveshare.*Scenic Flight/}).count(),1);
  assert.equal(await currentPreview(roundPicker).locator('clipPath circle').getAttribute('r'),'233');
  assert.equal(await currentPreview(roundPicker).getAttribute('viewBox'),originalViewBox);
  assert.equal(await roundPicker.locator('.device-text strong').textContent(),'Waveshare AMOLED 1.75C');
  assert.equal(await roundPicker.locator('.device-image').count(),1);
  assert.equal(await currentPreview(stickPicker).getAttribute('data-project'),'seeder');
  assert.equal(await previewButton.getAttribute('aria-pressed'),'true');
  if(out)await page.locator('#devices').screenshot({path:path.join(out,'scenic-flight-preview.png')});
  await previewButton.scrollIntoViewIfNeeded();
  await previewButton.focus();
  await page.evaluate(()=>scrollTo({top:scrollY,behavior:'instant'}));
  const previewTop=await previewButton.evaluate(button=>button.getBoundingClientRect().top);
  await previewButton.press('Space');
  assert.equal(await currentPreview(roundPicker).getAttribute('data-project'),'scenic-flight');
  assert.equal(await previewButton.evaluate(button=>button.getBoundingClientRect().top),previewTop);
  assert.equal(await previewButton.evaluate(button=>document.activeElement===button),true);
  await page.evaluate(()=>window.__intervals[60000]());
  await page.evaluate(()=>window.__intervals[300000]());
  assert.equal(await previewButton.evaluate(button=>document.activeElement===button),true);
  await scenicCard.getByRole('button',{name:'Install…',exact:true}).click();
  await installer.waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>window.__portRequests),0);
  assert.equal(await page.locator('#install-title').textContent(),'Scenic Flight');
  const popup=await installer.boundingBox();
  assert(popup.x>0&&popup.y>0&&popup.x+popup.width<1280);
  await page.locator('#close-dialog').click();
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await previewButton.click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(out)await page.locator('#devices').screenshot({path:path.join(out,'scenic-flight-preview-mobile.png')});
  await page.getByRole('button',{name:'View screen for Seeder',exact:true}).click();
  await waitPreview(roundPicker,'seeder');
  assert.match(await currentPreview(roundPicker).locator('.project-preview-amoled').evaluate(image=>getComputedStyle(image).filter),/saturate\(0\.76\)/);
  await page.getByRole('button',{name:'Select M5Stack StickS3'}).click();
  assert.equal(await wantedCard.count(),0);
  const phoenixCard=page.locator('.project').filter({has:page.getByRole('heading',{name:'Phoenix Link',exact:true})});
  await switchWithDelayedImage('**/images/previews/phoenix-sticks3-render.webp*',stickPicker,'seeder','phoenix',()=>phoenixCard.click({position:{x:40,y:35}}));
  assert.equal(await stickPicker.locator('.device-text strong').textContent(),'M5Stack StickS3');
  const stickRender=currentPreview(stickPicker).locator('.project-preview-stick-render');
  assert.match(await stickRender.getAttribute('href'),/\/phoenix-sticks3-render\.webp\?/);
  if(catalog.releases.some(r=>r.project==='blackjack-phoenix-link'&&r.device==='sticks3')){
   const dualCard=page.locator('#projects > [data-project="blackjack-phoenix-link"]');
   const [image]=await Promise.all([
    page.waitForResponse(response=>response.url().includes('/blackjack-phoenix-link-sticks3-render.webp?')),
    dualCard.click({position:{x:40,y:35}}),
   ]);
   assert.equal(image.ok(),true);
   await waitPreview(stickPicker,'blackjack-phoenix-link');
   assert.match(await stickRender.getAttribute('href'),/\/blackjack-phoenix-link-sticks3-render\.webp\?/);
   assert.equal(await installer.isHidden(),true);
   if(out)await stickPicker.screenshot({path:path.join(out,'blackjack-phoenix-link-preview.png')});
   await page.getByRole('button',{name:'View screen for Phoenix Link',exact:true}).click();
   await waitPreview(stickPicker,'phoenix');
  }
  assert.equal(await stickRender.evaluate(image=>getComputedStyle(image).filter),'none');
  assert.equal(await currentPreview(roundPicker).getAttribute('data-project'),'seeder');
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.equal(await page.evaluate(()=>window.__portRequests),0);
  if(out)await page.locator('#devices').screenshot({path:path.join(out,'phoenix-in-device-photo.png')});
  const stickBlackjack=page.getByRole('button',{name:'View screen for Blackjack Trainer',exact:true});
  await stickBlackjack.click();
  await waitPreview(stickPicker,'blackjack');
  assert.match(await stickRender.getAttribute('href'),/\/blackjack-sticks3-render\.webp\?/);
  await page.getByRole('button',{name:'View screen for Seeder',exact:true}).click();
  await waitPreview(stickPicker,'seeder');
  assert.match(await stickRender.getAttribute('href'),/\/seeder-sticks3-render\.webp\?/);
  if(out)await page.locator('#devices').screenshot({path:path.join(out,'seeder-preview-mobile.png')});
  await page.route('**/images/previews/blackjack-sticks3-render.webp*',route=>route.abort());
  await stickBlackjack.click();
  await page.waitForFunction(()=>document.getElementById('preview-status').textContent==='Screen preview unavailable.');
  assert.match(await stickRender.getAttribute('href'),/\/seeder-sticks3-render\.webp\?/);
  assert.equal(await stickBlackjack.getAttribute('aria-pressed'),'false');
  await page.unroute('**/images/previews/blackjack-sticks3-render.webp*');
  await page.setViewportSize({width:1280,height:940});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const fallback=await page.evaluate(async()=>{
   const {renderProjectPreview,hasProjectPreview}=await import('./project-preview.js?v=20261129.9');
   const board={id:'sticks3',name:'Example',image:'images/devices.png',viewBox:'0 0 100 100'};
   const missing=renderProjectPreview(board);
   const unknown=renderProjectPreview({...board,id:'future-device'},{project:'unknown',device:'future-device'});
   return [hasProjectPreview(undefined),missing.querySelectorAll('image').length,unknown.querySelectorAll('foreignObject').length];
  });
  assert.deepEqual(fallback,[false,1,0]);
  await roundPicker.click();
  await page.route('**/images/previews/stopwatch-waveshare175c.webp*',route=>route.abort());
  await page.getByRole('button',{name:'View screen for Scenic Flight',exact:true}).click();
  await waitPreview(roundPicker,'scenic-flight');
  await page.getByRole('button',{name:'View screen for Stopwatch',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('preview-status').textContent==='Screen preview unavailable.');
  assert.equal(await currentPreview(roundPicker).getAttribute('data-project'),'scenic-flight');
  assert.equal(await page.getByRole('button',{name:'View screen for Stopwatch',exact:true}).getAttribute('aria-pressed'),'false');
  await page.unroute('**/images/previews/stopwatch-waveshare175c.webp*');
  const withdrawn=structuredClone(catalog);
  withdrawn.devices=withdrawn.devices.filter(d=>d.id!=='waveshare175c');
  withdrawn.releases=withdrawn.releases.filter(r=>r.device!=='waveshare175c');
  withdrawn.recoveryReleases=(withdrawn.recoveryReleases||[]).filter(r=>r.device!=='waveshare175c');
  const withdrawnBytes=Buffer.from(JSON.stringify(withdrawn));
  await page.route('**/catalog.signed.json',route=>route.fulfill({json:{format:1,catalog:withdrawnBytes.toString('base64'),signature:sign(null,withdrawnBytes,privateKey).toString('base64')}}));
  await page.evaluate(()=>window.__intervals[300000]());
  assert.equal(await page.locator('#projects .project').count(),0);
  assert.equal(await page.locator('#selection-label').textContent(),'');
  await page.unroute('**/catalog.signed.json');
  await page.goto(origin+'/flasher/?project=blackjack');
  await page.getByText('Choose a device above for Blackjack Trainer.',{exact:true}).waitFor();
  assert.equal(await installer.isHidden(),true);
  await page.goto(origin+'/flasher/?project=blackjack&device=waveshare175c');
  await installer.waitFor({state:'visible'});
  assert.match(await page.locator('#install-subtitle').textContent(),/Waveshare/);
  assert.equal(await roundPicker.getAttribute('aria-pressed'),'true');
  async function choose(r){
   await page.goto(origin+'/flasher/?project='+r.project+'&device='+r.device);await page.locator('#installer').waitFor({state:'visible'});
   const d=catalog.devices.find(d=>d.id===r.device);
   if(!(await page.locator('#install-subtitle').textContent()).includes(d.name)){
    await page.locator('#close-dialog').click();await page.getByRole('button',{name:'Select '+d.name,exact:true}).click();
    const project=catalog.projects.find(p=>p.id===r.project);await page.locator('#projects .project').filter({has:page.getByRole('heading',{name:project.name,exact:true})}).getByRole('button',{name:'Install…',exact:true}).click();
   }
   assert.deepEqual((await page.locator('#install-steps li').allTextContents()).map(s=>s.trim().replace(/\s+/g,' ')),['1 Connect','2 Flash','3 Verify']);
   assert.equal(await page.locator('#installer-advanced').getAttribute('open'),null);
  }
  async function settled(title){await page.waitForFunction(t=>document.getElementById('stage').textContent===t,title,{timeout:90000});}
  const install=page.locator('#install');
  const advanced=page.locator('#installer-advanced');
  const close=page.locator('#close-dialog');
  const blackjack=catalog.releases.find(r=>r.project==='blackjack');
  const stopwatch=catalog.releases.find(r=>r.project==='stopwatch');
  const scenic=catalog.releases.find(r=>r.project==='scenic-flight');
  for(const r of catalog.releases.filter(r=>r!==scenic)){
   await choose(r);
   assert.equal(await install.textContent(),'Install firmware');
   assert.equal(await install.isEnabled(),true);
   assert.equal(await page.locator('#backup-offer').isHidden(),true);
   if(out&&r.project==='phoenix'){
    await page.screenshot({path:path.join(out,'flasher-one-click-ready.png'),animations:'disabled'});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(out,'flasher-one-click-ready-mobile.png'),animations:'disabled'});
    await page.setViewportSize({width:1280,height:940});
   }
   if(r===blackjack)await page.evaluate(()=>{window.__pauseMidWrite=true;window.__pauseAfterWrite=true;});
   await install.click();
   if(r===blackjack){
    await page.waitForFunction(()=>window.__writingPaused);
    assert.equal(await page.locator('#progress-value').textContent(),'50%');
    assert.equal(await close.isDisabled(),true);
    if(out)await page.screenshot({path:path.join(out,'flasher-one-click-writing.png')});
    const download=await Promise.all([page.waitForEvent('download'),page.locator('#download-log').click()]);
    assert.match(download[0].suggestedFilename(),/activity\.txt$/);
    await page.evaluate(()=>window.__continueWrite());
    await page.waitForFunction(()=>window.__awaitingVerification);
    assert.equal(await page.locator('#stage').textContent(),'Verifying firmware');
    assert.equal(await page.locator('#progress-value').textContent(),'0%');
    assert.equal(await page.evaluate(()=>window.__disconnects),undefined);
    await page.evaluate(()=>window.__continueVerification());
   }
   await settled('Installed & verified');
   assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
   assert.equal(await page.evaluate(()=>window.__portRequests),1);
   assert.equal(await page.evaluate(()=>window.__savedBackupBytes),undefined);
   assert.ok(await page.evaluate(()=>window.__readBytes<65536));
   assert.deepEqual(await page.locator('#install-steps li').evaluateAll(rows=>rows.map(row=>row.dataset.state)),['done','done','done']);
   assert.equal(await install.isHidden(),true);
   assert.equal(await advanced.getAttribute('open'),null);
   if(r===blackjack){
    await page.setViewportSize({width:390,height:844});
    await page.locator('#activity-log').scrollIntoViewIfNeeded();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(out)await page.screenshot({path:path.join(out,'flasher-one-click-mobile.png')});
    await page.setViewportSize({width:1280,height:940});
   }
   await close.click();
  }

  // A known port can be reused within this tab. A no-op still restarts and disconnects.
  await choose(stopwatch);
  await page.evaluate(()=>{window.__alreadyCurrent=true;});
  await install.click();
  await settled('Already up to date');
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
  assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
  await close.click();
  await page.locator('#projects .project').filter({has:page.getByRole('heading',{name:'Stopwatch',exact:true})}).getByRole('button',{name:'Install…',exact:true}).click();
  await install.click();
  await settled('Already up to date');
  assert.equal(await page.evaluate(()=>window.__portRequests),1);
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true,true]);

  // Advanced can connect and back up before any write, then recover a failed install.
  await choose(blackjack);
  await advanced.locator('summary').first().click();
  await page.locator('#prepare').click();
  await settled('Backup ready');
  assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
  await page.locator('#save').click();
  await settled('Backup saved');
  assert(await page.evaluate(()=>window.__savedBackupBytes>3000000));
  await page.evaluate(()=>{window.showSaveFilePicker=undefined;});
  const backupDownload=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]);
  const backupPath=await backupDownload[0].path();
  assert.match(backupDownload[0].suggestedFilename(),/recovery\.bflash$/);
  await page.evaluate(()=>{window.__failInstall=true;});
  await install.click();
  await settled('Previous firmware restored');
  assert.equal(await page.evaluate(()=>window.__writeCalls),2);
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
  await page.evaluate(()=>{window.__failInstall=false;window.__damagedTable=true;});
  await page.locator('#backup-file').setInputFiles(backupPath);
  await page.waitForFunction(()=>document.getElementById('install-title').textContent==='Restore previous firmware');
  await page.locator('#restore').click();
  await settled('Backup restored');
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true,true]);

  // An unverified write releases USB without rebooting into unverified firmware.
  await choose(blackjack);
  await page.evaluate(()=>{window.__failInstall=true;});
  await install.click();
  await settled('Installation stopped');
  await page.waitForFunction(()=>document.getElementById('activity-log').textContent.includes('without a recovery backup'));
  assert.equal(await page.evaluate(()=>window.__writeCalls),1);
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[false]);
  assert.equal(await install.textContent(),'Try again');
  await page.evaluate(()=>{window.__failInstall=false;window.__restartFails=true;});
  await install.click();
  await settled('Restart needed');
  assert.equal(await page.locator('#progress-value').textContent(),'100%');
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[false,true]);

  // Compatible project replacements are one-click. A layout change pauses for a backup offer.
  await choose(stopwatch);
  await page.evaluate(()=>{window.__currentProject='seeder';});
  await install.click();
  await settled('Installed & verified');
  await page.waitForFunction(()=>document.getElementById('activity-log').textContent.includes('replaces a different application'));
  await choose(blackjack);
  await page.evaluate(()=>{window.__foreignLayout=true;});
  await install.click();
  await settled('Review backup option');
  assert.equal(await page.locator('#progress-value').textContent(),'Paused');
  assert.equal(await page.locator('#progress').isHidden(),true);
  assert.equal(await page.locator('#offer-backup').isEnabled(),true);
  assert.equal(await page.locator('#backup-offer-title').textContent(),'Storage layout will change');
  assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
  assert.equal(await install.textContent(),'Install without backup');
  await install.click();
  await settled('Installed & verified');
  assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
  assert.equal(await page.evaluate(()=>window.__savedBackupBytes),undefined);

  if(catalog.releases.some(r=>r.project==='blackjack-phoenix-link')){
   const phoenix=catalog.releases.find(r=>r.project==='phoenix');
   await choose(phoenix);
   await page.evaluate(()=>{window.__installedDualBoot=true;});
   await install.click();
   await settled('Review backup option');
   assert.match(await page.locator('#backup-offer-message').textContent(),/reuses space reserved for Blackjack session recovery/);
   assert.equal(await install.textContent(),'Install without backup');
   assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
   await install.click();
   await settled('Installed & verified');
   assert.equal(await page.evaluate(()=>window.__writeCalls),4);
   assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
   await page.waitForFunction(()=>document.getElementById('activity-log').textContent.includes('Flash MD5 OK · 0x670000'));
  }

  // The verified alternate layout retains its saved-backup requirement.
  for(const r of [waveSeeder,scenic].filter(Boolean)){
   await choose(r);
   await page.evaluate(()=>{window.__voxelFlightLayout=true;});
   await install.click();
   await settled('Review backup option');
   assert.equal(await page.locator('#backup-offer-title').textContent(),'Voxel Flight layout detected');
   assert.equal(await install.isDisabled(),true);
   await page.locator('#offer-backup').click();
   await settled('Backup ready');
   assert.equal(await install.isDisabled(),true);
   await page.locator('#offer-backup').click();
   await settled('Backup saved');
   await install.click();
   await settled('Installed & verified');
   assert.deepEqual(await page.evaluate(()=>window.__writeAddresses),[0x10000]);
   assert.deepEqual(await page.evaluate(()=>window.__disconnects),[true]);
  }

  await choose(stopwatch);
  await page.evaluate(()=>{window.__voxelFlightLayout=true;});
  await install.click();
  await settled('Unsupported partition layout');
  assert.equal(await page.locator('#progress-value').textContent(),'Stopped');
  assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
  assert.doesNotMatch(await page.locator('#activity-log').textContent(),/Downloading firmware/);

  // An unrecognized table reports the error before USB cleanup. A stalled
  // native close cannot leave the inspector running or permit overlapping USB.
  await choose(blackjack);
  await page.evaluate(()=>{window.__damagedTable=true;window.__holdClose=true;});
  await install.click();
  await page.waitForFunction(()=>window.__finishClose);
  assert.equal(await page.locator('#stage').textContent(),'Unsupported partition layout');
  assert.equal(await page.locator('#progress-value').textContent(),'Stopped');
  assert.equal(await page.locator('#progress').isHidden(),true);
  assert.equal(await page.locator('#activity-state').textContent(),'Stopped');
  assert.match(await page.locator('#status').textContent(),/No flash was written/);
  await page.waitForFunction(()=>!document.getElementById('close-dialog').disabled);
  assert.match(await page.locator('#status').textContent(),/Unplug your device/);
  await install.click();
  await settled('USB is still closing');
  assert.equal(await page.evaluate(()=>window.__portRequests),1);
  assert.equal(await page.evaluate(()=>window.__writeCalls),undefined);
  await page.evaluate(()=>{window.__finishClose();window.__damagedTable=false;});
  await install.click();
  await settled('Installed & verified');
  assert.deepEqual(errors,[]);
  console.log('PASS actual Chrome: one-click compatible installs, verified restart and disconnect, known port reuse, no-op update, recovery, layout backup gates, failed write and reset handling, progress and log export. Simulated USB only.');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
