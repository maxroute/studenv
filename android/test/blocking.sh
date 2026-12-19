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
# Waits for a condition rather than for a fixed time: until_ok <seconds> <command...>
until_ok() {
  local end=$((SECONDS + $1)); shift
  while [ $SECONDS -lt $end ]; do "$@" && return 0; sleep 0.5; done
  return 1
}
in_front() { front | grep -q "$1"; }
not_in_front() { ! front | grep -q "$1"; }
address_has() { address | grep -q "$1"; }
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
card_seen() {
  for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
    adb exec-out screencap > /tmp/shot.raw
    python3 - /tmp/shot.raw <<'PY' && { adb exec-out screencap -p > "$SHOTS/card-app.png"; echo "NOTE  card seen in picture $n"; return 0; }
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
card_seen && pass "the Blocked card is shown" || fail "the Blocked card is shown"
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
browse "https://example.com/"
sleep 2; adb exec-out screencap -p > "$SHOTS/card-site.png"
gone() { not_in_front $BROWSER || ! address | grep -q "//example.com"; }
until_ok 15 gone && pass "a blocked site is left" || fail "a blocked site is left"
echo "NOTE  then at: $(address) | $(front)"
sleep 4
browse "https://example.org/"; sleep 5
in_front $BROWSER && address_has "example.org" && pass "the browser still works afterwards" || fail "the browser still works afterwards"
browse "https://www.iana.org/domains"
iana_gone() { not_in_front $BROWSER || ! address | grep -q "iana.org/domains"; }
sleep 2; until_ok 15 iana_gone && pass "a blocked word stops a site" || fail "a blocked word stops a site"
sleep 4
browse "https://www.iana.org/help/example-domains"; sleep 6
address_has "iana.org/help" && pass "a never-blocked page opens" || fail "a never-blocked page opens"
adb exec-out screencap -p > "$SHOTS/after-sites.png"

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

echo "--- The screens"
choose 0 "<boolean name=\"appsOn\" value=\"true\" /><boolean name=\"sitesOn\" value=\"true\" /><boolean name=\"notificationsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set><set name=\"sites\"><string>youtube.com/shorts</string></set><set name=\"words\"><string>cricket</string></set>"
adb shell am start -n $APP/.blocking.BlockingActivity > /dev/null; sleep 4
adb exec-out screencap -p > "$SHOTS/screen-1.png"
adb shell input swipe 160 540 160 140 600; sleep 1; adb exec-out screencap -p > "$SHOTS/screen-2.png"
adb shell input swipe 160 540 160 100 300; sleep 1; adb exec-out screencap -p > "$SHOTS/screen-3.png"

echo "--- After the block"
choose 0 "<boolean name=\"appsOn\" value=\"true\" /><set name=\"packages\"><string>$TARGET</string></set>"
adb shell monkey -p $TARGET -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1; sleep 4
in_front $TARGET && pass "the app opens again with no block" || fail "the app opens again with no block"

adb logcat -d > "$SHOTS/blocking-logcat.txt"
if grep -A3 "FATAL EXCEPTION" "$SHOTS/blocking-logcat.txt" | grep -q $APP; then
  fail "no crashes"; grep -A14 "FATAL EXCEPTION" "$SHOTS/blocking-logcat.txt" | head -40
else pass "no crashes"; fi
exit $failed
