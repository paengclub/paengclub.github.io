import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`..${path}`, import.meta.url), "utf8");

test("index.html preloads exactly the modules that app.js pulls in", () => {
    const needed = new Set();
    const visit = (path) => {
        if (needed.has(path)) return;
        needed.add(path);
        if (path === "/lib/supabase.js") return; // one big file without imports
        for (const [, next] of read(path).matchAll(/^import\b[^"]*"([^"]+)"/gm)) {
            assert.ok(next.startsWith("/"), `${path} imports ${next} from another site`);
            visit(next);
        }
    };
    visit("/app.js");
    const listed = [...read("/index.html").matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(([, path]) => path);
    assert.deepEqual([...listed].sort(), [...needed].sort());
});
