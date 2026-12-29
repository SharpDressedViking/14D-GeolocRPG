#!/usr/bin/env bash
set -euo pipefail

API_LEVEL="${1:?Usage: run-native-tests.sh <api-level>}"
cd android

if [ "$API_LEVEL" = "26" ]; then
  ./gradlew installDebug installDebugAndroidTest --no-daemon
  adb shell pm revoke io.github.sharpdressedviking.urbanquest android.permission.WRITE_EXTERNAL_STORAGE
  OUT="$(adb shell am instrument -w -e class io.github.sharpdressedviking.urbanquest.BackupFilePermissionDeniedTest,io.github.sharpdressedviking.urbanquest.BackupFilePluginTest io.github.sharpdressedviking.urbanquest.test/androidx.test.runner.AndroidJUnitRunner)"
  echo "$OUT"
  if echo "$OUT" | grep -qE "ASSUMPTION_FAILED|Skipped|FAILURES!!!"; then
    echo "ERROR: Native test suite reported a failure or skipped test on API 26." >&2
    exit 1
  fi
  echo "$OUT" | grep -qE "^OK \([1-9][0-9]* tests?\)"
else
  ./gradlew connectedDebugAndroidTest --no-daemon
fi
