#!/usr/bin/env bash
set -euo pipefail

API_LEVEL="${1:?Usage: run-native-tests.sh <api-level>}"
cd android

rm -rf app/build/outputs/androidTest-results/connected

set +e
./gradlew connectedDebugAndroidTest --no-daemon
GRADLE_EXIT=$?
set -e

node -e '
const fs = require("fs");
const path = require("path");
const root = "app/build/outputs/androidTest-results/connected";
function findXmls(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...findXmls(full));
    else if (entry.name.startsWith("TEST-") && entry.name.endsWith(".xml")) out.push(full);
  }
  return out;
}
const files = findXmls(root);
if (files.length === 0) {
  console.error("ERROR: No androidTest XML report files found under " + root);
  process.exit(1);
}
let total = 0, failures = 0, skipped = 0;
for (const file of files) {
  const xml = fs.readFileSync(file, "utf8");
  const re = /<testcase\s+name="([^"]+)"\s+classname="([^"]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    total++;
    const [, name, cls, body = ""] = m;
    if (/<failure[^>]*>[\s\S]*?org\.junit\.AssumptionViolatedException\b/.test(body) || /<skipped/.test(body)) {
      skipped++;
      const reasonMatch = body.match(/AssumptionViolatedException:\s*([^\r\n<]+)/);
      const reason = reasonMatch ? ` (${reasonMatch[1].trim()})` : "";
      console.log(`SKIP ${cls}#${name}${reason}`);
    } else if (/<failure|<error/.test(body)) {
      failures++;
      console.log(`FAIL ${cls}#${name}`);
    } else {
      console.log(`PASS ${cls}#${name}`);
    }
  }
}
console.log(`SUMMARY (API ${process.argv[1]}): total=${total} passed=${total - failures - skipped} skipped=${skipped} failures=${failures}`);
if (total === 0 || failures > 0) process.exit(1);
' "$API_LEVEL"
REPORT_EXIT=$?

if [ "$GRADLE_EXIT" -ne 0 ]; then
  exit "$GRADLE_EXIT"
fi
exit "$REPORT_EXIT"
