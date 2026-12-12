#!/usr/bin/env node
// Build the Android debug APK, install it on a phone and start Metro.
// Works on macOS, Windows and Linux.
//
//   npm run phone                 build, install, launch
//   npm run phone -- --build-only build the APK only

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const WIN = process.platform === "win32";
const PORT = 8081;
const APP_ID = require(path.join(ROOT, "app.json")).expo.android.package;
const APK = path.join(ROOT, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const buildOnly = process.argv.includes("--build-only");

function fail(message) {
  console.error(`\nError: ${message}`);
  process.exit(1);
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", ...options });
  if (result.error) fail(`could not run ${cmd}: ${result.error.message}`);
  if (result.status !== 0) fail(`${path.basename(cmd)} ${args.join(" ")} failed`);
}

function findSdk() {
  const home = os.homedir();
  const found = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, "Library", "Android", "sdk"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk"),
    path.join(home, "Android", "Sdk"),
  ].find((dir) => dir && fs.existsSync(path.join(dir, "platform-tools")));
  return found || fail("Android SDK not found. Install Android Studio or set ANDROID_HOME.");
}

function findJava() {
  const java = WIN ? "java.exe" : "java";
  const candidates = [
    process.env.JAVA_HOME,
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Android", "Android Studio", "jbr"),
    "/opt/android-studio/jbr",
  ];
  // JDKs unpacked into Gradle's folder.
  const jdks = path.join(os.homedir(), ".gradle", "jdks");
  if (fs.existsSync(jdks)) {
    for (const outer of fs.readdirSync(jdks)) {
      const dir = path.join(jdks, outer);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const inner of ["", ...fs.readdirSync(dir)]) {
        candidates.push(path.join(dir, inner, "Contents", "Home"), path.join(dir, inner));
      }
    }
  }
  const found = candidates.find((dir) => dir && fs.existsSync(path.join(dir, "bin", java)));
  return found || fail("Java not found. Install Android Studio or a JDK 17 and set JAVA_HOME.");
}

function findPhone(adb) {
  const out = spawnSync(adb, ["devices"], { encoding: "utf8" }).stdout || "";
  const ready = out
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter(([, state]) => state === "device")
    .map(([serial]) => serial);
  // ANDROID_SERIAL wins; otherwise prefer a real phone over an emulator.
  if (process.env.ANDROID_SERIAL) return ready.find((s) => s === process.env.ANDROID_SERIAL);
  return ready.find((s) => !s.startsWith("emulator-")) || ready[0];
}

function metroRunning() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/status`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(2000, () => req.destroy());
  });
}

async function main() {
  const sdk = findSdk();
  const env = { ...process.env, ANDROID_HOME: sdk, JAVA_HOME: findJava() };
  const adb = path.join(sdk, "platform-tools", WIN ? "adb.exe" : "adb");
  const expo = require.resolve("expo/bin/cli", { paths: [ROOT] });

  const phone = buildOnly ? undefined : findPhone(adb);
  if (!buildOnly && !phone) {
    fail("No phone found. Plug it in, allow USB debugging, or use --build-only.");
  }
  const abi = phone
    ? spawnSync(adb, ["-s", phone, "shell", "getprop", "ro.product.cpu.abi"], { encoding: "utf8" }).stdout.trim()
    : "arm64-v8a";

  console.log("\n> Syncing the native project with app.json");
  run(process.execPath, [expo, "prebuild", "--platform", "android", "--no-clean"], { env: { ...env, CI: "1" } });

  console.log(`\n> Building the debug APK (${abi})`);
  const gradleArgs = ["app:assembleDebug", `-PreactNativeArchitectures=${abi}`];
  const androidDir = path.join(ROOT, "android");
  if (WIN) run("cmd.exe", ["/c", "gradlew.bat", ...gradleArgs], { cwd: androidDir, env });
  else run("./gradlew", gradleArgs, { cwd: androidDir, env });

  if (buildOnly) return console.log(`\nBuilt ${APK}`);

  if (findPhone(adb) !== phone) {
    fail("The phone disconnected during the build. Plug it back in and run the command again.");
  }

  console.log(`\n> Installing on ${phone}`);
  run(adb, ["-s", phone, "install", "-r", APK]);
  run(adb, ["-s", phone, "reverse", `tcp:${PORT}`, `tcp:${PORT}`]);
  const launch = () => run(adb, ["-s", phone, "shell", "am", "start", "-n", `${APP_ID}/.MainActivity`]);

  if (await metroRunning()) {
    launch();
    return console.log("\nDone. Using the Metro server that is already running.");
  }

  console.log("\n> Starting Metro (Ctrl+C to stop)");
  const metro = spawn(process.execPath, [expo, "start", "--port", String(PORT)], {
    cwd: ROOT,
    stdio: "inherit",
    env,
  });
  metro.on("exit", (code) => process.exit(code ?? 0));
  while (!(await metroRunning())) await new Promise((r) => setTimeout(r, 1000));
  launch();
}

main();
