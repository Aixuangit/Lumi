import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
const require = createRequire(new URL('../../web/frontend/package.json', import.meta.url));
const ts = require('typescript');
const location = { pathname: '/' };
const api = { mediaUrl: path => `${location.pathname.replace(/\/$/, '')}/api/media/${path.split('/').map(encodeURIComponent).join('/')}?brandId=brand-A` };
function load(name, imports) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../../web/frontend/src/lib/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: id => imports[id], window: { location } });
  return exports;
}
const links = load('linkifyOutputs', { './api': api });
const artifacts = load('artifacts', { './api': api });
const preview = load('outputPreview', { './api': api, './artifacts': artifacts, './linkifyOutputs': links, './sanitize': {} });

test('bare reports and absolute Markdown links open the content library', () => {
  assert.equal(links.linkifyOutputs('outputs/project/report.md'), '[report.md](#/outputs/project/report.md)');
  const actual = links.linkifyOutputs('[查看文稿](</Users/a/Lumi/outputs/项目 a/文稿.md>)');
  assert.equal(actual, `[查看文稿](#/outputs/${encodeURIComponent('项目 a')}/${encodeURIComponent('文稿.md')})`);
  assert.equal(links.linkifyOutputs(actual), actual);
});
test('media links are previewable while command examples and external URLs remain unchanged', () => {
  assert.equal(links.linkifyOutputs('[图](outputs/a/one.png)'), '[图](/api/media/a/one.png?brandId=brand-A)');
  for (const value of ['`cat outputs/a.md`', '```\noutputs/a.md\n```', '~~~\noutputs/a.md\n~~~', '[外部](https://example.com/outputs/a.md)', '[坏链接](outputs/../private.md)']) {
    assert.equal(links.linkifyOutputs(value), value);
  }
});
test('all gallery types are recognized, deduplication keys are decoded paths', () => {
  for (const [ext, kind] of [['png','image'],['html','html'],['mp4','video'],['mp3','audio'],['pdf','pdf'],['md','markdown'],['markdown','markdown']]) {
    const value = artifacts.artifactFromUrl(`/api/media/a/file.${ext}`);
    assert.equal(value.kind, kind);
    assert.equal(value.path, `a/file.${ext}`);
    assert.match(value.url, /brandId=brand-A$/);
  }
  assert.equal(artifacts.artifactFromUrl('/api/media/a/raw.json'), null);
});
test('unsafe, private and external gallery URLs are rejected', () => {
  for (const value of ['https://example.com/api/media/a.png','//example.com/api/media/a.png','/api/media/../a.png', '/api/media/a/%2e%2e/b.png','/api/media/a/%5cb.png','/api/media/a/%00.png','/api/media/_sessions/a.png','/api/media/%ZZ.png']) {
    assert.equal(artifacts.artifactFromUrl(value), null, value);
  }
});
test('gallery canonicalizes arbitrary brand parameters to the active brand', () => {
  assert.equal(artifacts.artifactFromUrl('/api/media/a/one.png?brandId=brand-B').url, '/api/media/a/one.png?brandId=brand-A');
  assert.equal(artifacts.artifactFromUrl('#/outputs/a/file.md').kind, 'markdown');
});
test('subpath installations retain their prefix and current brand', () => {
  location.pathname = '/lumi/';
  assert.equal(artifacts.artifactFromUrl('/lumi/api/media/a/one.png').url, '/lumi/api/media/a/one.png?brandId=brand-A');
  location.pathname = '/';
});
test('relative document assets resolve inside outputs and cannot escape its root', () => {
  assert.equal(preview.resolveOutputAsset('assets/封面.png', 'project/report.md'), 'project/assets/封面.png');
  assert.equal(preview.resolveOutputAsset('../cover.png', 'project/docs/report.md'), 'project/cover.png');
  assert.equal(preview.resolveOutputAsset('outputs/project/cover.png', 'other/report.md'), 'project/cover.png');
  for (const value of ['../../outside.png','%2e%2e/%2e%2e/outside.png','https://example.com/a.png','javascript:alert(1)','#section','/etc/passwd']) {
    assert.equal(preview.resolveOutputAsset(value, 'project/report.md'), null, value);
  }
});
test('landscape and portrait artwork fit the available stage without upscaling', () => {
  assert.equal(artifacts.fitArtifact(1080, 1440, 600, 480).height, 480);
  assert.equal(artifacts.fitArtifact(1920, 1080, 600, 480).width, 600);
  assert.equal(artifacts.fitArtifact(100, 100, 600, 480).scale, 1);
});
