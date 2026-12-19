// Blocking on this computer. Apps are closed every few seconds while a block
// lasts; websites are blocked by a marked section of the hosts file, which
// needs the computer's admin password each time it is changed (asked only when
// a block with websites starts or ends). A block always has an end time.
const { app, dialog } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const logic = require("./blocking-logic");

const HOSTS = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "drivers", "etc", "hosts") : "/etc/hosts";
const TICK_MS = 2500;
/** A block started by a focus session ends with it, but never lasts more than this. */
const FOCUS_CAP_MINUTES = 480;

let config = logic.parseConfig(null);
/** What is running now: when it ends, and why it started. */
let session = { until: 0, source: null, sitesApplied: false };
let timer = null;
let seen = new Map();

const file = () => path.join(app.getPath("userData"), "blocking.json");

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
    config = logic.parseConfig(saved.config);
    session = {
      until: Number.isFinite(saved.until) ? saved.until : 0,
      source: saved.source === "focus" || saved.source === "manual" ? saved.source : null,
      sitesApplied: saved.sitesApplied === true,
    };
  } catch {
    // First run, or an unreadable file: everything stays off.
  }
}

function save() {
  try {
    fs.writeFileSync(file(), JSON.stringify({ config, ...session }));
  } catch (error) {
    console.error("Could not save the blocking settings:", error.message);
  }
}

const active = () => session.until > Date.now();

function status() {
  return {
    platform: process.platform,
    supported: { apps: true, sites: ["darwin", "win32", "linux"].includes(process.platform), notifications: false },
    config,
    active: active(),
    until: active() ? session.until : null,
    source: active() ? session.source : null,
    sitesApplied: session.sitesApplied,
  };
}

// ─── Apps ────────────────────────────────────────────────────
function run(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) => resolve(error ? "" : String(stdout)));
  });
}

async function runningApps() {
  if (process.platform === "win32") return logic.parseTasklist(await run("tasklist", ["/fo", "csv", "/nh"]));
  return logic.parsePs(await run("ps", ["-axo", "pid=,comm="]));
}

async function closeApps() {
  if (config.apps.length === 0) return;
  const targets = logic.toClose(await runningApps(), config.apps, process.pid);
  const next = new Map();
  for (const target of targets) {
    try {
      // First a polite request; one that is still there a tick later is stopped outright.
      process.kill(target.pid, seen.has(target.pid) ? "SIGKILL" : "SIGTERM");
      next.set(target.pid, true);
    } catch {
      // Already gone, or not ours to close.
    }
  }
  seen = next;
}

// ─── Websites (the hosts file) ───────────────────────────────
function elevated(newHosts) {
  return new Promise((resolve) => {
    const temp = path.join(os.tmpdir(), `studenv-hosts-${process.pid}.tmp`);
    // The path goes into a command line: only plain characters are allowed.
    if (!/^[\w\\/.: -]+$/.test(temp) || /'/.test(temp)) return resolve(false);
    try {
      fs.writeFileSync(temp, newHosts);
    } catch {
      return resolve(false);
    }
    const done = (error) => {
      fs.rm(temp, { force: true }, () => undefined);
      resolve(!error);
    };
    if (process.platform === "darwin") {
      const script = `do shell script "cp '${temp}' /etc/hosts && (dscacheutil -flushcache; killall -HUP mDNSResponder; true)" with administrator privileges with prompt "Studenv needs your password to change which websites are blocked."`;
      execFile("osascript", ["-e", script], done);
    } else if (process.platform === "win32") {
      const command = `Copy-Item -LiteralPath '${temp}' -Destination '${HOSTS}' -Force; ipconfig /flushdns | Out-Null`;
      execFile("powershell", ["-NoProfile", "-Command", `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-Command',"${command.replace(/"/g, '\\"')}"`], { windowsHide: true }, done);
    } else {
      execFile("pkexec", ["sh", "-c", `cp '${temp}' /etc/hosts`], done);
    }
  });
}

async function setSites(on) {
  let current = "";
  try {
    current = fs.readFileSync(HOSTS, "utf8");
  } catch {
    return false;
  }
  const next = on ? logic.withBlock(current, config.sites) : logic.withoutBlock(current);
  if (next === current) return true;
  return elevated(next);
}

// ─── Start and stop ──────────────────────────────────────────
function schedule() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (!active()) {
      void stop();
      return;
    }
    if (config.appsOn) void closeApps();
  }, TICK_MS);
}

/** Starts a block for some minutes; the answer says what could not be switched on. */
async function start(minutes, source = "manual") {
  const length = logic.minutesOf(minutes);
  if (length === null) return { ok: false, error: "Choose how long to block, from 1 minute to 8 hours." };
  const apps = config.appsOn && config.apps.length > 0;
  const sites = config.sitesOn && config.sites.length > 0;
  if (!apps && !sites) return { ok: false, error: "Switch on apps or websites and add something to block first." };
  if (active()) return { ok: false, error: "A block is already running." };
  const problems = [];
  let sitesApplied = false;
  if (sites) {
    sitesApplied = await setSites(true);
    if (!sitesApplied) problems.push("The websites could not be blocked: the password wasn't given, or this computer doesn't allow it.");
  }
  if (!apps && !sitesApplied) return { ok: false, error: problems.join(" ") };
  session = { until: Date.now() + length * 60_000, source, sitesApplied };
  save();
  schedule();
  if (apps) void closeApps();
  return { ok: true, problems, status: status() };
}

/** Ends the block now and puts the hosts file back. */
async function stop() {
  clearInterval(timer);
  timer = null;
  seen = new Map();
  let problem = null;
  if (session.sitesApplied) {
    if (await setSites(false)) session.sitesApplied = false;
    else problem = "The website block could not be removed. Studenv will ask again when it opens.";
  }
  session = { ...session, until: 0, source: null };
  save();
  return { ok: problem === null, error: problem, status: status() };
}

function setConfig(value) {
  config = logic.parseConfig(value);
  save();
  return status();
}

/** A focus session started or ended: blocks with it when that is switched on. */
async function focus(running) {
  if (!config.focusOn) return status();
  if (running && !active()) await start(FOCUS_CAP_MINUTES, "focus");
  else if (!running && active() && session.source === "focus") await stop();
  return status();
}

/** When the app opens: carry on a block that is still running, and offer to remove one that has ended. */
async function resume(window) {
  load();
  if (active()) {
    schedule();
    return;
  }
  if (session.sitesApplied) {
    const choice = await dialog.showMessageBox(window ?? undefined, {
      type: "info",
      message: "A website block from earlier has ended.",
      detail: "Studenv can remove it now. Your computer will ask for its password.",
      buttons: ["Remove it", "Later"],
      defaultId: 0,
    });
    if (choice.response === 0) await stop();
  }
}

/** Quitting during a block: keep it going, or end it first. True when quitting may go on. */
async function beforeQuit(window) {
  if (!active()) return true;
  const choice = await dialog.showMessageBox(window ?? undefined, {
    type: "question",
    message: "Blocking is still on.",
    detail: "Apps are only closed while Studenv is open. Websites stay blocked until the time is up.",
    buttons: ["Keep blocking and quit", "Stop blocking and quit", "Cancel"],
    defaultId: 0,
    cancelId: 2,
  });
  if (choice.response === 2) return false;
  if (choice.response === 1) await stop();
  return true;
}

module.exports = { beforeQuit, focus, load, resume, setConfig, start, status, stop };
