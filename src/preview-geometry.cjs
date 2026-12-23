/*
 * Optional adapter for a local Node render gate. The CLI exposes only PNG
 * paths. Collect rectangles immediately before each capture in that same
 * short-lived process. Never change the installed runtime or the source.
 * If Playwright changes, keep the ordinary screenshot path usable.
 */
const { createRequire } = require("node:module");
const { writeFileSync } = require("node:fs");
const { createHash } = require("node:crypto");

function rectangles() {
  const width = Math.max(document.documentElement.scrollWidth, innerWidth);
  const height = Math.max(document.documentElement.scrollHeight, innerHeight);
  const elements = Array.from(document.querySelectorAll("[data-sap-ui]"));
  return elements.slice(0, 3000).flatMap(el => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return [];
    const id = el.getAttribute("data-sap-ui");
    const control = window.sap?.ui?.core?.Element?.registry?.get(id) || window.sap?.ui?.getCore?.()?.byId(id);
    const type = control?.getMetadata?.().getName();
    if (!type) return [];
    return [{ id, type, x: rect.x / width, y: rect.y / height, w: rect.width / width, h: rect.height / height }];
  });
}

function install() {
  let load = createRequire(process.argv[1]);
  try {
    load = createRequire(load.resolve("@abap2ui5/linter-render/package.json"));
  } catch { /* release bundles hoist the dependencies */ }
  const { chromium } = load("playwright");
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (...options) => {
    const browser = await launch(...options);
    const create = browser.newPage.bind(browser);
    browser.newPage = async (...args) => {
      const page = await create(...args);
      const capture = page.screenshot.bind(page);
      page.screenshot = async (...params) => {
        const bounds = await page.evaluate(rectangles).catch(() => []);
        const png = await capture(...params);
        try {
          const key = createHash("sha256").update(png).digest("hex");
          writeFileSync(process.env.A2UI5_GEOMETRY + "/" + key + ".json", JSON.stringify(bounds));
        } catch { /* geometry is optional */ }
        return png;
      };
      return page;
    };
    return browser;
  };
}
try { install(); } catch { /* no matching runtime */ }
