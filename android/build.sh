#!/usr/bin/env bash
# Debug build for local devices. Only SDK tools, no network or signing credentials needed.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME}}"
TOOLS="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
test -s mobile/index.html
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/assets"
cp mobile/index.html "$tmp/assets/"
"$TOOLS/aapt2" compile --dir android/res -o "$tmp/resources.zip"
"$TOOLS/aapt2" link --manifest android/AndroidManifest.xml -I "$PLATFORM" -A "$tmp/assets" \
    -o "$tmp/app.apk" "$tmp/resources.zip"
javac --release 8 -classpath "$PLATFORM" -d "$tmp/classes" android/GameActivity.java
jar cf "$tmp/code.jar" -C "$tmp/classes" .
"$TOOLS/d8" --min-api 26 --lib "$PLATFORM" --output "$tmp" "$tmp/code.jar"
(cd "$tmp" && zip -q app.apk classes.dex)
"$TOOLS/zipalign" -f 4 "$tmp/app.apk" "$tmp/aligned.apk"
key="${ANDROID_USER_HOME:-$HOME/.android}/debug.keystore"
if [[ ! -f "$key" ]]; then
  mkdir -p "$(dirname "$key")"
  keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey \
      -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
fi
"$TOOLS/apksigner" sign --ks "$key" --ks-key-alias androiddebugkey --ks-pass pass:android \
    --key-pass pass:android --out mobile/Fiske-Futbol-debug.apk "$tmp/aligned.apk"
"$TOOLS/apksigner" verify --verbose mobile/Fiske-Futbol-debug.apk

# Verify the installed package and the fully qualified launcher after packaging.
info=$("$TOOLS/aapt2" dump badging mobile/Fiske-Futbol-debug.apk)
grep -F "package: name='com.ekrem1826.fiskefutbol.v2'" <<< "$info"
grep -F "launchable-activity: name='com.ekrem1826.fiskefutbol.GameActivity'" <<< "$info"
