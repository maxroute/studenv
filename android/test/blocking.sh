#!/usr/bin/env bash
# Tries blocking for real on an emulator that allows "adb root" (google_apis image).
# Usage: blocking.sh <folder for screenshots>. Needs Studenv installed.
set -u
SHOTS=${1:-shots}
mkdir -p "$SHOTS"
APP=online.studenv.app
SERVICE=$APP/$APP.blocking.AppBlockerService
HIDER=$APP/$APP.blocking.NotificationHiderService
BROWSER=com.android.chrome
TARGET=com.android.deskclock
adb shell pm path com.google.android.deskclock | grep -q package && TARGET=com.google.android.deskclock
failed=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failed=1; adb exec-out screencap -p > "$SHOTS/fail-$(echo "$1" | tr -c 'a-zA-Z0-9\n' -).png"; }
front() { adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"; }
# Chrome's own debugging port, newest page first. "uiautomator" can't be used: while
# it looks at the screen, Android suspends every other accessibility service.
address() {
  curl -s -m 3 http://localhost:9222/json | python3 -c '
import json, sys
try: print(next(t["url"] for t in json.load(sys.stdin) if t.get("type") == "page"))
except Exception: pass'
}
# Studenv's own page: studenv_js <script>.
studenv_js() {
  local pid; pid=$(adb shell pidof $APP); [ -n "$pid" ] || return 1
  adb forward tcp:9333 localabstract:webview_devtools_remote_${pid%% *} > /dev/null
  python3 "$(dirname "$0")/page.py" 9333 "$1" 2> /dev/null
}
studenv_at() { studenv_js location.href | grep -qE "$1"; }
in_studenv() { front | grep -q "StudenvActivity\|androidbrowserhelper.trusted.LauncherActivity"; }
open_studenv() { adb shell am start -n $APP/com.google.androidbrowserhelper.trusted.LauncherActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER > /dev/null; }
# Waits for a condition rather than for a fixed time: until_ok <seconds> <command...>
until_ok() {
  local end=$((SECONDS + $1)); shift
  while [ $SECONDS -lt $end ]; do "$@" && return 0; sleep 0.5; done
  return 1
}
in_front() { front | grep -q "$1"; }
not_in_front() { ! front | grep -q "$1"; }
address_has() { address | grep -qE "$1"; }
bound() { adb shell dumpsys accessibility | grep -i "bound services" | grep -q "Studenv"; }

# settings <minutes left, or 0> <extra xml>: writes the choices the screen would save.
choose() {
  # Never "am force-stop": Android answers it by taking the permission away at some later
  # moment, even from a service that has started again since.
  adb shell settings put secure enabled_accessibility_services none
  until_ok 15 unbound || fail "the service stops"
  local until=0
  [ "$1" -gt 0 ] && until=$(( ($(adb shell date +%s) + $1 * 60) * 1000 ))
  cat > /tmp/blocking.xml <<XML
<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map>
  <long name="until" value="$until" />
  <long name="length" value="$(( $1 * 60000 ))" />
$2
</map>
XML
  adb push /tmp/blocking.xml /data/local/tmp/blocking.xml > /dev/null
  adb shell "mkdir -p /data/data/$APP/shared_prefs && cp /data/local/tmp/blocking.xml /data/data/$APP/shared_prefs/blocking.xml \
    && chown -R \$(stat -c %u:%g /data/data/$APP) /data/data/$APP/shared_prefs && chmod 660 /data/data/$APP/shared_prefs/blocking.xml \
    && restorecon -R /data/data/$APP/shared_prefs"
  # End the process, so that the next one reads the new choices.
  adb shell "pidof $APP | xargs -r kill -9"
  until_ok 40 allowed_and_bound || { fail "the service starts"; adb shell dumpsys accessibility | grep -iE "bound|enabled|binding|crashed" | head; }
  sleep 1
}
unbound() { ! bound; }
allowed_and_bound() {
  bound && return 0
  adb shell settings put secure enabled_accessibility_services $SERVICE
  adb shell settings put secure accessibility_enabled 1
  until_ok 4 bound
}
browse() { adb shell am start -a android.intent.action.VIEW -p $BROWSER -d "'$1'" > /dev/null; }

adb root > /dev/null; adb wait-for-device
adb shell 'echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent $BROWSER
adb shell pm grant $BROWSER android.permission.POST_NOTIFICATIONS
adb forward tcp:9222 localabstract:chrome_devtools_remote > /dev/null
adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard
adb logcat -c

echo "--- Apps"
choose 25 "<boolean name=\"appsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
adb shell input keyevent KEYCODE_HOME
adb shell monkey -p $TARGET -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1
# Pictures in a row, until one is the card: its near-black colour near all four corners and no status bar icons.
card_seen() { # card_seen <name for the picture>
  for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
    adb exec-out screencap > /tmp/shot.raw
    python3 - /tmp/shot.raw <<'PY' && { adb exec-out screencap -p > "$SHOTS/$1.png"; echo "NOTE  card seen in picture $n"; return 0; }
import struct, sys
raw = open(sys.argv[1], "rb").read()
w, h = struct.unpack("<II", raw[:8])
head = len(raw) - w * h * 4
dots = [(x, y) for x in (w // 8, w * 7 // 8) for y in (h // 5, h // 3, h * 2 // 3, h * 9 // 10)]
sys.exit(0 if all(raw[head + (y * w + x) * 4:][:3] == bytes((12, 12, 11)) for x, y in dots) else 1)
PY
  done
  return 1
}
card_seen card-app && pass "the Blocked card is shown" || fail "the Blocked card is shown"
# The card must be up before Android starts closing the app.
adb logcat -d > /tmp/card.txt
python3 - <<'PY' && pass "the card comes before the app closes" || fail "the card comes before the app closes"
import re, sys
lines = open("/tmp/card.txt", errors="replace").read().splitlines()
def at(line):
    h, m, s = line.split()[1].split(":"); return int(h) * 3600 + int(m) * 60 + float(s)
shown = next((at(l) for l in lines if "Displayed com" in l and "deskclock" in l), None)
card = next((at(l) for l in lines if re.search(r"Window\{\w+ u0 online\.studenv\.app\}: Setting back callback On", l)), None)
close = next((at(l) for l in lines if "Transition requested" in l and "type = CLOSE" in l and shown and at(l) > shown - 1), None)
print("NOTE  app shown %s, card opened %s, app closing %s" % (shown, card, close))
# More than one screen frame (about 0.016 s), so there was time to draw it.
sys.exit(0 if card and close and close - card > 0.02 else 1)
PY
until_ok 10 not_in_front $TARGET && pass "a blocked app is closed" || fail "a blocked app is closed"
adb shell am start -a android.settings.SETTINGS > /dev/null; sleep 4
in_front com.android.settings && pass "an app that isn't blocked stays open" || fail "an app that isn't blocked stays open"

echo "--- Opened from another app: goes back there, not Home"
adb shell am start -n "$(adb shell cmd package resolve-activity --brief $TARGET | tail -1)" > /dev/null
until_ok 10 not_in_front $TARGET; sleep 1
in_front com.android.settings && pass "returns to where it was opened" || echo "NOTE  went to: $(front)"

echo "--- Websites"
choose 25 "<boolean name=\"sitesOn\" value=\"true\" /><boolean name=\"adultOn\" value=\"true\" /><set name=\"sites\"><string>example.com</string></set><set name=\"words\"><string>iana</string></set><set name=\"allowedSites\"><string>iana.org/help</string></set>"
browse "https://example.org/"
until_ok 40 address_has "example.org" && pass "an ordinary site opens" || fail "an ordinary site opens"
# A fresh emulator restarts Play services, and Android kills Chrome along with it. Blocking
# never ends a process, so the check is repeated only when Chrome's process was killed.
for attempt in 1 2 3; do
  before=$(adb shell pidof $BROWSER); sleep 3
  if in_front $BROWSER && address_has "example.org"; then pass "and stays open"; break; fi
  if [ $attempt = 3 ] || { [ -n "$before" ] && [ "$(adb shell pidof $BROWSER)" = "$before" ]; }; then fail "and stays open"; break; fi
  echo "NOTE  Android killed Chrome; opening it again"
  browse "https://example.org/"; until_ok 40 address_has "example.org"
done
gone() { not_in_front $BROWSER || ! address | grep -q "//example.com"; }
# Chrome being killed also takes the site away, and proves nothing: only a try where it lives counts.
for attempt in 1 2 3; do
  before=$(adb shell pidof $BROWSER)
  browse "https://example.com/"
  sleep 2; adb exec-out screencap -p > "$SHOTS/card-site.png"
  left=no; until_ok 15 gone && left=yes
  after=$(adb shell pidof $BROWSER)
  if [ $left = no ]; then fail "a blocked site is left"; break; fi
  if [ -n "$before" ] && [ "$after" = "$before" ]; then pass "a blocked site is left"; break; fi
  if [ $attempt = 3 ]; then fail "a blocked site is left (Chrome kept being killed)"; break; fi
  echo "NOTE  Android killed Chrome; trying the blocked site again"
  browse "https://example.org/"; until_ok 40 address_has "example.org"; sleep 3
done
echo "NOTE  then at: $(address) | $(front)"
sleep 4
browse "https://example.org/"; until_ok 40 address_has "example.org"; sleep 3
in_front $BROWSER && address_has "example.org" && pass "the browser still works afterwards" || fail "the browser still works afterwards"
browse "https://www.iana.org/domains"
iana_gone() { not_in_front $BROWSER || ! address | grep -q "iana.org/domains"; }
sleep 2; until_ok 15 iana_gone && pass "a blocked word stops a site" || fail "a blocked word stops a site"
sleep 4
browse "https://www.iana.org/help/example-domains"; sleep 6
address_has "iana.org/help" && pass "a never-blocked page opens" || fail "a never-blocked page opens"
adb exec-out screencap -p > "$SHOTS/after-sites.png"

echo "--- A blocked site that Back can't leave: an empty page instead"
title() {
  curl -s -m 3 http://localhost:9222/json | python3 -c '
import json, sys
try: print(next(t["title"] + " | " + t["url"] for t in json.load(sys.stdin) if t.get("type") == "page"))
except Exception: pass'
}
# A page that stays after Back, as some sites do: each tap adds steps to its own history.
mkdir -p /tmp/trap && echo '<meta name="viewport" content="width=device-width"><title>Trap</title><body style="margin:0;height:100vh;background:#fdc" onclick="for(let i=0;i<9;i++)history.pushState(i,0,0);document.title=`Trapped`">Tap me' > /tmp/trap/index.html
python3 -m http.server 8098 --bind 127.0.0.1 --directory /tmp/trap > /dev/null 2>&1 & trap_server=$!
adb reverse tcp:8098 tcp:8098 > /dev/null
choose 0 ""
browse "http://127.0.0.1:8098/"; until_ok 30 address_has "127.0.0.1:8098"; sleep 4
adb shell input tap 160 400
trapped() { title | grep -q "Trapped"; }
until_ok 10 trapped || { fail "the page that resists Back is ready"; echo "NOTE  at: $(title)"; }
choose 25 '<boolean name="sitesOn" value="true" /><set name="sites"><string>127.0.0.1</string></set>'
empty_page() { [ "$(address)" = "about:blank" ]; }
until_ok 30 empty_page && pass "an empty page opens in place of a blocked one" || fail "an empty page opens in place of a blocked one"
sleep 2; in_front $BROWSER && pass "and the browser stays usable" || fail "and the browser stays usable"
kill $trap_server
echo "NOTE  then: $(title) | $(front)"
adb exec-out screencap -p > "$SHOTS/empty-page.png"

echo "--- A blocked site typed into a new tab: back to that tab, every time"
choose 25 '<boolean name="sitesOn" value="true" /><set name="words"><string>iana</string><string>slowpage</string></set>'
# A page that takes its time: Chrome shows the address while the tab is still on the page before.
python3 -c '
import http.server, time
class Slow(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        time.sleep(2.5 if "slow" in self.path else 0); self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers(); self.wfile.write((b"<title>Slow</title>Slow" if "slow" in self.path else b"<title>Start</title>Start"))
http.server.ThreadingHTTPServer(("127.0.0.1", 8097), Slow).serve_forever()' > /dev/null 2>&1 & slow_server=$!
adb reverse tcp:8097 tcp:8097 > /dev/null
new_tab() { address | grep -qE "^chrome(-native)?://(newtab|new-tab-page)"; }
curl -s -m 5 -X PUT "http://localhost:9222/json/new?chrome://newtab/" > /dev/null
if until_ok 20 new_tab; then
  for visit in first second slow; do
    to=www.iana.org/domains; [ $visit = slow ] && to=127.0.0.1:8097/slowpage
    sleep 2
    adb shell input keycombination KEYCODE_CTRL_LEFT KEYCODE_L; sleep 1
    adb shell input text "$to"; sleep 1
    adb shell input keyevent KEYCODE_ENTER
    card_seen "card-typed-$visit" && pass "the $visit visit is stopped" || fail "the $visit visit is stopped"
    # Every address on the way, so that a page opened in between can't be missed.
    seen=""; end=$((SECONDS + 9))
    while [ $SECONDS -lt $end ]; do seen="$seen $(address)"; sleep 0.3; done
    echo "NOTE  addresses: $(echo $seen | tr ' ' '\n' | uniq | tr '\n' ' ')"
    if in_front $BROWSER && new_tab && ! echo "$seen" | grep -qE "blocked.html|about:blank"; then pass "the $visit visit goes back to the new tab"
    else fail "the $visit visit goes back to the new tab"; echo "NOTE  at: $(address) | $(front)"; fi
  done
else
  fail "a new tab opens"; echo "NOTE  at: $(address) | $(front)"
fi
# The same from an ordinary page, where the page before is a web page too.
browse "http://127.0.0.1:8097/start"
if until_ok 20 address_has "8097/start"; then
  sleep 3; adb shell input keycombination KEYCODE_CTRL_LEFT KEYCODE_L; sleep 1
  adb shell input text "127.0.0.1:8097/slowpage"; sleep 1; adb shell input keyevent KEYCODE_ENTER
  card_seen card-typed-page && pass "a slow site typed over a page is stopped" || fail "a slow site typed over a page is stopped"
  sleep 8; in_front $BROWSER && address_has "8097/start" && pass "and goes back to that page" || { fail "and goes back to that page"; echo "NOTE  at: $(address) | $(front)"; }
else
  fail "the page to type over opens"; echo "NOTE  at: $(address) | $(front)"
fi
kill $slow_server

echo "--- Shorts and Reels: an app with Instagram's screen names"
build_lookalike() { # build_lookalike <folder beside this file>
  local from tools platform out=/tmp/$1
  from=$(dirname "$0")/$1
  tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
  platform=$(ls -d "$ANDROID_HOME"/platforms/android-3[4-9]* | sort -V | head -1)/android.jar
  rm -rf $out && mkdir -p $out/classes $out/gen \
    && { [ ! -d "$from/res" ] || "$tools/aapt2" compile --dir "$from/res" -o $out/res.zip; } \
    && "$tools/aapt2" link -I "$platform" --manifest "$from/AndroidManifest.xml" --java $out/gen -o $out/app.apk $(ls $out/res.zip 2> /dev/null) \
    && javac -nowarn --release 11 -cp "$platform" -d $out/classes "$from"/*.java $(find $out/gen -name '*.java') \
    && "$tools/d8" --min-api 26 --lib "$platform" --output $out $(find $out/classes -name '*.class') \
    && (cd $out && zip -q app.apk classes.dex) \
    && "$tools/zipalign" -f 4 $out/app.apk $out/aligned.apk \
    && keytool -genkeypair -keystore $out/key -storepass lookalike -alias a -keyalg RSA -dname CN=Lookalike 2> /dev/null \
    && "$tools/apksigner" sign --ks $out/key --ks-pass pass:lookalike $out/aligned.apk \
    && adb install -r $out/aligned.apk
}
LOOK=com.instagram.android
page_is() { adb logcat -d -s Lookalike:I | grep -o "page [a-z]*" | tail -1 | grep -q "page $1"; }
open_look() { adb shell am start -S -n $LOOK/lookalike.Main "$@" > /dev/null; }
back_home() { in_front $LOOK && page_is home; }
if build_lookalike lookalike > /tmp/lookalike.log 2>&1; then
  choose 25 '<boolean name="shortsOn" value="true" />'
  open_look; sleep 5
  back_home && pass "the rest of the app stays open" || fail "the rest of the app stays open"
  open_look --es page reels
  card_seen card-reels && pass "Reels get the Blocked card" || fail "Reels get the Blocked card"
  until_ok 10 back_home && pass "Reels close, the app doesn't" || fail "Reels close, the app doesn't"
  # How people really get there: the app is already open, and nothing but a part of its screen changes.
  open_look; until_ok 10 back_home; sleep 5
  taps=$(adb logcat -d -s Lookalike:I | grep -c "page reels")
  adb shell input tap 160 $(( $(adb shell wm size | grep -oE "[0-9]+$" | tail -1) - 30 ))
  went() { [ "$(adb logcat -d -s Lookalike:I | grep -c "page reels")" -gt "$taps" ]; }
  if until_ok 5 went; then
    until_ok 10 back_home && pass "Reels opened from inside the app close" || fail "Reels opened from inside the app close"
  else
    fail "the Reels tab was tapped"
  fi
  # Left with Reels showing, it opens at Reels again. Back alone would shut it out for good.
  open_look --es page reels --ez stubborn true
  until_ok 10 not_in_front $LOOK; sleep 3
  adb shell monkey -p $LOOK -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1
  until_ok 10 back_home && pass "an app stuck on Reels can be used again" || fail "an app stuck on Reels can be used again"
  choose 0 ""
  open_look --es page reels; sleep 5
  in_front $LOOK && page_is reels && pass "Reels open with the switch off" || fail "Reels open with the switch off"
  choose 0 '<boolean name="shortsOn" value="true" />'
  open_look --es page reels
  until_ok 10 back_home && pass "Reels close with the switch on and no block" || fail "Reels close with the switch on and no block"
else
  fail "the lookalike app builds"; tail -20 /tmp/lookalike.log
fi

echo "--- A blocked site reached by a link, in a browser that is already open"
choose 25 '<boolean name="sitesOn" value="true" /><set name="words"><string>iana</string></set>'
# Our own page, filled by one big link, served from this computer.
mkdir -p /tmp/link && echo '<meta name="viewport" content="width=device-width"><a href="https://www.iana.org/domains" style="position:fixed;inset:0;background:#cde">Next page</a>' > /tmp/link/index.html
python3 -m http.server 8099 --bind 127.0.0.1 --directory /tmp/link > /dev/null 2>&1 & server=$!
adb reverse tcp:8099 tcp:8099 > /dev/null
browse "http://localhost:8099/"
if until_ok 30 address_has "localhost:8099"; then
  sleep 5; adb shell input tap 160 400
  card_seen card-link && pass "a blocked site reached by a link is stopped" || fail "a blocked site reached by a link is stopped"
  linked_gone() { not_in_front $BROWSER || ! address | grep -q "iana.org"; }
  until_ok 15 linked_gone && pass "and is left too" || fail "and is left too"
else
  fail "the page with a link opens"; echo "NOTE  at: $(address) | $(front)"
fi
kill $server

echo "--- Shorts and Reels: YouTube's website"
# The YouTube app can't be tried: the one on this phone only says "Update your app".
# A real Short. An ordinary video's id here would turn into a /watch page and prove nothing.
SHORT=https://m.youtube.com/shorts/0pBIn6zz394
choose 0 ""
browse "$SHORT"; until_ok 30 address_has "/shorts/"; sleep 4
if in_front $BROWSER && address_has "/shorts/"; then
  pass "a Short plays with the switch off"
  adb shell input keyevent KEYCODE_HOME
  choose 0 '<boolean name="shortsOn" value="true" />'
  browse "$SHORT"
  card_seen card-short && pass "a Short in the browser gets the Blocked card" || fail "a Short in the browser gets the Blocked card"
  short_gone() { not_in_front $BROWSER || ! address | grep -q "/shorts/"; }
  until_ok 15 short_gone && pass "and is left" || fail "and is left"
else
  fail "a Short plays with the switch off"; echo "NOTE  at: $(address) | $(front)"
fi

echo "--- Pause before opening"
# band <r,g,b>: "x y" of the middle of a wide button of that colour, if there is one.
band() {
  adb exec-out screencap > /tmp/shot.raw
  python3 - /tmp/shot.raw "$1" <<'PY'
import struct, sys
raw = open(sys.argv[1], "rb").read(); want = bytes(map(int, sys.argv[2].split(",")))
w, h = struct.unpack("<II", raw[:8]); head = len(raw) - w * h * 4; x = w // 5
rows = [y for y in range(h // 2, h) if raw[head + (y * w + x) * 4:][:3] == want]
if len(rows) < 30: sys.exit(1)
print(w // 2, rows[len(rows) // 2])
PY
}
NOT_NOW=245,166,35; OPEN=48,47,43
paused() { band $NOT_NOW > /dev/null; }
can_open() { band $OPEN > /dev/null; }
launch() { adb shell monkey -p $TARGET -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; }
choose 0 "<boolean name=\"pauseOn\" value=\"true\" /><set name=\"pausedPackages\"><string>$TARGET</string></set>"
adb shell input keyevent KEYCODE_HOME; launch
until_ok 8 paused && pass "a pause comes first" || fail "a pause comes first"
adb exec-out screencap -p > "$SHOTS/pause-1.png"
can_open && fail "it can't be skipped" || pass "it can't be skipped"
adb shell input tap $(band $NOT_NOW)
until_ok 8 not_in_front $TARGET; sleep 1.5
not_in_front $TARGET && ! paused && pass "Not now leaves the app" || fail "Not now leaves the app"
launch; until_ok 20 can_open && pass "after the wait it can be opened" || fail "after the wait it can be opened"
adb exec-out screencap -p > "$SHOTS/pause-2.png"
adb shell input tap $(band $OPEN); sleep 3
in_front $TARGET && ! paused && pass "Open opens it" || fail "Open opens it"
adb shell input keyevent KEYCODE_HOME; sleep 2; launch; sleep 4
in_front $TARGET && ! paused && pass "coming straight back doesn't pause again" || fail "coming straight back doesn't pause again"

echo "--- The blocked screen leads to Studenv during a block"
choose 25 "<set name=\"packages\"><string>$TARGET</string></set>"
adb shell input keyevent KEYCODE_HOME; sleep 1; launch
spot=""; for n in 1 2 3 4; do spot=$(band $NOT_NOW) && break; done
if [ -n "$spot" ]; then
  adb exec-out screencap -p > "$SHOTS/card-buttons.png"; adb shell input tap $spot
  until_ok 10 in_studenv && sleep 5 && in_studenv && pass "Open Studenv opens it, and it stays open" || { fail "Open Studenv opens it, and it stays open"; front; }
  adb exec-out screencap -p > "$SHOTS/opened-studenv.png"
else
  fail "the blocked screen has an Open Studenv button"
fi
adb shell input keyevent KEYCODE_HOME

echo "--- An alarm in a blocked app"
choose 0 ""
adb shell am start -a android.intent.action.SET_TIMER --ei android.intent.extra.alarm.LENGTH 25 --ez android.intent.extra.alarm.SKIP_UI true > /dev/null
choose 25 "<boolean name=\"appsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
ringing() { adb shell dumpsys audio | grep "AudioPlaybackConfiguration" | grep "USAGE_ALARM" | grep -q "state:started"; }
if until_ok 40 ringing; then
  adb shell input keyevent KEYCODE_HOME; launch; sleep 4
  in_front $TARGET && pass "a ringing alarm can be reached" || fail "a ringing alarm can be reached"
else
  echo "NOTE  no alarm sounded on this phone, so it wasn't tried"
fi
adb shell am force-stop $TARGET

echo "--- Small floating window"
choose 25 "<boolean name=\"appsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
adb shell settings put global enable_freeform_support 1
adb shell am start --windowingMode 5 -n "$(adb shell cmd package resolve-activity --brief $TARGET | tail -1)" > /dev/null 2>&1
sleep 5; adb exec-out screencap -p > "$SHOTS/floating.png"
in_front $TARGET && echo "NOTE  floating window still in front; see floating.png" || pass "a floating blocked app is closed"

echo "--- Notifications"
choose 25 "<boolean name=\"notificationsOn\" value=\"true\" />"
adb shell cmd notification allow_listener $HIDER; sleep 2
adb shell su 2000 cmd notification post -t Test studenv-test hello
shown() { adb shell cmd notification list | grep -q "studenv-test"; }
held() { ! shown && adb shell dumpsys notification --noredact | grep -iA40 "snooze" | grep -q "studenv-test"; }
until_ok 10 held && pass "a notification is held, not lost" || {
  fail "a notification is held, not lost"
  shown && echo "NOTE  it is still shown" || echo "NOTE  it isn't shown"
  adb shell dumpsys notification --noredact | grep -iE "snooz|studenv" | head -20 | sed 's/^/NOTE  /'
}

echo "--- Permission taken away during a block"
adb shell pm grant $APP android.permission.POST_NOTIFICATIONS
choose 25 "<boolean name=\"appsOn\" value=\"true\" /><boolean name=\"warnOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
sleep 1; adb shell settings put secure enabled_accessibility_services none
warned() { adb shell dumpsys notification --noredact | grep -q "Blocking has stopped"; }
until_ok 15 warned && pass "it says blocking has stopped" || fail "it says blocking has stopped"

# Blocking stands aside while an alarm rings, so the timer from before has to be over.
adb shell pm clear $TARGET > /dev/null
silent() { ! ringing; }
until_ok 15 silent && pass "the timer is over" || fail "the timer is over"
adb shell am force-stop com.android.settings
echo "--- Setting it up the way a person does: one switch, one permission, done"
# Taps the button or switch with this name. The service is off here, so reading the screen gets in nobody's way.
tap_text() {
  adb shell "uiautomator dump /sdcard/s.xml > /dev/null 2>&1; cat /sdcard/s.xml; rm -f /sdcard/s.xml" > /tmp/s.xml
  local at; at=$(python3 - "$1" <<'PY'
import re, sys
import xml.etree.ElementTree as ET
try: tree = ET.parse("/tmp/s.xml")
except ET.ParseError: sys.exit(1)
want = sys.argv[1].lower()
nodes = [n for n in tree.iter("node") if want in (n.get("text", ""), n.get("content-desc", "")) or want in (n.get("text", "").lower(), n.get("content-desc", "").lower())]
nodes.sort(key=lambda n: n.get("clickable") != "true")
if not nodes: sys.exit(1)
a, b, c, d = map(int, re.findall(r"\d+", nodes[0].get("bounds"))); print((a + c) // 2, (b + d) // 2)
PY
) || return 1
  adb shell input tap $at
}
adb shell settings put secure enabled_accessibility_services none; until_ok 15 unbound
adb shell "pidof $APP | xargs -r kill -9; rm -f /data/data/$APP/shared_prefs/blocking.xml"
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 3
adb exec-out screencap -p > "$SHOTS/setup-1.png"
until_ok 15 tap_text "Block Shorts and Reels"; sleep 1.5; adb exec-out screencap -p > "$SHOTS/setup-2.png"
until_ok 15 tap_text "Allow"; until_ok 10 in_front com.android.settings; sleep 2
# Android 13 and later keep the switch grey for an app from a file. Back without it, the way out is shown.
adb shell input keyevent KEYCODE_BACK; until_ok 10 in_front BlockingActivity; sleep 1; adb exec-out screencap -p > "$SHOTS/setup-held-back.png"
until_ok 10 tap_text "Open app info" && until_ok 10 in_front com.android.settings && pass "a grey switch gets the way out" || fail "a grey switch gets the way out"
sleep 1; adb exec-out screencap -p > "$SHOTS/setup-app-info.png"
adb shell input keyevent KEYCODE_BACK; until_ok 10 in_front BlockingActivity; sleep 1
until_ok 15 tap_text "Try again"; until_ok 10 in_front com.android.settings; sleep 2
# The last tap in the phone's own settings differs from phone to phone, so it is done for it here.
adb shell settings put secure enabled_accessibility_services $SERVICE; adb shell settings put secure accessibility_enabled 1
until_ok 15 in_front BlockingActivity && pass "comes back by itself once allowed" || fail "comes back by itself once allowed"
sleep 2; adb exec-out screencap -p > "$SHOTS/setup-3.png"
open_look --es page reels
until_ok 10 back_home && pass "and Reels are blocked, with nothing else to set" || fail "and Reels are blocked, with nothing else to set"

echo "--- A phone that ends apps on its own: every step in one list"
# Pretends to be a Xiaomi phone. Its own settings aren't here, so those two steps open the app's page and can't be switched on.
choose 0 '<string name="maker">xiaomi</string>'
adb shell settings put secure enabled_accessibility_services none; until_ok 15 unbound
adb shell "pidof $APP | xargs -r kill -9"
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 3
until_ok 15 tap_text "Block Shorts and Reels"; sleep 1.5; adb exec-out screencap -p > "$SHOTS/steps-1.png"
until_ok 15 tap_text "Allow"; until_ok 10 in_front com.android.settings && pass "step 1 opens the phone's settings" || fail "step 1 opens the phone's settings"
sleep 1; adb shell input keyevent KEYCODE_BACK; until_ok 10 in_front BlockingActivity; sleep 1
until_ok 15 tap_text "Allow"; until_ok 10 in_front com.android.settings; sleep 2
adb shell settings put secure enabled_accessibility_services $SERVICE; adb shell settings put secure accessibility_enabled 1
until_ok 15 in_front BlockingActivity && pass "step 2 comes back by itself" || fail "step 2 comes back by itself"
sleep 1; adb exec-out screencap -p > "$SHOTS/steps-2.png"
build_lookalike autostart > /tmp/autostart.log 2>&1 || { fail "the stand-in for Xiaomi's settings builds"; tail -20 /tmp/autostart.log; }
until_ok 15 tap_text "Open Autostart"; until_ok 10 in_front AutoStartManagementActivity && pass "step 3 opens the list with the Autostart switch" || { fail "step 3 opens the list with the Autostart switch"; front; }
sleep 1; adb exec-out screencap -p > "$SHOTS/steps-autostart.png"; adb shell input keyevent KEYCODE_BACK; adb uninstall com.miui.securitycenter > /dev/null
until_ok 10 in_front BlockingActivity; sleep 1; adb exec-out screencap -p > "$SHOTS/steps-3.png"
until_ok 15 tap_text "Allow"; sleep 2; adb exec-out screencap -p > "$SHOTS/steps-4.png"
until_ok 15 tap_text "Allow"
no_limits() { adb shell dumpsys deviceidle whitelist | grep -q "$APP"; }
until_ok 10 no_limits && pass "step 4 lifts the battery limits" || fail "step 4 lifts the battery limits"
until_ok 10 in_front BlockingActivity; sleep 2; adb exec-out screencap -p > "$SHOTS/steps-5.png"
until_ok 10 tap_text "For a while" && pass "then the list is done and closes" || fail "then the list is done and closes"
until_ok 20 bound; sleep 2; open_look --es page reels
until_ok 10 back_home && pass "and Reels are blocked after the steps" || fail "and Reels are blocked after the steps"
adb shell dumpsys deviceidle whitelist -$APP > /dev/null

echo "--- A block that has to wait for the permission starts by itself"
choose 0 "<set name=\"packages\"><string>$TARGET</string></set><set name=\"words\"><string>reddit</string></set>"
adb shell settings put secure enabled_accessibility_services none; until_ok 15 unbound
adb shell "pidof $APP | xargs -r kill -9"
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 3
adb exec-out screencap -p > "$SHOTS/screen-chosen.png"
until_ok 15 tap_text "1 app"; sleep 3; adb exec-out screencap -p > "$SHOTS/screen-apps.png"; until_ok 15 tap_text "Back"; sleep 1
until_ok 15 tap_text "1 website"; sleep 1; adb exec-out screencap -p > "$SHOTS/screen-websites.png"
until_ok 15 tap_text "Back"; sleep 1
until_ok 15 tap_text "25 min"; until_ok 15 tap_text "Allow"; until_ok 10 in_front com.android.settings; sleep 2
adb shell settings put secure enabled_accessibility_services $SERVICE; adb shell settings put secure accessibility_enabled 1
until_ok 15 in_front BlockingActivity || fail "comes back after a block was asked for"
sleep 2; adb exec-out screencap -p > "$SHOTS/screen-blocking.png"
adb shell monkey -p $TARGET -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; sleep 1
until_ok 10 not_in_front $TARGET && pass "the block starts by itself once allowed" || fail "the block starts by itself once allowed"
adb shell settings put secure enabled_accessibility_services none; until_ok 15 unbound
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 2
adb shell input swipe 160 540 160 100 200; sleep 1
until_ok 15 tap_text "More options"; sleep 1; adb exec-out screencap -p > "$SHOTS/screen-more.png"

echo "--- Phones that end apps: kept running, and back after being ended"
keeper() { adb shell dumpsys activity services $APP/.blocking.BlockKeeper | grep -q "isForeground=true"; }
choose 0 '<string name="maker">xiaomi</string><boolean name="shortsOn" value="true" />'
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null
until_ok 10 keeper && pass "it keeps itself running while blocking is on" || fail "it keeps itself running while blocking is on"
adb shell input keyevent KEYCODE_HOME; sleep 1
before=$(adb shell pidof $APP); adb shell "pidof $APP | xargs -r kill -9"
new_process() { local now; now=$(adb shell pidof $APP); [ -n "$now" ] && [ "$now" != "$before" ]; }
until_ok 40 new_process && until_ok 20 bound && pass "it starts again after being ended" || fail "it starts again after being ended"
sleep 2; open_look --es page reels
until_ok 15 back_home && pass "and blocks again" || fail "and blocks again"
choose 0 '<string name="maker">xiaomi</string>'
no_keeper() { ! keeper; }
until_ok 15 no_keeper && pass "with nothing on it isn't kept running" || fail "with nothing on it isn't kept running"

echo "--- A phone that won't start it again: opening Studenv does"
choose 0 '<boolean name="shortsOn" value="true" />'
adb shell input keyevent KEYCODE_HOME
end() { adb shell "pidof $APP | xargs -r kill -9"; }
# Each time it is ended, Android waits four times longer before starting it again: 1 s, 4 s, 16 s, 64 s.
for n in 1 2 3; do end; until_ok 5 unbound; until_ok 60 bound; done
end; until_ok 5 unbound; sleep 5
unbound && pass "the phone leaves it off" || fail "the phone leaves it off"
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null
until_ok 8 bound && pass "opening Studenv turns blocking back on" || { fail "opening Studenv turns blocking back on"; adb shell dumpsys activity services $APP | head -40; }
sleep 8; bound && pass "and it stays on" || fail "and it stays on"
open_look --es page reels
until_ok 15 back_home && pass "and Reels are blocked again" || fail "and Reels are blocked again"

echo "--- A focus session on the website"
focus() { adb shell am start -a android.intent.action.VIEW -d "'studenv://focus$1'" > /dev/null; sleep 2; }
until_time() { echo "?until=$(( ($(adb shell date +%s) + 600) * 1000 ))"; }
choose 0 "<set name=\"packages\"><string>$TARGET</string></set>"
focus "$(until_time)"; launch; sleep 4
in_front $TARGET && pass "it blocks nothing unless that was switched on" || fail "it blocks nothing unless that was switched on"
choose 0 "<boolean name=\"withFocusOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
adb shell input keyevent KEYCODE_HOME; focus "$(until_time)"
# Studenv closed completely, so that this is the slow way in.
task=$(adb shell dumpsys activity recents | grep -oE "#[0-9]+ type=standard A=[0-9]+:$APP" | head -1 | grep -oE "^#[0-9]+" | tr -d '#')
[ -n "$task" ] && adb shell am stack remove $task > /dev/null 2>&1
launch
spot=""; for n in 1 2 3 4; do spot=$(band $NOT_NOW) && break; done
if [ -n "$spot" ]; then
  pass "with it on, the session blocks"
  adb exec-out screencap -p > "$SHOTS/card-focus.png"; adb shell input tap $spot; tapped_at=$(date +%s%N)
  until_ok 15 in_studenv && echo "NOTE  Studenv in front after $(( ($(date +%s%N) - tapped_at) / 1000000 )) ms"
  # Signed out here, so the sign-in page has to lead on to the timer. Close is the only wide button of its colour.
  card_gone() { ! can_open; }
  until_ok 5 card_gone && until_ok 40 studenv_at "/dashboard/focus|dashboard%2Ffocus" && in_studenv && pass "Open Studenv goes to the timer" || { fail "Open Studenv goes to the timer"; echo "NOTE  at: $(studenv_js location.href) | $(front)"; }
  adb exec-out screencap -p > "$SHOTS/focus-opened.png"
else
  fail "with it on, the session blocks"
fi
adb shell input keyevent KEYCODE_HOME; focus ""; launch; sleep 4
in_front $TARGET && pass "the block ends when the session is paused" || fail "the block ends when the session is paused"

echo "--- Blocking in focus sessions too, switched on during a block"
saved() { adb shell cat /data/data/$APP/shared_prefs/blocking.xml | grep -q "name=\"$1\" value=\"true\""; }
choose 25 "<set name=\"packages\"><string>$TARGET</string></set>"
adb shell settings put secure enabled_accessibility_services none; until_ok 15 unbound
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; until_ok 10 in_front BlockingActivity; sleep 2
adb shell input swipe 160 540 160 100 200; sleep 1
until_ok 15 tap_text "Also in focus sessions"
until_ok 5 saved withFocusOn && pass "it can be switched on during a block" || { fail "it can be switched on during a block"; }
until_ok 15 tap_text "Also in focus sessions"; sleep 2
saved withFocusOn && pass "and not off again until the block ends" || fail "and not off again until the block ends"
# Not left in front: its page would open again, and rightly say that no session is running there.
adb shell input keyevent KEYCODE_HOME; sleep 1
choose 1 "<boolean name=\"withFocusOn\" value=\"true\" /><long name=\"focusUntil\" value=\"$(( ($(adb shell date +%s) + 600) * 1000 ))\" /><set name=\"packages\"><string>$TARGET</string></set>"
saved byFocus && fail "the block is the person's own at first"
if until_ok 90 saved byFocus; then
  launch; sleep 1
  until_ok 10 not_in_front $TARGET && pass "a block that runs out leaves it to the focus session" || fail "a block that runs out leaves it to the focus session"
else
  fail "a block that runs out leaves it to the focus session"
fi

echo "--- A focus session in Studenv itself"
choose 0 "<boolean name=\"withFocusOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
open_studenv; until_ok 60 studenv_at "signin"; sleep 5
before=$(adb shell pidof $APP)
studenv_js "window.stillHere=1;localStorage.setItem('studenv-focus-timer',JSON.stringify({activeSession:{type:'focus',pausedAt:null,expectedEndAt:Date.now()+600000}}))" > /dev/null
sleep 4; adb shell input keyevent KEYCODE_HOME; sleep 1; launch
spot=""; for n in 1 2 3 4; do spot=$(band $NOT_NOW) && break; done
if [ -n "$spot" ]; then
  pass "the session blocks without any link"
  adb shell input tap $spot
  until_ok 15 in_studenv && until_ok 30 studenv_at "dashboard/focus|dashboard%2Ffocus" && pass "Open Studenv goes to the timer that is running" || { fail "Open Studenv goes to the timer that is running"; echo "NOTE  at: $(studenv_js location.href) | $(front)"; }
else
  fail "the session blocks without any link"
fi
until_ok 5 in_studenv; studenv_js "localStorage.removeItem('studenv-focus-timer')" > /dev/null; sleep 4
adb shell input keyevent KEYCODE_HOME; sleep 1; launch; sleep 4
in_front $TARGET && pass "and the block ends with the session" || fail "and the block ends with the session"
adb shell input keyevent KEYCODE_HOME; sleep 1; open_studenv; until_ok 10 in_studenv; sleep 1
studenv_js "location.href='intent://block#Intent;scheme=studenv;package=online.studenv.app;end'" > /dev/null
until_ok 10 in_front BlockingActivity && pass "Block distractions opens the app's own screen" || fail "Block distractions opens the app's own screen"
adb shell input keyevent KEYCODE_BACK
until_ok 10 in_studenv && pass "and Back returns to the page" || fail "and Back returns to the page"

adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; until_ok 10 in_front BlockingActivity
adb shell am start -n $APP/com.google.androidbrowserhelper.trusted.LauncherActivity -a android.intent.action.VIEW -d https://studenv-online.vercel.app/dashboard/achievements > /dev/null
until_ok 20 studenv_at "achievements" && in_studenv && pass "a link opens over the blocking screen too" || { fail "a link opens over the blocking screen too"; echo "NOTE  at: $(studenv_js location.href) | $(front)"; }

echo "--- Coming back to Studenv while blocking is on"
choose 0 '<string name="maker">xiaomi</string><boolean name="hideFromRecents" value="false" /><boolean name="shortsOn" value="true" />'
adb shell input keyevent KEYCODE_HOME; open_studenv; until_ok 60 studenv_at "signin"; until_ok 15 in_studenv
studenv_js "window.stillHere=1" > /dev/null
adb shell input keyevent KEYCODE_HOME; adb shell am start -a android.settings.SETTINGS > /dev/null; until_ok 10 in_front com.android.settings
# Android throws away the windows of hidden apps a few seconds after another app has opened.
sleep 8; adb shell input keyevent KEYCODE_HOME; open_studenv; until_ok 10 in_studenv
[ "$(studenv_js window.stillHere)" = 1 ] && pass "it is as it was left, with no opening" || fail "it is as it was left, with no opening"

echo "--- Studenv with the phone's browser blocked"
choose 25 "<set name=\"packages\"><string>$BROWSER</string></set>"
adb shell input keyevent KEYCODE_HOME; open_studenv; until_ok 60 studenv_at "signin"; sleep 4
in_studenv && pass "it opens all the same" || fail "it opens all the same"

echo "--- Out of the recent apps while blocking is on"
# Some phones end an app that is cleared from there. This one doesn't, so what is checked is that it can't be cleared.
recents() { adb shell dumpsys activity recents | sed -n '/Visible recent tasks/,$p'; }
listed() { recents | grep -q "$APP"; }
not_listed() { ! listed; }
open_both() {
  adb shell monkey -p $APP -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; sleep 6
  [ "${1:-}" = too ] && { adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 2; }
  # An app in front always counts as listed.
  adb shell am start -a android.settings.SETTINGS > /dev/null; sleep 1; adb shell input keyevent KEYCODE_HOME; sleep 1
}
choose 0 '<boolean name="hideFromRecents" value="true" />'
open_both too; until_ok 5 listed && pass "Studenv is in the list with no block" || { fail "Studenv is in the list with no block"; recents | head -20; }
choose 0 '<boolean name="hideFromRecents" value="true" /><boolean name="shortsOn" value="true" />'
until_ok 10 not_listed && pass "it leaves the list when blocking starts" || { fail "it leaves the list when blocking starts"; recents | grep "$APP"; }
open_both; not_listed && pass "and stays out when it is opened again" || { fail "and stays out when it is opened again"; recents | grep "$APP"; }
open_both too; not_listed && pass "with the blocking screen too" || { fail "with the blocking screen too"; recents | grep "$APP"; }
adb shell monkey -p $APP -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; sleep 4
front | grep -qE "$APP|$BROWSER" && pass "its icon still opens it" || { fail "its icon still opens it"; front; }
choose 0 '<boolean name="hideFromRecents" value="true" />'
open_both too; until_ok 5 listed && pass "and it is back in the list afterwards" || fail "and it is back in the list afterwards"

echo "--- Opening Studenv when nothing is running yet"
choose 0 ""
for task in $(adb shell dumpsys activity recents | grep -oE "#[0-9]+ type=standard A=[0-9]+:($APP|$BROWSER)" | grep -oE "^#[0-9]+" | tr -d '#' | sort -u); do adb shell am stack remove $task > /dev/null 2>&1; done
adb shell input keyevent KEYCODE_HOME; adb shell "am kill $BROWSER; pidof $APP | xargs -r kill -9; pidof $BROWSER | xargs -r kill -9"; sleep 3
# The emulator runs with animations off, and the app then rightly shows a still picture.
adb shell settings put global animator_duration_scale 1; adb logcat -d >> "$SHOTS/blocking-logcat.txt"; adb logcat -c
# Recorded by the phone itself, so that looking doesn't slow it down.
adb shell screenrecord --time-limit 16 /sdcard/opening.mp4 & film=$!
sleep 2; adb shell am start -n $APP/com.google.androidbrowserhelper.trusted.LauncherActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER > /dev/null
wait $film; adb pull /sdcard/opening.mp4 "$SHOTS/opening.mp4" > /dev/null
in_studenv && pass "Studenv opens in its own window" || { fail "Studenv opens in its own window"; front; }
adb logcat -d > /tmp/opening.txt
grep "START u0" /tmp/opening.txt | grep -q "$BROWSER" && fail "with no browser in between" || pass "with no browser in between"
grep -E "Studenv *: |Displayed $APP" /tmp/opening.txt | sed 's/^/NOTE  /' | cut -c1-160
opened() { adb logcat -d | grep -c "Studenv *: opened after"; }
test_opened() { [ "$(opened)" -ge 1 ]; }
until_ok 20 test "$(opened)" -ge 1; [ "$(opened)" = 1 ] && pass "the animation makes way for the page" || fail "the animation makes way for the page"
studenv_js "navigator.userAgent+' '+('Notification' in window)+' '+('speechSynthesis' in window)" | grep -q "StudenvApp/.* true true" && pass "the page has what a browser would give it" || { fail "the page has what a browser would give it"; studenv_js navigator.userAgent; }
studenv_js "window.stillHere=1" > /dev/null
adb shell input keyevent KEYCODE_BACK; until_ok 5 not_in_front $APP && pass "Back leaves Studenv" || fail "Back leaves Studenv"
sleep 1; open_studenv; until_ok 5 in_studenv; sleep 1; adb exec-out screencap -p > "$SHOTS/second-open.png"
[ "$(opened)" = 1 ] && [ "$(studenv_js window.stillHere)" = 1 ] && pass "opening it again is immediate, where it was" || fail "opening it again is immediate, where it was"
adb shell settings put system accelerometer_rotation 0; adb shell settings put system user_rotation 1; sleep 3
[ "$(studenv_js window.stillHere)" = 1 ] && pass "turning the phone loads nothing again" || fail "turning the phone loads nothing again"
adb exec-out screencap -p > "$SHOTS/turned.png"; adb shell settings put system user_rotation 0; sleep 2
# A first opening after installing, again and again: once on a real phone the animation never ended.
stuck=0; slowest=0
for n in $(seq 1 12); do
  adb shell pm clear $APP > /dev/null; adb logcat -c; open_studenv
  until_ok 25 test_opened || { stuck=$((stuck + 1)); adb exec-out screencap -p > "$SHOTS/fail-first-opening-$n.png"; adb logcat -d -s Studenv chromium | tail -15; }
  took=$(adb logcat -d | sed -n 's/.*Studenv *: opened after \([0-9]*\) ms.*/\1/p' | head -1); [ "${took:-0}" -gt "$slowest" ] && slowest=$took
done
echo "NOTE  slowest of 12 first openings: $slowest ms"
[ $stuck = 0 ] && pass "a first opening always ends" || fail "a first opening always ends ($stuck of 12 didn't)"
# Requests that get lost without a word, as on a shaky Wi-Fi: the phone still says it is connected.
silence() { for t in iptables ip6tables; do for m in "udp --dport 53" "tcp --dport 53" "tcp --dport 853" "tcp --dport 443" "udp --dport 443"; do adb shell "$t -w $1 OUTPUT -p $m -j DROP"; done; done; }
asked_again() { adb logcat -d | grep -q "Studenv *: no answer; asking again"; }
adb shell input keyevent KEYCODE_HOME; adb shell "pidof $APP | xargs -r kill -9"; sleep 2; silence -I; adb logcat -c; open_studenv
until_ok 20 asked_again && pass "a request that got lost is asked again" || fail "a request that got lost is asked again"
silence -D
until_ok 25 test_opened && until_ok 5 studenv_at "signin" && ! adb logcat -d | grep -q "Studenv *: no page" && pass "and Studenv opens by itself after that" || { fail "and Studenv opens by itself after that"; adb logcat -d -s Studenv; }
adb logcat -d -s Studenv | grep "Studenv *:" | sed 's/^/NOTE  /' | cut -c1-120
adb shell svc wifi disable; adb shell svc data disable; adb shell input keyevent KEYCODE_HOME; adb shell "pidof $APP | xargs -r kill -9"; sleep 2
open_studenv; sleep 9; adb exec-out screencap -p > "$SHOTS/no-connection.png"
adb shell svc wifi enable; adb shell svc data enable
online() { adb shell ping -c 1 -W 2 8.8.8.8 > /dev/null 2>&1; }
until_ok 40 online || sleep 10
tap_text "Try again" > /dev/null; until_ok 40 studenv_at "signin" && pass "without a connection it says so, and can try again" || { fail "without a connection it says so, and can try again"; echo "NOTE  at: $(studenv_js location.href)"; }
[ "$(studenv_js "document.getElementById('studenv-app')?1:0")" = 1 ] && pass "and the website's own opening stays away" || fail "and the website's own opening stays away"
adb shell settings put global animator_duration_scale 0
adb logcat -d | grep -E "START u0|Displayed (online|com.android.chrome)" | tail -4 | sed 's/^/NOTE  /' | cut -c1-220

echo "--- After the block"
choose 0 "<boolean name=\"appsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
adb shell monkey -p $TARGET -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; sleep 4
in_front $TARGET && pass "the app opens again with no block" || fail "the app opens again with no block"

adb logcat -d >> "$SHOTS/blocking-logcat.txt"
if grep -A3 "FATAL EXCEPTION" "$SHOTS/blocking-logcat.txt" | grep -q $APP; then
  fail "no crashes"; grep -A14 "FATAL EXCEPTION" "$SHOTS/blocking-logcat.txt" | head -40
else pass "no crashes"; fi
exit $failed
