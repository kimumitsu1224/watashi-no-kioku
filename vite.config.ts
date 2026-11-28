import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 通常ビルド = PWA として置く版。--mode single = 1ファイルにまとめた試作確認用。
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist' },
}));
