// Decode the rendered image with the scanner dependency already used by the portal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const sharp = require('sharp');
const { RGBLuminanceSource, HybridBinarizer, BinaryBitmap, QRCodeReader } = require('html5-qrcode/third_party/zxing-js.umd.js');
const root = path.resolve(__dirname, '../src');
function load(relative) {
  const filename = path.resolve(root, relative);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const localRequire = id => id.startsWith('.') ? load(path.resolve(path.dirname(filename), id + '.ts')) : require(id);
  vm.compileFunction(code, ['module', 'exports', 'require', 'Buffer'], { filename })(module, module.exports, localRequire, Buffer);
  return module.exports;
}
const { generatePassImage } = load('lib/pdf/pass-image.ts');
const input = { txnId: 'SYNTHETIC-COVER-REDEEM-001', qrCodeId: '12345', guestName: 'Sample Guest', coverAmount: 5000,
  eventName: 'AKAN Live Music', eventDate: '2099-12-31', venueName: 'AKAN Brewing Co', expiresAt: Date.parse('2100-01-01T02:00:00+05:30') };
async function decode(image) {
  const { data, info } = await sharp(image).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  const source = new RGBLuminanceSource(new Uint8ClampedArray(data), info.width, info.height);
  return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
}
test('image QR decodes to canonical wallet ID at full and phone sizes, including JPEG compression', async () => {
  const image = await generatePassImage(input);
  assert.ok(image.length < 300000);
  assert.equal(await decode(image), input.txnId);
  const compressed = await sharp(image).resize({ width: 480 }).jpeg({ quality: 75 }).toBuffer();
  assert.equal(await decode(compressed), input.txnId);
});
test('custom light text cannot turn the QR white or remove its quiet zone', async () => {
  const image = await generatePassImage({ ...input, ticket_design: { text: '#FFFFFF', layout: 'minimal' } });
  assert.equal(await decode(image), input.txnId);
});
