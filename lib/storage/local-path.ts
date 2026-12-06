import path from "path";

/**
 * Where a local-storage key is written, or null when the key would leave
 * `root`: absolute paths, "..", ".", backslashes and NUL bytes are refused,
 * and the resolved path must stay inside `root`.
 */
export function localStoragePath(root: string, key: string | null): string | null {
  if (!key || !key.trim() || key.length > 500) return null;
  if (key.startsWith("/") || key.includes("\\") || key.includes("\0")) return null;
  if (key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, key);
  return target.startsWith(base + path.sep) ? target : null;
}
