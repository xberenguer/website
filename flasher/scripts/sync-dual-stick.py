"""Read the verified sparse StickS3 Blackjack + Phoenix Link release ZIP."""
import io
import re
import stat
import zipfile
import zlib

CONTRACT = 'blackjack-phoenix-link-sticks3-v1'
REPO = 'xberenguer/blackjack-phoenix-link'
PROJECT = dict(id='blackjack-phoenix-link', name='Blackjack + Phoenix Link', category='Games',
               url='https://github.com/' + REPO)
FLASH_BYTES = 0x800000
SECTOR = 0x1000
BOOT_SHA = '1776e4dd896a69d0a5c2e79957b0e2a88aa4129b1381d6478683515a1f6af343'
TABLE_SHA = 'dc38990eb958456863d4788d494f5af589a217ac3f831021cbda2fb7d7c2c0da'
PARTITIONS = [dict(type=t, subtype=s, offset=address, size=size, label=label, flags=0)
              for t, s, address, size, label in [
                  (1, 2, 0x9000, 0x5000, 'nvs'),
                  (1, 0, 0xe000, 0x2000, 'otadata'),
                  (0, 0, 0x10000, 0x400000, 'dual_menu'),
                  (0, 16, 0x410000, 0x206000, 'blackjack'),
                  (1, 66, 0x616000, 0x126000, 'featuremusic'),
                  (1, 67, 0x73c000, 0x31000, 'featureatlas'),
                  (1, 65, 0x770000, 0x80000, 'rustresume'),
                  (1, 64, 0x7f0000, 0x2000, 'rustsave'),
              ]]
BY_LABEL = {p['label']: p for p in PARTITIONS}
PROTECTED = {name: dict(address=f"0x{BY_LABEL[name]['offset']:06x}", bytes=BY_LABEL[name]['size'])
             for name in ('nvs', 'rustresume', 'rustsave')}
BOOT_PREFERENCE = {
    'format': 'DBP1', 'schema_version': 1, 'record_bytes': 32, 'sector_bytes': SECTOR,
    'sectors': ['0x7fe000', '0x7ff000'],
    'modes': {'selector': 0, 'blackjack': 1, 'phoenix': 2},
}
# Public ZIP filename, catalog kind, flash region, address, capacity.
WRITES = [
    ('bootloader.bin', 'bootloader', 'bootloader', 0, 0x8000),
    ('partitions.bin', 'partitions', 'partitions', 0x8000, SECTOR),
    ('ota-factory.bin', 'ota', 'otadata', 0xe000, 0x2000),
    ('launcher-phoenix.bin', 'application', 'dual_menu', 0x10000, 0x400000),
    ('blackjack.bin', 'application', 'blackjack', 0x410000, 0x206000),
    ('feature-music.bin', 'assets', 'featuremusic', 0x616000, 0x126000),
    ('feature-atlas.bin', 'assets', 'featureatlas', 0x73c000, 0x31000),
]
LIMITS = {name: capacity for name, _, _, _, capacity in WRITES} | {
    'manifest.json': 16384, 'INSTALL.md': 16384, 'SHA256SUMS': 4096,
}


def read_zip(S, archive):
    try:
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            entries = bundle.infolist()
            names = [entry.filename for entry in entries]
            S.need(len(names) == len(LIMITS) and set(names) == set(LIMITS),
                   'Dual-boot ZIP members differ from the approved package')
            S.need(all(entry.orig_filename == entry.filename and not entry.flag_bits & 1
                       and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                       and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                       and 0 < entry.file_size <= LIMITS[entry.filename] for entry in entries),
                   'Invalid dual-boot ZIP member type or size')
            payloads = {}
            for entry in entries:
                with bundle.open(entry) as reader:
                    data = reader.read(entry.file_size + 1)
                S.need(len(data) == entry.file_size, 'Dual-boot ZIP member size differs')
                payloads[entry.filename] = data
            return payloads
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError, zlib.error):
        raise S.Invalid('Invalid dual-boot ZIP') from None


def validate_payloads(S, payloads, ver):
    need = S.need
    manifest = S.strict_json(payloads['manifest.json'])
    need(type(manifest.get('schema_version')) is int and manifest['schema_version'] == 1
         and manifest.get('product') == PROJECT['name'] and manifest.get('version') == ver
         and manifest.get('target') == 'M5Stack StickS3'
         and manifest.get('flash_bytes') == FLASH_BYTES
         and S.equal(manifest.get('protected_regions'), PROTECTED),
         'Dual-boot manifest identity or protected layout differs')
    if 'boot_preference' in manifest:
        need(S.equal(manifest['boot_preference'], BOOT_PREFERENCE),
             'Dual-boot startup preference descriptor differs')
    need(S.P.sums(payloads['SHA256SUMS']) ==
         {name: S.sha(data) for name, data in payloads.items() if name != 'SHA256SUMS'},
         'Dual-boot member checksums differ')
    rows = []
    previous_end = 0
    for name, kind, region, address, capacity in WRITES:
        blob = payloads[name]
        erase_bytes = (len(blob) + SECTOR - 1) // SECTOR * SECTOR
        end = address + erase_bytes
        need(address % SECTOR == 0 and previous_end <= address and erase_bytes <= capacity
             and end <= FLASH_BYTES and all(end <= int(p['address'], 16)
             or address >= int(p['address'], 16) + p['bytes'] for p in PROTECTED.values()),
             'Dual-boot write would exceed its slot or touch a protected region')
        need(end <= int(BOOT_PREFERENCE['sectors'][0], 16),
             'Dual-boot update would erase the shared startup preference')
        if kind in ('application', 'bootloader'):
            need(len(blob) > 256 and blob[23] == 1 and S.image(blob, 0, len(blob), FLASH_BYTES) == len(blob),
                 'Dual-boot ESP image has unexpected padding or lacks its digest')
        rows.append(dict(file=name, region=region, address=f'0x{address:06x}', bytes=len(blob),
                         capacity=capacity, erase_bytes=erase_bytes, sha256=S.sha(blob)))
        previous_end = end
    need(S.equal(manifest.get('writes'), rows), 'Dual-boot manifest write plan differs')
    need(S.sha(payloads['bootloader.bin']) == BOOT_SHA, 'Dual-boot bootloader is unqualified')
    need(S.sha(payloads['partitions.bin']) == TABLE_SHA, 'Dual-boot partition table differs')
    need(payloads['ota-factory.bin'] == b'\xff' * 0x2000, 'Dual-boot OTA data must select the factory launcher')
    need(payloads['feature-music.bin'].startswith(b'ID3') and payloads['feature-atlas.bin'].startswith(b'\x78\xda'),
         'Dual-boot feature banks differ from the decoder contract')

    games = manifest.get('games')
    need(isinstance(games, list) and len(games) == 2, 'Dual-boot bundle requires both game versions')
    for row, name, filename in zip(games, ('Confucius Say', 'Blackjack'),
                                   ('launcher-phoenix.bin', 'blackjack.bin')):
        version = row.get('base_version')
        need(isinstance(version, str) and re.fullmatch(r'\d+\.\d+\.\d+', version)
             and S.equal(row, dict(name=name, file=filename, base_version=version)),
             'Dual-boot game identity differs')
        S.version(version)
    phoenix, blackjack = payloads['launcher-phoenix.bin'], payloads['blackjack.bin']
    need(b'"firmware":"phoenix-confucius","version":"' in phoenix
         and b'DUAL MENU confucius\n\0' in phoenix
         and games[0]['base_version'].encode() + b'\0' in phoenix,
         'Dual-boot launcher game or embedded version differs')
    need(blackjack[32:36] == bytes.fromhex('3254cdab')
         and blackjack[48:80].split(b'\0', 1)[0] == games[1]['base_version'].encode()
         and blackjack[80:112].split(b'\0', 1)[0] == b'stardust-sticks3',
         'Dual-boot Blackjack game or embedded version differs')


def releases(S, config, meta, commit, provider):
    need = S.need
    tag = meta['tag_name']; ver = tag[1:]
    need(re.fullmatch(r'\d+\.\d+\.\d+', ver), 'Dual boot requires a numeric stable tag')
    S.version(ver)
    need(config.get('manifest') == 'manifest.json' and config.get('requiredChecks') == ['bundle']
         and config['repository'] == REPO and config['project'] == PROJECT['id']
         and S.equal(config['devices'], {'sticks3': {'partitions': PARTITIONS}}),
         'Dual-boot configured contract differs')
    zipname = f'sticks3-dual-boot-v{ver}.zip'
    raw, archive_asset = S.asset_bytes(provider, meta, zipname, FLASH_BYTES)
    checks, checksum_asset = S.asset_bytes(provider, meta, 'SHA256SUMS', 4096)
    need(S.P.sums(checks) == {zipname: S.sha(raw)}, 'Dual-boot release ZIP checksum mismatch')
    payloads = read_zip(S, raw)
    validate_payloads(S, payloads, ver)

    files, parts, blobs = [], [], {}
    for name, kind, _, address, _ in WRITES:
        blob = payloads[name]
        if kind == 'partitions':
            blob = blob.ljust(SECTOR, b'\xff')
        local = f'blackjack-phoenix-link-sticks3-{ver}-{name}'
        path = 'firmware/' + local
        files.append(dict(id=local, url=path, bytes=len(blob), sha256=S.sha(blob)))
        parts.append(dict(file=local, sourceOffset=0, length=len(blob), address=address, kind=kind))
        blobs[path] = blob
    entry = dict(id='blackjack-phoenix-link-sticks3-' + ver, project=PROJECT['id'],
                 device='sticks3', version=ver, contract=CONTRACT, status='Published release',
                 description='Blackjack and Phoenix Link: Confucius Say on one StickS3.',
                 qualification='Verified public bundle and StickS3 partition layout.',
                 source='https://github.com/' + REPO + '/tree/' + commit,
                 manual='https://github.com/' + REPO + '/blob/' + tag + '/INSTALL.md',
                 files=files, parts=parts, partitions=PARTITIONS,
                 upstream=S.provenance(REPO, tag, commit, meta, [(archive_asset, raw), (checksum_asset, checks)]))
    return [entry], blobs
