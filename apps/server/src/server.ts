import { start } from "@plane/local";
import { browserAssets } from "@plane/ui/assets";
start(browserAssets(Bun.file(`${import.meta.dir}/../../web/src/index.html`)));
