import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BACKEND_RELEASE_PATTERNS = [/^supabase\//];

const APK_REQUIRED_PATTERNS = [
  /^android\//,
  /^ios\//,
  /^capacitor\.config\.(ts|js|json|mjs)$/,
  /^\.github\/workflows\/android-/,
];

const OTA_ELIGIBLE_PATTERNS = [
  /^src\//,
  /^index\.html$/,
  /^version\.json$/,
  /^vite\.config\.(ts|js|mjs)$/,
  /^public\/(?!updates\/)/,
];

/**
 * Classifies changed repository paths into:
 * - "apk_required": native Android/Capacitor config or native dependencies changed
 * - "ota_eligible": purely JS/TS/CSS/HTML/asset updates safe for Capacitor OTA bundle
 * - "no_app_changes": docs/tests/CI-only changes that do not require shipping an app bundle
 */
export function classifyChangedFiles(
  changedFiles,
  options = {}
) {
  const normalized = (changedFiles || [])
    .map((f) => String(f || '').trim().replace(/^\.\//, ''))
    .filter(Boolean);

  const apkTriggers = [];
  const otaFiles = [];
  const backendFiles = [];

  for (const file of normalized) {
    if (file === 'package.json') {
      if (options.nativePackageChanged !== false) {
        apkTriggers.push(file);
      } else {
        otaFiles.push(file);
      }
      continue;
    }

    if (APK_REQUIRED_PATTERNS.some((re) => re.test(file))) {
      apkTriggers.push(file);
      continue;
    }

    if (BACKEND_RELEASE_PATTERNS.some((re) => re.test(file))) {
      backendFiles.push(file);
      continue;
    }

    if (OTA_ELIGIBLE_PATTERNS.some((re) => re.test(file))) {
      otaFiles.push(file);
    }
  }

  if (apkTriggers.length > 0) {
    return {
      classification: 'apk_required',
      shouldDeployOta: false,
      reason: `Native or Capacitor configuration changed (${apkTriggers.join(', ')}). A full signed APK release build is required.${backendFiles.length > 0 ? ` Also includes ${backendFiles.length} backend file(s) requiring Supabase release.` : ''}`,
      apkTriggers,
      otaFiles,
      backendFiles,
    };
  }

  if (otaFiles.length > 0) {
    return {
      classification: 'ota_eligible',
      shouldDeployOta: true,
      reason: `Web bundle files changed (${otaFiles.length} file(s)). Safe to ship via OTA bundle.${backendFiles.length > 0 ? ` Also includes ${backendFiles.length} backend file(s) requiring separate Supabase release.` : ''}`,
      apkTriggers,
      otaFiles,
      backendFiles,
    };
  }

  if (backendFiles.length > 0) {
    return {
      classification: 'backend_release',
      shouldDeployOta: false,
      reason: `Backend-only changes detected (${backendFiles.length} file(s) under supabase/). Deploy SQL/Edge Functions via Supabase; do not publish an OTA bundle or APK.`,
      apkTriggers,
      otaFiles,
      backendFiles,
    };
  }

  return {
    classification: 'no_app_changes',
    shouldDeployOta: false,
    reason: 'No app runtime, backend, or native files changed.',
    apkTriggers,
    otaFiles,
    backendFiles,
  };
}

/**
 * Accepts only refs Git itself accepts (SHA, tag, branch, HEAD~1, ...).
 * Returns null for anything else. Combined with execFileSync (no shell),
 * a ref can never break out into shell execution.
 */
/**
 * Accepts only refs Git itself accepts (SHA, tag, branch, HEAD~1, ...).
 * Returns null for anything else. Combined with execFileSync (no shell),
 * a ref can never break out into shell execution.
 */
export function safeGitRef(raw) {
  const ref = String(raw || '').trim();
  if (!ref || /^0+$/.test(ref)) return null;
  if (!/^[A-Za-z0-9._/~^@{}\-]+$/.test(ref)) return null;
  if (ref.startsWith('-') || ref.includes('..') || ref.includes('//')) return null;
  return ref;
}

function getChangedFilesFromGit(baseRef, headRef) {
  const safeBase = safeGitRef(baseRef);
  const safeHead = safeGitRef(headRef);
  if (!safeBase || !safeHead) return [];
  try {
    const out = execFileSync('git', ['diff', '--name-only', safeBase, safeHead], {
      encoding: 'utf8',
    });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function didNativeDependenciesChange(baseRef, headRef) {
  const safeBase = safeGitRef(baseRef);
  const safeHead = safeGitRef(headRef);
  if (!safeBase || !safeHead) return true;
  try {
    const diff = execFileSync('git', ['diff', '-U0', safeBase, safeHead, '--', 'package.json'], {
      encoding: 'utf8',
    });
    if (!diff.trim()) return false;
    return /"@?capacitor|@capgo\/|cordova/i.test(diff);
  } catch {
    return true;
  }
}

function runCli() {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf('--base');
  const headIdx = args.indexOf('--head');
  const filesIdx = args.indexOf('--files');
  const githubOutput = process.env.GITHUB_OUTPUT;

  let changedFiles = [];
  let nativePackageChanged = true;

  if (filesIdx !== -1 && args[filesIdx + 1]) {
    changedFiles = args[filesIdx + 1].split(',').map((s) => s.trim()).filter(Boolean);
  } else {
    const baseRef = (baseIdx !== -1 && args[baseIdx + 1]) || 'HEAD~1';
    const headRef = (headIdx !== -1 && args[headIdx + 1]) || 'HEAD';
    changedFiles = getChangedFilesFromGit(baseRef, headRef);
    nativePackageChanged = didNativeDependenciesChange(baseRef, headRef);
  }

  const result = classifyChangedFiles(changedFiles, { nativePackageChanged });

  if (githubOutput) {
    fs.appendFileSync(
      githubOutput,
      `classification=${result.classification}\nshould_deploy_ota=${result.shouldDeployOta}\nhas_backend_changes=${result.backendFiles.length > 0}\nreason=${result.reason}\n`
    );
  }

  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli();
}
