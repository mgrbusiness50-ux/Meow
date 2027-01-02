import { describe, expect, it } from 'vitest';
import {
  buildApkReleaseEmailPayload,
  buildPushReleasePayload,
  parseRecipientList,
  validateApkReleaseManifest,
} from '../scripts/notify-apk-release.mjs';
import { isValidApkChecksum } from '../src/services/updateService.ts';
import {
  DEFAULT_OFFLINE_CACHE_TTL_MS,
  readUserOfflineSnapshot,
  saveUserOfflineSnapshot,
  shouldAvoidBackgroundPreload,
} from '../src/services/localCacheService.ts';

const VALID_SHA = 'a'.repeat(64);

describe('APK release notifier, checksum guard, and extended offline resilience', () => {
  it('validates APK manifest HTTPS URL and 64-char SHA-256 checksum', () => {
    expect(isValidApkChecksum(VALID_SHA)).toBe(true);
    expect(isValidApkChecksum('short')).toBe(false);

    const valid = validateApkReleaseManifest({
      latestVersion: '1.2.3',
      latestBuildNumber: 7,
      apkUrl: 'https://example.com/meow-v1.2.3.apk',
      sha256: VALID_SHA,
      releaseNotes: 'تحسينات <script>alert(1)</script> مهمة',
      mandatory: true,
    });
    expect(valid.latestVersion).toBe('1.2.3');
    expect(valid.sha256).toBe(VALID_SHA);

    expect(() =>
      validateApkReleaseManifest({
        latestVersion: '1.2.3',
        latestBuildNumber: 7,
        apkUrl: 'http://insecure.example.com/meow.apk',
        sha256: VALID_SHA,
      })
    ).toThrow(/https/i);

    expect(() =>
      validateApkReleaseManifest({
        latestVersion: '1.2.3',
        latestBuildNumber: 7,
        apkUrl: 'https://example.com/meow.apk',
        sha256: 'bad',
      })
    ).toThrow(/SHA-256/i);
  });

  it('builds escaped Arabic HTML + plain-text email and push payload for APK releases', () => {
    const manifest = {
      latestVersion: '1.2.3',
      latestBuildNumber: 7,
      apkUrl: 'https://example.com/meow-v1.2.3.apk',
      sha256: VALID_SHA,
      releaseNotes: 'دعم أوسع للأجهزة <img src=x onerror=alert(1)>',
      mandatory: false,
    };
    const email = buildApkReleaseEmailPayload(manifest, {
      officialDownloadUrl: 'https://meow.app/download',
    });
    expect(email.subject).toContain('1.2.3');
    expect(email.htmlContent).toContain('https://meow.app/download');
    expect(email.htmlContent).toContain(VALID_SHA);
    expect(email.htmlContent).not.toContain('<img src=x');
    expect(email.htmlContent).toContain('&lt;img src=x');
    expect(email.textContent).toContain('https://meow.app/download');
    expect(email.textContent).toContain(VALID_SHA);

    const push = buildPushReleasePayload(manifest, {
      officialDownloadUrl: 'https://meow.app/download',
    });
    expect(push.eventType).toBe('apk_release_available');
    expect(push.version).toBe('1.2.3');
    expect(push.url).toBe('https://meow.app/download');

    expect(parseRecipientList('a@b.com, bad, c@d.com; a@b.com')).toEqual([
      'a@b.com',
      'c@d.com',
    ]);
  });

  it('restores owner-saved offline snapshot before onboardingDone and respects 14-day TTL', () => {
    expect(DEFAULT_OFFLINE_CACHE_TTL_MS).toBe(14 * 24 * 60 * 60 * 1000);

    const store = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k) => store.get(k) ?? null,
      key: (i) => Array.from(store.keys())[i] ?? null,
      removeItem: (k) => {
        store.delete(k);
      },
      setItem: (k, v) => {
        store.set(k, v);
      },
    };

    const userId = '22222222-2222-4222-8222-222222222222';
    const t0 = Date.UTC(2027, 0, 1);
    const saved = saveUserOfflineSnapshot(
      {
        version: 1,
        savedAt: t0,
        userId,
        ownerDetailsCompleted: true,
        bundle: {
          exists: true,
          profile: {
            id: userId,
            name: 'منى علي',
            email: 'mona@example.com',
            phone: '01099998888',
            city: 'الجيزة',
            governorate: 'الجيزة',
            gender: 'female',
            avatar: '',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
          role: 'user',
          onboardingDone: false,
          adviceDismissed: false,
          isDeleted: false,
          rawProfile: null,
          rawPrivateDetails: null,
        },
        user: {
          id: userId,
          name: 'منى علي',
          email: 'mona@example.com',
          phone: '01099998888',
          city: 'الجيزة',
          governorate: 'الجيزة',
          gender: 'female',
          avatar: '',
          privacyMode: 'private',
          showPhoneOnlyAfterApproval: false,
          showPhoneInProfile: false,
          notificationsEnabled: true,
        },
        userPets: [],
        userGroupAdoptionListing: null,
        matingPets: [],
        adoptionPets: [],
        savedPetIds: [],
        contactRequests: [],
        conversations: [],
        notifications: [],
        healthRecords: [],
        blockedUsers: [],
        customStickers: [],
      },
      { storage, now: t0 }
    );
    expect(saved.saved).toBe(true);

    // Still valid after 7 days (well within 14-day TTL), and phone/email remain stripped
    const restored = readUserOfflineSnapshot(userId, {
      storage,
      now: t0 + 7 * 24 * 60 * 60 * 1000,
    });
    expect(restored).not.toBeNull();
    expect(restored?.ownerDetailsCompleted).toBe(true);
    expect(restored?.user.name).toBe('منى علي');
    expect(restored?.user.phone).toBe('');
    expect(restored?.user.email).toBe('');

    // Expired after 15 days
    const expired = readUserOfflineSnapshot(userId, {
      storage,
      now: t0 + 15 * 24 * 60 * 60 * 1000,
    });
    expect(expired).toBeNull();
  });

  it('skips background image preloading on low-memory budget devices (<= 2 GB RAM)', () => {
    const origDeviceMemory = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    try {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => 2 });
      expect(shouldAvoidBackgroundPreload()).toBe(true);

      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => 6 });
      expect(shouldAvoidBackgroundPreload()).toBe(false);
    } finally {
      if (origDeviceMemory) Object.defineProperty(navigator, 'deviceMemory', origDeviceMemory);
      else delete (navigator as unknown as { deviceMemory?: number }).deviceMemory;
      if (origOnLine) Object.defineProperty(navigator, 'onLine', origOnLine);
    }
  });

  it('verifies OTA & APK manifests and enforces auth/validation in notify-apk-release Edge Function', async () => {
    const { verifyOtaManifestObject, verifyApkManifestObject } = await import(
      '../scripts/verify-update-manifests.mjs'
    );
    const { handleNotifyApkRelease, validateReleaseNotificationBody } = await import(
      '../supabase/functions/notify-apk-release/index.ts'
    );

    expect(
      verifyOtaManifestObject({
        version: '1.2.40',
        buildNumber: 42,
        bundleUrl: 'https://mgrbusiness50-ux.github.io/meow---ota--updates/updates/bundles/1.2.40/bundle.zip',
        checksum: VALID_SHA,
        channel: 'production',
        minNativeVersion: '1.2.0',
      }).ok
    ).toBe(true);

    expect(() =>
      verifyOtaManifestObject({
        version: '1.2.40',
        buildNumber: 42,
        bundleUrl: 'https://example.com/updates/updates/bundle.zip',
        checksum: VALID_SHA,
      })
    ).toThrow(/duplicated/i);

    expect(
      verifyApkManifestObject({
        latestVersion: '1.2.2',
        latestBuildNumber: 6,
        apkUrl: 'https://github.com/mgrbusiness50-ux/Meow/releases/download/v1.2.2/meow.apk',
        sha256: VALID_SHA,
      }).ok
    ).toBe(true);

    expect(
      validateReleaseNotificationBody({
        version: '1.2.2',
        buildNumber: 6,
        url: 'http://insecure.example.com/meow.apk',
        sha256: VALID_SHA,
      }).ok
    ).toBe(false);

    const unauthorized = await handleNotifyApkRelease(
      new Request('https://example.com/functions/v1/notify-apk-release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    );
    expect(unauthorized.status).toBe(401);
  });
});
