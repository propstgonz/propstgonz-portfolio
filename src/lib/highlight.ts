// Colours for the code blocks, on the server. Shiki comes with Astro; the colours are the
// --code-* variables of global.css.
import { createCssVariablesTheme, createHighlighterCoreSync } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import bash from 'shiki/langs/bash.mjs';
import docker from 'shiki/langs/docker.mjs';
import go from 'shiki/langs/go.mjs';
import json from 'shiki/langs/json.mjs';
import powershell from 'shiki/langs/powershell.mjs';
import python from 'shiki/langs/python.mjs';
import sql from 'shiki/langs/sql.mjs';
import typescript from 'shiki/langs/typescript.mjs';
import yaml from 'shiki/langs/yaml.mjs';

const theme = createCssVariablesTheme({ name: 'site', variablePrefix: '--code-', fontStyle: false });
const shiki = createHighlighterCoreSync({
  themes: [theme],
  langs: [bash, docker, go, json, powershell, python, sql, typescript, yaml],
  engine: createJavaScriptRegexEngine(),
});
const known = new Set(shiki.getLoadedLanguages());

/** Plain text → a <pre> with everything escaped. A language it doesn't know gets no colours. */
export const highlight = (code: string, lang: string): string =>
  shiki.codeToHtml(code.replace(/\n$/, ''), { lang: known.has(lang) ? lang : 'text', theme: 'site' });
