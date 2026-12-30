// Lossless metadata removal: the compressed image data is copied byte for byte, so every pixel
// stays identical. Keeps what affects the picture (color profile, rotation) and drops the rest:
// EXIF (GPS, camera serial number), XMP, IPTC, comments and embedded previews.

function readOrientation(segment) {
  if (segment.toString('latin1', 4, 10) !== 'Exif\0\0') return null;
  const tiff = segment.subarray(10);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  try {
    const ifd = u32(4);
    for (let i = 0; i < u16(ifd); i++) {
      const entry = ifd + 2 + i * 12;
      if (u16(entry) === 0x0112) return u16(entry + 8);
    }
  } catch {
    // Damaged EXIF: treat it as not rotated.
  }
  return null;
}

function orientationSegment(orientation) {
  const segment = Buffer.from('ffe100224578696600004d4d002a000000080001011200030000000100000000' + '00000000', 'hex');
  segment.writeUInt16BE(orientation, 28);
  return segment;
}

function keepSegment(marker, segment) {
  if (marker === 0xe0) return segment.toString('latin1', 4, 8) === 'JFIF';
  if (marker === 0xe2) return segment.toString('latin1', 4, 15) === 'ICC_PROFILE';
  if (marker === 0xee) return true; // Adobe color transform, needed to decode the colors
  return !(marker >= 0xe1 && marker <= 0xef) && marker !== 0xfe;
}

export function stripJpeg(data) {
  if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8) throw new Error('not a valid JPEG');
  const kept = [];
  let orientation = null;
  let pos = 2;

  while (true) {
    while (data[pos] === 0xff && data[pos + 1] === 0xff) pos++; // padding
    if (data[pos] !== 0xff || pos + 1 >= data.length) throw new Error('the JPEG is damaged or incomplete');
    const marker = data[pos + 1];
    // Stop at the end of the main image: phones append extra images (with their own GPS data).
    if (marker === 0xd9) break;

    const end = pos + 2 + data.readUInt16BE(pos + 2);
    const segment = data.subarray(pos, end);
    if (marker === 0xe1) orientation ??= readOrientation(segment);
    if (keepSegment(marker, segment)) kept.push(segment);
    pos = end;

    if (marker === 0xda) {
      let next = pos;
      while (true) {
        next = data.indexOf(0xff, next);
        if (next === -1 || next + 1 >= data.length) throw new Error('the JPEG is damaged or incomplete');
        const code = data[next + 1];
        if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) next += 2;
        else if (code === 0xff) next += 1;
        else break;
      }
      kept.push(data.subarray(pos, next));
      pos = next;
    }
  }

  const rotation = orientation > 1 && orientation <= 8 ? [orientationSegment(orientation)] : [];
  return Buffer.concat([data.subarray(0, 2), ...rotation, ...kept, Buffer.from([0xff, 0xd9])]);
}

// Only what is needed to draw the picture (the last three are for animated PNGs). Apps can add
// chunks of their own with private data, so anything not listed here is dropped.
const PNG_KEEP = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'mDCV', 'cLLI',
  'acTL', 'fcTL', 'fdAT',
]);

export function stripPng(data) {
  if (data.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a valid PNG');
  const kept = [data.subarray(0, 8)];
  for (let pos = 8; pos + 12 <= data.length; ) {
    const end = pos + 12 + data.readUInt32BE(pos);
    if (end > data.length) break;
    const type = data.toString('latin1', pos + 4, pos + 8);
    if (PNG_KEEP.has(type)) kept.push(data.subarray(pos, end));
    if (type === 'IEND') return Buffer.concat(kept);
    pos = end;
  }
  throw new Error('the PNG is damaged or incomplete');
}
