// The rules of blocking, kept free of Electron so they can be tested: what may
// be blocked, how the hosts file is changed, and which running apps to close.

const BEGIN = "# BEGIN STUDENV BLOCK (remove everything down to END to unblock)";
const END = "# END STUDENV BLOCK";

/** Names that are never closed: the system, this app, and the tools to undo a block. */
const NEVER_CLOSE = new Set(
  [
    "studenv", "electron", "finder", "dock", "systemuiserver", "windowserver", "loginwindow", "launchd", "kernel_task",
    "explorer", "taskmgr", "system", "services", "svchost", "csrss", "winlogon", "dwm", "lsass",
    "systemsettings", "system settings", "system preferences", "terminal", "activity monitor", "settings",
    "systemd", "init", "gnome-shell", "plasmashell", "xorg", "sshd", "bash", "zsh", "sh", "node",
  ].map((name) => name.toLowerCase()),
);

const MAX_ITEMS = 100;

/** A website as a bare host name ("youtube.com"), or null when it isn't one that can be blocked. */
function normalizeSite(input) {
  if (typeof input !== "string") return null;
  let text = input.trim().toLowerCase();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `https://${text}`;
  let host;
  try {
    host = new URL(text).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!/^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return null;
  // Studenv itself (and the hosting it lives on) can never be blocked: that would lock the person out of the way back.
  if (host === "vercel.app" || host.endsWith(".vercel.app") || host === "localhost") return null;
  return host;
}

/** An app as the name people see ("Discord", "discord.exe"), or null. */
function normalizeApp(input) {
  if (typeof input !== "string") return null;
  const name = input.trim().replace(/\.(exe|app)$/i, "").replace(/\s+/g, " ");
  if (!name || name.length > 80 || /[\\/:*?"<>|\0]/.test(name)) return null;
  return NEVER_CLOSE.has(name.toLowerCase()) ? null : name;
}

function list(value, normalize) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    const clean = normalize(entry);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

/** The saved settings, or defaults: everything off. Anything unreadable is dropped, never trusted. */
function parseConfig(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return {
    appsOn: value.appsOn === true,
    sitesOn: value.sitesOn === true,
    focusOn: value.focusOn === true,
    apps: list(value.apps, normalizeApp),
    sites: list(value.sites, normalizeSite),
  };
}

/** The hosts file with Studenv's block (replacing an earlier one) for these sites; every other line is kept. */
function withBlock(hosts, sites) {
  const clean = withoutBlock(hosts);
  if (sites.length === 0) return clean;
  const lines = sites.flatMap((site) => [`0.0.0.0 ${site}`, `0.0.0.0 www.${site}`, `:: ${site}`, `:: www.${site}`]);
  const base = clean.endsWith("\n") || clean === "" ? clean : `${clean}\n`;
  return `${base}${BEGIN}\n${lines.join("\n")}\n${END}\n`;
}

/** The hosts file without any Studenv block. */
function withoutBlock(hosts) {
  const lines = hosts.split(/\r?\n/);
  const out = [];
  let inside = false;
  for (const line of lines) {
    if (line.trim() === BEGIN) inside = true;
    else if (inside && line.trim() === END) inside = false;
    else if (!inside) out.push(line);
  }
  // An END that never came: what followed BEGIN is Studenv's, but nothing after the file's end is lost.
  return out.join("\n");
}

const hasBlock = (hosts) => hosts.split(/\r?\n/).some((line) => line.trim() === BEGIN);

/** Process lines from `ps -axo pid=,comm=` (macOS, Linux) as { pid, name }. */
function parsePs(output) {
  const result = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const path = match[2];
    // "/Applications/Discord.app/Contents/MacOS/Discord" is "Discord"; "/usr/bin/firefox" is "firefox".
    const app = /\/([^/]+)\.app\//.exec(path);
    result.push({ pid: Number(match[1]), name: (app ? app[1] : path.split("/").pop()) ?? "" });
  }
  return result;
}

/** Process lines from `tasklist /fo csv /nh` (Windows) as { pid, name }. */
function parseTasklist(output) {
  const result = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^"([^"]+)","(\d+)"/.exec(line);
    if (match) result.push({ pid: Number(match[2]), name: match[1].replace(/\.exe$/i, "") });
  }
  return result;
}

/** The processes of blocked apps: matched by name, never this app's own, never the system's. */
function toClose(processes, blocked, ownPid) {
  const wanted = new Set(blocked.map((name) => name.toLowerCase()));
  return processes.filter((entry) => entry.pid !== ownPid && entry.pid > 1 && wanted.has(entry.name.toLowerCase()) && !NEVER_CLOSE.has(entry.name.toLowerCase()));
}

/** How long a block lasts: whole minutes from 1 to 480, or null. */
function minutesOf(value) {
  const minutes = typeof value === "number" ? Math.round(value) : NaN;
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= 480 ? minutes : null;
}

module.exports = { BEGIN, END, NEVER_CLOSE, hasBlock, minutesOf, normalizeApp, normalizeSite, parseConfig, parsePs, parseTasklist, toClose, withBlock, withoutBlock };
