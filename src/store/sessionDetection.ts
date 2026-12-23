// ============================================================================
// Meow Store: Runtime Session Mode & Default Profile Helpers
// Extracted from src/state.ts to keep environment detection pure and testable.
// ============================================================================

import { Capacitor } from '@capacitor/core';
import type { UserProfile } from '../types.ts';

export type OnboardingStep =
  | 'splash'
  | 'welcome'
  | 'auth_method'
  | 'owner_details'
  | 'has_pet'
  | 'pet_details'
  | 'completed';

export const DEFAULT_USER_AVATAR_FALLBACK =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'%3E%3Ccircle cx='60' cy='60' r='60' fill='%23F7E1C3'/%3E%3Ccircle cx='42' cy='46' r='8' fill='%23E67E22'/%3E%3Ccircle cx='60' cy='38' r='8' fill='%23E67E22'/%3E%3Ccircle cx='78' cy='46' r='8' fill='%23E67E22'/%3E%3Cpath d='M60 54c-13 0-23 9-23 20 0 9 9 15 23 15s23-6 23-15c0-11-10-20-23-20z' fill='%23E67E22'/%3E%3C/svg%3E";

export function createUnauthenticatedUserProfile(notificationsEnabled = true): UserProfile {
  return {
    id: '',
    name: '',
    avatar: '',
    email: '',
    phone: '',
    city: '',
    privacyMode: 'private',
    showPhoneOnlyAfterApproval: false,
    showPhoneInProfile: false,
    notificationsEnabled,
  };
}

export function detectDevAppPreviewSession(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return false;
  } catch {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('preview') === 'app';
}

export function detectInternalReviewSession(): boolean {
  if (
    !(
      import.meta.env.DEV ||
      (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__)
    )
  ) {
    return false;
  }
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return false;
  } catch {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  const reviewParam = params.get('review');
  if (reviewParam === '0' || reviewParam === 'false') {
    return false;
  }
  if (params.get('preview') === 'app') {
    return false;
  }
  if (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__) {
    return true;
  }
  if (reviewParam === '1' || reviewParam === 'true' || reviewParam === 'internal') {
    return true;
  }
  if (params.get('preview') === 'review') {
    return true;
  }
  if (import.meta.env.DEV && import.meta.env.VITE_INTERNAL_REVIEW === 'true') {
    return true;
  }
  return false;
}

export function detectDevOnboardingPreviewSession(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return false;
  } catch {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  const preview = params.get('preview');
  const step = params.get('step');
  const validSteps: OnboardingStep[] = [
    'splash',
    'welcome',
    'auth_method',
    'owner_details',
    'has_pet',
    'pet_details',
  ];
  return (
    preview === 'onboarding' ||
    (step !== null && validSteps.includes(step as OnboardingStep))
  );
}
