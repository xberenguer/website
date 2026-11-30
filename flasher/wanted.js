import { BLACKJACK_WAVESHARE_PARTITIONS, sameRow } from './blackjack.js';
import { md5 } from './vendor/noble/legacy.js';

export const WANTED_PROJECT = 'wanted-dead-or-a-wild';
export const WANTED_CONTRACT = 'wanted-waveshare175c-v1';
export const WANTED_APP = 0x200000;
export const WANTED_APP_CAPACITY = 0x570000;
export const WANTED_TABLE = 0x8000;
export const WANTED_OTA = 0x10d000;
export const WANTED_STORE = 0xd60000;
export const WANTED_STORE_BYTES = 0x10000;
export const WANTED_TABLE_SHA256 = '5f506bee79c7a83cb72e8478ea1f85b4148ce0bd933eb59636e9e10f2c62e828';
export const STOCK_WAVESHARE_TABLE_SHA256 = '704a8715c9f6022789d0cc7ef175f60053b92e52e256f88e97c776b9fc98d73e';
const otaSha256 = '8ba3b110139f45443d4f268d1a3373ef99a1718b71d51664531b83ee2d4b91a3';
// ESP-IDF ota_select_entry_t: seq=1 selects OTA0, state VALID, ROM CRC of seq.
const otaHead = Uint8Array.of(1,0,0,0,255,255,255,255,255,255,255,255,255,255,255,255,
  255,255,255,255,255,255,255,255,2,0,0,0,0x9a,0x98,0x43,0x47);

export const WANTED_PARTITIONS = Object.freeze([
  ...BLACKJACK_WAVESHARE_PARTITIONS.slice(0,5),
  ...[
    [0,16,0x200000,0x570000,'blackjack'],
    [1,65,0x770000,0x80000,'rustresume'],
    [1,64,0x7f0000,0x2000,'rustsave'],
    [1,67,0x800000,0x560000,'wantedassets'],
    [1,68,0xd60000,0x10000,'wantedstore'],
    [0,0,0xd70000,0x180000,'casino'],
    [0,17,0xef0000,0x110000,'wanted'],
    [1,69,0x1000000,0x1000000,'wantedvs']
  ].map(([type,subtype,offset,size,label]) => Object.freeze({type,subtype,offset,size,label,flags:0}))
]);

const fixed = new Map([
  [WANTED_TABLE, ['partitions', 4096, WANTED_TABLE_SHA256]],
  [WANTED_OTA, ['ota', 8192, otaSha256]],
  [0x800000, ['assets', 5350420, 'a3dd60838765722213cba5f6717df751e51b3ecb2ceaee9de2d8b89e8d3c4cf7']],
  [0xd1b000, ['assets', 267471, '87adc352034c51aa0d9e1c5b3abbea785b48c213e7ab7d866ef27dda91207ee8']],
  [0x1000000, ['assets', 4096, 'b0503682946326139d781d3862263dc18d44763dbbd17d11b6c936515ee8d4ae']],
  [0x1001000, ['assets', 13138568, 'f7807fd8085debace9b2b00a8fdc3c5b535aceb0d740a6672432986269ac9474']],
  [0x1c89000, ['assets', 72932, '9b467a34bf3ee79791a1ac18380c6c0231fb13c90f283a923404938a89703b73']],
  [0x1c9b000, ['assets', 196916, 'd4d12805a1240eb6fd93fd304b203367cde6b6a870b6db2ec51963c3feac8584']],
  [0x1ccc000, ['assets', 4096, 'de1eb12495c6f91222cbd56bb7775e361e17c2101c9d9cfbd0ea719bdfcbce1b']],
  [0x1ccd000, ['assets', 245864, 'c6371264986a8da584b61dfb5da14664b3f1cbad1dfe02afb3347f7bf7fc06d5']],
  [0x1d0a000, ['assets', 28896, 'a11539b04b6063200a9d99b53b37e8f405e61a4fac3544698b00a4b9d0e264d5']],
  [0x1d12000, ['assets', 2844714, 'debecb6f7846a7042fe1a6de7a1818cad9c691d1a277d169d12651831a2d6700']],
  [0x1fc9000, ['assets', 71531, '09fef2fd8912be91aabc96821fdf2dbbfbd4e05e75def3146c0b1aef21c7de03']]
]);

const waveshare = device => device.id === 'waveshare175c' && device.flashBytes === 0x2000000;
const sameMap = (rows, expected) => Array.isArray(rows) && rows.length === expected.length
  && rows.every((row,i) => row && sameRow(row,expected[i]));
export const isWanted = release => release.project === WANTED_PROJECT;
export const isWantedMap = (rows,digest) => digest === WANTED_TABLE_SHA256 && sameMap(rows,WANTED_PARTITIONS);
export const isStockWaveshareMap = rows => sameMap(rows,BLACKJACK_WAVESHARE_PARTITIONS);
const validAppSize = size => Number.isSafeInteger(size) && size > 256 && size <= WANTED_APP_CAPACITY;
const requireContract = (ok,message) => { if (!ok) throw new Error(message); };

export function validateWanted(release, device) {
  if (!isWanted(release)) {
    requireContract(release.wantedLayout === undefined && release.contract !== WANTED_CONTRACT,
      'Wanted layout authority belongs to Wanted only.');
    return false;
  }
  requireContract(waveshare(device) && release.device === device.id && release.contract === WANTED_CONTRACT
    && release.wantedLayout === 1 && release.voxelFlightLayout === undefined
    && /^\d+\.\d+\.\d+$/.test(release.version) && sameMap(release.partitions,WANTED_PARTITIONS),
    'Invalid Wanted Waveshare layout contract.');
  const count = fixed.size + 1;
  requireContract(Array.isArray(release.files) && release.files.length === count
    && Array.isArray(release.parts) && release.parts.length === count,
    'Wanted requires the complete firmware and asset set.');
  const seen = new Set();
  const files = new Map(release.files.map(file => [file.id,file]));
  requireContract(files.size === count,'Duplicate Wanted firmware files.');
  for (const part of release.parts) {
    const file = files.get(part.file);
    const expected = fixed.get(part.address);
    requireContract(file && part.sourceOffset === 0 && file.bytes === part.length
      && !seen.has(part.address) && /^[0-9a-f]{64}$/.test(file.sha256)
      && (part.address === WANTED_APP
        ? part.kind === 'application' && validAppSize(part.length)
        : expected && part.kind === expected[0] && part.length === expected[1] && file.sha256 === expected[2]),
      'Invalid Wanted firmware slice.');
    seen.add(part.address);
    files.delete(part.file);
  }
  return true;
}

export function wantedSelector() {
  const data = new Uint8Array(8192).fill(255);
  data.set(otaHead);
  return data;
}

export function validWantedSelector(data) {
  return data.length === 8192 && otaHead.every((b,i) => data[i] === b)
    && data.subarray(otaHead.length).every(b => b === 255);
}

export function validateWantedApp(data, release) {
  const env = new TextDecoder();
  const string = (start,end) => env.decode(data.subarray(start,end)).split('\0',1)[0];
  requireContract(data[3] >> 4 === 5 && data[32] === 0x32 && data[33] === 0x54
    && data[34] === 0xcd && data[35] === 0xab && string(48,80) === release.version
    && string(80,112) === 'wanted-waveshare', 'Wanted embedded ESP32-S3 image identity differs.');
}

export function canSwitchFromWanted(release,device) {
  if (!waveshare(device) || release.device !== device.id
    || !['seeder','blackjack','stopwatch'].includes(release.project)
    || !isStockWaveshareMap(release.partitions)) return false;
  const file = release.files?.[0], part = release.parts?.[0];
  return release.parts?.length === 1 && release.files?.length === 1 && file && part
    && part.kind === 'application' && part.address === WANTED_APP && part.sourceOffset === 0
    && part.file === file.id && part.length === file.bytes && validAppSize(part.length);
}

// Restore the exact vendor map used by all three stock factory-app builds.
// In particular, Blackjack disables its journals on any other layout.
export function stockWaveshareTable() {
  const data = new Uint8Array(4096).fill(255);
  const view = new DataView(data.buffer);
  const encoder = new TextEncoder();
  for (const [i,row] of BLACKJACK_WAVESHARE_PARTITIONS.entries()) {
    const at = i * 32;
    view.setUint16(at,0x50aa,true);
    data[at+2] = row.type;
    data[at+3] = row.subtype;
    view.setUint32(at+4,row.offset,true);
    view.setUint32(at+8,row.size,true);
    data.fill(0,at+12,at+28);
    data.set(encoder.encode(row.label),at+12);
    view.setUint32(at+28,row.flags,true);
  }
  const end = BLACKJACK_WAVESHARE_PARTITIONS.length * 32;
  view.setUint16(end,0xebeb,true);
  data.set(md5(data.subarray(0,end)),end+16);
  return data;
}
