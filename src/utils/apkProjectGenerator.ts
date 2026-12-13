import JSZip from 'jszip';

export interface ApkProjectConfig {
  appName: string;
  packageId: string;
  targetUrl: string;
  versionName: string;
  versionCode: number;
  expectedSignatureSha256?: string;
  enableR8Obfuscation: boolean;
  enableAntiTamper: boolean;
  pinAuthorizedHost: boolean;
}

export async function buildAndroidTvApkProjectZip(config: ApkProjectConfig): Promise<Blob> {
  const zip = new JSZip();
  const safePkg = config.packageId.replace(/[^a-zA-Z0-9._]/g, '').toLowerCase() || 'com.coybiptv.player';
  const pkgPath = safePkg.replace(/\./g, '/');
  const safeName = config.appName.replace(/[<>&"']/g, '').trim() || 'Coyb IPTV';
  const cleanSha256 = (config.expectedSignatureSha256 || '')
    .replace(/[^a-fA-F0-9]/g, '')
    .toUpperCase();

  let authorizedHost = '';
  try {
    authorizedHost = new URL(config.targetUrl).host.toLowerCase();
  } catch {
    authorizedHost = '';
  }

  zip.file(
    'settings.gradle.kts',
    `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "CoybIPTV"
include(":app")
`
  );

  zip.file(
    'build.gradle.kts',
    `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`
  );

  zip.file(
    'app/proguard-rules.pro',
    `# Coyb IPTV R8 / ProGuard Obfuscation & Anti-Clone Rules
-repackageclasses 'coyb.internal'
-allowaccessmodification
-optimizationpasses 5
-dontusemixedcaseclassnames
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute Coyb

# Preserve Android WebView & AppCompat entrypoints
-keepclassmembers class * extends android.webkit.WebViewClient { *; }
-keepclassmembers class * extends android.webkit.WebChromeClient { *; }
`
  );

  zip.file(
    'app/build.gradle.kts',
    `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${safePkg}"
    compileSdk = 34

    defaultConfig {
        applicationId = "${safePkg}"
        minSdk = 21
        targetSdk = 34
        versionCode = ${config.versionCode}
        versionName = "${config.versionName}"
    }

    buildTypes {
        release {
            isMinifyEnabled = ${config.enableR8Obfuscation}
            isShrinkResources = ${config.enableR8Obfuscation}
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
`
  );

  zip.file(
    'app/src/main/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <!-- Android TV & Firestick Leanback Compatibility -->
    <uses-feature
        android:name="android.hardware.touchscreen"
        android:required="false" />
    <uses-feature
        android:name="android.software.leanback"
        android:required="false" />

    <application
        android:allowBackup="false"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:usesCleartextTraffic="true"
        android:hardwareAccelerated="true"
        android:theme="@style/Theme.AppCompat.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="sensorLandscape"
            android:configChanges="orientation|screenSize|keyboardHidden|keyboard|navigation">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`
  );

  zip.file(
    `app/src/main/java/${pkgPath}/MainActivity.kt`,
    `package ${safePkg}

import android.annotation.SuppressLint
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.security.MessageDigest

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    companion object {
        private const val LOCKED_PACKAGE_ID = "${safePkg}"
        private const val EXPECTED_SIG_SHA256 = "${cleanSha256}"
        private const val AUTHORIZED_HOST = "${authorizedHost}"
        private const val ANTI_TAMPER_ENABLED = ${config.enableAntiTamper}
        private const val PIN_AUTHORIZED_HOST = ${config.pinAuthorizedHost}
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUI()

        if (ANTI_TAMPER_ENABLED && !verifyAppIntegrity()) {
            renderTamperLockScreen()
            return
        }

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            userAgentString = "CoybIPTV-AndroidTV/1.0 ($LOCKED_PACKAGE_ID)"
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url ?: return false
                if (!PIN_AUTHORIZED_HOST || AUTHORIZED_HOST.isEmpty()) return false
                val host = (url.host ?: "").lowercase()
                val allowed = host == AUTHORIZED_HOST ||
                    host == "open.spotify.com" ||
                    host == "accounts.spotify.com" ||
                    host.endsWith(".youtube.com") ||
                    host == "youtu.be" ||
                    host == "accounts.google.com" ||
                    host == "w.soundcloud.com" ||
                    host == "soundcloud.com" ||
                    host == "secure.soundcloud.com" ||
                    host == "mixcloud.com" ||
                    host.endsWith(".mixcloud.com")
                return !allowed
            }
        }
        webView.webChromeClient = WebChromeClient()

        val headers = mapOf("X-Coyb-Package" to LOCKED_PACKAGE_ID)
        webView.loadUrl("${config.targetUrl}", headers)
    }

    private fun verifyAppIntegrity(): Boolean {
        // 1. Block package-name cloning / repackaging
        if (applicationContext.packageName != LOCKED_PACKAGE_ID) {
            return false
        }

        // 2. Verify release signing certificate SHA-256 if configured
        if (EXPECTED_SIG_SHA256.isNotEmpty()) {
            // Also reject debuggable flag when release fingerprint is pinned
            val isDebuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
            if (isDebuggable) return false

            val currentSigs = getAppSignaturesSha256()
            if (!currentSigs.contains(EXPECTED_SIG_SHA256)) {
                return false
            }
        }

        return true
    }

    @Suppress("DEPRECATION")
    private fun getAppSignaturesSha256(): Set<String> {
        val result = mutableSetOf<String>()
        try {
            val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = packageManager.getPackageInfo(
                    packageName,
                    PackageManager.GET_SIGNING_CERTIFICATES
                )
                val signingInfo = info.signingInfo ?: return result
                if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners
                else signingInfo.signingCertificateHistory
            } else {
                val info = packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
                info.signatures ?: emptyArray()
            }

            val digest = MessageDigest.getInstance("SHA-256")
            for (sig in signatures) {
                val hash = digest.digest(sig.toByteArray())
                result.add(hash.joinToString("") { "%02X".format(it) })
            }
        } catch (_: Exception) {
            return emptySet()
        }
        return result
    }

    private fun renderTamperLockScreen() {
        val notice = TextView(this).apply {
            text = "Coyb IPTV integrity verification failed.\\nUnofficial or modified APK builds are blocked."
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#090B0F"))
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(48, 48, 48, 48)
        }
        setContentView(notice)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (::webView.isInitialized && keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun hideSystemUI() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        )
    }
}
`
  );

  zip.file(
    'app/src/main/res/values/strings.xml',
    `<resources>
    <string name="app_name">${safeName}</string>
</resources>
`
  );

  zip.file(
    '.github/workflows/build-apk.yml',
    `name: Build Coyb IPTV APK

on:
  workflow_dispatch:
  push:
    branches: [ main ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          java-version: '17'
          distribution: 'temurin'
      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v3
        with:
          gradle-version: '8.7'
      - name: Build Debug & Obfuscated Release APK
        run: gradle assembleDebug assembleRelease
      - name: Upload Coyb IPTV APKs
        uses: actions/upload-artifact@v4
        with:
          name: coyb-iptv-apk
          path: app/build/outputs/apk/**/*.apk
`
  );

  zip.file(
    'HOW_TO_GET_DOWNLOADER_CODE.md',
    `# Coyb IPTV — Build Protected APK & Create a Downloader Code

## Anti-Clone Protections Included in This Project
- **Package ID Lock**: \`${safePkg}\` is verified at runtime; repackaged clones fail startup.
- **R8 / ProGuard Obfuscation**: Release builds minify and obfuscate Kotlin/Java classes (\`proguard-rules.pro\`).
- **Signing Key SHA-256 Pinning**: ${cleanSha256 ? `Locked to certificate \`${cleanSha256}\`` : 'Optional — paste your release keystore SHA-256 in the Downloader portal before exporting to block re-signed clones.'}
- **Domain Pinning**: ${config.pinAuthorizedHost && authorizedHost ? `WebView navigation is locked to \`${authorizedHost}\`.` : 'Configurable in MainActivity.kt.'}

## How to Get Your Release Keystore SHA-256
Run:
\`\`\`bash
keytool -list -v -keystore your-release-key.jks -alias your-alias
\`\`\`
Copy the **SHA256** line and paste it into the Coyb IPTV **Downloader** tab before exporting, then sign your release APK with that keystore.

## Build the APK
- **GitHub Actions (No Android Studio needed)**: Upload this folder to a GitHub repo, open **Actions > Build Coyb IPTV APK**, and download the compiled \`.apk\`.
- **Android Studio**: Open this folder and click **Build > Build Bundle(s) / APK(s) > Build APK(s)**.

## Assign an AFTVnews Downloader Code
1. Host your signed \`coyb-iptv.apk\` (e.g. GitHub Releases).
2. Paste the direct \`.apk\` link at **https://go.aftvnews.com** to get your 6-digit Downloader code.
3. Open **Downloader** on Firestick / Android TV, enter the code, and install **${safeName}**.
`
  );

  return await zip.generateAsync({ type: 'blob' });
}
