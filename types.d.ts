declare module 'troika-three-text' {
  export * from 'troika-types/packages/troika-three-text/dist/src/index';
}

interface ImportMetaEnv {
  readonly DEV?: boolean;
  readonly PROD?: boolean;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_GOOGLE_WEB_CLIENT_ID?: string;
  readonly VITE_UPDATES_BASE_URL?: string;
  readonly VITE_APP_CHANNEL?: string;
  readonly VITE_BUNDLE_VERSION?: string;
  readonly VITE_BUNDLE_BUILD_NUMBER?: string;
  readonly VITE_BUILD_TIMESTAMP?: string;
  readonly VITE_INTERNAL_REVIEW?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __MEOW_REVIEW_MODE__: boolean;
declare const __MEOW_BUILD_TIME__: string;

