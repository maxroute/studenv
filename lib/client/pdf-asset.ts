/** The stored file behind a saved PDF, created on first open; null when there is none. */
export async function itemPdfAssetId(itemId: string): Promise<string | null> {
  const response = await fetch(`/api/items/${encodeURIComponent(itemId)}/asset`, { method: "POST" }).catch(() => null);
  const json: unknown = await response?.json().catch(() => null);
  if (!response?.ok || !json || typeof json !== "object" || !("data" in json)) return null;
  const { data } = json;
  return data && typeof data === "object" && "assetId" in data && typeof data.assetId === "string" ? data.assetId : null;
}
