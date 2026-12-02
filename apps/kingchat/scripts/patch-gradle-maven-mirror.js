#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIRROR = "maven { url 'https://maven-central.storage-download.googleapis.com/maven2/' }";

function findBlock(source, blockName, from = 0) {
  const match = new RegExp('\\b' + blockName + '\\s*\\{', 'g');
  match.lastIndex = from;
  const found = match.exec(source);
  if (!found) return null;
  const open = source.indexOf('{', found.index);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return { start: found.index, open, close: i };
  }
  throw new Error('Unclosed Gradle block: ' + blockName);
}

function addMirror(source, parentName, childName) {
  let searchFrom = 0;
  let changed = false;
  while (true) {
    const parent = findBlock(source, parentName, searchFrom);
    if (!parent) break;
    const child = findBlock(source, childName, parent.open + 1);
    if (!child || child.open > parent.close) {
      searchFrom = parent.close + 1;
      continue;
    }
    const body = source.slice(child.open + 1, child.close);
    if (!body.includes('maven-central.storage-download.googleapis.com')) {
      const newline = body.includes('\r\n') ? '\r\n' : '\n';
      const indentMatch = body.match(/\n([ \t]*)\S/);
      const indent = indentMatch ? indentMatch[1] : '    ';
      const insertion = newline + indent + MIRROR;
      source = source.slice(0, child.open + 1) + insertion + source.slice(child.open + 1);
      changed = true;
    }
    searchFrom = child.close + MIRROR.length + 10;
  }
  return { source, changed };
}

const settingsPath = path.join(process.cwd(), 'android', 'settings.gradle');
if (!fs.existsSync(settingsPath)) throw new Error('Generated Android settings.gradle not found: ' + settingsPath);
let settings = fs.readFileSync(settingsPath, 'utf8');
const before = settings;
for (const parent of ['pluginManagement', 'dependencyResolutionManagement']) {
  settings = addMirror(settings, parent, 'repositories').source;
}
if (!settings.includes('maven-central.storage-download.googleapis.com')) {
  throw new Error('Could not install Maven Central fallback in Gradle plugin repositories.');
}
fs.writeFileSync(settingsPath, settings);

const rootGradlePath = path.join(process.cwd(), 'android', 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  for (const parent of ['buildscript', 'allprojects']) {
    rootGradle = addMirror(rootGradle, parent, 'repositories').source;
  }
  fs.writeFileSync(rootGradlePath, rootGradle);
}
console.log('Gradle Maven fallback configured for plugin and project resolution' + (settings !== before ? '.': ' (already present).'));
