import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyChangedFiles } from '../scripts/classify-release-change.mjs';
import { resolveNextOtaVersion } from '../scripts/resolve-ota-version.mjs';

const ROOT = process.cwd();

describe('OTA release readiness & automatic update guarantees', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/app');
    vi.doUnmock('@capgo/capacitor-updater');
    vi.unstubAllGlobals();
  });

  it('classifies changes into ota_eligible, apk_required, backend_release, and no_app_changes', () => {
    const backendOnly = classifyChangedFiles([
      'supabase/foundation/008_attachment_ownership_hardening.sql',
      'supabase/functions/send-support-email/index.ts',
    ]);
    expect(backendOnly.classification).toBe('backend_release');
    expect(backendOnly.shouldDeployOta).toBe(false);
    expect(backendOnly.backendFiles).toHaveLength(2);

    const mixedWebAndBackend = classifyChangedFiles([
      'src/ui/views/ChatView.ts',
      'supabase/functions/admin-moderation/index.ts',
    ]);
    expect(mixedWebAndBackend.classification).toBe('ota_eligible');
    expect(mixedWebAndBackend.shouldDeployOta).toBe(true);
    expect(mixedWebAndBackend.backendFiles).toEqual([
      'supabase/functions/admin-moderation/index.ts',
    ]);
    expect(mixedWebAndBackend.reason).toContain('backend file(s)');

    const mixedNativeAndBackend = classifyChangedFiles([
      'android/app/src/main/AndroidManifest.xml',
      'supabase/foundation/008_attachment_ownership_hardening.sql',
    ]);
    expect(mixedNativeAndBackend.classification).toBe('apk_required');
    expect(mixedNativeAndBackend.shouldDeployOta).toBe(false);
    expect(mixedNativeAndBackend.backendFiles).toHaveLength(1);

    const webOnly = classifyChangedFiles(['src/index.css', 'public/logo.webp']);
    expect(webOnly.classification).toBe('ota_eligible');
    expect(webOnly.shouldDeployOta).toBe(true);

    const docsOnly = classifyChangedFiles(['README.md', 'tests/updateService.test.ts']);
    expect(docsOnly.classification).toBe('no_app_changes');
    expect(docsOnly.shouldDeployOta).toBe(false);
  });

  it('resolves staging channel OTA versions and bumps cleanly when live >= configured', () => {
    const resolved = resolveNextOtaVersion({
      versionJson: {
        appVersion: '1.2.2',
        buildNumber: 5,
        minNativeVersion: '1.2.0',
        channel: 'production',
        releaseNotes: 'Staging rollout',
      },
      liveManifest: {
        version: '1.2.2',
        buildNumber: 6,
      },
      channel: 'staging',
    });

    expect(resolved.channel).toBe('staging');
    expect(resolved.appVersion).toBe('1.2.3');
    expect(resolved.buildNumber).toBe(7);
    expect(resolved.autoBumped).toBe(true);
    expect(resolved.minNativeVersion).toBe('1.2.0');
  });

  it('isolates staging channel manifest lookups from production', async () => {
    const requestedUrls: string[] = [];
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => false },
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith('/ota-manifest-staging.json')) {
          return new Response(null, { status: 404 });
        }
        if (url.endsWith('/apk-release.json')) {
          return new Response(null, { status: 404 });
        }
        return new Response(
          JSON.stringify({
            version: '9.9.9',
            buildNumber: 99,
            bundleUrl: 'https://updates.example.com/bundles/9.9.9/bundle.zip',
            channel: 'production',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const result = await checkForUpdates({
      baseUrl: 'https://updates.example.com',
      channel: 'staging',
      currentNativeVersion: '1.2.2',
      currentBuildNumber: 5,
      currentBundleVersion: '1.2.2',
    });

    expect(requestedUrls).toEqual([
      'https://updates.example.com/apk-release.json',
      'https://updates.example.com/ota-manifest-staging.json',
    ]);
    expect(result.status).toBe('up_to_date');
    expect(result.otaUpdate).toBeNull();
  });

  it('rejects older, wrong-channel, and native-incompatible OTA bundles', async () => {
    const { isOtaManifestApplicable } = await import('../src/services/updateService.ts');

    const base = {
      version: '1.2.3',
      buildNumber: 6,
      bundleUrl: 'https://updates.example.com/bundles/1.2.3/bundle.zip',
      checksum: 'a'.repeat(64),
      minNativeVersion: '1.2.0',
      maxNativeVersion: '1.2.9',
      channel: 'staging' as const,
    };

    expect(isOtaManifestApplicable(base, '1.2.2', '1.2.2', 'staging')).toBe(true);
    expect(isOtaManifestApplicable(base, '1.2.2', '1.2.4', 'staging')).toBe(false);
    expect(isOtaManifestApplicable(base, '1.1.9', '1.1.9', 'staging')).toBe(false);
    expect(isOtaManifestApplicable(base, '1.3.0', '1.2.0', 'staging')).toBe(false);
    expect(isOtaManifestApplicable(base, '1.2.2', '1.2.2', 'production')).toBe(false);
    expect(isOtaManifestApplicable({ ...base, checksum: 'not-a-sha256' }, '1.2.2', '1.2.2', 'staging')).toBe(false);
  });

  it('forwards optional sessionKey and validated delta manifest entries to CapacitorUpdater.download', async () => {
    const downloadMock = vi.fn(async () => ({ id: 'bundle-124', version: '1.2.4' }));
    const nextMock = vi.fn(async () => ({ id: 'bundle-124', version: '1.2.4' }));

    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capgo/capacitor-updater', () => ({
      CapacitorUpdater: {
        download: downloadMock,
        next: nextMock,
        set: vi.fn(),
        reload: vi.fn(),
      },
    }));

    const { applyOtaUpdate } = await import('../src/services/updateService.ts');

    const deltaManifest = [
      {
        file_name: 'assets/index.js',
        file_hash: 'deadbeef',
        download_url: 'https://updates.example.com/files/assets/index.js',
      },
    ];

    const validChecksum = '0123456789abcdef'.repeat(4);
    const res = await applyOtaUpdate({
      version: '1.2.4',
      buildNumber: 7,
      bundleUrl: 'https://updates.example.com/bundles/1.2.4/bundle.zip',
      checksum: validChecksum,
      sessionKey: 'encrypted-session-key-b64',
      manifest: deltaManifest,
      channel: 'staging',
    });

    expect(res.success).toBe(true);
    expect(downloadMock).toHaveBeenCalledWith({
      url: 'https://updates.example.com/bundles/1.2.4/bundle.zip',
      version: '1.2.4',
      checksum: validChecksum,
      sessionKey: 'encrypted-session-key-b64',
      manifest: deltaManifest,
    });
    expect(nextMock).toHaveBeenCalledWith({ id: 'bundle-124' });

    const blocked = await applyOtaUpdate({
      version: '1.2.5',
      buildNumber: 8,
      bundleUrl: 'https://updates.example.com/bundles/1.2.5/bundle.zip',
      checksum: validChecksum,
      manifest: [
        {
          file_name: 'evil.js',
          file_hash: '0000',
          download_url: 'javascript:alert(1)',
        },
      ],
      channel: 'staging',
    });
    expect(blocked.success).toBe(false);
    expect(downloadMock).toHaveBeenCalledTimes(1);

    const missingChecksum = await applyOtaUpdate({
      version: '1.2.6',
      buildNumber: 9,
      bundleUrl: 'https://updates.example.com/bundles/1.2.6/bundle.zip',
      channel: 'staging',
    } as never);
    expect(missingChecksum.success).toBe(false);
    expect(downloadMock).toHaveBeenCalledTimes(1);
  });

  it('stays resilient when update server is offline or returns 500', async () => {
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => false },
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Network offline');
      })
    );

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const result = await checkForUpdates({
      baseUrl: 'https://updates.example.com',
      channel: 'production',
      currentNativeVersion: '1.2.2',
      currentBuildNumber: 5,
      currentBundleVersion: '1.2.2',
    });

    expect(result.status).toBe('error');
    expect(result.otaUpdate).toBeNull();
    expect(result.apkUpdate).toBeNull();
  });

  it('calls initUpdateService() / notifyAppReady() strictly AFTER app.init() for automatic rollback protection', () => {
    const indexSource = fs.readFileSync(path.join(ROOT, 'src/index.ts'), 'utf8');
    const appInitIdx = indexSource.indexOf('app.init()');
    const interactionsIdx = indexSource.indexOf('setupGlobalInteractions()');
    const notifyInitIdx = indexSource.indexOf('initUpdateService()');

    expect(appInitIdx).toBeGreaterThan(-1);
    expect(interactionsIdx).toBeGreaterThan(appInitIdx);
    expect(notifyInitIdx).toBeGreaterThan(interactionsIdx);
  });

  it('preserves safe self-hosted CapacitorUpdater config and hardened OTA workflow gates', () => {
    const capConfig = fs.readFileSync(path.join(ROOT, 'capacitor.config.ts'), 'utf8');
    expect(capConfig).toContain('autoUpdate: false');
    expect(capConfig).toContain('resetWhenUpdate: true');
    expect(capConfig).toContain('autoDeleteFailed: true');
    expect(capConfig).toContain('autoDeletePrevious: true');
    expect(capConfig).toContain('appReadyTimeout: 10000');
    expect(capConfig).toContain('httpsOnly: true');

    const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/ota-update.yml'), 'utf8');
    expect(workflow).toContain('- main');
    expect(workflow).toContain('- staging');
    expect(workflow).toContain('classify-release-change.mjs');
    expect(workflow).toContain('backend_release');
    expect(workflow).toContain('bun install --frozen-lockfile');
    expect(workflow).toContain('bun run test');
    expect(workflow).toContain('bun audit --prod --audit-level=high');
    expect(workflow).toContain('ota-manifest-staging.json');
    expect(workflow).toContain('BREVO_API_KEY');
    expect(workflow).toContain('ACCOUNT_DELETION_OTP_SECRET');
    expect(workflow).toContain('FIREBASE_SERVICE_ACCOUNT');
    expect(workflow).not.toMatch(/xkeysib-[A-Za-z0-9]/);
  });

  it('bypasses service worker cache for staging OTA manifest alongside production and testing', () => {
    const swSource = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    expect(swSource).toContain("path.endsWith('ota-manifest.json')");
    expect(swSource).toContain("path.endsWith('ota-manifest-staging.json')");
    expect(swSource).toContain("path.endsWith('ota-manifest-testing.json')");
  });

  it('enforces unified Bun frozen-lockfile, prod audit, and expanded secret scan across CI and Android workflows', () => {
    const workflows = [
      '.github/workflows/ci-quality.yml',
      '.github/workflows/android-debug-apk.yml',
      '.github/workflows/android-release-apk.yml',
      '.github/workflows/ota-update.yml',
    ];

    for (const relPath of workflows) {
      const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      expect(content, `${relPath} must use bun install --frozen-lockfile`).toContain(
        'bun install --frozen-lockfile'
      );
      expect(content, `${relPath} must run strict bun audit --prod`).toContain(
        'bun audit --prod --audit-level=high'
      );
      for (const pattern of [
        'BREVO_API_KEY',
        'ACCOUNT_DELETION_OTP_SECRET',
        'FIREBASE_SERVICE_ACCOUNT',
        'xkeysib-',
      ]) {
        expect(content, `${relPath} must scan for ${pattern}`).toContain(pattern);
      }
      expect(content).not.toMatch(/xkeysib-[A-Za-z0-9]/);
    }

    const releaseWorkflow = fs.readFileSync(
      path.join(ROOT, '.github/workflows/android-release-apk.yml'),
      'utf8'
    );
    expect(releaseWorkflow).toContain('- staging');
  });

  it('keeps ToolJet admin contract secret-free with all 8 sections and guards Realtime console.info', () => {
    const rawContract = fs.readFileSync(
      path.join(ROOT, 'docs/tooljet-admin-contract.json'),
      'utf8'
    );
    expect(rawContract).not.toMatch(/xkeysib-[A-Za-z0-9]/);
    expect(rawContract).not.toContain('SERVICE_ROLE_KEY');
    expect(rawContract).not.toContain('BREVO_API_KEY');

    const contract = JSON.parse(rawContract) as {
      appArchitecture: string;
      securityPolicy: {
        allowServiceRoleKeyInBrowser: boolean;
        allowDatabasePasswordInBrowser: boolean;
        allowNativeSupabaseConnector: boolean;
        requiredConnectorType: string;
        emailReplyPolicy: { sendToRequesterEmailOnly: boolean; notifyAdminEmail: boolean };
      };
      pages: Array<{ id: string }>;
      postFreebuffItems: Array<{ id: string }>;
    };

    expect(contract.appArchitecture).toBe('single_multipage_app');
    expect(contract.securityPolicy.allowServiceRoleKeyInBrowser).toBe(false);
    expect(contract.securityPolicy.allowDatabasePasswordInBrowser).toBe(false);
    expect(contract.securityPolicy.allowNativeSupabaseConnector).toBe(false);
    expect(contract.securityPolicy.requiredConnectorType).toBe('REST API');
    expect(contract.securityPolicy.emailReplyPolicy.sendToRequesterEmailOnly).toBe(true);
    expect(contract.securityPolicy.emailReplyPolicy.notifyAdminEmail).toBe(false);
    expect(contract.pages).toHaveLength(8);
    expect(contract.postFreebuffItems).toHaveLength(4);

    const supabaseService = fs.readFileSync(
      path.join(ROOT, 'src/services/supabaseDataService.ts'),
      'utf8'
    );
    const lines = supabaseService.split('\n');
    const infoIndex = lines.findIndex((line) => line.includes("console.info('[Meow Realtime] SUBSCRIBED')"));
    expect(infoIndex).toBeGreaterThan(0);
    expect(lines[infoIndex - 1]).toContain('import.meta.env.DEV');
  });
});

