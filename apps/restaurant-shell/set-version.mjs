// Sets the app version (versionCode / CFBundleVersion) after `npx cap add`.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const { version } = JSON.parse(readFileSync("app.json", "utf8"));
const v = Math.max(1, parseInt(version, 10) || 1);
if (process.argv[2] === "android") {
  const f = "android/app/build.gradle";
  let s = readFileSync(f, "utf8");
  s = s.replace(/versionCode \d+/, `versionCode ${v}`).replace(/versionName "[^"]*"/, `versionName "1.${v}"`);
  writeFileSync(f, s);
} else if (process.argv[2] === "ios") {
  const f = "ios/App/App.xcodeproj/project.pbxproj";
  if (existsSync(f)) {
    let s = readFileSync(f, "utf8");
    s = s.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${v};`).replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = 1.${v};`);
    writeFileSync(f, s);
  }
}
console.log("Version", v);
