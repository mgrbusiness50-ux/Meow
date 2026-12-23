// Ambient declarations for remote (URL / npm) module specifiers used by the
// Supabase Edge Functions. They run on Deno and import from npm:/URLs, so the
// local TypeScript project cannot resolve them from node_modules.
declare module 'https://esm.sh/*';
declare module 'npm:@supabase/supabase-js@2.49.1';
