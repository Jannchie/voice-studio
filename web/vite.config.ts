import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// 构建产物直接写进 Python 包的 static/ 并提交进仓库，这样 `uv sync` 安装的用户不需要 Node。
export default defineConfig({
  plugins: [vue()],
  base: "./",
  build: {
    outDir: fileURLToPath(new URL("../src/tts_service/static", import.meta.url)),
    emptyOutDir: true,
    assetsDir: "assets",
  },
  server: {
    proxy: { "/v1": "http://127.0.0.1:8000" },
  },
});
