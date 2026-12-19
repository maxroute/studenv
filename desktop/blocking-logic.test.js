const { test } = require("node:test");
const assert = require("node:assert/strict");
const logic = require("./blocking-logic");

test("a site is reduced to its host, and Studenv's own hosting is never blockable", () => {
  assert.equal(logic.normalizeSite("https://www.YouTube.com/watch?v=1"), "youtube.com");
  assert.equal(logic.normalizeSite("reddit.com"), "reddit.com");
  assert.equal(logic.normalizeSite("m.facebook.com/"), "m.facebook.com");
  for (const bad of ["", "   ", "localhost", "studenv-online.vercel.app", "vercel.app", "192.168.0.1", "not a site", "com", 5, null, "javascript:alert(1)"]) {
    assert.equal(logic.normalizeSite(bad), null, String(bad));
  }
});

test("an app is a plain name, and system names are refused", () => {
  assert.equal(logic.normalizeApp("Discord.app"), "Discord");
  assert.equal(logic.normalizeApp("  steam.exe "), "steam");
  for (const bad of ["", "Finder", "explorer.exe", "Studenv", "a/b", "x".repeat(81), 3]) assert.equal(logic.normalizeApp(bad), null, String(bad));
});

test("saved settings are cleaned, de-duplicated and default to off", () => {
  assert.deepEqual(logic.parseConfig(null), { appsOn: false, sitesOn: false, focusOn: false, apps: [], sites: [] });
  const config = logic.parseConfig({ appsOn: true, sitesOn: "yes", apps: ["Discord", "discord", "Finder", 4], sites: ["youtube.com", "https://www.youtube.com", "vercel.app"] });
  assert.deepEqual(config, { appsOn: true, sitesOn: false, focusOn: false, apps: ["Discord"], sites: ["youtube.com"] });
});

test("the hosts file gets a block, replaces an old one, and loses it again, keeping the rest", () => {
  const original = "127.0.0.1 localhost\n255.255.255.255 broadcasthost\n::1 localhost\n";
  const blocked = logic.withBlock(original, ["youtube.com", "reddit.com"]);
  assert.ok(blocked.startsWith(original));
  assert.match(blocked, /0\.0\.0\.0 youtube\.com\n0\.0\.0\.0 www\.youtube\.com/);
  assert.equal(logic.hasBlock(blocked), true);
  const changed = logic.withBlock(blocked, ["twitter.com"]);
  assert.equal(changed.includes("youtube.com"), false);
  assert.match(changed, /twitter\.com/);
  assert.equal(changed.split("BEGIN STUDENV").length - 1, 1);
  assert.equal(logic.withoutBlock(blocked), original);
  assert.equal(logic.hasBlock(logic.withoutBlock(blocked)), false);
  assert.equal(logic.withBlock(original, []), original);
});

test("a file with a block cut off mid-way still unblocks cleanly", () => {
  const broken = `127.0.0.1 localhost\n${logic.BEGIN}\n0.0.0.0 x.com\n`;
  assert.equal(logic.withoutBlock(broken).includes("x.com"), false);
  assert.match(logic.withoutBlock(broken), /localhost/);
});

test("running apps are read from ps and tasklist output", () => {
  const ps = "  1 /sbin/launchd\n 4242 /Applications/Discord.app/Contents/MacOS/Discord\n 77 /usr/bin/firefox\n";
  assert.deepEqual(logic.parsePs(ps).map((p) => p.name), ["launchd", "Discord", "firefox"]);
  const tasks = '"Discord.exe","1234","Console","1","90,000 K"\r\n"explorer.exe","900","Console","1","50 K"\r\n';
  assert.deepEqual(logic.parseTasklist(tasks), [{ pid: 1234, name: "Discord" }, { pid: 900, name: "explorer" }]);
});

test("only blocked apps are closed, never this app or the system", () => {
  const running = [
    { pid: 1, name: "launchd" },
    { pid: 10, name: "Discord" },
    { pid: 11, name: "discord" },
    { pid: 12, name: "Finder" },
    { pid: 99, name: "Discord" },
    { pid: 20, name: "Slack" },
  ];
  assert.deepEqual(logic.toClose(running, ["Discord", "Finder"], 99).map((p) => p.pid), [10, 11]);
});

test("a block lasts a whole number of minutes between 1 and 480", () => {
  assert.equal(logic.minutesOf(25), 25);
  assert.equal(logic.minutesOf(24.6), 25);
  for (const bad of [0, -5, 481, "25", NaN, null]) assert.equal(logic.minutesOf(bad), null, String(bad));
});
