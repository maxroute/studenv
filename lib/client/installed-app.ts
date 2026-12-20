/**
 * True for the page inside the Android app (StudenvActivity.java adds this to its
 * browser name). The app plays the opening itself, from the tap on its icon.
 */
export function inAndroidApp(userAgent: string | null | undefined): boolean {
  return /\bStudenvApp\//.test(userAgent ?? "");
}
