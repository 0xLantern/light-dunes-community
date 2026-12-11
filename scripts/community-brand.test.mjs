// The Light Dunes brand rules: kit files, colour tokens, no "#HACK", and no
// faith language on anything people see before they sign in.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { setup } from "./community-test-kit.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const exists = (p) => existsSync(new URL(`../${p}`, import.meta.url));

test("the brand kit and icons are in place", () => {
  assert.match(read("brand/icon.svg"), /#1F6F6B/i);
  for (const p of ["brand/wordmark.svg", "brand/lockup.svg", "brand/tokens.md", "brand/voice.md",
    "public/favicon.svg", "public/apple-touch-icon.png", "public/icon-192.png", "public/icon-512.png"]) {
    assert.ok(exists(p), `${p} is missing`);
  }
  const html = read("index.html");
  assert.match(html, /href="\/favicon\.svg"/);
  assert.match(html, /href="\/apple-touch-icon\.png"/);
});

const TOKENS = {
  canvas: ["250 245 236", "28 21 16"],
  "canvas-sunk": ["243 236 224", "21 16 12"],
  panel: ["255 253 248", "38 29 22"],
  fg: ["59 42 29", "243 231 212"],
  accent: ["154 82 34", "233 162 59"],
  "accent-deep": ["122 63 24", "244 197 106"],
  "on-accent": ["255 255 255", "28 21 16"],
};

test("colour tokens match the Dawn palette", () => {
  const css = read("src/index.css");
  const light = /:root\s*\{([^}]*)\}/.exec(css)[1];
  const dark = /\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css)[1];
  for (const [name, [l, d]] of Object.entries(TOKENS)) {
    assert.match(light, new RegExp(`--${name}:\\s*${l};`), `light --${name}`);
    assert.match(dark, new RegExp(`--${name}:\\s*${d};`), `dark --${name}`);
  }
});

function srcFiles(dir = "src") {
  const out = [];
  for (const e of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...srcFiles(p));
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("text on accent fills uses on-accent", () => {
  const bad = /bg-accent(?![\/\w-])[^"'`]*text-white|text-white[^"'`]*bg-accent(?![\/\w-])/;
  for (const p of srcFiles().filter((f) => f.endsWith(".tsx"))) {
    assert.doesNotMatch(read(p), bad, p);
  }
});

const FAITH = /\b(jesus|christ|christian|god|lord|bible|scripture|gospel|pray|prayer|verse|ministry|faith|worship)\b/i;
const ONE_LINER = "People in tech, serving across the UAE.";
const TAGLINE = "Many grains, one dune.";

test("no #HACK left anywhere people or maintainers read", () => {
  const api = readdirSync(new URL("../api", import.meta.url)).filter((f) => f.endsWith(".ts")).map((f) => `api/${f}`);
  for (const p of [...srcFiles(), ...api, "index.html", "README.md"]) {
    assert.doesNotMatch(read(p), /#HACK|%23HACK/i, p);
  }
});

test("public pages carry the brand and no faith language", () => {
  const html = read("index.html");
  assert.match(html, /<title>Light Dunes Community<\/title>/);
  const description = /<meta name="description" content="([^"]*)"/.exec(html)[1];
  assert.ok(description.includes(ONE_LINER) && description.includes(TAGLINE), description);
  const signIn = read("src/community/SignIn.tsx");
  for (const s of ["Light Dunes Community", ONE_LINER, TAGLINE]) assert.ok(signIn.includes(s), s);
  assert.doesNotMatch(html, FAITH);
  assert.doesNotMatch(signIn, FAITH);
});

test("the sign-in email speaks as Light Dunes, quietly", async () => {
  const t = setup();
  await t.call("signin", { method: "POST", body: { email: "vol@example.invalid", name: "Sam" } });
  const { subject, html } = t.mail[0];
  assert.equal(subject, "Your sign-in link");
  for (const s of ["Light Dunes", "15 minutes", TAGLINE, "#9A5222"]) assert.ok(html.includes(s), s);
  assert.match(/href="([^"]+)"/.exec(html)[1], /action=verify/);
  assert.doesNotMatch(subject, FAITH);
  assert.doesNotMatch(html, FAITH);
  assert.doesNotMatch(html, /#B5642A/i, "small email text must use clay deep for AA");
});

test("the default sender is Light Dunes", () => {
  assert.ok(read("api/community.ts").includes('"Light Dunes <hi@xerxesduane.com>"'));
});

test("faint text in light mode keeps AA contrast", () => {
  const light = /:root\s*\{([^}]*)\}/.exec(read("src/index.css"))[1];
  assert.match(light, /--fg-faint:\s*#3b2a1db0;/);
});

test("fonts and theme key", () => {
  const html = read("index.html");
  assert.match(html, /family=Fraunces/);
  assert.match(html, /family=DM\+Sans/);
  assert.match(html, /theme-color" content="#faf5ec"/i);
  assert.match(html, /"hack-theme"/);
});
