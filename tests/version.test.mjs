import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RELEASES, SHELL, VERSION, newer } from "../lib/version.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("releases go from new to old", () => {
    RELEASES.forEach(({ version, date, notes }, index) => {
        assert.match(version, /^\d+\.\d+\.\d+$/);
        assert.match(date, /^\d{4}-\d\d-\d\d$/);
        assert.ok(notes.length > 0);
        if (index > 0) {
            assert.ok(newer(RELEASES[index - 1].version, version), version);
            assert.ok(RELEASES[index - 1].date >= date);
        }
    });
});

test("a running copy finds the newest version in the text of the file", () => {
    assert.equal(/version:\s*"(\d+\.\d+\.\d+)"/.exec(read("lib/version.js"))[1], VERSION);
});

test("newer compares numbers, not text", () => {
    assert.ok(newer("1.10.0", "1.9.9"));
    assert.ok(newer("2.0.0", "1.99.0"));
    assert.ok(!newer("1.5.0", "1.5.0"));
    assert.ok(!newer("1.4.9", "1.5.0"));
});

test("the manifest carries the shell number and only names files that exist", () => {
    const manifest = JSON.parse(read("manifest.webmanifest"));
    assert.equal(manifest.start_url, `/?app=${SHELL.number}`);
    for (const { src } of manifest.icons) assert.ok(readFileSync(new URL(`..${src}`, import.meta.url)).length > 0, src);
});
