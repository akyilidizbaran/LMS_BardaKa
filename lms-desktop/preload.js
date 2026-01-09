const { contextBridge } = require('electron');

const defaultApiBase = process.env.ELECTRON_API_BASE_URL
  || process.env.NEXT_PUBLIC_API_BASE
  || '';

contextBridge.exposeInMainWorld('lmsDesktop', {
  isDesktop: true,
  apiBaseUrl: defaultApiBase
});
