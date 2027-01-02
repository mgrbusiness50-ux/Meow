import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compareSemver,
  evaluateApkRelease,
  isOtaManifestApplicable,
  type ApkReleaseManifest,
  type OtaManifest,
} from '../src/services/updateService.ts';

const TEST_SHA256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('updateService version & manifest gating', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/app');
    vi.doUnmock('@capgo/capacitor-updater');
    vi.unstubAllGlobals();
  });

  it('compares semantic versions and prereleases accurately', () => {
    expect(compareSemver('1.2.1', '1.2.0')).toBe(1);
    expect(compareSemver('1.2.0', '1.2.0')).toBe(0);
    expect(compareSemver('1.1.9', '1.2.0')).toBe(-1);
    expect(compareSemver('1.2.0', '1.2.0-beta.1')).toBe(1);
    expect(compareSemver('v1.3.0', '1.2.9')).toBe(1);
  });

  it('accepts valid OTA manifest matching channel and native version range', () => {
    const manifest: OtaManifest = {
      version: '1.2.1',
      buildNumber: 3,
      bundleUrl: 'https://meow.github.io/updates/bundles/1.2.1/bundle.zip',
      checksum: TEST_SHA256,
      minNativeVersion: '1.2.0',
      maxNativeVersion: '1.3.0',
      channel: 'production',
    };

    expect(isOtaManifestApplicable(manifest, '1.2.0', '1.2.0', 'production')).toBe(true);
    expect(isOtaManifestApplicable(manifest, '1.2.0', '1.2.1', 'production')).toBe(false);
    expect(isOtaManifestApplicable(manifest, '1.2.0', '1.2.0', 'testing')).toBe(false);
    expect(isOtaManifestApplicable(manifest, '1.1.0', '1.1.0', 'production')).toBe(false);
    expect(isOtaManifestApplicable(manifest, '1.4.0', '1.4.0', 'production')).toBe(false);
  });

  it('rejects non-HTTPS OTA bundle URLs', () => {
    const insecure: OtaManifest = {
      version: '1.2.5',
      buildNumber: 5,
      bundleUrl: 'javascript:alert(1)',
      channel: 'production',
    };
    expect(isOtaManifestApplicable(insecure, '1.2.0', '1.2.0', 'production')).toBe(false);
  });

  it('evaluates signed APK releases by version/buildNumber and minSupportedVersion', () => {
    const manifest: ApkReleaseManifest = {
      latestVersion: '1.3.0',
      latestBuildNumber: 5,
      minSupportedVersion: '1.2.0',
      apkUrl: 'https://github.com/org/meow/releases/download/v1.3.0/meow-release.apk',
      mandatory: false,
    };

    const optionalUpdate = evaluateApkRelease(manifest, '1.2.0', 2);
    expect(optionalUpdate).not.toBeNull();
    expect(optionalUpdate?.isMandatory).toBe(false);

    const forcedUpdate = evaluateApkRelease(manifest, '1.1.0', 1);
    expect(forcedUpdate).not.toBeNull();
    expect(forcedUpdate?.isMandatory).toBe(true);

    expect(evaluateApkRelease(manifest, '1.3.0', 5)).toBeNull();
    expect(
      evaluateApkRelease(
        {
          latestVersion: '1.3.0',
          latestBuildNumber: 6,
          apkUrl: 'https://github.com/org/meow/releases/download/v1.3.0-b6/meow.apk',
        },
        '1.3.0',
        5
      )
    ).not.toBeNull();
  });

  it('stages OTA updates via CapacitorUpdater.download (with checksum) + next() without abrupt set() reload', async () => {
    const downloadMock = vi.fn(async () => ({ id: 'bundle-121', version: '1.2.1' }));
    const nextMock = vi.fn(async () => ({ id: 'bundle-121', version: '1.2.1' }));
    const setMock = vi.fn();
    const reloadMock = vi.fn(async () => {});

    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capgo/capacitor-updater', () => ({
      CapacitorUpdater: {
        download: downloadMock,
        next: nextMock,
        set: setMock,
        reload: reloadMock,
        notifyAppReady: vi.fn(async () => {}),
        current: vi.fn(async () => ({ bundle: { version: '1.2.0' } })),
      },
    }));

    const { applyOtaUpdate, reloadAppToApplyStagedUpdate } = await import(
      '../src/services/updateService.ts'
    );

    const res = await applyOtaUpdate({
      version: '1.2.1',
      buildNumber: 3,
      bundleUrl: 'https://updates.example.com/bundles/1.2.1/bundle.zip',
      checksum: TEST_SHA256,
      channel: 'production',
    });

    expect(downloadMock).toHaveBeenCalledWith({
      url: 'https://updates.example.com/bundles/1.2.1/bundle.zip',
      version: '1.2.1',
      checksum: TEST_SHA256,
    });
    expect(nextMock).toHaveBeenCalledWith({ id: 'bundle-121' });
    expect(setMock).not.toHaveBeenCalled();
    expect(res).toEqual({
      success: true,
      appliedImmediately: false,
      stagedForNextLaunch: true,
      version: '1.2.1',
    });

    const reloadRes = await reloadAppToApplyStagedUpdate();
    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(reloadRes.success).toBe(true);
  });

  it('reads real native APK version from CapApp.getInfo() separately from installed OTA bundle version', async () => {
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        getInfo: vi.fn(async () => ({
          name: 'Meow',
          id: 'com.meow.app',
          version: '1.2.0',
          build: '2',
        })),
      },
    }));
    vi.doMock('@capgo/capacitor-updater', () => ({
      CapacitorUpdater: {
        current: vi.fn(async () => ({ bundle: { version: '1.2.2' } })),
      },
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/apk-release.json')) {
          return new Response(null, { status: 404 });
        }
        return new Response(
          JSON.stringify({
            version: '1.2.3',
            buildNumber: 5,
            bundleUrl: 'https://updates.example.com/bundles/1.2.3/bundle.zip',
            checksum: TEST_SHA256,
            minNativeVersion: '1.2.0',
            maxNativeVersion: '1.2.0',
            channel: 'production',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const result = await checkForUpdates({
      baseUrl: 'https://updates.example.com',
      channel: 'production',
    });

    expect(result.currentNativeVersion).toBe('1.2.0');
    expect(result.currentBuildNumber).toBe(2);
    expect(result.currentBundleVersion).toBe('1.2.2');
    expect(result.status).toBe('ota_available');
    expect(result.otaUpdate?.version).toBe('1.2.3');
  });

  it('resolves external GitHub Pages /updates baseUrl without duplicating /updates path segments', async () => {
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => false },
    }));
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith('/apk-release.json')) {
          return new Response(null, { status: 404 });
        }
        return new Response(
          JSON.stringify({
            version: '1.2.2',
            buildNumber: 4,
            bundleUrl:
              'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/bundles/1.2.2-b4-production/bundle.zip',
            checksum: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            minNativeVersion: '1.2.0',
            channel: 'production',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const result = await checkForUpdates({
      baseUrl: 'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/',
      channel: 'production',
      currentNativeVersion: '1.2.1',
      currentBuildNumber: 3,
      currentBundleVersion: '1.2.1',
    });

    expect(requestedUrls).toEqual([
      'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/apk-release.json',
      'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/ota-manifest.json',
    ]);
    expect(result.status).toBe('ota_available');
    expect(result.otaUpdate?.bundleUrl).toBe(
      'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/bundles/1.2.2-b4-production/bundle.zip'
    );
  });

  it('returns clear error when CapacitorUpdater.download fails', async () => {
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capgo/capacitor-updater', () => ({
      CapacitorUpdater: {
        download: vi.fn(async () => {
          throw new Error('Checksum mismatch');
        }),
        next: vi.fn(),
        set: vi.fn(),
        reload: vi.fn(),
      },
    }));

    const { applyOtaUpdate } = await import('../src/services/updateService.ts');
    const res = await applyOtaUpdate({
      version: '1.2.1',
      buildNumber: 3,
      bundleUrl: 'https://updates.example.com/bundles/1.2.1/bundle.zip',
      checksum: TEST_SHA256,
      channel: 'production',
    });

    expect(res.success).toBe(false);
    expect(res.errorMessage).toContain('Checksum mismatch');
  });

  it('rejects OTA manifests without a valid SHA-256 checksum', () => {
    const base: OtaManifest = {
      version: '1.2.1',
      buildNumber: 3,
      bundleUrl: 'https://updates.example.com/bundles/1.2.1/bundle.zip',
      channel: 'production',
    };
    expect(isOtaManifestApplicable(base, '1.2.0', '1.2.0', 'production')).toBe(false);
    expect(
      isOtaManifestApplicable({ ...base, checksum: 'deadbeef' }, '1.2.0', '1.2.0', 'production')
    ).toBe(false);
    expect(
      isOtaManifestApplicable(
        { ...base, checksum: TEST_SHA256 },
        '1.2.0',
        '1.2.0',
        'production'
      )
    ).toBe(true);
  });

  it('refuses to download an OTA bundle when the checksum is missing', async () => {
    const downloadMock = vi.fn();
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
    vi.doMock('@capgo/capacitor-updater', () => ({
      CapacitorUpdater: {
        download: downloadMock,
        next: vi.fn(),
        set: vi.fn(),
        reload: vi.fn(),
      },
    }));

    const { applyOtaUpdate } = await import('../src/services/updateService.ts');
    const res = await applyOtaUpdate({
      version: '1.2.1',
      buildNumber: 3,
      bundleUrl: 'https://updates.example.com/bundles/1.2.1/bundle.zip',
      channel: 'production',
    });

    expect(res.success).toBe(false);
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it('blocks stale OTA 1.2.39 (published Dec 10) from overwriting newer APK 1.2.2 (built Dec 28) via build timestamp watermark', async () => {
    const staleOta: OtaManifest = {
      version: '1.2.39',
      buildNumber: 41,
      bundleUrl:
        'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/bundles/1.2.39-b41-production/bundle.zip',
      checksum: TEST_SHA256,
      minNativeVersion: '1.2.0',
      channel: 'production',
      publishedAt: '2026-12-10T15:51:56Z',
    };

    // Without watermark, semver alone would falsely accept 1.2.39 > 1.2.2
    // With build watermark, the stale Dec 10 bundle is structurally rejected
    expect(
      isOtaManifestApplicable(staleOta, '1.2.2', '1.2.2', 'production', {
        currentBundleBuildNumber: 6,
        currentNativeBuiltAt: '2026-12-28T17:00:00Z',
      })
    ).toBe(false);

    // A genuinely newer OTA published after the APK build is accepted
    const newerOta: OtaManifest = {
      ...staleOta,
      version: '1.2.40',
      buildNumber: 42,
      publishedAt: '2026-12-29T10:00:00Z',
    };
    expect(
      isOtaManifestApplicable(newerOta, '1.2.2', '1.2.2', 'production', {
        currentBundleBuildNumber: 6,
        currentNativeBuiltAt: '2026-12-28T17:00:00Z',
      })
    ).toBe(true);

    // End-to-end checkForUpdates rejects stale OTA and reports up_to_date
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/apk-release.json')) {
          return new Response(
            JSON.stringify({
              latestVersion: '1.2.1',
              latestBuildNumber: 3,
              minSupportedVersion: '1.2.0',
              apkUrl: 'https://github.com/mgrbusiness50-ux/Meow/releases/download/v1.2.1-b3/meow.apk',
              sha256: TEST_SHA256,
              publishedAt: '2026-12-07T21:55:20Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify(staleOta), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const result = await checkForUpdates({
      baseUrl: 'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates',
      channel: 'production',
      currentNativeVersion: '1.2.2',
      currentBuildNumber: 6,
      currentBundleVersion: '1.2.2',
      currentBundleBuildNumber: 6,
      currentNativeBuiltAt: '2026-12-28T17:00:00Z',
    });
    expect(result.status).toBe('up_to_date');
    expect(result.otaUpdate).toBeNull();
    expect(result.apkUpdate).toBeNull();
  });

  it('rejects lower buildNumber OTA, native version downgrades, and inverted min/max native ranges', () => {
    const base: OtaManifest = {
      version: '1.3.0',
      buildNumber: 10,
      bundleUrl: 'https://updates.example.com/bundles/1.3.0/bundle.zip',
      checksum: TEST_SHA256,
      minNativeVersion: '1.2.0',
      channel: 'production',
    };

    // Lower buildNumber than running bundle/APK is rejected even if semver is higher
    expect(
      isOtaManifestApplicable(base, '1.2.2', '1.2.2', 'production', {
        currentBundleBuildNumber: 12,
      })
    ).toBe(false);

    // OTA version lower than installed native version is rejected (even if bundle version was older)
    expect(
      isOtaManifestApplicable(
        { ...base, version: '1.2.1' },
        '1.2.2',
        '1.2.0',
        'production'
      )
    ).toBe(false);

    // Inverted native range (maxNativeVersion < minNativeVersion) is rejected
    expect(
      isOtaManifestApplicable(
        { ...base, minNativeVersion: '1.3.0', maxNativeVersion: '1.2.0' },
        '1.2.5',
        '1.2.0',
        'production'
      )
    ).toBe(false);
  });

  it('checkManifestCompatibility surfaces the live 1.2.39 vs 1.2.2 conflict and invalid ranges clearly', async () => {
    const { checkManifestCompatibility } = await import(
      '../scripts/verify-update-manifests.mjs'
    );

    const compat = checkManifestCompatibility({
      otaManifest: {
        version: '1.2.39',
        buildNumber: 41,
        minNativeVersion: '1.2.0',
        publishedAt: '2026-12-10T15:51:56Z',
      },
      apkManifest: {
        latestVersion: '1.2.1',
        latestBuildNumber: 3,
      },
      localVersionJson: {
        appVersion: '1.2.2',
        buildNumber: 6,
      },
      localBuiltAt: '2026-12-28T17:00:00Z',
    });

    expect(compat.ok).toBe(true);
    expect(compat.issues.map((i: { code: string }) => i.code)).toContain(
      'ota_older_than_local_build'
    );
    expect(compat.issues.map((i: { code: string }) => i.code)).toContain(
      'apk_manifest_behind_local'
    );

    const badRange = checkManifestCompatibility({
      otaManifest: {
        version: '1.2.0',
        buildNumber: 2,
        minNativeVersion: '1.3.0',
        maxNativeVersion: '1.2.0',
      },
      apkManifest: null,
      localVersionJson: { appVersion: '1.2.2', buildNumber: 6 },
      localBuiltAt: undefined,
    });
    expect(badRange.ok).toBe(false);
    expect(badRange.issues.map((i: { code: string }) => i.code)).toContain('ota_range_invalid');
  });
});
