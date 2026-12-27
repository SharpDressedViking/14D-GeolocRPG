#!/usr/bin/env bash
set -euo pipefail

API_LEVEL="${1:?Usage: run-native-tests.sh <api-level>}"
cd android

if [ "$API_LEVEL" = "26" ]; then
  ./gradlew installDebug installDebugAndroidTest --no-daemon
  adb shell pm revoke io.github.sharpdressedviking.urbanquest android.permission.WRITE_EXTERNAL_STORAGE || true
  DENY_OUT="$(adb shell am instrument -w -e class io.github.sharpdressedviking.urbanquest.BackupFilePermissionDeniedTest io.github.sharpdressedviking.urbanquest.test/androidx.test.runner.AndroidJUnitRunner)"
  echo "$DENY_OUT"
  echo "$DENY_OUT" | grep -q "OK (1 test)"
  adb shell pm grant io.github.sharpdressedviking.urbanquest android.permission.WRITE_EXTERNAL_STORAGE
  adb shell pm grant io.github.sharpdressedviking.urbanquest android.permission.READ_EXTERNAL_STORAGE
  adb install -r -g app/build/outputs/apk/debug/app-debug.apk
  sleep 2
  MAIN_OUT="$(adb shell am instrument -w -e class io.github.sharpdressedviking.urbanquest.BackupFilePluginTest#writeCreatesAndRereadsAccentedLargeFile,io.github.sharpdressedviking.urbanquest.BackupFilePluginTest#secondWriteSameDayReplacesSingleFile,io.github.sharpdressedviking.urbanquest.BackupFilePluginTest#fourthDayKeepsThreeNewestAndLeavesOtherInstall io.github.sharpdressedviking.urbanquest.test/androidx.test.runner.AndroidJUnitRunner)"
  echo "$MAIN_OUT"
  echo "$MAIN_OUT" | grep -q "OK (3 tests)"
else
  ./gradlew connectedDebugAndroidTest --no-daemon
fi
