export type DownloadPlatform = "android" | "ios" | "windows" | "mac";

/**
 * Which download suits the visitor's device, or null when none clearly does.
 * An iPad calls itself a Mac, so a "Mac" with a touch screen is an iPad.
 */
export function downloadPlatform(userAgent: string, touchPoints: number): DownloadPlatform | null {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  if (/macintosh|mac os x/i.test(userAgent)) return touchPoints > 1 ? "ios" : "mac";
  if (/windows/i.test(userAgent)) return "windows";
  return null;
}
