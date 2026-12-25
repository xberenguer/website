"""Strict multi-device Blackjack release adapter; no device data is an input."""
import copy
import re

CONTRACT = 'blackjack-sticks3-v1'
BOOT_BYTES = 15104
BOOT_SHA = '1776e4dd896a69d0a5c2e79957b0e2a88aa4129b1381d6478683515a1f6af343'
OTA_SHA = 'f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0'
PARTITIONS = [dict(type=t,subtype=s,offset=o,size=n,label=l,flags=0) for t,s,o,n,l in [
 (1,2,0x9000,0x5000,'nvs'),(1,0,0xe000,0x2000,'otadata'),(0,16,0x10000,0x600000,'app0'),
 (1,130,0x610000,0x160000,'reserved'),(1,65,0x770000,0x80000,'rustresume'),(1,64,0x7f0000,0x2000,'rustsave')]]
PROJECT = dict(id='blackjack',name='Blackjack Trainer',category='Training',url='https://github.com/xberenguer/blackjack-trainer')


BLOOD_REPO = 'xberenguer/blackjack-trainer-blood'
BLOOD_PROJECT = dict(id='blackjack-blood',name='Blackjack Trainer in Blood',
                     category='Training',url='https://github.com/'+BLOOD_REPO)
BLOOD_PREFIX_SHA = 'b691f9681933cdc227e9dc18d85de32e5eb2de4c690d961d99edcbd2cc3820db'


def check_descriptor(S, app, project, device, ver):
    S.need(app[32:36] == bytes.fromhex('3254cdab'), 'Missing Blackjack descriptor')
    if project == BLOOD_PROJECT['id']:
        mode = bytes.fromhex('003f' if device == 'sticks3' else '025f')
        S.need(app[2:4] == mode and app[23] == 1 and
               app[48:80] == (ver+'-blood').encode().ljust(32,b'\0') and
               app[80:112] == ('bj-blood-'+device).encode().ljust(32,b'\0'),
               'Blood image version, project or device differs')
    else:
        S.need(app[48:80].split(b'\0',1)[0] == ver.encode(), 'Blackjack embedded version differs')


def parts(app, install, size):
    return [dict(file=f,sourceOffset=s,length=n,address=a,kind=k) for f,s,n,a,k in [
      (install,0,0x8000,0,'bootloader'),(install,0x8000,0x1000,0x8000,'partitions'),
      (install,0xe000,0x2000,0xe000,'ota'),(app,0,size,0x10000,'application')]]


WAVESHARE_CONTRACT = 'blackjack-waveshare175c-v1'
WAVESHARE_MAX_APP = 0x570000
WAVESHARE_PARTITIONS = [dict(type=t,subtype=s,offset=o,size=n,label=l,flags=0) for t,s,o,n,l in [
 (1,2,0x9000,0x32000,'nvsfactory'),(1,2,0x3b000,0xd2000,'nvs'),
 (1,0,0x10d000,0x2000,'otadata'),(1,1,0x10f000,0x1000,'phy_init'),
 (1,130,0x110000,0xf0000,'model'),(0,0,0x200000,0x600000,'factory'),
 (1,130,0x800000,0x800000,'storage')]]


def waveshare_parts(app, size):
    return [dict(file=app,sourceOffset=0,length=size,address=0x200000,kind='application')]


def stick_payload(S, meta, provider, row, ver, project):
    need=S.need
    fs=row.get('files');need(isinstance(fs,list) and len(fs) == 2,'Blackjack requires exactly two files')
    expected=[project+'-sticks3-app.bin',project+'-sticks3-install.bin']
    need([f.get('id') for f in fs] == expected and all(f.get('url') == f['id'] for f in fs),'Blackjack filenames differ')
    data={};assets=[]
    for f in fs:
        b,a=S.asset_bytes(provider,meta,f['id'],0x610000)
        need(type(f.get('bytes')) is int and f['bytes'] == len(b) and f.get('sha256') == S.sha(b),'Blackjack manifest firmware hash/size differs')
        data[f['id']]=b;assets.append((a,b))
    app,merged=[data[n] for n in expected]
    need(256 < len(app) <= 0x600000 and len(merged) == 0x10000+len(app) and merged[0x10000:] == app,'Blackjack app/install payloads differ')
    need(S.equal(row.get('parts'),parts(*expected,len(app))) and S.equal(row.get('partitions'),PARTITIONS),'Blackjack flash layout differs')
    end=S.image(app,0,len(app),0x800000)
    need(all(v == 255 for v in app[end:]), 'Blackjack app padding differs')
    check_descriptor(S,app,project,'sticks3',ver)
    if project == BLOOD_PROJECT['id']:
        need(S.sha(merged[:0x10000]) == BLOOD_PREFIX_SHA, 'Blood installer prefix differs')
    bootend=S.image(merged,0,0x8000,0x800000)
    need(bootend == BOOT_BYTES and S.sha(merged[:BOOT_BYTES]) == BOOT_SHA
         and all(v == 255 for v in merged[bootend:0x8000]),'Blackjack bootloader is not the qualified public build')
    need(all(v == 255 for v in merged[0x9000:0xe000]) and S.sha(merged[0xe000:0x10000]) == OTA_SHA,'Blackjack NVS gap or qualified OTA bytes differ')
    return data,assets


def waveshare_payload(S, meta, provider, row, ver, project):
    need=S.need
    fs=row.get('files');expected=project+'-waveshare175c-app.bin'
    need(isinstance(fs,list) and len(fs)==1 and fs[0].get('id')==expected and
         fs[0].get('url')==expected,'Blackjack Waveshare requires one application file')
    f=fs[0];app,a=S.asset_bytes(provider,meta,expected,WAVESHARE_MAX_APP)
    need(type(f.get('bytes')) is int and f['bytes']==len(app) and f.get('sha256')==S.sha(app),
         'Blackjack Waveshare manifest firmware hash/size differs')
    need(256<len(app)<=WAVESHARE_MAX_APP and
         S.equal(row.get('parts'),waveshare_parts(expected,len(app))) and
         S.equal(row.get('partitions'),WAVESHARE_PARTITIONS),'Blackjack Waveshare flash layout differs')
    end=S.image(app,0,len(app),0x2000000)
    need(all(v == 255 for v in app[end:]), 'Blackjack Waveshare padding differs')
    check_descriptor(S,app,project,'waveshare175c',ver)
    return {expected:app},[(a,app)]


def releases(S, config, meta, commit, provider):
    need=S.need
    repo=config['repository'];tag=meta['tag_name'];ver=tag[1:]
    need(re.fullmatch(r'\d+\.\d+\.\d+',ver) is not None,'Blackjack requires a stable numeric tag')
    parsed=S.version(ver)
    project=config['project']
    blood=project == BLOOD_PROJECT['id']
    need((blood and repo==BLOOD_REPO and parsed[:3]>=(1,0,3)) or
         (project==PROJECT['id'] and repo=='xberenguer/blackjack-trainer'),
         'Unrecognized Blackjack source or version')
    checks=['native','firmware'] if blood else ['native']
    need(config.get('manifest')=='flasher-release.json' and config.get('requiredChecks')==checks and
         set(config['devices'])=={'sticks3','waveshare175c'} and
         S.equal(config['devices']['sticks3']['partitions'],PARTITIONS) and
         S.equal(config['devices']['waveshare175c']['partitions'],WAVESHARE_PARTITIONS),
         'Blackjack configured contract differs')
    raw,ma=S.asset_bytes(provider,meta,'flasher-release.json',1048576);m=S.strict_json(raw)
    need(type(m.get('schemaVersion')) is int and m['schemaVersion']==1 and m.get('project')==project and
         m.get('repository')==repo and m.get('tag')==tag and m.get('commit')==commit,'Blackjack manifest identity differs')
    rows=m.get('releases')
    expected_devices=['sticks3','waveshare175c'] if parsed[:3]>=(0,12,0) else ['sticks3']
    need(isinstance(rows,list) and [r.get('device') for r in rows]==expected_devices,
         'Blackjack requires the complete ordered device set for this version')
    downloaded={};assets=[(ma,raw)];records=[]
    for row in rows:
        device=row['device'];contract=CONTRACT if device=='sticks3' else WAVESHARE_CONTRACT
        need(row.get('version')==ver and row.get('contract')==contract,'Blackjack device/version/contract differs')
        data,used=(stick_payload if device=='sticks3' else waveshare_payload)(S,meta,provider,row,ver,project)
        need(not set(downloaded).intersection(data),'Duplicate Blackjack asset names')
        downloaded.update(data);assets.extend(used);records.append((device,contract,row,data))
    checks,ca=S.asset_bytes(provider,meta,'SHA256SUMS',65536);assets.append((ca,checks));sums=S.P.sums(checks)
    need(all(sums.get(n)==S.sha(b) for n,b in [*downloaded.items(),('flasher-release.json',raw)]),
         'Blackjack release checksums differ')
    if blood:
        notices,na=S.asset_bytes(provider,meta,'FIRMWARE-NOTICES.txt',262144)
        need(sums.get('FIRMWARE-NOTICES.txt') == S.sha(notices), 'Blood release notices differ')
        assets.append((na,notices))
    entries=[];blobs={}
    for device,contract,row,data in records:
        expected=list(data)
        local=[name.replace(project+'-'+device+'-',project+'-'+device+'-'+ver+'-',1) for name in expected]
        files=[dict(id=n,url='firmware/'+n,bytes=len(data[old]),sha256=S.sha(data[old])) for n,old in zip(local,expected)]
        layout=parts(*local,len(data[expected[0]])) if device=='sticks3' else waveshare_parts(local[0],len(data[expected[0]]))
        qualification=('The browser StickS3 installation and migration path remains a preview pending physical qualification.' if device=='sticks3' else
                       'The browser Waveshare application-only installation remains a preview pending physical qualification. Factory data and private session regions are excluded from installer write authority.')
        manual='docs/INSTALL.md'
        if blood:
            manual='docs/Install.md' if device=='sticks3' else 'docs/Waveshare.md'
        entries.append(dict(id=project+'-'+device+'-'+ver,project=project,device=device,version=ver,contract=contract,
          status='Preview',description=('Blood edition. ' if blood else '')+'Offline blackjack, Hi-Lo practice, drills and session analysis with two-button controls.',
          qualification='Stable firmware release: native CI, source identity, image checksums and exact flash layout verified. '+qualification,
          source='https://github.com/'+repo+'/tree/'+commit,manual='https://github.com/'+repo+'/blob/'+tag+'/'+manual,
          files=files,parts=layout,partitions=copy.deepcopy(row['partitions']),upstream=S.provenance(repo,tag,commit,meta,assets)))
        blobs.update({'firmware/'+n:data[old] for n,old in zip(local,expected)})
    return entries,blobs
