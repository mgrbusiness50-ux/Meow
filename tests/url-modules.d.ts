// Ambient declaration for remote (URL) module specifiers used by the
// Supabase Edge Functions. They run on Deno and import from esm.sh, so the
// local TypeScript project cannot resolve them from node_modules.
declare module 'https://esm.sh/*';
