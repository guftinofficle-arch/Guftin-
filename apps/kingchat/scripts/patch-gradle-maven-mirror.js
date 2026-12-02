#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIRROR_URL = 'https://maven-central.storage-download.googleapis.com/maven2/';
const MIRROR_LINE = "maven { url = uri('" + MIRROR_URL + "') }";

function matchingBrace(source, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = openIndex; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i++; continue; }
    if (char === '/' && next === '*') { blockComment = true; i++; continue; }
    if (char === "'" || char === '"' || char.charCodeAt(0) === 96) { quote = char; continue; }
    if (char === '{') depth++;
    if (char === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error('Unclosed Gradle block starting at character ' + openIndex);
}

function findBlock(source, name, from = 0, limit = source.length) {
  const matcher = new RegExp('\\b' + name + '\\s*\\{', 'g');
  matcher.lastIndex = from;
  let found;
  while ((found = matcher.exec(source)) && found.index < limit) {
    const open = source.indexOf('{', found.index);
    const close = matchingBrace(source, open);
    if (close <= limit) return { start: found.index, open, close };
    matcher.lastIndex = close + 1;
  }
  return null;
}

function indentationAt(source, index) {
  const lineStart = source.lastIndexOf('\n', index - 1) + 1;
  return (source.slice(lineStart, index).match(/^[ \t]*/) || [''])[0];
}

function ensureRepositories(source, parentName, createParent = false) {
  let parent = findBlock(source, parentName);
  if (!parent && createParent) {
    const block =
      'pluginManagement {\n' +
      '  repositories {\n' +
      '    ' + MIRROR_LINE + '\n' +
      '    google()\n' +
      '    mavenCentral()\n' +
      '    gradlePluginPortal()\n' +
      '  }\n' +
      '}\n\n';
    return { source: block + source, changed: true };
  }
  if (!parent) return { source, changed: false };

  const repositories = findBlock(source, 'repositories', parent.open + 1, parent.close);
  if (!repositories) {
    const parentIndent = indentationAt(source, parent.start);
    const innerIndent = parentIndent + '  ';
    const contentIndent = innerIndent + '  ';
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const block =
      newline + innerIndent + 'repositories {' +
      newline + contentIndent + MIRROR_LINE +
      newline + innerIndent + '}' +
      newline + parentIndent;
    source = source.slice(0, parent.close) + block + source.slice(parent.close);
    return { source, changed: true };
  }

  const body = source.slice(repositories.open + 1, repositories.close);
  if (body.includes(MIRROR_URL)) return { source, changed: false };

  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  const repoIndent = indentationAt(source, repositories.start);
  const contentIndent = repoIndent + '  ';
  const insertion = newline + contentIndent + MIRROR_LINE;
  source = source.slice(0, repositories.open + 1) + insertion + source.slice(repositories.open + 1);
  return { source, changed: true };
}

const projectRoot = process.cwd();
const androidDir = path.join(projectRoot, 'android');
const settingsPath = path.join(androidDir, 'settings.gradle');
if (!fs.existsSync(settingsPath)) {
  throw new Error('Generated Android settings.gradle not found: ' + settingsPath);
}

let settings = fs.readFileSync(settingsPath, 'utf8');
let settingsChanged = false;

// Gradle plugin resolution always has a pluginManagement.repositories scope.
// Create it if this React Native / Expo template did not generate one.
for (const [name, create] of [
  ['pluginManagement', true],
  ['dependencyResolutionManagement', false]
]) {
  const result = ensureRepositories(settings, name, create);
  settings = result.source;
  settingsChanged = settingsChanged || result.changed;
}

const pluginManagement = findBlock(settings, 'pluginManagement');
const pluginRepositories = pluginManagement
  ? findBlock(settings, 'repositories', pluginManagement.open + 1, pluginManagement.close)
  : null;
if (!pluginRepositories || !settings.slice(pluginRepositories.open, pluginRepositories.close).includes(MIRROR_URL)) {
  throw new Error('Could not configure the Maven Central fallback inside pluginManagement.repositories.');
}

fs.writeFileSync(settingsPath, settings);

const rootGradlePath = path.join(androidDir, 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  let rootChanged = false;
  for (const parentName of ['buildscript', 'allprojects']) {
    const result = ensureRepositories(rootGradle, parentName, false);
    rootGradle = result.source;
    rootChanged = rootChanged || result.changed;
  }
  if (rootChanged) fs.writeFileSync(rootGradlePath, rootGradle);
}

console.log(
  'Gradle Maven Central fallback configured in pluginManagement and project repositories' +
  (settingsChanged ? '.' : ' (already present).')
);
