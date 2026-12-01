#!/bin/bash
# Standalone test APK: release variant (JS bundled, Hermes), signed with the debug keystore,
# arm64-v8a only, at low priority with a 30-minute cap. Installs and runs without Metro.
# Usage: npm run build:apk [out.apk]   (ARCHS, WORKERS, CLEAN=1 optional)
# Needs JAVA_HOME and ANDROID_HOME in the environment.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-android/app-test.apk}"
: "${JAVA_HOME:?build-apk: set JAVA_HOME to a JDK}"
: "${ANDROID_HOME:?build-apk: set ANDROID_HOME to the Android SDK}"
export JAVA_HOME ANDROID_HOME NODE_ENV=production EXPO_NO_TELEMETRY=1
export PATH="$JAVA_HOME/bin:$PATH"
# a project generated before allowBackup was turned off must be regenerated, or run data goes to Google backup
if grep -q 'allowBackup="true"' android/app/src/main/AndroidManifest.xml 2>/dev/null; then CLEAN=1; fi
# a project generated before app.json, an app.config.*, a config plugin or package.json last changed lacks what they add (a <queries> entry, an
# intent filter, a permission, a native module): regenerate when any of them is newer than the generated manifest, or the APK silently ships without it
MANIFEST=android/app/src/main/AndroidManifest.xml
if [ -f "$MANIFEST" ] && [ -n "$(find app.json app.config.* plugins package.json -maxdepth 3 -newer "$MANIFEST" -print -quit 2>/dev/null)" ]; then CLEAN=1; fi
if [ -n "${CLEAN:-}" ] || [ ! -d android ]; then
  nice -n 15 npx expo prebuild --platform android --clean --no-install >/dev/null
fi
# The release build type signs with signingConfigs.debug (android/app/debug.keystore).
# ionice -c3 fails with EPERM in some environments: use it only where it works
IONICE=""
if command -v ionice >/dev/null 2>&1 && ionice -c3 true 2>/dev/null; then IONICE="ionice -c3"; fi
(cd android && nice -n 15 $IONICE timeout 1800 ./gradlew --no-daemon -q --max-workers="${WORKERS:-2}" assembleRelease -PreactNativeArchitectures="${ARCHS:-arm64-v8a}")
cp android/app/build/outputs/apk/release/app-release.apk "$OUT"; ls -la "$OUT"; echo "$PWD/$OUT"
