import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  // NOTE: main.ts 用顶层 await(ES2022);vite build 默认 target 为 es2020 时代浏览器,会拒绝 TLA。
  // Tauri 2 webview(macOS WKWebView / Windows WebView2)均支持 ES2022,故收窄 target。
  // 多窗 MPA:index.html(团子窗)+ bubble.html(气泡窗)+ chat.html(聊天窗)
  // + settings.html(设置窗)+ history.html(记录窗)
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        bubble: fileURLToPath(new URL('bubble.html', import.meta.url)),
        chat: fileURLToPath(new URL('chat.html', import.meta.url)),
        settings: fileURLToPath(new URL('settings.html', import.meta.url)),
        history: fileURLToPath(new URL('history.html', import.meta.url)),
      },
    },
  },
});
