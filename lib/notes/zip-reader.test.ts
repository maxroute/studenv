import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { listZip, listZipDeep, ZipError } from "./zip-reader";

type Input = { path: string; data: string | Uint8Array; deflate?: boolean };

/** A minimal zip writer (no CRC check is made by the reader, so CRCs are left 0). */
function makeZip(files: Input[], comment = ""): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const raw = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    const data = file.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, file.deflate ? 8 : 0, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    locals.push(new Uint8Array(local.buffer), name, data);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, file.deflate ? 8 : 0, true);
    central.setUint32(20, data.length, true);
    central.setUint32(24, raw.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const directorySize = centrals.reduce((total, part) => total + part.length, 0);
  const commentBytes = encoder.encode(comment);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  end.setUint16(20, commentBytes.length, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer), commentBytes];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const blobOf = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]);

describe("zip reader", () => {
  it("lists files (not folders) and unpacks stored and deflated entries with UTF-8 names", async () => {
    const zip = makeZip(
      [
        { path: "Folder/", data: "" },
        { path: "Folder/Café 1a2b.md", data: "# Café\n\nThé ☕ ".repeat(50), deflate: true },
        { path: "plain.csv", data: "a,b\n1,2\n" },
      ],
      "a comment",
    );
    const entries = await listZip(blobOf(zip));
    assert.deepEqual(entries.map((entry) => [entry.path, entry.size]), [
      ["Folder/Café 1a2b.md", new TextEncoder().encode("# Café\n\nThé ☕ ".repeat(50)).length],
      ["plain.csv", 8],
    ]);
    assert.equal(await (await entries[0].blob()).text(), "# Café\n\nThé ☕ ".repeat(50));
    assert.equal(await (await entries[1].blob()).text(), "a,b\n1,2\n");
  });

  it("opens zips inside the zip, as Notion's Part-1.zip", async () => {
    const inner = makeZip([{ path: "Page 1a2b.md", data: "# Page", deflate: true }]);
    const outer = makeZip([
      { path: "Export-abc-Part-1.zip", data: inner, deflate: true },
      { path: "Sub/Inner.zip", data: inner },
    ]);
    const entries = await listZipDeep(blobOf(outer));
    assert.deepEqual(entries.map((entry) => entry.path), ["Page 1a2b.md", "Sub/Page 1a2b.md"]);
    assert.equal(await (await entries[1].blob()).text(), "# Page");
  });

  it("refuses a file that isn't a zip", async () => {
    await assert.rejects(listZip(new Blob(["not a zip at all"])), ZipError);
  });
});
