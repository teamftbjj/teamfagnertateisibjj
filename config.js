/*
  CONFIGURAÇÃO DO SUPABASE
  Aplicativo: Fagner Tateisi BJJ
*/

window.SUPABASE_URL = "https://tlyexdsviswcykfgccgv.supabase.co";
window.SUPABASE_ANON_KEY = "sb_publishable_O76k-FibL3OVMM_IyxLGMQ_IcBsXVmh";
window.PUSH_ENDPOINT_URL = 'https://onesignal-push.teamftbjj.workers.dev';

window.APP_CONFIG = Object.freeze({
  appName: "Fagner Tateisi BJJ",
  swPath: "./sw.js",
  swScope: "/",
  cacheVersion: "ftbjj-v1",
  staticCacheName: "ftbjj-static-v1",
  dynamicCacheName: "ftbjj-data-v1",
  oneSignalAllowedHosts: [
    "teamfagnertateisibjj.teamftbjj.workers.dev",
    "onesignal-push.teamftbjj.workers.dev"
  ],
  networkTimeoutMs: 8000
});