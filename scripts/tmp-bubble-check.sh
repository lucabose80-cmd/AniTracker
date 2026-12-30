mkdir -p shots; P=de.lucabose.anipulse
shot(){ adb exec-out screencap -p > shots/$1.png; }
top(){ echo "== $1: $(adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity')"; }
wins(){ adb shell dumpsys window windows | grep -E "Window #.*$P" ; }
bub(){ adb shell dumpsys window windows | grep -q "Window #.*$P}"; }
waitbub(){ for i in $(seq 1 25); do bub && { echo "bubble after ${i}s ($1)"; return; }; sleep 1; done; echo "NO BUBBLE $1"; }
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell settings put global window_animation_scale 1
adb shell appops set $P SYSTEM_ALERT_WINDOW allow
adb shell pm grant $P android.permission.POST_NOTIFICATIONS 2>/dev/null
adb shell "run-as $P mkdir -p shared_prefs"
echo '<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><boolean name="enabled" value="true" /></map>' > b.xml
adb push b.xml /data/local/tmp/b.xml; adb shell chmod 644 /data/local/tmp/b.xml
adb shell "run-as $P cp /data/local/tmp/b.xml shared_prefs/anipulse_bubble.xml"
adb logcat -c
adb shell am start -n $P/.MainActivity; sleep 15; shot 1-main; echo "bubble hidden in app?"; wins
adb shell am start -a android.intent.action.DIAL; sleep 1; waitbub first; sleep 4; shot 2-reader-with-bubble; top reader; wins
SIZE=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); W=${SIZE%x*}; H=${SIZE#*x}; echo "$W $H"
D=$(adb shell wm density | grep -oE '[0-9]+' | tail -1); B=$((56*D/160))
F=$(adb shell dumpsys window windows | grep -A25 "Window #.*$P}" | grep -m1 -oiE 'frame=\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | grep -oE '[0-9]+'); set -- $F; X=$((($1+$3)/2)); Y=$((($2+$4)/2)); echo "bubble at $X $Y"
adb shell input tap $X $Y; sleep 14; shot 3-overlay; top overlay; wins
adb shell input keyevent BACK; waitbub back; sleep 1; shot 4-after-back; top back; wins
adb shell input tap $X $Y; sleep 4; shot 5-overlay-again; top overlay-again
adb shell input tap $((W/2)) $((75*D/160)); waitbub tapoutside; sleep 1; top tap-outside; wins
adb shell input swipe $X $Y 200 $((H/2)) 1200; sleep 2; shot 6-dragged; wins
adb shell dumpsys activity services $P | grep -E "ServiceRecord|isForeground|types="
frm(){ adb shell dumpsys window windows | grep -A25 "Window #.*$P}" | grep -m1 -oiE 'frame=\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | grep -oE '[0-9]+'; }; set -- $(frm); echo "dragged to $*"; X2=$((($1+$3)/2)); Y2=$((($2+$4)/2))
adb shell input swipe $X2 $Y2 $((W/2)) $((H-80*D/160)) 2000; sleep 2; shot 7-closed; echo "after close target:"; wins; adb shell dumpsys activity services $P | grep ServiceRecord
adb shell am start -n $P/.MainActivity; sleep 3; adb shell input keyevent HOME; waitbub home; sleep 2; shot 8-home-bubble-back; wins
echo "== crashes"; adb logcat -d | grep -E "FATAL|AndroidRuntime|ForegroundService.*Exception|Background activity.*BLOCK" | head -20
adb logcat -d | grep -E "Capacitor|chromium" | tail -60 > shots/log.txt
tail -25 shots/log.txt | cut -c1-200
cd shots; which convert >/dev/null || sudo apt-get install -y -q imagemagick >/dev/null
for f in *.png; do echo "@@IMG $f"; convert $f -resize 360x -quality 55 jpg:- | base64 -w 2000; echo "@@END"; done
