import { lookup } from "node:dns/promises";
import { prisma } from "@/lib/db/prisma";
import * as aiRepository from "@/lib/repositories/ai.repository";
import { getOrCreateAssetForItem } from "@/lib/services/item-asset.service";
import { extractReadableText, isPublicAddress, MIN_ARTICLE_CHARS } from "@/lib/study/article-text";

/**
 * Saved web links, read for study: the page is fetched once, its readable text
 * kept where video transcripts are kept, and the study tools take it from there.
 */

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8_000;

const refuse = (message: string, status = 422) => Object.assign(new Error(message), { status });

/** The address may be fetched: http or https on the usual ports, to a public machine only. */
async function checkAddress(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refuse("That link isn't a web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw refuse("Only web links can be read.");
  if (url.username || url.password) throw refuse("Links with a login in them can't be read.");
  if (url.port && url.port !== "80" && url.port !== "443") throw refuse("That link can't be read.");
  const addresses = await lookup(url.hostname, { all: true }).catch(() => []);
  if (addresses.length === 0 || addresses.some((entry) => !isPublicAddress(entry.address))) throw refuse("That link can't be read.");
  return url;
}

async function fetchHtml(start: string): Promise<string> {
  let url = await checkAddress(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0 (compatible; StudenvReader/1.0)", Accept: "text/html,application/xhtml+xml" },
      });
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get("location");
        if (!next) throw refuse("That page couldn't be read.");
        // Every hop is checked again: a public page may send you somewhere private.
        url = await checkAddress(new URL(next, url).toString());
        continue;
      }
      if (!response.ok) throw refuse("That page couldn't be opened, so it can't be read.");
      if (!/html|xml/i.test(response.headers.get("content-type") ?? "")) throw refuse("That link isn't a web page with text.");
      const reader = response.body?.getReader();
      if (!reader) throw refuse("That page couldn't be read.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          void reader.cancel();
          break;
        }
        chunks.push(value);
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
    } catch (error) {
      if (error instanceof Error && "status" in error) throw error;
      throw refuse("That page couldn't be reached, so it can't be read.");
    } finally {
      clearTimeout(timer);
    }
  }
  throw refuse("That link sends you around too many times to be read.");
}

/**
 * The stored file behind one of the user's saved links, with its text read and
 * kept (once). Returns the asset the study tools take their passages from.
 */
export async function ensureArticleText(userId: string, itemId: string): Promise<{ assetId: string }> {
  const item = await prisma.item.findFirst({ where: { id: itemId, userId, type: "article" }, select: { id: true, url: true, title: true } });
  if (!item) throw refuse("Choose a saved link to study.", 404);
  const asset = await getOrCreateAssetForItem(item.id, userId);
  const known = await prisma.aiAnalysis.findFirst({ where: { assetId: asset.id, transcript: { not: null } }, select: { id: true } });
  if (known) return { assetId: asset.id };
  if (!item.url) throw refuse("This link has no address to read.");
  const { title, text } = extractReadableText(await fetchHtml(item.url));
  if (text.length < MIN_ARTICLE_CHARS) {
    throw refuse("Studenv couldn't find the text of this page. It may need a login, or build itself with scripts.");
  }
  await aiRepository.saveTranscript(asset.id, text);
  // A link saved under just its website's name takes the page's own title.
  if (title && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(item.title.trim())) {
    const name = title.slice(0, 200);
    await prisma.item.update({ where: { id: item.id }, data: { title: name } });
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { title: name } });
  }
  return { assetId: asset.id };
}
