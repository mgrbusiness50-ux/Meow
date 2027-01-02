import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA256_REGEX = /^[0-9a-f]{64}$/i;
const VALID_CHANNELS = new Set(['production', 'staging', 'testing']);

function assertHttpsNoDupUpdates(rawUrl, label) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${label} must use https:// (got ${parsed.protocol}).`);
  }
  if (parsed.pathname.includes('/updates/updates/')) {
    throw new Error(`${label} contains duplicated /updates/updates/ segment.`);
  }
  return parsed.toString();
}

export function verifyOtaManifestObject(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('OTA manifest must be a JSON object.');
  }
  if (!/^\d+\.\d+\.\d+/.test(String(manifest.version || '').trim())) {
    throw new Error(`Invalid OTA version: "${manifest.version}"`);
  }
  if (!Number.isInteger(Number(manifest.buildNumber)) || Number(manifest.buildNumber) <= 0) {
    throw new Error(`Invalid OTA buildNumber: "${manifest.buildNumber}"`);
  }
  assertHttpsNoDupUpdates(manifest.bundleUrl, 'bundleUrl');
  if (!SHA256_REGEX.test(String(manifest.checksum || '').trim())) {
    throw new Error('OTA manifest checksum must be a 64-char SHA-256 hex string.');
  }
  if (manifest.channel && !VALID_CHANNELS.has(String(manifest.channel).trim())) {
    throw new Error(`Invalid OTA channel: "${manifest.channel}"`);
  }
  if (manifest.minNativeVersion && !/^\d+\.\d+\.\d+/.test(String(manifest.minNativeVersion).trim())) {
    throw new Error(`Invalid OTA minNativeVersion: "${manifest.minNativeVersion}"`);
  }
  return { ok: true, version: String(manifest.version).trim(), channel: manifest.channel || 'production' };
}

export function verifyApkManifestObject(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('APK manifest must be a JSON object.');
  }
  if (!/^\d+\.\d+\.\d+/.test(String(manifest.latestVersion || '').trim())) {
    throw new Error(`Invalid APK latestVersion: "${manifest.latestVersion}"`);
  }
  if (!Number.isInteger(Number(manifest.latestBuildNumber)) || Number(manifest.latestBuildNumber) <= 0) {
    throw new Error(`Invalid APK latestBuildNumber: "${manifest.latestBuildNumber}"`);
  }
  assertHttpsNoDupUpdates(manifest.apkUrl, 'apkUrl');
  if (!SHA256_REGEX.test(String(manifest.sha256 || '').trim())) {
    throw new Error('APK manifest sha256 must be a 64-char hex string.');
  }
  return { ok: true, latestVersion: String(manifest.latestVersion).trim() };
}

function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '').split('-', 1)[0];
  const [maj = 0, min = 0, pat = 0] = cleaned.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [maj, min, pat];
}

function compareSemverBasic(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

/**
 * Compares live OTA manifest, live APK manifest, and local version.json to surface
 * stale-OTA overwrite risks (e.g. older Dec 10 OTA 1.2.39 vs newer Dec 28 APK 1.2.2)
 * before building or publishing.
 */
export function checkManifestCompatibility({
  otaManifest,
  apkManifest,
  localVersionJson,
  localBuiltAt,
}) {
  const issues = [];
  const localVersion = String(localVersionJson?.appVersion || '').trim();
  const localBuild = Number(localVersionJson?.buildNumber || 0);

  if (otaManifest) {
    if (
      otaManifest.minNativeVersion &&
      otaManifest.maxNativeVersion &&
      compareSemverBasic(otaManifest.maxNativeVersion, otaManifest.minNativeVersion) < 0
    ) {
      issues.push({
        code: 'ota_range_invalid',
        severity: 'error',
        message: `OTA maxNativeVersion (${otaManifest.maxNativeVersion}) < minNativeVersion (${otaManifest.minNativeVersion}).`,
      });
    }
    if (
      otaManifest.minNativeVersion &&
      compareSemverBasic(otaManifest.version, otaManifest.minNativeVersion) < 0
    ) {
      issues.push({
        code: 'ota_below_min_native',
        severity: 'error',
        message: `OTA version (${otaManifest.version}) < minNativeVersion (${otaManifest.minNativeVersion}).`,
      });
    }

    const builtMs = localBuiltAt ? Date.parse(String(localBuiltAt)) : Number.NaN;
    const pubMs = otaManifest.publishedAt ? Date.parse(String(otaManifest.publishedAt)) : Number.NaN;
    if (Number.isFinite(builtMs) && Number.isFinite(pubMs) && pubMs < builtMs) {
      issues.push({
        code: 'ota_older_than_local_build',
        severity: 'warning',
        message: `Live OTA (${otaManifest.version} b${otaManifest.buildNumber}, ${otaManifest.publishedAt}) is older than local build (${localBuiltAt}); blocked automatically by build timestamp watermark.`,
      });
    } else if (
      localVersion &&
      compareSemverBasic(otaManifest.version, localVersion) > 0 &&
      (!otaManifest.minNativeVersion ||
        compareSemverBasic(localVersion, otaManifest.minNativeVersion) >= 0)
    ) {
      issues.push({
        code: 'ota_version_ahead_of_local_apk',
        severity: 'warning',
        message: `Live OTA (${otaManifest.version} b${otaManifest.buildNumber}) is numerically ahead of local version.json (${localVersion} b${localBuild}) and matches minNativeVersion (${otaManifest.minNativeVersion || 'none'}). Ensure APK injects VITE_BUILD_TIMESTAMP or bump version.json above ${otaManifest.version} before release.`,
      });
    }
  }

  if (apkManifest && localVersion) {
    if (compareSemverBasic(apkManifest.latestVersion, localVersion) < 0) {
      issues.push({
        code: 'apk_manifest_behind_local',
        severity: 'info',
        message: `Published APK (${apkManifest.latestVersion} b${apkManifest.latestBuildNumber}) is behind local version.json (${localVersion} b${localBuild}). No downgrade will occur.`,
      });
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--check-compat')) {
    const readJsonArg = (flag) => {
      const idx = args.indexOf(flag);
      if (idx === -1 || !args[idx + 1]) return null;
      return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), args[idx + 1]), 'utf8'));
    };
    const localIdx = args.indexOf('--built-at');
    const res = checkManifestCompatibility({
      otaManifest: readJsonArg('--ota'),
      apkManifest: readJsonArg('--apk'),
      localVersionJson: readJsonArg('--local') || JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'version.json'), 'utf8')),
      localBuiltAt: localIdx !== -1 ? args[localIdx + 1] : undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exit(1);
    return;
  }

  const typeIdx = args.indexOf('--type');
  const fileIdx = args.indexOf('--file');
  const type = (typeIdx !== -1 && args[typeIdx + 1]) || 'ota';
  const filePath = fileIdx !== -1 && args[fileIdx + 1] ? args[fileIdx + 1] : '';
  if (!filePath) {
    throw new Error('Usage: node scripts/verify-update-manifests.mjs --type <ota|apk> --file <path> | --check-compat --ota <path> --apk <path>');
  }
  const parsed = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), filePath), 'utf8'));
  const result = type === 'apk' ? verifyApkManifestObject(parsed) : verifyOtaManifestObject(parsed);
  console.log(JSON.stringify(result));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli();
}
