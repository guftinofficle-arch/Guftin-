import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

const scriptPath = path.resolve('scripts/patch-gradle-maven-mirror.js');
const mirrorUrl = 'https://maven-central.storage-download.googleapis.com/maven2/';

function runPatch(settings, rootGradle = '') {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'guftin-gradle-mirror-'));
  try {
    const android = path.join(directory, 'android');
    mkdirSync(android, { recursive: true });
    writeFileSync(path.join(android, 'settings.gradle'), settings);
    if (rootGradle) writeFileSync(path.join(android, 'build.gradle'), rootGradle);

    const first = spawnSync(process.execPath, [scriptPath], {
      cwd: directory,
      encoding: 'utf8'
    });
    assert.equal(first.status, 0, first.stderr || first.stdout);

    const patchedSettings = readFileSync(path.join(android, 'settings.gradle'), 'utf8');
    let patchedRoot = '';
    if (rootGradle) patchedRoot = readFileSync(path.join(android, 'build.gradle'), 'utf8');

    const second = spawnSync(process.execPath, [scriptPath], {
      cwd: directory,
      encoding: 'utf8'
    });
    assert.equal(second.status, 0, second.stderr || second.stdout);
    const rerunSettings = readFileSync(path.join(android, 'settings.gradle'), 'utf8');

    return { patchedSettings, patchedRoot, rerunSettings };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('Gradle Maven Central fallback patch', () => {
  it('creates plugin repositories when the Expo settings template omits them', () => {
    const fixture = `pluginManagement {
  includeBuild("../node_modules/@react-native/gradle-plugin")
}
plugins {
  id "com.facebook.react.settings"
}
rootProject.name = "Guftin"
`;
    const result = runPatch(fixture);
    const pluginStart = result.patchedSettings.indexOf('pluginManagement {');
    const pluginEnd = result.patchedSettings.indexOf('\n}', pluginStart);
    const pluginBlock = result.patchedSettings.slice(pluginStart, pluginEnd);
    assert.ok(pluginBlock.includes(mirrorUrl), pluginBlock);
    assert.ok(pluginBlock.includes('google()'), pluginBlock);
    assert.ok(pluginBlock.includes('mavenCentral()'), pluginBlock);
    assert.ok(pluginBlock.includes('gradlePluginPortal()'), pluginBlock);
    assert.doesNotMatch(result.patchedSettings, /\\\\n/);
    assert.doesNotMatch(result.patchedSettings, /\\\\r/);
    assert.equal(result.rerunSettings.split(mirrorUrl).length - 1, 1);
  });

  it('adds the mirror to existing plugin, dependency and project repositories only once', () => {
    const settings = `pluginManagement {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
}
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
  }
}
rootProject.name = "Guftin"
`;
    const rootGradle = `buildscript {
  repositories {
    google()
    mavenCentral()
  }
}
allprojects {
  repositories {
    google()
    mavenCentral()
  }
}
`;
    const result = runPatch(settings, rootGradle);
    assert.equal(result.patchedSettings.split(mirrorUrl).length - 1, 2);
    assert.equal(result.rerunSettings.split(mirrorUrl).length - 1, 2);
    assert.equal(result.patchedRoot.split(mirrorUrl).length - 1, 2);
    assert.ok(result.patchedRoot.includes('buildscript'));
    assert.ok(result.patchedRoot.includes('allprojects'));
  });
});
