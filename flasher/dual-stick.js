import { sameRow } from './blackjack.js';

export const DUAL_STICK_PROJECT = 'blackjack-phoenix-link';
export const DUAL_STICK_CONTRACT = 'blackjack-phoenix-link-sticks3-v1';
export const DUAL_STICK_TABLE = 0x8000;
export const DUAL_STICK_OTA = 0xe000;
export const DUAL_STICK_TABLE_SHA256 = '404c63a127af7421b083b46c549ad998042c67660db0afc524576a175424292c';
export const PHOENIX_STICK_TABLE_SHA256 = '0dee342eb760f752d16fe22e711cddcfcac6c016309bbb00b8857f2459e0b348';
const phoenixAssetsAddress = 0x670000;
const phoenixAssetsSize = 0x180000;
export const DUAL_STICK_PARTITIONS = Object.freeze([
  [1, 2, 0x9000, 0x5000, 'nvs'],
  [1, 0, 0xe000, 0x2000, 'otadata'],
  [0, 0, 0x10000, 0x400000, 'dual_menu'],
  [0, 16, 0x410000, 0x206000, 'blackjack'],
  [1, 0x42, 0x616000, 0x126000, 'featuremusic'],
  [1, 0x43, 0x73c000, 0x31000, 'featureatlas'],
  [1, 0x41, 0x770000, 0x80000, 'rustresume'],
  [1, 0x40, 0x7f0000, 0x2000, 'rustsave']
].map(([type, subtype, offset, size, label]) => Object.freeze({type, subtype, offset, size, label, flags: 0})));

const regions = [
  ['bootloader.bin', 0, 'bootloader', 15104, 15104, '1776e4dd896a69d0a5c2e79957b0e2a88aa4129b1381d6478683515a1f6af343'],
  ['partitions.bin', DUAL_STICK_TABLE, 'partitions', 3072, 4096, 'dc38990eb958456863d4788d494f5af589a217ac3f831021cbda2fb7d7c2c0da'],
  ['ota-factory.bin', DUAL_STICK_OTA, 'ota', 8192, 8192, '7d2c7ac4888bfd75cd5f56e8d61f69595121183afc81556c876732fd3782c62f'],
  ['launcher-phoenix.bin', 0x10000, 'application', 257, 0x400000],
  ['blackjack.bin', 0x410000, 'application', 257, 0x206000],
  ['feature-music.bin', 0x616000, 'assets', 1, 0x126000],
  ['feature-atlas.bin', 0x73c000, 'assets', 1, 0x31000]
];

const fail = (ok, message) => { if (!ok) throw new Error(message); };
export const isDualStick = release => release.project === DUAL_STICK_PROJECT;
export const isDualStickMap = rows => rows.length === DUAL_STICK_PARTITIONS.length
  && rows.every((row, i) => sameRow(row, DUAL_STICK_PARTITIONS[i]));
export const hasDualStickLayout = rows => rows.some(row => ['dual_menu','featuremusic','featureatlas'].includes(row.label));
export const isDualStickMetadata = address => address === 0 || address === DUAL_STICK_TABLE || address === DUAL_STICK_OTA;

const phoenixPartitions = [
  DUAL_STICK_PARTITIONS[0], DUAL_STICK_PARTITIONS[1],
  {type:0, subtype:16, offset:0x10000, size:0x660000, label:'app0', flags:0},
  {type:1, subtype:130, offset:phoenixAssetsAddress, size:phoenixAssetsSize, label:'spiffs', flags:0},
  {type:1, subtype:3, offset:0x7f0000, size:0x10000, label:'coredump', flags:0}
];
export function isStandalonePhoenix(release, device) {
  if (release.project !== 'phoenix' || release.device !== 'sticks3' || device.id !== 'sticks3' || device.flashBytes !== 0x800000) return false;
  const version = release.version?.replace(/ candidate$/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const app = release.files.find(file => file.id === `phoenix-confucius-sticks3-${version}.bin`);
  const assets = release.files.find(file => file.id === `phoenix-confucius-assets-${version}.bin`);
  if (release.files.length !== 2 || !app || !assets || assets.bytes !== phoenixAssetsSize
    || !Number.isSafeInteger(app.bytes) || app.bytes <= 0x10100 || app.bytes > phoenixAssetsAddress) return false;
  const expected = [
    [app.id,0,0x8000,0,'bootloader'],
    [app.id,DUAL_STICK_TABLE,0x1000,DUAL_STICK_TABLE,'partitions'],
    [app.id,DUAL_STICK_OTA,0x2000,DUAL_STICK_OTA,'ota'],
    [app.id,0x10000,app.bytes-0x10000,0x10000,'application'],
    [assets.id,0,phoenixAssetsSize,phoenixAssetsAddress,'assets']
  ];
  return release.partitions.length === phoenixPartitions.length && release.partitions.every((row, i) => sameRow(row, phoenixPartitions[i]))
    && release.parts.length === expected.length && expected.every(([file,sourceOffset,length,address,kind]) =>
      release.parts.some(part => part.file === file && part.sourceOffset === sourceOffset && part.length === length && part.address === address && part.kind === kind));
}

export function validateDualStick(release, device) {
  if (!isDualStick(release)) {
    fail(release.contract !== DUAL_STICK_CONTRACT, 'The dual-boot contract belongs to Blackjack + Phoenix Link.');
    return false;
  }
  fail(release.device === 'sticks3' && device.id === 'sticks3' && device.flashBytes === 0x800000
    && release.contract === DUAL_STICK_CONTRACT, 'Unsupported StickS3 dual-boot contract.');
  fail(/^\d+\.\d+\.\d+$/.test(release.version), 'Invalid StickS3 dual-boot version.');
  fail(Array.isArray(release.partitions) && isDualStickMap(release.partitions), 'Invalid StickS3 dual-boot partition map.');
  fail(release.files?.length === regions.length && release.parts?.length === regions.length, 'Incomplete StickS3 dual-boot package.');
  for (const [leaf, address, kind, minimum, maximum, digest] of regions) {
    const name = `${DUAL_STICK_PROJECT}-sticks3-${release.version}-${leaf}`;
    const file = release.files.find(f => f.id === name);
    const part = release.parts.find(p => p.address === address);
    const table = address === DUAL_STICK_TABLE;
    const expectedDigest = table && file?.bytes === 4096 ? DUAL_STICK_TABLE_SHA256 : digest;
    fail(file && Number.isSafeInteger(file.bytes) && file.bytes >= minimum && file.bytes <= maximum
      && (!table || file.bytes === 3072 || file.bytes === 4096)
      && /^[a-f0-9]{64}$/.test(file.sha256) && (!expectedDigest || file.sha256 === expectedDigest)
      && part && Object.keys(part).length === 5 && part.file === file.id && part.sourceOffset === 0
      && part.kind === kind && part.length === file.bytes, `Invalid StickS3 dual-boot region: ${leaf}.`);
  }
  return true;
}

export function protectDualStickStorage(rows, ranges, retirePhoenixJournal = false) {
  const protectedRegion = row => row.type === 1
    && (row.subtype === 2 || row.label === 'rustresume' || row.label === 'rustsave');
  fail(!rows.some(row => protectedRegion(row) && ranges.some(({address, length}) =>
    address < row.offset + row.size && row.offset < address + length
    && !(retirePhoenixJournal && sameRow(row,DUAL_STICK_PARTITIONS[6])
      && address === phoenixAssetsAddress && length === phoenixAssetsSize))),
  'The operation would overwrite existing NVS or a Blackjack save region. No flash was written.');
}
