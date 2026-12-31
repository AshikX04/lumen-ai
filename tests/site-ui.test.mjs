import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Lumeno and Kyros dropdowns expose current choices and migrate obsolete selections", () => {
  assert.match(html, /data-model="auto"/);
  assert.match(html, /<details class="lumeno-menu" id="lumenoMenu">/);
  assert.match(html, /<button class="lumeno-menu-item" type="button" data-model="lumeno-1\.0">Lumeno 1\.0<\/button>/);
  assert.match(html, /id="lumenoMenu"[\s\S]*?<\/details>\s*<div class="model-sep"><\/div>\s*<details class="lumeno-menu" id="kyrosMenu">/);
  assert.match(html, /id="kyrosMenu"[\s\S]*?aria-label="Kyros model versions"[\s\S]*?aria-controls="kyros1Options">Kyros 1[\s\S]*?data-model="kyros-1\.0">Kyros 1\.0<\/button>[\s\S]*?data-model="kyros-1\.1">Kyros 1\.1<\/button>[\s\S]*?aria-controls="kyros2Options">Kyros 2[\s\S]*?data-model="kyros-2\.0">Kyros 2\.0<\/button>[\s\S]*?data-model="kyros-2\.1">Kyros 2\.1<\/button>[\s\S]*?data-model="kyros-2\.3">Kyros 2\.3<\/button>[\s\S]*?<\/details>/);
  assert.doesNotMatch(html, /Sparky|sparky|coarena-deepseek-v4-1-flash-1017|coarena-gpt-6-luna|oneai-sparky-sus|gemini-3-8-flash|value="65536"/);
  const savedModelGuard = html.match(/if\(!\[(.*?)\]\.includes\(activeModel\)\)activeModel='auto';/);
  assert.ok(savedModelGuard);
  assert.deepEqual([...savedModelGuard[1].matchAll(/'([^']+)'/g)].map(([, model]) => model), [
    "auto", "lumeno-1.0", "lumeno-2.0-code", "lumeno-2.0-pro", "lumeno-2.0-research",
    "kyros-1.0", "kyros-1.1", "kyros-2.0", "kyros-2.1", "kyros-2.3",
  ]);
  assert.match(html, /localStorage\.setItem\('lumen-model',k\)/);
  assert.match(html, /setModel\(activeModel\);/);
  assert.match(html, /\$\('kyrosMenu'\)\.classList\.toggle\('has-active-model',k\.startsWith\('kyros-'\)\)/);
  assert.match(html, /function alternateModelForRetry\(model,prompt\)\{if\(model\.startsWith\('kyros-'\)\)return model/);
  assert.match(html, /modelMenus\.forEach\(menu=>menu\.querySelectorAll\('\.lumeno-submenu'\)/);
  assert.match(html, /value="16384">Code · 16,384/);
  assert.match(html, /value="128000">Kyros max · 128,000/);
  assert.match(html, /class="download-code" type="button">Download \.txt<\/button>/);
  assert.match(html, /generated-code-\$\{Date\.now\(\)\}\.txt/);
  assert.match(html, /Response reached its output limit\. Continue to append to this same reply/);
  assert.match(html, /function continueResponse\(index\)/);
  for (const variant of ["code", "pro", "research"]) {
    assert.match(html, new RegExp(`data-model="lumeno-2\\.0-${variant}"`));
  }
  assert.match(html, /<details class="lumeno-submenu">[\s\S]*?Lumeno 2\.0[\s\S]*?data-model="lumeno-2\.0-code"[\s\S]*?data-model="lumeno-2\.0-pro"[\s\S]*?data-model="lumeno-2\.0-research"[\s\S]*?<\/details>/);
  assert.doesNotMatch(html, /lumeno-3\.0|Lumeno 3\.0|lumen-model-3|lastModel3/);
  assert.doesNotMatch(html, /candidate-cloudflare-llama|Llama 3\.3 70B|Hydrogen/);
  assert.match(html, /aria-controls="lumenoMenuPanel"/);
  assert.match(html, /document\.addEventListener\('keydown',e=>\{if\(e\.key!=='Escape'/);
  assert.match(html, /if\(!menu\.contains\(e\.target\)\)menu\.open=false/);
  assert.match(html, /menu\.querySelector\('\.lumeno-menu-trigger'\)\.focus\(\)/);
  assert.doesNotMatch(html, /model2Select|model3Select/);
});

test("chat history keeps deletion available on hover and focus without nested buttons", () => {
  assert.match(html, /\.history-item:hover \.del-btn,\.history-item:focus-within \.del-btn/);
  assert.match(html, /<div class="history-item \$\{i===current&&!privateMode\?'active':''\}"><button class="history-open" type="button" data-chat="\$\{i\}"/);
  assert.match(html, /<button class="del-btn" type="button" data-del="\$\{i\}" aria-label="Delete chat:/);
  assert.match(html, /el\.querySelectorAll\('\[data-del\]'\)\.forEach\(b=>b\.onclick=e=>\{e\.stopPropagation\(\);deleteChat\(\+b\.dataset\.del\);\}\)/);
});

test("the default site is the original purple Lumen chat without workspace assets", () => {
  assert.match(html, /--violet:#9d6ff5/);
  assert.match(html, /id="historyList"/);
  assert.match(html, /id="messages"/);
  assert.match(html, /id="prompt"/);
  assert.doesNotMatch(html, /Lumen Studio|project-panel|project-workspace|lumen-design\.css|vendor\/monaco/i);
});
