// ---------------------------------------------------------------------------
// A small .zip reader for imports
// ---------------------------------------------------------------------------
//
// Reads the file list of a zip from its central directory and unpacks only
// the entries asked for, straight from the Blob (a picked File), so a large
// export with images and videos is never read into memory whole. Uses the
// platform's DecompressionStream ("deflate-raw"): browsers, the desktop app
// and Node all have it. Zip64 (very large or very full archives) is
// supported; encrypted entries and methods other than stored and deflate are
// refused. Zips inside the zip (Notion splits large exports into
// "…-Part-1.zip" files) are opened too when the caller asks for them.

export type ZipEntry = {
  /** Path inside the archive, with "/" separators. */
  path: string;
  /** Unpacked size in bytes. */
  size: number;
  /** The entry's bytes, unpacked. */
  blob: () => Promise<Blob>;
};

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_COMMENT = 0xffff;

export class ZipError extends Error {}

async function bytesOf(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** A 64-bit little-endian number, exact up to 2^53. */
function uint64(view: DataView, at: number): number {
  return view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;
}

type Directory = { offset: number; size: number; count: number };

async function findDirectory(blob: Blob): Promise<Directory> {
  const tailStart = Math.max(0, blob.size - (22 + MAX_COMMENT));
  const tail = await bytesOf(blob, tailStart, blob.size);
  let at = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("This file isn't a zip archive.");
  let directory: Directory = {
    count: tail.getUint16(at + 10, true),
    size: tail.getUint32(at + 12, true),
    offset: tail.getUint32(at + 16, true),
  };
  const zip64 = directory.count === 0xffff || directory.size === 0xffffffff || directory.offset === 0xffffffff;
  if (zip64 && at >= 20 && tail.getUint32(at - 20, true) === ZIP64_LOCATOR) {
    const recordAt = uint64(tail, at - 20 + 8);
    const record = await bytesOf(blob, recordAt, recordAt + 56);
    if (record.getUint32(0, true) !== ZIP64_EOCD) throw new ZipError("This zip archive is damaged.");
    directory = { count: uint64(record, 32), size: uint64(record, 40), offset: uint64(record, 48) };
  }
  if (directory.offset + directory.size > blob.size) throw new ZipError("This zip archive is incomplete or damaged.");
  return directory;
}

const utf8 = new TextDecoder("utf-8");

/** Every file entry in the archive (folders left out). */
export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  const directory = await findDirectory(blob);
  const view = await bytesOf(blob, directory.offset, directory.offset + directory.size);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let n = 0; n < directory.count; n++) {
    if (at + 46 > view.byteLength || view.getUint32(at, true) !== CENTRAL) throw new ZipError("This zip archive is damaged.");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    let packed = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let localAt = view.getUint32(at + 42, true);
    const nameBytes = new Uint8Array(view.buffer, view.byteOffset + at + 46, nameLength);
    // Notion and most tools write UTF-8 names, flagged or not.
    const path = utf8.decode(nameBytes).replace(/\\/g, "/");

    // Zip64 sizes and offset live in extra field 0x0001, in this order, only when the 32-bit field is full.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = view.getUint16(extra, true);
      const length = view.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) {
          size = uint64(view, field);
          field += 8;
        }
        if (packed === 0xffffffff) {
          packed = uint64(view, field);
          field += 8;
        }
        if (localAt === 0xffffffff) localAt = uint64(view, field);
      }
      extra += 4 + length;
    }
    at = extraEnd + commentLength;

    if (path.endsWith("/")) continue;
    const encrypted = (flags & 1) === 1;
    const entryPacked = packed;
    const entryLocal = localAt;
    entries.push({
      path,
      size,
      blob: async () => {
        if (encrypted) throw new ZipError(`${path} is encrypted.`);
        const local = await bytesOf(blob, entryLocal, entryLocal + 30);
        if (local.getUint32(0, true) !== LOCAL) throw new ZipError("This zip archive is damaged.");
        const dataAt = entryLocal + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        const data = blob.slice(dataAt, dataAt + entryPacked);
        if (method === 0) return data;
        if (method !== 8) throw new ZipError(`${path} is packed in a way this reader doesn't support.`);
        return new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      },
    });
  }
  return entries;
}

/**
 * The archive's entries, with the entries of zips inside it in their place
 * (paths kept relative to that inner zip, as if it had been unpacked there).
 */
export async function listZipDeep(blob: Blob, openInner: (path: string) => boolean = (path) => /\.zip$/i.test(path), depth = 0): Promise<ZipEntry[]> {
  const entries = await listZip(blob);
  const out: ZipEntry[] = [];
  for (const entry of entries) {
    if (depth < 2 && openInner(entry.path)) {
      const folder = entry.path.split("/").slice(0, -1).join("/");
      for (const inner of await listZipDeep(await entry.blob(), openInner, depth + 1)) {
        out.push({ ...inner, path: folder ? `${folder}/${inner.path}` : inner.path });
      }
    } else {
      out.push(entry);
    }
  }
  return out;
}
