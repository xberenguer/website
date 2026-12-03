// Real installer UI and all published payload bytes, using an ephemeral signer
// and a simulated USB loader. Never opens a physical serial port.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');
const {chromium}=require(process.env.FLASHER_PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=path.resolve(__dirname,'../..');
 const {md5Hex}=await import('../core.js');
 const {BLACKJACK_WAVESHARE_PARTITIONS}=await import('../blackjack.js');
 const catalog=JSON.parse(await fs.readFile(path.join(root,'flasher/catalog.json')));
 const wanted=JSON.parse(await fs.readFile(path.join(__dirname,'fixtures/wanted-release.json')));
 catalog.projects=catalog.projects.filter(p=>p.id!==wanted.project);
 catalog.projects.push({id:wanted.project,name:'Wanted Dead or a Wild',category:'Games',url:'https://github.com/xberenguer/wanted-dead-or-a-wild'});
 catalog.releases=catalog.releases.filter(r=>r.project!==wanted.project);catalog.releases.push(wanted);
 const table=Buffer.alloc(4096,255);
 for(const [i,r] of BLACKJACK_WAVESHARE_PARTITIONS.entries()){
  const at=i*32;table.writeUInt16LE(0x50aa,at);table[at+2]=r.type;table[at+3]=r.subtype;
  table.writeUInt32LE(r.offset,at+4);table.writeUInt32LE(r.size,at+8);table.fill(0,at+12,at+28);table.write(r.label,at+12);table.writeUInt32LE(r.flags,at+28);
 }
 const end=BLACKJACK_WAVESHARE_PARTITIONS.length*32;table.writeUInt16LE(0xebeb,end);Buffer.from(md5Hex(table.subarray(0,end)),'hex').copy(table,end+16);
 const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
 const rawPublic=publicKey.export({format:'der',type:'spki'}).subarray(-32),fingerprint=crypto.createHash('sha256').update(rawPublic).digest('hex');
 const raw=Buffer.from(JSON.stringify(catalog)),envelope=JSON.stringify({format:1,catalog:raw.toString('base64'),signature:crypto.sign(null,raw,privateKey).toString('base64')});
 const signing=(await fs.readFile(path.join(root,'flasher/signing.js'),'utf8')).replace('044b1a970af958277f4a742b0f4544526406ac99e00575d25f5bbf0b17b28a7a',rawPublic.toString('hex')).replace('34568ae48435426bb68028eb6f3bb338a2cba5115c906a33ca26c3592c31c5d4',fingerprint);
 const appCode=await fs.readFile(path.join(root,'flasher/app.js'),'utf8');
 const coreRevision=appCode.match(/from '\.\/core\.js(\?v=[^']+)'/)[1];
 const serial=`import {md5Hex} from './core.js${coreRevision}';
 const identity={chip:'ESP32-S3',imageChipId:9,capacity:33554432,mac:'12:34:56:78:9a:bc'};
 class Loader{
 constructor(){this.memory=new Uint8Array(33554432).fill(255);this.memory.set(${JSON.stringify([...table])},0x8000);this.IS_STUB=true;this.ESP_READ_FLASH=0xd2;this.packets=[];this.transport={read:async()=>this.packets.shift(),write:async()=>{}};}
 async flashMd5sum(address,length){if(address===0&&length===0x8000)return 'e92f95cea5a574a1e99450ab48c8e1ec';return md5Hex(this.memory.subarray(address,address+length));}
 async checkCommand(name,op,request){if(op!==this.ESP_READ_FLASH)throw Error('Unexpected read');const v=new DataView(request.buffer,request.byteOffset),start=v.getUint32(0,true),size=v.getUint32(4,true),packet=v.getUint32(8,true),bytes=this.memory.slice(start,start+size);this.packets=[];for(let i=0;i<size;i+=packet)this.packets.push(bytes.subarray(i,i+packet));this.packets.push(Uint8Array.from(md5Hex(bytes).match(/../g).map(b=>parseInt(b,16))));return 0;}
 async writeFlash(options){if(options.eraseAll)throw Error('Full erase forbidden');window.__writes.push(options.fileArray.map(p=>p.address));for(const p of options.fileArray){this.memory.set(p.data,p.address);options.reportProgress?.(0,p.data.length,p.data.length);}}
 }
 export class DeviceConnection{
 constructor(){this.loader=window.__loader||(window.__loader=new Loader());}
 async connect(){return identity;}
 async identify(){return identity;}
 async close(reset){if(reset)window.__restarts++;window.__closes++;}
 }`;
 const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
 let unversionedContracts=0;
 const server=http.createServer(async(req,res)=>{try{
  const requestURL=new URL(req.url,'http://localhost');
  if(['/flasher/core.js','/flasher/signing.js','/flasher/release-status.js','/flasher/serial.js'].includes(requestURL.pathname)&&!requestURL.searchParams.has('v'))unversionedContracts++;
  let name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);if(name.endsWith('/'))name+='index.html';let data;
  if(name==='/flasher/catalog.signed.json')data=envelope;
  else if(name==='/flasher/signing.js')data=signing;
  else if(name==='/flasher/serial.js')data=serial;
  else{const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep))throw Error('path');data=await fs.readFile(file);}
  res.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream'});res.end(data);
 }catch{res.writeHead(404);res.end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(()=>{window.__writes=[];window.__restarts=0;window.__closes=0;window.__port={};Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>window.__port,getPorts:async()=>[window.__port]}});});
  const url=`http://127.0.0.1:${server.address().port}/flasher/`;
  await page.goto(url);await page.getByRole('button',{name:'Select Waveshare AMOLED 1.75C'}).click();
  const card=page.locator('article[data-project="wanted-dead-or-a-wild"]');
  assert.equal(await page.locator('[data-project="wanted-dead-or-a-wild"]').filter({has:page.locator('h3')}).count(),1);
  await card.getByRole('button',{name:'View screen for Wanted Dead or a Wild'}).click();
  await page.locator('.device[data-device="waveshare175c"] .project-preview-current[data-project="wanted-dead-or-a-wild"]').waitFor();
  await card.getByRole('button',{name:'Install'}).click();
  await page.locator('#installer').waitFor({state:'visible'});
  assert.equal(await page.locator('#install-title').textContent(),'Wanted Dead or a Wild');
  assert.equal(await page.locator('#release-info li').count(),14);
  await page.locator('#install').click();
  await page.waitForFunction(()=>document.querySelector('#stage').textContent==='Review backup option');
  assert.equal(await page.locator('#progress-value').textContent(),'Paused');
  assert(await page.locator('#backup-offer').isVisible());
  assert.equal(await page.evaluate(()=>window.__writes.length),0);
  await page.locator('#install').click();
  await page.waitForFunction(()=>document.querySelector('#stage').textContent==='Installed & verified',{},{timeout:60000});
  assert.equal(await page.evaluate(()=>window.__restarts),1);
  assert.equal(await page.evaluate(()=>window.__closes),1);
  const writes=await page.evaluate(()=>window.__writes.flat());
  assert.equal(writes.length,14);assert.deepEqual(writes.slice(-2),[0x8000,0x10d000]);
  assert(!writes.includes(0xd60000));assert(!writes.includes(0));
  if(process.env.BROWSER_TEST_OUTPUT){await fs.mkdir(process.env.BROWSER_TEST_OUTPUT,{recursive:true});await page.screenshot({path:path.join(process.env.BROWSER_TEST_OUTPUT,'wanted-installed.png'),fullPage:true});}
  await page.locator('#close-dialog').click();await card.getByRole('button',{name:'Install'}).click();await page.locator('#install').click();
  await page.waitForFunction(()=>document.querySelector('#stage').textContent==='Already up to date',{},{timeout:60000});
  assert.equal(await page.evaluate(()=>window.__writes.flat().length),14);
  assert.equal(await page.evaluate(()=>window.__restarts),2);
  await page.locator('#close-dialog').click();await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.equal(unversionedContracts,0,'Returning browsers must fetch fresh, consistently versioned installer contracts');
  assert.deepEqual(errors,[]);console.log('Wanted UI: complete migration, 14 real payloads, verification, auto restart/disconnect, no-op update, in-photo preview and mobile passed. No physical USB opened.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
