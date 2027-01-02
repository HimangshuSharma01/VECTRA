import assert from 'node:assert/strict';
import test from 'node:test';
import {
  JELLYKIT_ORIGIN,
  JELLYKIT_TOOLS,
  buildJellyKitToolUrl,
  isJellyKitUrl,
  parseLocalToolkitRequest,
  parseTargetSizeKb,
  runLocalTextUtility,
} from '../src/shared/jellykit';
import {
  analyzePdfBytes,
  buildPdfFromJpegs,
  extractJpegsFromPdf,
  formatBytes,
  parseJpegDimensions,
} from '../src/shared/local-pdf';
import { resolveDirectNavigationIntent } from '../src/shared/protocol';
import type { MediaAttachment } from '../src/shared/types';

const sampleImage: MediaAttachment = {
  id: 'img-1',
  kind: 'image',
  name: 'portrait.jpg',
  mimeType: 'image/jpeg',
  dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
};

const samplePdf: MediaAttachment = {
  id: 'pdf-1',
  kind: 'pdf',
  name: 'scan.pdf',
  mimeType: 'application/pdf',
  dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
};

test('parseTargetSizeKb parses KB and MB limits accurately', () => {
  assert.equal(parseTargetSizeKb('compress to under 200 KB'), 200);
  assert.equal(parseTargetSizeKb('shrink photo to 50kb'), 50);
  assert.equal(parseTargetSizeKb('target 1.5 MB'), 1536);
  assert.equal(parseTargetSizeKb('just make it neat'), undefined);
});

test('parseLocalToolkitRequest routes passport, resize, compress, convert, EXIF, and transform locally', () => {
  const passport = parseLocalToolkitRequest('Make this a USCIS passport size photo on a 4x6 grid', [sampleImage]);
  assert.ok(passport && passport.mode === 'media' && passport.job.kind === 'image_passport');
  assert.equal(passport.job.preset, 'us');
  assert.equal(passport.job.sheet4x6, true);

  const indiaPassport = parseLocalToolkitRequest('passport size photo', [sampleImage]);
  assert.ok(indiaPassport && indiaPassport.mode === 'media' && indiaPassport.job.kind === 'image_passport');
  assert.equal(indiaPassport.job.preset, 'in');

  const resize = parseLocalToolkitRequest('resize this photo to 800x600 px as webp', [sampleImage]);
  assert.ok(resize && resize.mode === 'media' && resize.job.kind === 'image_resize');
  assert.equal(resize.job.width, 800);
  assert.equal(resize.job.height, 600);
  assert.equal(resize.job.format, 'webp');

  const compress = parseLocalToolkitRequest('compress this image under 100 KB', [sampleImage]);
  assert.ok(compress && compress.mode === 'media' && compress.job.kind === 'image_compress');
  assert.equal(compress.job.targetKb, 100);

  const convert = parseLocalToolkitRequest('convert this photo to png', [sampleImage]);
  assert.ok(convert && convert.mode === 'media' && convert.job.kind === 'image_convert');
  assert.equal(convert.job.format, 'png');

  const exif = parseLocalToolkitRequest('strip exif metadata from photo', [sampleImage]);
  assert.ok(exif && exif.mode === 'media' && exif.job.kind === 'image_strip_metadata');

  const rot = parseLocalToolkitRequest('rotate image 90 degrees and make grayscale', [sampleImage]);
  assert.ok(rot && rot.mode === 'media' && rot.job.kind === 'image_transform');
  assert.equal(rot.job.rotateDeg, 90);
  assert.equal(rot.job.grayscale, true);
});

test('parseLocalToolkitRequest routes images-to-PDF and PDF info locally, heavy tools to JellyKit', () => {
  const imgPdf = parseLocalToolkitRequest('convert these images to a PDF A4', [sampleImage]);
  assert.ok(imgPdf && imgPdf.mode === 'media' && imgPdf.job.kind === 'images_to_pdf');
  assert.equal(imgPdf.job.pageSize, 'a4');

  const pdfInfo = parseLocalToolkitRequest('how many pages in this pdf?', [samplePdf]);
  assert.ok(pdfInfo && pdfInfo.mode === 'media' && pdfInfo.job.kind === 'pdf_info');

  const pdfCompress = parseLocalToolkitRequest('compress this pdf', [samplePdf]);
  assert.ok(pdfCompress && pdfCompress.mode === 'media' && pdfCompress.job.kind === 'pdf_compress');

  const pdf200 = parseLocalToolkitRequest('make the PDF under 200 KB', [samplePdf]);
  assert.ok(pdf200 && pdf200.mode === 'media' && pdf200.job.kind === 'pdf_compress');
  assert.equal(pdf200.job.targetKb, 200);

  const pdf20 = parseLocalToolkitRequest('make this PDF under 20 KB for signature', [samplePdf]);
  assert.ok(pdf20 && pdf20.mode === 'media' && pdf20.job.kind === 'pdf_compress');
  assert.equal(pdf20.job.targetKb, 20);

  const pdf400 = parseLocalToolkitRequest('make the pdf 400 kb', [samplePdf]);
  assert.ok(pdf400 && pdf400.mode === 'media' && pdf400.job.kind === 'pdf_compress');
  assert.equal(pdf400.job.targetKb, 400);

  const pngToSmallPdf = parseLocalToolkitRequest('convert this PNG into a PDF under 20 KB', [sampleImage]);
  assert.ok(pngToSmallPdf && pngToSmallPdf.mode === 'media' && pngToSmallPdf.job.kind === 'images_to_pdf');
  assert.equal(pngToSmallPdf.job.targetKb, 20);

  const showDl = parseLocalToolkitRequest('show downloads', []);
  assert.ok(showDl && showDl.mode === 'downloads');

  const pdfWord = parseLocalToolkitRequest('convert pdf to word', [samplePdf]);
  assert.ok(pdfWord && pdfWord.mode === 'jellykit_web');
  assert.equal(pdfWord.url, `${JELLYKIT_ORIGIN}/tools/pdf-to-word/`);

  const bgRem = parseLocalToolkitRequest('remove background from this photo', [sampleImage]);
  assert.ok(bgRem && bgRem.mode === 'jellykit_web');
  assert.equal(bgRem.url, `${JELLYKIT_ORIGIN}/tools/remove-background/`);
});

test('resolveDirectNavigationIntent maps jellykit and voice-dictated gelkit to jellykit.net', () => {
  assert.equal(resolveDirectNavigationIntent('open jellykit')?.url, 'https://jellykit.net');
  assert.equal(resolveDirectNavigationIntent('open gelkit')?.url, 'https://jellykit.net');
  assert.equal(isJellyKitUrl('https://jellykit.net/tools/pdf-merge/'), true);
  assert.equal(isJellyKitUrl('https://evil.example/jellykit.net'), false);
  for (const t of JELLYKIT_TOOLS) {
    assert.ok(buildJellyKitToolUrl(t).startsWith('https://jellykit.net/tools/'));
  }
});

test('runLocalTextUtility handles UUID, password, Base64, URL, JSON, and word count locally', () => {
  const uuid = runLocalTextUtility('uuid', '', 1);
  assert.equal(uuid.ok, true);
  assert.match(uuid.text, /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);

  const pw = runLocalTextUtility('password', '', 24);
  assert.equal(pw.ok, true);
  assert.match(pw.text, /24-char/);

  const enc = runLocalTextUtility('base64_encode', 'hello vectra');
  assert.equal(enc.ok, true);
  assert.ok(enc.text.includes('aGVsbG8gdmVjdHJh'));

  const dec = runLocalTextUtility('base64_decode', 'aGVsbG8gdmVjdHJh');
  assert.equal(dec.ok, true);
  assert.ok(dec.text.includes('hello vectra'));

  const json = runLocalTextUtility('json_format', '{"a":1,"b":[2,3]}');
  assert.equal(json.ok, true);
  assert.ok(json.text.includes('\n  "a": 1'));

  const wc = runLocalTextUtility('word_count', 'one two three four');
  assert.equal(wc.ok, true);
  assert.ok(wc.text.includes('4'));
});

test('buildPdfFromJpegs creates a valid multi-page binary PDF readable by analyzePdfBytes', () => {
  // Minimal valid JPEG SOI + SOF0 marker (320x240) + EOI
  const fakeJpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xf0, 0x01, 0x40,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9,
  ]);
  const dims = parseJpegDimensions(fakeJpeg);
  assert.deepEqual(dims, { width: 320, height: 240 });

  const pdfBytes = buildPdfFromJpegs(
    [
      { jpegBytes: fakeJpeg, width: 320, height: 240 },
      { jpegBytes: fakeJpeg, width: 320, height: 240 },
    ],
    { pageSize: 'a4' }
  );
  const text = new TextDecoder('latin1').decode(pdfBytes);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('xref\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));

  const info = analyzePdfBytes(pdfBytes);
  assert.equal(info.isPdf, true);
  assert.equal(info.version, '1.4');
  assert.equal(info.pageCount, 2);
  assert.equal(info.encrypted, false);
  assert.equal(formatBytes(1536), '1.5 KB');

  const extracted = extractJpegsFromPdf(pdfBytes);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0]?.width, 320);
  assert.equal(extracted[0]?.height, 240);
});
