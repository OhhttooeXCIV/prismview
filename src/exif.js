// Feature 3: Zero-Dependency Binary JPEG APP1 / EXIF Metadata Parser

function readAscii(view, offset, len) {
  let out = "";
  const end = Math.min(view.byteLength, offset + len);
  for (let i = offset; i < end; i++) {
    const c = view.getUint8(i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out.trim();
}

function readRational(view, offset, littleEndian) {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (!den) return null;
  return { num, den, value: num / den };
}

function readIfdValue(view, tiffStart, entryOff, littleEndian) {
  const type = view.getUint16(entryOff + 2, littleEndian);
  const count = view.getUint32(entryOff + 4, littleEndian);
  const valOff = entryOff + 8;

  if (type === 2) { // ASCII
    const strOff = count > 4 ? tiffStart + view.getUint32(valOff, littleEndian) : valOff;
    return readAscii(view, strOff, count);
  }
  if (type === 3) { // SHORT (16-bit)
    return view.getUint16(valOff, littleEndian);
  }
  if (type === 4) { // LONG (32-bit)
    return view.getUint32(valOff, littleEndian);
  }
  if (type === 5) { // RATIONAL (2x uint32)
    const rOff = tiffStart + view.getUint32(valOff, littleEndian);
    return readRational(view, rOff, littleEndian);
  }
  return null;
}

function formatExposure(rat) {
  if (!rat || !Number.isFinite(rat.value) || rat.value <= 0) return null;
  if (rat.value >= 1) return `${rat.value.toFixed(1).replace(/\.0$/, "")}s`;
  const inv = Math.round(1 / rat.value);
  return `1/${inv}s`;
}

export function parseJpegExif(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return null;
  const view = new DataView(arrayBuffer);
  // JPEG SOI marker 0xFFD8
  if (view.getUint16(0, false) !== 0xffd8) return null;

  let offset = 2;
  while (offset + 4 < view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffda || marker === 0xffd9) break; // SOS or EOI
    if ((marker & 0xff00) !== 0xff00) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2) break;

    if (marker === 0xffe1) { // APP1
      const header = readAscii(view, offset + 2, 6);
      if (header === "Exif") {
        const tiffStart = offset + 8;
        if (tiffStart + 8 > view.byteLength) return null;
        const endianMark = view.getUint16(tiffStart, false);
        const le = endianMark === 0x4949;
        if (!le && endianMark !== 0x4d4d) return null;
        if (view.getUint16(tiffStart + 2, le) !== 0x002a) return null;

        const firstIfdOff = tiffStart + view.getUint32(tiffStart + 4, le);
        const out = {};
        let exifSubIfdOff = 0;

        const scanIfd = (ifdOff, isSub) => {
          if (!ifdOff || ifdOff + 2 > view.byteLength) return;
          const entries = view.getUint16(ifdOff, le);
          for (let i = 0; i < entries; i++) {
            const eOff = ifdOff + 2 + i * 12;
            if (eOff + 12 > view.byteLength) break;
            const tag = view.getUint16(eOff, le);
            const val = readIfdValue(view, tiffStart, eOff, le);
            if (!isSub) {
              if (tag === 0x010f && val) out.make = val;
              else if (tag === 0x0110 && val) out.model = val;
              else if (tag === 0x0112 && val) out.orientation = val;
              else if (tag === 0x0132 && val && !out.dateTaken) out.dateTaken = val;
              else if (tag === 0x8769 && val) exifSubIfdOff = tiffStart + val;
            } else {
              if (tag === 0x9003 && val) out.dateTaken = val;
              else if (tag === 0x829a && val) out.shutter = formatExposure(val);
              else if (tag === 0x829d && val && Number.isFinite(val.value)) out.aperture = `f/${val.value.toFixed(1).replace(/\.0$/, "")}`;
              else if (tag === 0x8827 && val) out.iso = `ISO ${val}`;
              else if (tag === 0x920a && val && Number.isFinite(val.value)) out.focalLength = `${Math.round(val.value)}mm`;
            }
          }
        };

        scanIfd(firstIfdOff, false);
        if (exifSubIfdOff) scanIfd(exifSubIfdOff, true);
        return Object.keys(out).length ? out : null;
      }
    }
    offset += segLen;
  }
  return null;
}

export async function readExifFromFile(file) {
  if (!file || !/\.jpe?g$/i.test(file.name || "")) return null;
  try {
    const slice = file.slice(0, 131072); // Read only first 128 KB (fast!)
    const buf = await slice.arrayBuffer();
    return parseJpegExif(buf);
  } catch {
    return null;
  }
}
