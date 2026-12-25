// Synthetic firmware reuses the stock test harness's partition table.
import assert from 'node:assert/strict';
import { validateCatalog } from '../../release-status.js';
import { sha256, inspectInstallation, validateParts, prepare, encodeBackup,
  decodeBackup, installTransaction, restoreTransaction } from '../../core.js';

export const project = {
  id:'blackjack-blood', name:'Blackjack Trainer in Blood', category:'Training',
  url:'https://github.com/xberenguer/blackjack-trainer-blood'
};

export function bloodRow(stock) {
  const row = structuredClone(stock);
  const rename = id => id.replace(/^blackjack-/, 'blackjack-blood-');
  row.project = project.id;
  row.id = rename(row.id);
  row.source = project.url + '/tree/' + '1'.repeat(40);
  const manual = row.device === 'sticks3' ? 'Install' : 'Waveshare';
  row.manual = `${project.url}/blob/v${row.version}/docs/${manual}.md`;
  for (const file of row.files) {
    file.id = rename(file.id);
    file.url = 'firmware/' + file.id;
  }
  for (const part of row.parts) part.file = rename(part.file);
  return row;
}

export async function checkBlood(loader, catalog, stock, originals, device, identity) {
  const row = bloodRow(stock);
  const stick = device.id === 'sticks3';
  const app = originals.get(stock.files[0].id).slice();
  const setName = (at,s) => app.set(new TextEncoder().encode(s.padEnd(32,'\0')),at);
  app.set(stick ? [0,0x3f] : [2,0x5f], 2);
  app[23] = 1;
  setName(48,row.version+'-blood');
  setName(80,'bj-blood-'+device.id);
  const files = new Map([[row.files[0].id,app]]);
  if (stick) {
    const merged = originals.get(stock.files[1].id).slice();
    merged.set(app,0x10000);
    files.set(row.files[1].id,merged);
  }
  for (const file of row.files) file.sha256 = await sha256(files.get(file.id));
  const combined = {
    ...catalog,
    projects: [...catalog.projects.filter(p=>p.id!==project.id),project],
    releases: [...catalog.releases.filter(r=>r.project!==project.id),row],
    recoveryReleases: (catalog.recoveryReleases||[]).filter(r=>r.project!==project.id)
  };
  validateCatalog(combined);
  assert.throws(()=>validateParts({...row,project:'blackjack'},device,files));
  assert.throws(()=>validateParts({...stock,project:project.id},device,originals));
  for (const byte of [2,3,23,48,80,111]) {
    app[byte]^=1;
    if(stick)files.get(row.files[1].id)[0x10000+byte]^=1;
    assert.throws(()=>validateParts(row,device,files));
    app[byte]^=1;
    if(stick)files.get(row.files[1].id)[0x10000+byte]^=1;
  }
  const address = stick ? 0x10000 : 0x200000;
  const previous = loader.memory.slice(address,address+4096);
  const plan = await prepare(loader,row,device,identity,files);
  assert.deepEqual(plan.ranges.map(r=>r.address),[address]);
  const backup = await decodeBackup(await encodeBackup(plan),combined);
  assert.equal((await installTransaction(loader,plan,async()=>identity)).installed,true);
  assert.deepEqual(loader.writes,[[address]]);
  assert.equal((await inspectInstallation(loader,row,device,combined)).reason,null);
  assert.equal((await inspectInstallation(loader,stock,device,combined)).reason,'project');
  assert.equal((await prepare(loader,row,device,identity,files)).ranges.length,0);
  await restoreTransaction(loader,backup,device,async()=>identity);
  assert.deepEqual(loader.memory.slice(address,address+4096),previous);
  return {row,files};
}
