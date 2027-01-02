import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import {
  assertSupabaseBuildConfig,
  isBlockedSupabaseUrlOrText,
  verifyAssetsSupabaseRefs,
} from './scripts/supabaseProjectConfig.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const emptyStubPath = path.resolve(__dirname, 'src/utils/emptyModuleStub.ts');

function excludeAiStudioAssetsPlugin(): Plugin {
  return {
    name: 'exclude-aistudio-assets',
    apply: 'build',
    closeBundle() {
      const distAiStudioDir = path.resolve(__dirname, 'dist/assets/aistudio');
      if (fs.existsSync(distAiStudioDir)) {
        fs.rmSync(distAiStudioDir, { recursive: true, force: true });
      }
    },
  };
}

function supabaseProjectGuardPlugin(mode: string, isProdBuild: boolean): Plugin {
  const allowUnconfigured = process.env.MEOW_ALLOW_UNCONFIGURED_BUILD === '1';

  return {
    name: 'meow-supabase-project-guard',
    apply: 'build',
    buildStart() {
      const fileEnv = loadEnv(mode, __dirname, 'VITE_');
      const supabaseUrl = process.env.VITE_SUPABASE_URL ?? fileEnv.VITE_SUPABASE_URL ?? '';
      const supabaseAnonKey =
        process.env.VITE_SUPABASE_ANON_KEY ?? fileEnv.VITE_SUPABASE_ANON_KEY ?? '';

      if (isBlockedSupabaseUrlOrText(supabaseUrl) || isBlockedSupabaseUrlOrText(supabaseAnonKey)) {
        assertSupabaseBuildConfig({
          url: supabaseUrl,
          anonKey: supabaseAnonKey,
          requireHttps: isProdBuild,
        });
      }

      if (isProdBuild && !allowUnconfigured) {
        assertSupabaseBuildConfig({
          url: supabaseUrl,
          anonKey: supabaseAnonKey,
          requireHttps: true,
          allowPlaceholder: false,
        });
      }
    },
    closeBundle() {
      const distAssetsDir = path.resolve(__dirname, 'dist/assets');
      if (!fs.existsSync(distAssetsDir)) {
        return;
      }
      const check = verifyAssetsSupabaseRefs(distAssetsDir, {
        requireExpectedRef: isProdBuild && !allowUnconfigured,
      });
      if (!check.ok) {
        throw new Error(`[Meow Supabase Guard] ${check.message} (code: ${check.code})`);
      }
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isBuild = command === 'build';
  const isReviewMode = mode === 'review';
  const isProdBuild = isBuild && mode !== 'development' && !isReviewMode;

  return {
    plugins: [
      tailwindcss(),
      excludeAiStudioAssetsPlugin(),
      supabaseProjectGuardPlugin(mode, isProdBuild),
    ],
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      hmr: false,
    },
    define: isProdBuild
      ? {
          'import.meta.env.DEV': 'false',
          'import.meta.env.PROD': 'true',
          __MEOW_REVIEW_MODE__: 'false',
          __MEOW_BUILD_TIME__: JSON.stringify(
            process.env.VITE_BUILD_TIMESTAMP?.trim() || new Date().toISOString()
          ),
        }
      : {
          __MEOW_REVIEW_MODE__: JSON.stringify(isReviewMode),
          __MEOW_BUILD_TIME__: JSON.stringify(process.env.VITE_BUILD_TIMESTAMP?.trim() || ''),
        },
    resolve: {
      alias: isBuild
        ? {
            xrblocks: emptyStubPath,
            three: emptyStubPath,
            '@dimforge/rapier3d-simd-compat': emptyStubPath,
            '@pmndrs/uikit': emptyStubPath,
            '@sparkjsdev/spark': emptyStubPath,
            '@mediapipe/tasks-audio': emptyStubPath,
            '@mediapipe/tasks-vision': emptyStubPath,
            'three-mesh-bvh': emptyStubPath,
            'three-pathfinding': emptyStubPath,
            'troika-three-text': emptyStubPath,
            './xr/CatScene.ts': emptyStubPath,
            '../xr/CatScene.ts': emptyStubPath,
            ...(isProdBuild
              ? {
                  './dev/previewFixtures.ts': emptyStubPath,
                  '../dev/previewFixtures.ts': emptyStubPath,
                }
              : {}),
          }
        : {
            'npm:@supabase/supabase-js@2.49.1': '@supabase/supabase-js',
          },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      target: 'es2019',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/@supabase/')) {
              return 'vendor-supabase';
            }
            if (id.includes('node_modules/@capacitor')) {
              return 'vendor-capacitor';
            }
            if (id.includes('node_modules/@capgo/')) {
              return 'vendor-updater';
            }
            if (id.includes('src/data/egyptLocations')) {
              return 'data-locations';
            }
            return undefined;
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      include: ['tests/**/*.test.ts'],
    },
  };
});
