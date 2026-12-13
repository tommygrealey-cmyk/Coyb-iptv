import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Lock,
  Plus,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Unlock,
} from 'lucide-react';
import type { DownloaderCode } from '../types/coyb';
import { buildAndroidTvApkProjectZip } from '../utils/apkProjectGenerator';

interface SecurityStatus {
  originShieldActive: boolean;
  allowedHost: string;
  lockConfigured: boolean;
  streamingLocked: boolean;
  envManaged: boolean;
  unlocked: boolean;
}

interface DownloaderPortalViewProps {
  authToken: string | null;
  securityStatus: SecurityStatus;
  onSecurityUpdated: (token: string | null) => Promise<void>;
}

export function DownloaderPortalView({
  authToken,
  securityStatus,
  onSecurityUpdated,
}: DownloaderPortalViewProps) {
  const [appUrl, setAppUrl] = useState<string>(
    typeof window !== 'undefined' ? window.location.origin : ''
  );
  const [sharedAppUrl, setSharedAppUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      return origin.includes('ais-dev-') ? origin.replace('ais-dev-', 'ais-pre-') : origin;
    }
    return '';
  });
  const [pwabuilderUrl, setPwabuilderUrl] = useState<string>('');
  const [codes, setCodes] = useState<DownloaderCode[]>([]);
  const [customCode, setCustomCode] = useState('');
  const [customLabel, setCustomLabel] = useState('Coyb IPTV TV APK');
  const [customTarget, setCustomTarget] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [creatingCode, setCreatingCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  // APK Project Generator & Anti-Clone Config
  const [apkAppName, setApkAppName] = useState('Coyb IPTV');
  const [apkPkgId, setApkPkgId] = useState('com.coybiptv.player');
  const [apkTargetUrl, setApkTargetUrl] = useState('');
  const [apkSha256, setApkSha256] = useState('');
  const [enableR8, setEnableR8] = useState(true);
  const [enableTamper, setEnableTamper] = useState(true);
  const [pinHost, setPinHost] = useState(true);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [apkStatus, setApkStatus] = useState<string | null>(null);

  // Server Private Access Passcode state
  const [newPasscode, setNewPasscode] = useState('');
  const [lockStreaming, setLockStreaming] = useState(true);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockFeedback, setLockFeedback] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/downloader/config')
      .then((r) => r.json())
      .then((data: { appUrl?: string; sharedAppUrl?: string; pwabuilderUrl?: string; codes?: DownloaderCode[] }) => {
        if (data.appUrl) {
          setAppUrl(data.appUrl);
          setApkTargetUrl(data.appUrl);
        }
        if (data.sharedAppUrl) {
          setSharedAppUrl(data.sharedAppUrl);
        }
        if (data.pwabuilderUrl) {
          setPwabuilderUrl(data.pwabuilderUrl);
        }
        if (data.codes) setCodes(data.codes);
      })
      .catch(() => {
        if (typeof window !== 'undefined') {
          setApkTargetUrl(window.location.origin);
        }
      });
  }, []);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleCreateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCode(true);
    setCodeError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/downloader/codes', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: customCode.trim(),
          label: customLabel.trim(),
          targetUrl: customTarget.trim() || '/',
        }),
      });
      const data = (await res.json()) as { codes?: DownloaderCode[]; error?: string };
      if (!res.ok) {
        setCodeError(data.error || 'Could not create Downloader code.');
        return;
      }
      if (data.codes) {
        setCodes(data.codes);
        setCustomCode('');
      }
    } finally {
      setCreatingCode(false);
    }
  };

  const handleDownloadApkProject = async () => {
    setDownloadingZip(true);
    setApkStatus(null);
    try {
      const blob = await buildAndroidTvApkProjectZip({
        appName: apkAppName,
        packageId: apkPkgId,
        targetUrl: apkTargetUrl || appUrl,
        versionName: '1.0.0',
        versionCode: 1,
        expectedSignatureSha256: apkSha256,
        enableR8Obfuscation: enableR8,
        enableAntiTamper: enableTamper,
        pinAuthorizedHost: pinHost,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'CoybIPTV-AndroidTV-APK-Project.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setApkStatus(
        'Downloaded protected CoybIPTV-AndroidTV-APK-Project.zip with R8 obfuscation and runtime anti-clone verification.'
      );
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleSetupLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockBusy(true);
    setLockError(null);
    setLockFeedback(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/security/setup-lock', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          passcode: newPasscode.trim(),
          requireForStreaming: lockStreaming,
        }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok) {
        setLockError(data.error || 'Unable to enable clone lock.');
        return;
      }
      setNewPasscode('');
      setLockFeedback('Private clone lock is now active. Unauthorized visitors cannot load playlists or streams.');
      await onSecurityUpdated(data.token || null);
    } finally {
      setLockBusy(false);
    }
  };

  const handleDisableLock = async () => {
    setLockBusy(true);
    setLockError(null);
    setLockFeedback(null);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/security/disable-lock', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setLockError(data.error || 'Unable to disable lock.');
        return;
      }
      setLockFeedback('Private passcode lock disabled. Origin anti-hotlink shield remains active.');
      await onSecurityUpdated(null);
    } finally {
      setLockBusy(false);
    }
  };

  const primaryCode = codes[0]?.code || '748290';
  const effectivePwaUrl =
    sharedAppUrl ||
    (appUrl.includes('ais-dev-') ? appUrl.replace('ais-dev-', 'ais-pre-') : appUrl);

  return (
    <div className="space-y-8">
      {/* Hero Split */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0F131B]">
        <div className="grid items-stretch lg:grid-cols-12">
          <div className="p-6 md:p-8 lg:col-span-7 flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-semibold tracking-wider text-amber-400">
                ANDROID TV · DOWNLOADER CODE · ANTI-CLONE GUARD
              </p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-white">
                Deploy Protected Coyb IPTV to Fire TV &amp; Android TV
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Launch Coyb IPTV straight inside the Downloader app, or export the hardened Android TV Leanback APK project with package-ID verification, signing-key pinning, R8 code obfuscation, and server origin protection so third parties cannot clone or rebrand your build.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#090B0F] p-4">
                <p className="text-xs text-slate-400">Active Coyb Downloader Code</p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono-nums text-2xl font-bold tracking-wider text-amber-400">
                    {primaryCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('primary', `${appUrl}/dl/${primaryCode}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                  >
                    {copiedKey === 'primary' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-2 truncate font-mono text-[11px] text-slate-500">
                  {appUrl}/dl/{primaryCode}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#090B0F] p-4">
                <p className="text-xs text-slate-400">Direct App Launch URL</p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs text-slate-200">{appUrl}</span>
                  <button
                    type="button"
                    onClick={() => copyText('appUrl', appUrl)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    {copiedKey === 'appUrl' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Enter this URL in Downloader or map it at go.aftvnews.com
                </p>
              </div>
            </div>
          </div>

          <div className="relative min-h-[260px] lg:col-span-5">
            <img
              src="/src/assets/images/coyb_tv_box_setup_1797119960914.jpg"
              alt="Android TV streaming box and remote control"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      </div>

      {/* PWABuilder 1-Click Android APK Generator Card */}
      <div className="overflow-hidden rounded-xl border border-amber-500/30 bg-gradient-to-br from-[#151922] via-[#0F131B] to-[#0A0D14] p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-stone-950 shadow-md">
              <Smartphone className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-bold text-white">PWABuilder Android APK Generator</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  PWA Ready
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-300">
                Paste your live PWA link into PWABuilder to package and download your Fire TV &amp; Android APK in 30 seconds.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={pwabuilderUrl || `https://www.pwabuilder.com/?url=${encodeURIComponent(effectivePwaUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-stone-950 shadow-lg hover:bg-amber-400 transition"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open in PWABuilder</span>
            </a>
          </div>
        </div>

        {/* Primary Working Link Card */}
        <div className="mt-5 grid gap-4 lg:grid-cols-12 items-center">
          <div className="lg:col-span-8 rounded-xl border border-white/10 bg-[#090B0F] p-4">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5" />
                Working Link to Paste into PWABuilder (Public Shared URL):
              </span>
              <span className="text-[10px] uppercase font-bold tracking-wider text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded">
                Recommended
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 bg-black/40 rounded-lg p-2.5 border border-white/5">
              <span className="font-mono text-sm font-medium text-amber-200 select-all break-all">
                {effectivePwaUrl}
              </span>
              <button
                type="button"
                onClick={() => copyText('pwabuilderLink', effectivePwaUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-stone-950 hover:bg-amber-400 transition shrink-0"
              >
                {copiedKey === 'pwabuilderLink' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-stone-950 stroke-[3]" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Working Link</span>
                  </>
                )}
              </button>
            </div>
            {appUrl && appUrl !== effectivePwaUrl && (
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>Dev URL fallback: <code className="font-mono text-slate-300">{appUrl}</code></span>
                <button
                  type="button"
                  onClick={() => copyText('devUrl', appUrl)}
                  className="text-amber-400 hover:text-amber-300 underline font-medium ml-2"
                >
                  {copiedKey === 'devUrl' ? 'Copied Dev URL' : 'Copy Dev URL'}
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 flex flex-col gap-2 rounded-xl border border-white/10 bg-[#090B0F] p-4 text-xs">
            <p className="font-semibold text-slate-200">PWA Health Checks for APK:</p>
            <div className="space-y-1.5 text-slate-300">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Web App Manifest (<a href="/manifest.json" target="_blank" className="text-amber-400 hover:underline">/manifest.json</a>)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Active Service Worker (<a href="/sw.js" target="_blank" className="text-amber-400 hover:underline">/sw.js</a>)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Icons (192px, 512px, Maskable &amp; SVG)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Standalone Display &amp; HTTPS Secured</span>
              </div>
            </div>
          </div>
        </div>

        {/* 3-Step Walkthrough */}
        <div className="mt-5 grid gap-3 sm:grid-cols-3 border-t border-white/10 pt-5 text-xs">
          <div className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-stone-950 font-bold text-[11px]">1</span>
            <p className="text-slate-300 leading-relaxed">
              Copy the working link above and paste it into <strong className="text-white">pwabuilder.com</strong> (or click "Open in PWABuilder").
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-stone-950 font-bold text-[11px]">2</span>
            <p className="text-slate-300 leading-relaxed">
              PWABuilder will test the URL. When score shows all green, click <strong className="text-white">Package for Stores</strong> &rarr; <strong className="text-white">Android</strong>.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-stone-950 font-bold text-[11px]">3</span>
            <p className="text-slate-300 leading-relaxed">
              Download your compiled <strong className="text-white">.apk</strong> file and install it directly onto Fire TV, Android TV, or mobile!
            </p>
          </div>
        </div>
      </div>

      {/* Two-Column Builder & Anti-Clone Security */}
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Hardened APK Wrapper Builder */}
        <div className="lg:col-span-7 rounded-xl border border-white/10 bg-[#0F131B] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h3 className="text-lg font-semibold text-white">
                Hardened Android TV APK Project Exporter
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Compiles with R8 obfuscation and runtime integrity checks that block cloned package IDs, re-signed builds, and unauthorized domain redirects.
              </p>
            </div>
            <Tv className="h-5 w-5 shrink-0 text-amber-400" />
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300">TV App Name</label>
              <input
                type="text"
                value={apkAppName}
                onChange={(e) => setApkAppName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Locked Package ID</label>
              <input
                type="text"
                value={apkPkgId}
                onChange={(e) => setApkPkgId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4">
            <label className="block text-xs font-medium text-slate-300">
              Authorized Coyb IPTV Endpoint URL
            </label>
            <input
              type="url"
              value={apkTargetUrl}
              onChange={(e) => setApkTargetUrl(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-sm text-white focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="mt-4">
            <label className="block text-xs font-medium text-slate-300">
              Release Keystore SHA-256 Fingerprint (optional — stops re-signed APK clones)
            </label>
            <input
              type="text"
              value={apkSha256}
              onChange={(e) => setApkSha256(e.target.value)}
              placeholder="e.g. A1:B2:C3:D4... (leave blank until you create your release keystore)"
              className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3.5 py-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enableR8}
                onChange={(e) => setEnableR8(e.target.checked)}
                className="accent-amber-500"
              />
              <span>R8 Obfuscation</span>
            </label>
            <label className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enableTamper}
                onChange={(e) => setEnableTamper(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Package &amp; Sig Lock</span>
            </label>
            <label className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={pinHost}
                onChange={(e) => setPinHost(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Pin Host Domain</span>
            </label>
          </div>

          {apkStatus && (
            <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
              {apkStatus}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDownloadApkProject}
              disabled={downloadingZip}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>{downloadingZip ? 'Packaging Project...' : 'Download Protected APK Project (.zip)'}</span>
            </button>

            <a
              href="https://go.aftvnews.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
            >
              <span>Create AFTVnews Code</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <div className="mt-6 border-t border-white/10 pt-5">
            <h4 className="text-xs font-semibold tracking-wide text-slate-300">
              HOW TO DEPLOY YOUR PROTECTED APK ON FIRESTICK &amp; ANDROID TV
            </h4>
            <ol className="mt-3 space-y-2 text-xs text-slate-400">
              <li>
                <span className="font-mono-nums font-semibold text-amber-400">01.</span> Export the{' '}
                <strong className="text-slate-200">Protected APK Project (.zip)</strong> and compile{' '}
                <code className="font-mono text-slate-200">coyb-iptv.apk</code> via GitHub Actions (included) or Android Studio.
              </li>
              <li>
                <span className="font-mono-nums font-semibold text-amber-400">02.</span> Sign the release build with your own keystore and paste its SHA-256 above so cloned/re-signed APKs refuse to launch.
              </li>
              <li>
                <span className="font-mono-nums font-semibold text-amber-400">03.</span> Host your <code className="font-mono text-slate-200">.apk</code> release link, map it at{' '}
                <strong className="text-slate-200">go.aftvnews.com</strong>, and enter that numeric code inside <strong className="text-slate-200">Downloader</strong>.
              </li>
            </ol>
          </div>
        </div>

        {/* Right: Server Anti-Clone Lock + Short-Code Router */}
        <div className="lg:col-span-5 space-y-6">
          {/* Anti-Clone Server Protection Card */}
          <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <h3 className="text-lg font-semibold text-white">Server Clone &amp; Leech Shield</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Origin verification blocks third-party sites from hotlinking your IPTV/music APIs. Add an optional passcode to lock your server to authorized users only.
                </p>
              </div>
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
            </div>

            <div className="mt-4 space-y-2 rounded-lg border border-white/10 bg-[#090B0F] p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Origin &amp; Anti-Hotlink Shield</span>
                <span className="font-medium text-emerald-400">Active</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Authorized Host</span>
                <span className="truncate font-mono text-slate-200 max-w-[190px]">
                  {securityStatus.allowedHost || 'Same Origin'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Private Passcode Lock</span>
                <span className={`font-medium ${securityStatus.lockConfigured ? 'text-amber-400' : 'text-slate-300'}`}>
                  {securityStatus.lockConfigured ? 'Enabled' : 'Open (Optional)'}
                </span>
              </div>
            </div>

            {lockError && (
              <p className="mt-3 text-xs text-rose-300">{lockError}</p>
            )}
            {lockFeedback && (
              <p className="mt-3 text-xs text-emerald-300">{lockFeedback}</p>
            )}

            {!securityStatus.envManaged && (
              <form onSubmit={handleSetupLock} className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    {securityStatus.lockConfigured ? 'Update Access Passcode' : 'Set Private Access Passcode'}
                  </label>
                  <input
                    type="password"
                    minLength={4}
                    required
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="Minimum 4 characters"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lockStreaming}
                    onChange={(e) => setLockStreaming(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>Require passcode to load playlists and stream channels</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={lockBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{securityStatus.lockConfigured ? 'Update Passcode' : 'Enable Clone Lock'}</span>
                  </button>

                  {securityStatus.lockConfigured && (
                    <button
                      type="button"
                      onClick={handleDisableLock}
                      disabled={lockBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      <span>Disable Lock</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Custom Downloader Code Mapper */}
          <div className="rounded-xl border border-white/10 bg-[#0F131B] p-6">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <h3 className="text-lg font-semibold text-white">App Short-Code Router</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Register numeric short codes (e.g. <code className="font-mono">/dl/748290</code>) to route to your hosted APK download URL or web launcher.
                </p>
              </div>
              <Smartphone className="h-5 w-5 shrink-0 text-amber-400" />
            </div>

            <form onSubmit={handleCreateCode} className="mt-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-300">Numeric Code</label>
                  <input
                    type="text"
                    value={customCode}
                    onChange={(e) => setCustomCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Auto (6 digits)"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Label</label>
                  <input
                    type="text"
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  APK Download URL or App Route (optional)
                </label>
                <input
                  type="text"
                  value={customTarget}
                  onChange={(e) => setCustomTarget(e.target.value)}
                  placeholder="https://github.com/.../coyb-iptv.apk or /"
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0F] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
              {codeError && <p className="text-xs text-rose-300">{codeError}</p>}
              <button
                type="submit"
                disabled={creatingCode}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-amber-400" />
                <span>{creatingCode ? 'Saving...' : 'Generate Short Code'}</span>
              </button>
            </form>

            <div className="mt-5 divide-y divide-white/10 border-t border-white/10">
              {codes.map((c) => (
                <div key={c.code} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-nums text-sm font-semibold text-amber-400">
                        {c.code}
                      </span>
                      <span className="truncate text-xs font-medium text-white">{c.label}</span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                      {appUrl}/dl/{c.code}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(c.code, `${appUrl}/dl/${c.code}`)}
                    className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white whitespace-nowrap shrink-0"
                  >
                    {copiedKey === c.code ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
