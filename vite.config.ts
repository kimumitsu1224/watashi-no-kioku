import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 通常ビルド = PWA として置く版。--mode single = 1ファイルにまとめた試作確認用。
export default defineConfig(({ mode }) => ({
  base: './',
  // 画面のいちばん下に出す「版」（作った日時・日本時間）。新しい版が入ったか確かめる用（2026-12-08）
  define: { __BUILD__: JSON.stringify(new Date(Date.now() + 9 * 3600e3).toISOString().slice(5, 16).replace('-', '/').replace('T', ' ')) },
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist' },
}));
