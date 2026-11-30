"""Complete Wanted installer. Exact asset ABI; no device dump is an input."""
import copy
import re

CONTRACT = 'wanted-waveshare175c-v1'
PROJECT = dict(id='wanted-dead-or-a-wild', name='Wanted Dead or a Wild', category='Games',
               url='https://github.com/xberenguer/wanted-dead-or-a-wild')
TABLE_SHA = '5f506bee79c7a83cb72e8478ea1f85b4148ce0bd933eb59636e9e10f2c62e828'
OTA_SHA = '8ba3b110139f45443d4f268d1a3373ef99a1718b71d51664531b83ee2d4b91a3'
PARTITIONS = [{'type': 1, 'subtype': 2, 'offset': 36864, 'size': 204800, 'label': 'nvsfactory', 'flags': 0}, {'type': 1, 'subtype': 2, 'offset': 241664, 'size': 860160, 'label': 'nvs', 'flags': 0}, {'type': 1, 'subtype': 0, 'offset': 1101824, 'size': 8192, 'label': 'otadata', 'flags': 0}, {'type': 1, 'subtype': 1, 'offset': 1110016, 'size': 4096, 'label': 'phy_init', 'flags': 0}, {'type': 1, 'subtype': 130, 'offset': 1114112, 'size': 983040, 'label': 'model', 'flags': 0}, {'type': 0, 'subtype': 16, 'offset': 2097152, 'size': 5701632, 'label': 'blackjack', 'flags': 0}, {'type': 1, 'subtype': 65, 'offset': 7798784, 'size': 524288, 'label': 'rustresume', 'flags': 0}, {'type': 1, 'subtype': 64, 'offset': 8323072, 'size': 8192, 'label': 'rustsave', 'flags': 0}, {'type': 1, 'subtype': 67, 'offset': 8388608, 'size': 5636096, 'label': 'wantedassets', 'flags': 0}, {'type': 1, 'subtype': 68, 'offset': 14024704, 'size': 65536, 'label': 'wantedstore', 'flags': 0}, {'type': 0, 'subtype': 0, 'offset': 14090240, 'size': 1572864, 'label': 'casino', 'flags': 0}, {'type': 0, 'subtype': 17, 'offset': 15663104, 'size': 1114112, 'label': 'wanted', 'flags': 0}, {'type': 1, 'subtype': 69, 'offset': 16777216, 'size': 16777216, 'label': 'wantedvs', 'flags': 0}]
# Source path, release basename, flash address, bytes, SHA-256, local suffix.
BANKS = [('assets/wanted-assets.bin', 'wanted-assets.bin', 8388608, 5350420, 'a3dd60838765722213cba5f6717df751e51b3ecb2ceaee9de2d8b89e8d3c4cf7', 'assets'), ('assets/feature-intro/duel.bin', 'wanted-duel-intro.bin', 13742080, 267471, '87adc352034c51aa0d9e1c5b3abbea785b48c213e7ab7d866ef27dda91207ee8', 'duel-intro'), ('assets/vs/header.bin', 'wanted-vs-header.bin', 16777216, 4096, 'b0503682946326139d781d3862263dc18d44763dbbd17d11b6c936515ee8d4ae', 'vs-header'), ('assets/vs/body.bin', 'wanted-vs-body.bin', 16781312, 13138568, 'f7807fd8085debace9b2b00a8fdc3c5b535aceb0d740a6672432986269ac9474', 'vs-body'), ('assets/vs/metadata.bin', 'wanted-vs-metadata.bin', 29921280, 72932, '9b467a34bf3ee79791a1ac18380c6c0231fb13c90f283a923404938a89703b73', 'vs-metadata'), ('assets/vs/glyphs.bin', 'wanted-vs-glyphs.bin', 29995008, 196916, 'd4d12805a1240eb6fd93fd304b203367cde6b6a870b6db2ec51963c3feac8584', 'vs-glyphs'), ('assets/winfx/header.bin', 'wanted-winfx-header.bin', 30195712, 4096, 'de1eb12495c6f91222cbd56bb7775e361e17c2101c9d9cfbd0ea719bdfcbce1b', 'winfx-header'), ('assets/winfx/sticky.bin', 'wanted-winfx-sticky.bin', 30199808, 245864, 'c6371264986a8da584b61dfb5da14664b3f1cbad1dfe02afb3347f7bf7fc06d5', 'winfx-sticky'), ('assets/winfx/winline.bin', 'wanted-winfx-winline.bin', 30449664, 28896, 'a11539b04b6063200a9d99b53b37e8f405e61a4fac3544698b00a4b9d0e264d5', 'winfx-winline'), ('assets/countup/fonts.bin', 'wanted-countup-fonts.bin', 30482432, 2844714, 'debecb6f7846a7042fe1a6de7a1818cad9c691d1a277d169d12651831a2d6700', 'countup-fonts'), ('assets/feature-buy/art.bin', 'wanted-feature-buy-art.bin', 33329152, 71531, '09fef2fd8912be91aabc96821fdf2dbbfbd4e05e75def3146c0b1aef21c7de03', 'feature-buy-art')]


def releases(S, config, meta, commit, provider):
    need = S.need
    repo = config['repository']; tag = meta['tag_name']; ver = tag[1:]
    need(re.fullmatch(r'\d+\.\d+\.\d+', ver) is not None, 'Wanted requires a numeric release tag')
    S.version(ver)
    need(config.get('manifest') == 'flasher-release.json' and config.get('channel') == 'development'
         and config.get('requiredChecks') == ['host']
         and S.equal(config['devices'], {'waveshare175c': {'partitions': PARTITIONS}}),
         'Wanted configured contract differs')
    raw, ma = S.asset_bytes(provider, meta, 'flasher-release.json', 1048576)
    m = S.strict_json(raw)
    need(type(m.get('schemaVersion')) is int and m['schemaVersion'] == 1
         and m.get('project') == PROJECT['id'] and m.get('repository') == repo
         and m.get('tag') == tag and m.get('commit') == commit, 'Wanted manifest identity differs')
    rows = m.get('releases')
    need(isinstance(rows, list) and len(rows) == 1, 'Wanted requires exactly one Waveshare release')
    row = rows[0]
    need(row.get('device') == 'waveshare175c' and row.get('version') == ver
         and row.get('contract') == CONTRACT and row.get('wantedLayout') == 1
         and S.equal(row.get('partitions'), PARTITIONS), 'Wanted device/layout contract differs')
    source = m.get('source', {})
    current_raw, ca = S.asset_bytes(provider, meta, 'current.json', 1048576)
    receipt_name = f'wanted-waveshare-v{ver}.build.json'
    receipt_raw, ba = S.asset_bytes(provider, meta, receipt_name, 1048576)
    need(source.get('currentSha256') == S.sha(current_raw)
         and source.get('fingerprintsSha256') == S.sha(receipt_raw)
         and source.get('fingerprints') == 'release/' + receipt_name,
         'Wanted source receipt digest differs')
    current = S.strict_json(current_raw); receipt = S.strict_json(receipt_raw)
    need(current.get('version') == ver and receipt.get('version') == ver
         and current.get('source', {}).get('commit') == source.get('commit')
         and re.fullmatch(r'[0-9a-f]{40}', source.get('commit', ''))
         and current.get('source', {}).get('fingerprints') == source['fingerprints'],
         'Wanted production source identity differs')
    expected_assets = {path: dict(offset=hex(address), bytes=size, sha256=digest)
                       for path, _, address, size, digest, _ in BANKS}
    need(S.equal(current.get('required_assets'), expected_assets)
         and all(receipt.get('source_files', {}).get(path) == digest
                 for path, _, _, _, digest, _ in BANKS), 'Wanted asset ABI/source fingerprints differ')
    fw = current.get('firmware', {})
    app_name = f'wanted-waveshare-v{ver}.bin'
    need(fw.get('filename') == receipt.get('filename') == app_name
         and fw.get('app_slot') == receipt.get('app_slot') == 'ota0'
         and fw.get('app_offset') == receipt.get('app_offset') == '0x200000'
         and fw.get('app_limit_bytes') == receipt.get('maximum_app_bytes') == 0x570000
         and fw.get('requested_features') == receipt.get('requested_features') == [],
         'Wanted application build contract differs')
    specifications = [(app_name, 0x200000, fw.get('bytes'), fw.get('sha256'), 'application', 'app'),
                      ('wanted-partitions.bin', 0x8000, 4096, TABLE_SHA, 'partitions', 'partitions'),
                      ('wanted-ota0.bin', 0x10d000, 8192, OTA_SHA, 'ota', 'ota0')]
    specifications += [(name, address, size, digest, 'assets', suffix)
                       for _, name, address, size, digest, suffix in BANKS]
    fs = row.get('files'); ps = row.get('parts')
    need(isinstance(fs, list) and len(fs) == 14 and isinstance(ps, list) and len(ps) == 14
         and len({f.get('id') for f in fs}) == 14, 'Wanted requires all fourteen firmware and asset files')
    downloaded = {}; assets = [(ma, raw), (ca, current_raw), (ba, receipt_raw)]
    files = []; parts = []
    for name, address, size, digest, kind, suffix in specifications:
        need(type(size) is int and size > 0 and isinstance(digest, str) and re.fullmatch(r'[a-f0-9]{64}', digest),
             'Wanted firmware digest or size is invalid')
        matches = [f for f in fs if f.get('id') == name]
        need(len(matches) == 1 and S.equal(matches[0], dict(id=name, url=name, bytes=size, sha256=digest)),
             'Wanted release file contract differs')
        expected_part = dict(file=name, sourceOffset=0, length=size, address=address, kind=kind)
        need(sum(S.equal(p, expected_part) for p in ps) == 1, 'Wanted flash slice differs')
        b, a = S.asset_bytes(provider, meta, name, 0x2000000)
        need(len(b) == size and S.sha(b) == digest, 'Wanted file digest or length differs')
        downloaded[name] = b; assets.append((a, b))
        local = f'wanted-waveshare175c-{ver}-{suffix}.bin'
        files.append(dict(id=local, url='firmware/' + local, bytes=size, sha256=digest))
        parts.append(dict(file=local, sourceOffset=0, length=size, address=address, kind=kind))
    app = downloaded[app_name]
    need(256 < len(app) <= 0x570000 and receipt.get('bytes') == len(app)
         and receipt.get('app_sha256') == S.sha(app), 'Wanted application receipt differs')
    end = S.image(app, 0, len(app), 0x2000000)
    need(all(b == 255 for b in app[end:]) and app[32:36] == bytes.fromhex('3254cdab')
         and app[48:80].split(b'\0', 1)[0] == ver.encode()
         and app[80:112].split(b'\0', 1)[0] == b'wanted-waveshare',
         'Wanted embedded project/version differs')
    checks, sa = S.asset_bytes(provider, meta, 'FLASHER-SHA256SUMS', 65536)
    assets.append((sa, checks)); sums = S.P.sums(checks)
    need(all(sums.get(n) == S.sha(b) for n, b in [*downloaded.items(),
         ('flasher-release.json', raw), ('current.json', current_raw), (receipt_name, receipt_raw)]),
         'Wanted installer checksums differ')
    entry = dict(id='wanted-waveshare175c-' + ver, project=PROJECT['id'], device='waveshare175c',
                 version=ver, contract=CONTRACT, wantedLayout=1, status='Development build' if meta['prerelease'] else 'Published release',
                 description='Offline slot simulator with three bonus games for the round Waveshare.',
                 qualification='Complete installer including graphics and audio banks. Source receipts, image checksums and exact flash ranges verified. Browser and physical-device qualification are recorded separately.',
                 source='https://github.com/' + repo + '/tree/' + commit,
                 manual='https://github.com/' + repo + '/blob/main/docs/INSTALL.md',
                 files=files, parts=parts, partitions=copy.deepcopy(PARTITIONS),
                 upstream=S.provenance(repo, tag, commit, meta, assets))
    blobs = {f['url']:downloaded[specifications[i][0]] for i, f in enumerate(files)}
    return [entry], blobs
