import { defineConfig } from "vite";
import { readAppVersion } from "./scripts/app-version.mjs";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(readAppVersion())
  },
  build: {
    // The license of every dependency the build bundles, each with its own license file's text, which ships beside the
    // page in the server's `wwwroot`. It sits at the build's root, not Vite's default `.vite/` folder, so no copy or
    // packaging step skips it as hidden.
    license: { fileName: "third-party-licenses.md" }
  }
});
