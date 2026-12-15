#!/usr/bin/env node
/**
 * Deterministic post-init configurator for Scylla Android (Tauri v2 Mobile).
 * Runs after `npx tauri android init --ci --skip-targets-install` to enforce:
 *  - minSdk 28 (Android 9+), targetSdk 35, compileSdk 35
 *  - arm64-v8a primary ABI
 *  - Android permissions (INTERNET, ACCESS_NETWORK_STATE, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS)
 *  - largeHeap="true" + usesCleartextTraffic="true" (for authenticated LAN Desktop Companion)
 *  - Stealth Monochrome (#0C0D10) adaptive icon background & dark status bar
 *  - WebView microphone permission handler in MainActivity.kt
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const androidRoot = path.resolve("src-tauri/gen/android");
if (!fs.existsSync(androidRoot)) {
  console.error("ERROR: src-tauri/gen/android does not exist. Run `npx tauri android init` first.");
  process.exit(1);
}

// 1. Patch app/build.gradle.kts (minSdk 28, targetSdk 35, compileSdk 36 for tauri-android 2.13+, LAN Companion cleartext)
const appGradlePath = path.join(androidRoot, "app/build.gradle.kts");
if (fs.existsSync(appGradlePath)) {
  let gradle = fs.readFileSync(appGradlePath, "utf8");
  gradle = gradle.replace(/compileSdk\s*=\s*\d+/, "compileSdk = 36");
  gradle = gradle.replace(/targetSdk\s*=\s*\d+/, "targetSdk = 35");
  gradle = gradle.replace(/minSdk\s*=\s*\d+/, "minSdk = 28");
  gradle = gradle.replace(
    'manifestPlaceholders["usesCleartextTraffic"] = "false"',
    'manifestPlaceholders["usesCleartextTraffic"] = "true"'
  );
  fs.writeFileSync(appGradlePath, gradle, "utf8");
  console.log("Configured app/build.gradle.kts (minSdk=28, targetSdk=35, compileSdk=36, LAN cleartext=true).");
}

// 2. Patch AndroidManifest.xml (permissions + largeHeap + LAN cleartext + Stealth dark theme)
const manifestPath = path.join(androidRoot, "app/src/main/AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, "utf8");
  const requiredPerms = [
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.RECORD_AUDIO",
    "android.permission.MODIFY_AUDIO_SETTINGS",
  ];
  for (const perm of requiredPerms) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        "<application",
        `    <uses-permission android:name="${perm}" />\n\n    <application`
      );
    }
  }
  if (!manifest.includes("android:largeHeap")) {
    manifest = manifest.replace(
      "<application",
      '<application\n        android:largeHeap="true"'
    );
  }
  if (!manifest.includes("android:usesCleartextTraffic")) {
    manifest = manifest.replace(
      "<application",
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }
  fs.writeFileSync(manifestPath, manifest, "utf8");
  console.log("Configured AndroidManifest.xml (permissions, largeHeap, LAN Companion cleartext).");
}

// 3. Generate genuine Scylla Aurora adaptive launcher icons from brand masters into gen/android res/
const resDir = path.join(androidRoot, "app/src/main/res");
const valuesDir = path.join(resDir, "values");
const anydpiDir = path.join(resDir, "mipmap-anydpi-v26");
fs.mkdirSync(valuesDir, { recursive: true });
fs.mkdirSync(anydpiDir, { recursive: true });

const brandSquare = path.resolve("assets/brand/Scylla_Aurora_square_1024.png");
const brandFg = path.resolve("assets/brand/Scylla_Aurora_mark_transparent_1024.png");
if (fs.existsSync(brandSquare) && fs.existsSync(brandFg)) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scylla-android-icons-"));
  try {
    const manifestJsonPath = path.join(tmpDir, "icon-manifest.json");
    const outDir = path.join(tmpDir, "out");
    fs.writeFileSync(
      manifestJsonPath,
      JSON.stringify({
        default: brandSquare,
        bg_color: "#0C0D10",
        android_fg: brandFg,
        android_fg_scale: 66,
      }),
      "utf8"
    );
    execFileSync("npx", ["tauri", "icon", manifestJsonPath, "-o", outDir], {
      stdio: "pipe",
    });
    const genAndroidDir = path.join(outDir, "android");
    if (fs.existsSync(genAndroidDir)) {
      for (const entry of fs.readdirSync(genAndroidDir)) {
        if (entry.startsWith("mipmap-")) {
          const srcSub = path.join(genAndroidDir, entry);
          const dstSub = path.join(resDir, entry);
          fs.mkdirSync(dstSub, { recursive: true });
          for (const file of fs.readdirSync(srcSub)) {
            fs.copyFileSync(path.join(srcSub, file), path.join(dstSub, file));
          }
        }
      }
      console.log("Generated Scylla Aurora adaptive launcher mipmaps from brand masters.");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const icBgPath = path.join(valuesDir, "ic_launcher_background.xml");
fs.writeFileSync(
  icBgPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0C0D10</color>
</resources>
`,
  "utf8"
);

const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
fs.writeFileSync(path.join(anydpiDir, "ic_launcher.xml"), adaptiveXml, "utf8");
fs.writeFileSync(path.join(anydpiDir, "ic_launcher_round.xml"), adaptiveXml, "utf8");

const colorsPath = path.join(valuesDir, "colors.xml");
fs.writeFileSync(
  colorsPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="scylla_canvas">#0C0D10</color>
    <color name="scylla_aurora_violet">#8162E8</color>
    <color name="scylla_aurora_teal">#2A89A0</color>
</resources>
`,
  "utf8"
);

const themesPath = path.join(valuesDir, "themes.xml");
if (fs.existsSync(themesPath)) {
  let themes = fs.readFileSync(themesPath, "utf8");
  if (!themes.includes("android:windowBackground")) {
    themes = themes.replace(
      "</style>",
      `        <item name="android:windowBackground">@color/scylla_canvas</item>\n        <item name="android:statusBarColor">@color/scylla_canvas</item>\n        <item name="android:navigationBarColor">@color/scylla_canvas</item>\n    </style>`
    );
    fs.writeFileSync(themesPath, themes, "utf8");
  }
}

// 4. Patch MainActivity.kt so Android requests RECORD_AUDIO cleanly for in-app hold-to-talk
const mainActivityPath = path.join(
  androidRoot,
  "app/src/main/java/dev/ish4ra/scylla/MainActivity.kt"
);
if (fs.existsSync(mainActivityPath)) {
  const kt = `package dev.ish4ra.scylla

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                1001
            )
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, kt, "utf8");
  console.log("Configured MainActivity.kt (runtime RECORD_AUDIO permission request).");
}

console.log("Scylla Android project configuration complete.");
