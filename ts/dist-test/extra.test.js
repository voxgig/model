"use strict";
/* Copyright © 2021-2025 Voxgig Ltd, MIT License. */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const promises_1 = require("node:fs/promises");
const node_test_1 = require("node:test");
const node_assert_1 = __importDefault(require("node:assert"));
const util_1 = require("@voxgig/util");
const memfs_1 = require("memfs");
const build_1 = require("../dist/build");
const model_1 = require("../dist/model");
const model_2 = require("../dist/producer/model");
const config_1 = require("../dist/config");
const GEN = __dirname + '/../test/_gen';
const FLAG_CONFIG = (flag) => '@"./local.aon"\nsys: model: action: {}\nsys: model: flag: ' + flag + '\n';
function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}
// An edit a second into the future, so the mtime moves on any filesystem.
async function editLater(path, src) {
    await (0, promises_1.writeFile)(path, src);
    const later = new Date(Date.now() + 1000);
    node_fs_1.default.utimesSync(path, later, later);
}
async function flagProject(name) {
    const dir = GEN + '/' + name;
    const cdir = dir + '/model/.model-config';
    await (0, promises_1.rm)(dir, { recursive: true, force: true });
    await (0, promises_1.mkdir)(cdir, { recursive: true });
    await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
    await (0, promises_1.writeFile)(cdir + '/local.aontu', 'sys: model: order: action: *""\n');
    await (0, promises_1.writeFile)(cdir + '/model-config.aon', FLAG_CONFIG(1));
    return { dir, cdir };
}
function configFlag(model) {
    return model.config?.watch.build?.model?.sys?.model?.flag;
}
function silentLog() {
    return (0, util_1.prettyPino)('test', { debug: 'silent' });
}
function okResult(name) {
    return { ok: true, name, step: '', active: true, reload: false, errs: [], runlog: [] };
}
// Native separators throughout, as the CLI resolves them.
async function includeProject(name, info) {
    const dir = node_path_1.default.join(GEN, name, 'model');
    await (0, promises_1.rm)(node_path_1.default.dirname(dir), { recursive: true, force: true });
    await (0, promises_1.mkdir)(node_path_1.default.join(dir, 'api'), { recursive: true });
    const path = node_path_1.default.join(dir, 'model.aontu');
    await (0, promises_1.writeFile)(path, '@"./api/info.aontu"\nx: 1\n');
    await (0, promises_1.writeFile)(node_path_1.default.join(dir, 'api', 'info.aontu'), info);
    return { dir, path };
}
function plain(text) {
    return text.replace(/\x1b\[[0-9;]*m/g, '');
}
const LEGACY_CONFIG = `
@'@voxgig/model/model/.model-config/model-config.aon'
@ "./local.aon"

sys: model: action: {}
sys: model: was: '@voxgig/model/model/.model-config/model-config.aon'
# @"./retired.aon"
`;
const MIGRATED_CONFIG = `
@'@voxgig/model/model/.model-config/model-config.aontu'
@ "./local.aontu"

sys: model: action: {}
sys: model: was: '@voxgig/model/model/.model-config/model-config.aon'
# @"./retired.aon"
`;
// aontu errors carry circular Val graphs, so JSON.stringify(errs) throws
// ERR_TEST_FAILURE on the message rather than reporting the real failure.
function errtext(errs) {
    return (errs || []).map((e) => e && (e.msg || e.message) || String(e)).join(' | ');
}
(0, node_test_1.describe)('extra', () => {
    // A producer that throws in the pre phase fails the build, and the error is
    // collected rather than escaping.
    (0, node_test_1.test)('producer-throws-in-pre', async () => {
        const dir = GEN + '/ex-pre';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'a: 1\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu',
            res: [{
                    path: '/', build: async function boom(_build, ctx) {
                        if ('pre' === ctx.step) {
                            throw new Error('pre-boom');
                        }
                        return okResult('boom');
                    },
                }],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
        node_assert_1.default.ok(v.errs.some((e) => String(e.message ?? e).includes('pre-boom')));
    });
    // A producer that throws in the post phase fails the build.
    (0, node_test_1.test)('producer-throws-in-post', async () => {
        const dir = GEN + '/ex-post';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'a: 1\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu',
            res: [{
                    path: '/', build: async function boom(_build, ctx) {
                        if ('post' === ctx.step) {
                            throw new Error('post-boom');
                        }
                        return okResult('boom');
                    },
                }],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
        node_assert_1.default.ok(v.errs.some((e) => String(e.message ?? e).includes('post-boom')));
    });
    // A missing root file fails the build with the read error.
    (0, node_test_1.test)('missing-root-file', async () => {
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: GEN, path: GEN + '/does-not-exist.aontu', res: [],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
        node_assert_1.default.ok(0 < v.errs.length);
    });
    // An action module may export a Promise resolving to the action function;
    // the local producer awaits it before running.
    (0, node_test_1.test)('promise-exported-action', async () => {
        const dir = GEN + '/ex-promise';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir + '/model/.model-config', { recursive: true });
        await (0, promises_1.mkdir)(dir + '/build', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/m.aontu', 'a: 1\n');
        await (0, promises_1.writeFile)(dir + '/model/.model-config/model-config.aontu', "sys: model: action: { p: load: 'build/p' }\n");
        await (0, promises_1.writeFile)(dir + '/build/p.js', "const Path = require('node:path')\n" +
            'module.exports = Promise.resolve(async function p(model, build) {\n' +
            "  const root = Path.resolve(build.path, '..', '..')\n" +
            "  build.fs.writeFileSync(Path.resolve(root, 'p.txt'), 'OK')\n" +
            '  return { ok: true }\n' +
            '})\n');
        const model = new model_1.Model({
            path: dir + '/model/m.aontu', base: dir + '/model', debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'build failed: ' + errtext(br.errs));
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(dir + '/p.txt', 'utf8'), 'OK');
    });
    // A producer that returns ok:false in the pre phase fails the build.
    (0, node_test_1.test)('producer-returns-not-ok-pre', async () => {
        const dir = GEN + '/ex-nokpre';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'a: 1\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu',
            res: [{
                    path: '/', build: async function bad(_build, ctx) {
                        return {
                            ok: 'pre' !== ctx.step, name: 'bad', step: ctx.step,
                            active: true, reload: false, errs: [], runlog: [],
                        };
                    },
                }],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
    });
    // A producer that returns ok:false in the post phase fails the build.
    (0, node_test_1.test)('producer-returns-not-ok-post', async () => {
        const dir = GEN + '/ex-nokpost';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'a: 1\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu',
            res: [{
                    path: '/', build: async function bad(_build, ctx) {
                        return {
                            ok: 'post' !== ctx.step, name: 'bad', step: ctx.step,
                            active: true, reload: false, errs: [], runlog: [],
                        };
                    },
                }],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
    });
    // With config disabled, the model builds on its own: no .model-config/ is
    // created, no actions run, but the model JSON is still written.
    (0, node_test_1.test)('config-optional-skips-config', async () => {
        const dir = GEN + '/ex-noconfig';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir + '/model', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/m.aontu', 'a: 1\n');
        const model = new model_1.Model({
            path: dir + '/model/m.aontu', base: dir + '/model', debug: 'silent',
            config: false,
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'build failed: ' + errtext(br.errs));
        node_assert_1.default.deepStrictEqual(JSON.parse(await (0, promises_1.readFile)(dir + '/model/m.json', 'utf8')), { a: 1 });
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(dir + '/model/.model-config'), false, '.model-config should not be created when config is disabled');
    });
    // An action declared in config is ignored when config is disabled, even if a
    // .model-config file already exists.
    (0, node_test_1.test)('config-optional-ignores-existing-config', async () => {
        const dir = GEN + '/ex-noconfig-existing';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir + '/model/.model-config', { recursive: true });
        await (0, promises_1.mkdir)(dir + '/build', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/m.aontu', 'a: 1\n');
        await (0, promises_1.writeFile)(dir + '/model/.model-config/model-config.aontu', "sys: model: action: { p: load: 'build/p' }\n");
        await (0, promises_1.writeFile)(dir + '/build/p.js', "const Path = require('node:path')\n" +
            'module.exports = async function p(model, build) {\n' +
            "  const root = Path.resolve(build.path, '..', '..')\n" +
            "  build.fs.writeFileSync(Path.resolve(root, 'p.txt'), 'OK')\n" +
            '  return { ok: true }\n' +
            '}\n');
        const model = new model_1.Model({
            path: dir + '/model/m.aontu', base: dir + '/model', debug: 'silent',
            config: false,
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'build failed: ' + errtext(br.errs));
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(dir + '/p.txt'), false, 'config action should not run when config is disabled');
    });
    // An unresolved import makes aontu throw; the build collects it as an error
    // rather than letting it escape.
    // Aontu comments are `#` only: makeBuild disables the jsonic defaults for
    // `//` and `/* */` so the npm engine matches the Go parser. The equivalent
    // Go test is TestCommentHashOnly in go/extra_test.go.
    (0, node_test_1.test)('comment-hash-only', async () => {
        const cases = [
            ['hash', '# note\na: 1\n', true],
            ['slash', 'a: 1 // nope\n', false],
            ['multi', 'a: /* nope */ 1\n', false],
        ];
        for (const [name, src, ok] of cases) {
            const dir = GEN + '/ex-comment-' + name;
            await (0, promises_1.rm)(dir, { recursive: true, force: true });
            await (0, promises_1.mkdir)(dir, { recursive: true });
            await (0, promises_1.writeFile)(dir + '/m.aontu', src);
            const b = (0, build_1.makeBuild)({
                fs: node_fs_1.default, base: dir, path: dir + '/m.aontu', res: [],
            }, silentLog());
            const v = await b.run({ watch: false });
            node_assert_1.default.strictEqual(v.ok, ok, name + ' comment: expected ok=' + ok);
        }
    });
    (0, node_test_1.test)('model-serializer-mutated-values', async () => {
        const dir = GEN + '/ex-serializer';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'a: 1\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu',
            res: [
                {
                    path: '/', build: async function mutate(build, ctx) {
                        if ('post' === ctx.step) {
                            build.model.gone = undefined;
                            build.model.helper = () => 1;
                            build.model.sym = Symbol('x');
                            build.model.list = [1, undefined, 2];
                            build.model.sparse = new Array(2);
                            build.model.when = new Date('2026-01-02T03:04:05.678Z');
                            build.model.wrap = { toJSON: () => ({ '10': 'ten', '9': 'nine' }) };
                            build.model['10'] = 'ten';
                            build.model['9'] = 'nine';
                        }
                        return okResult('mutate');
                    },
                },
                { path: '/', build: model_2.model_producer },
            ],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, true);
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(dir + '/m.json', { encoding: 'utf8' }), `{
  "10": "ten",
  "9": "nine",
  "a": 1,
  "list": [
    1,
    null,
    2
  ],
  "sparse": [
    null,
    null
  ],
  "when": "2026-01-02T03:04:05.678Z",
  "wrap": {
    "10": "ten",
    "9": "nine"
  }
}`);
    });
    (0, node_test_1.test)('unresolved-import-fails', async () => {
        const dir = GEN + '/ex-import';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/m.aontu', 'top: @"./missing.aontu"\n');
        const b = (0, build_1.makeBuild)({
            fs: node_fs_1.default, base: dir, path: dir + '/m.aontu', res: [],
        }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
        node_assert_1.default.ok(0 < v.errs.length);
    });
    // aontu reads an fs it is handed with POSIX paths, which a native Windows
    // path does not survive, so the disk is left to aontu's own reader.
    (0, node_test_1.test)('disk-fs-is-not-handed-to-aontu', async () => {
        const { dir, path } = await includeProject('ex-disk-fs', 'title: Demo\n');
        for (const fs of [node_fs_1.default, { ...node_fs_1.default }]) {
            const b = (0, build_1.makeBuild)({ fs, base: dir, path, res: [] }, silentLog());
            const v = await b.run({ watch: false });
            node_assert_1.default.ok(v.ok, errtext(v.errs));
            node_assert_1.default.deepStrictEqual(b.model, { x: 1, title: 'Demo' });
            node_assert_1.default.strictEqual(b.opts.fs, undefined);
            node_assert_1.default.strictEqual(b.opts.errfs, fs);
        }
        const model = new model_1.Model({
            path, base: dir, debug: 'silent', config: false,
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, errtext(br.errs));
        node_assert_1.default.deepStrictEqual(model.watch.build?.model, { x: 1, title: 'Demo' });
        node_assert_1.default.strictEqual(model.watch.build?.opts.fs, undefined);
    });
    (0, node_test_1.test)('included-file-error-shows-its-own-line', async () => {
        const { dir, path } = await includeProject('ex-disk-fs-err', 'x: 2\n');
        const b = (0, build_1.makeBuild)({ fs: node_fs_1.default, base: dir, path, res: [] }, silentLog());
        const v = await b.run({ watch: false });
        node_assert_1.default.strictEqual(v.ok, false);
        node_assert_1.default.ok(plain(errtext(v.errs)).includes('info.aontu:1:4\n  1 | x: 2'), plain(errtext(v.errs)));
    });
    (0, node_test_1.test)('supplied-fs-reaches-aontu', async () => {
        const { fs } = (0, memfs_1.memfs)({
            '/proj/model/model.aontu': '@"./api/info.aontu"\nx: 1\n',
            '/proj/model/api/info.aontu': 'title: Demo\n',
            '/proj/model/clash.aontu': '@"./api/clash.aontu"\nx: 1\n',
            '/proj/model/api/clash.aontu': 'x: 2\n',
        });
        const build = (path) => (0, build_1.makeBuild)({ fs: fs, base: '/proj/model', path, res: [] }, silentLog());
        const b = build('/proj/model/model.aontu');
        const v = await b.run({ watch: false });
        node_assert_1.default.ok(v.ok, errtext(v.errs));
        node_assert_1.default.deepStrictEqual(b.model, { x: 1, title: 'Demo' });
        node_assert_1.default.strictEqual(b.opts.fs, fs);
        const bad = await build('/proj/model/clash.aontu').run({ watch: false });
        node_assert_1.default.strictEqual(bad.ok, false);
        node_assert_1.default.ok(plain(errtext(bad.errs)).includes('clash.aontu:1:4\n  1 | x: 2'), plain(errtext(bad.errs)));
    });
    // A project still on model-config.aon is moved to model-config.aontu: the
    // file is renamed and each .aon include points at .aontu, in any quote
    // style, with every other byte kept.
    (0, node_test_1.test)('legacy-config-migrates-forward', async () => {
        const dir = GEN + '/ex-migrate';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(cdir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        await (0, promises_1.writeFile)(cdir + '/local.aontu', 'sys: model: local: true\n');
        await (0, promises_1.writeFile)(cdir + '/model-config.aon', LEGACY_CONFIG);
        const model = new model_1.Model({
            fs: node_fs_1.default, path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'migrated config did not build: ' + errtext(br.errs));
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aon'), false, 'the legacy config should be gone once migrated');
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aontu', 'utf8'), MIGRATED_CONFIG);
        const config = JSON.parse(await (0, promises_1.readFile)(cdir + '/model-config.json', 'utf8'));
        node_assert_1.default.strictEqual(config.sys.model.local, true);
        node_assert_1.default.strictEqual(config.sys.model.was, '@voxgig/model/model/.model-config/model-config.aon');
    });
    (0, node_test_1.test)('aontu-config-wins-over-legacy', async () => {
        const dir = GEN + '/ex-migrate-both';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(cdir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        await (0, promises_1.writeFile)(cdir + '/model-config.aon', 'sys: model: which: aon\n');
        await (0, promises_1.writeFile)(cdir + '/model-config.aontu', 'sys: model: which: aontu\n');
        const model = new model_1.Model({
            fs: node_fs_1.default, path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, errtext(br.errs));
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aon', 'utf8'), 'sys: model: which: aon\n');
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aontu', 'utf8'), 'sys: model: which: aontu\n');
        const config = JSON.parse(await (0, promises_1.readFile)(cdir + '/model-config.json', 'utf8'));
        node_assert_1.default.strictEqual(config.sys.model.which, 'aontu');
    });
    (0, node_test_1.test)('missing-config-is-created-as-aontu', async () => {
        const dir = GEN + '/ex-config-new';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir + '/model', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        const model = new model_1.Model({
            fs: node_fs_1.default, path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, errtext(br.errs));
        node_assert_1.default.ok((await (0, promises_1.readFile)(cdir + '/model-config.aontu', 'utf8')).includes('@"@voxgig/model/model/.model-config/model-config.aontu"'));
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aon'), false);
    });
    // A dry run migrates in memory: the build uses the migrated config and
    // nothing on disk changes.
    (0, node_test_1.test)('dryrun-migrates-legacy-config-in-memory', async () => {
        const dir = GEN + '/ex-migrate-dry';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(cdir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        await (0, promises_1.writeFile)(cdir + '/local.aontu', 'sys: model: local: true\n');
        await (0, promises_1.writeFile)(cdir + '/model-config.aon', LEGACY_CONFIG);
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent', dryrun: true,
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'dry run did not build: ' + errtext(br.errs));
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aon', 'utf8'), LEGACY_CONFIG);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aontu'), false);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.json'), false);
        node_assert_1.default.strictEqual(model.config?.watch.build?.model.sys.model.local, true);
    });
    (0, node_test_1.test)('dryrun-creates-missing-config-in-memory', async () => {
        const dir = GEN + '/ex-config-dry';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(dir + '/model', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent', dryrun: true,
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, 'dry run did not build: ' + errtext(br.errs));
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(dir + '/model/.model-config'), false);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(dir + '/model/model.json'), false);
    });
    (0, node_test_1.test)('dryrun-config-is-served-back-by-resolved-path', () => {
        const at = GEN + '/ex-readback/model/.model-config/model-config.aontu';
        const fs = (0, config_1.readBack)(node_fs_1.default, GEN + '/ex-readback/model/x/../.model-config/model-config.aontu', () => 'x: 1\n');
        node_assert_1.default.strictEqual(fs.readFileSync(at, 'utf8'), 'x: 1\n');
        node_assert_1.default.strictEqual(String(fs.readFileSync(node_path_1.default.resolve(at))), 'x: 1\n');
        node_assert_1.default.strictEqual(typeof fs.statSync(at).mtimeMs, 'number');
        node_assert_1.default.throws(() => fs.readFileSync(GEN + '/ex-readback/absent.aontu', 'utf8'));
    });
    (0, node_test_1.test)('dryrun-watch-starts-with-config-in-memory', async () => {
        const dir = GEN + '/ex-config-dry-watch';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(cdir, { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        await (0, promises_1.writeFile)(cdir + '/local.aontu', 'sys: model: local: true\n');
        await (0, promises_1.writeFile)(cdir + '/model-config.aon', LEGACY_CONFIG);
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent', dryrun: true,
        });
        try {
            const failed = await model.start();
            node_assert_1.default.strictEqual(failed, undefined, 'dry run did not start: ' + errtext(failed?.errs));
            node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aon', 'utf8'), LEGACY_CONFIG);
            node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aontu'), false);
        }
        finally {
            await model.stop();
        }
    });
    // A dry run keeps no snapshot of a legacy config: each config build
    // re-derives it from model-config.aon.
    (0, node_test_1.test)('dryrun-rerun-reads-legacy-config-edits', async () => {
        const { dir, cdir } = await flagProject('ex-dry-rerun');
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent', dryrun: true,
        });
        node_assert_1.default.ok((await model.run()).ok);
        node_assert_1.default.strictEqual(configFlag(model), 1);
        await editLater(cdir + '/model-config.aon', FLAG_CONFIG(2));
        const br = await model.run();
        node_assert_1.default.ok(br.ok, errtext(br.errs));
        node_assert_1.default.strictEqual(configFlag(model), 2);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aontu'), false);
    });
    (0, node_test_1.test)('dryrun-watch-rebuilds-on-legacy-config-edit', async () => {
        const { dir, cdir } = await flagProject('ex-dry-watch-edit');
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model',
            debug: 'silent', dryrun: true,
        });
        try {
            const failed = await model.start();
            node_assert_1.default.strictEqual(failed, undefined, errtext(failed?.errs));
            node_assert_1.default.strictEqual(configFlag(model), 1);
            await sleep(500);
            await editLater(cdir + '/model-config.aon', FLAG_CONFIG(2));
            for (let i = 0; i < 80 && 2 !== configFlag(model); i++) {
                await sleep(100);
            }
            node_assert_1.default.strictEqual(configFlag(model), 2);
            node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aontu'), false);
        }
        finally {
            await model.stop();
        }
    });
    // Only a missing legacy file means there is none. One that cannot be read
    // fails the config build, and no default is written over it.
    (0, node_test_1.test)('unreadable-legacy-config-fails-and-writes-nothing', async () => {
        const dir = GEN + '/ex-legacy-unreadable';
        const cdir = dir + '/model/.model-config';
        await (0, promises_1.rm)(dir, { recursive: true, force: true });
        await (0, promises_1.mkdir)(cdir + '/model-config.aon', { recursive: true });
        await (0, promises_1.writeFile)(dir + '/model/model.aontu', 'x: 1\n');
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model', debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.strictEqual(br.ok, false);
        node_assert_1.default.match(errtext(br.errs), /model config: cannot read .*model-config\.aon/);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(cdir + '/model-config.aontu'), false);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(dir + '/model/model.json'), false);
    });
    (0, node_test_1.test)('legacy-config-read-error-is-reported', async () => {
        const { cdir } = await flagProject('ex-legacy-eacces');
        const denied = {
            ...node_fs_1.default,
            readFileSync: (p, ...rest) => String(p).endsWith('.aon') ?
                (() => {
                    throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
                })() :
                node_fs_1.default.readFileSync(p, ...rest),
        };
        const prep = (0, config_1.prepareConfig)(denied, cdir, silentLog());
        node_assert_1.default.strictEqual(prep.err?.code, 'EACCES');
        node_assert_1.default.deepStrictEqual(node_fs_1.default.readdirSync(cdir).sort(), ['local.aontu', 'model-config.aon']);
    });
    // A write that fails part way leaves no model-config.aontu, which would
    // otherwise take precedence over the intact legacy file on the next run.
    (0, node_test_1.test)('failed-config-write-leaves-no-partial-file', async () => {
        const { dir, cdir } = await flagProject('ex-write-partial');
        const full = {
            ...node_fs_1.default,
            writeFileSync: (p, data) => {
                node_fs_1.default.writeFileSync(p, String(data).slice(0, 7));
                throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
            },
        };
        const prep = (0, config_1.prepareConfig)(full, cdir, silentLog());
        node_assert_1.default.strictEqual(prep.err?.code, 'ENOSPC');
        node_assert_1.default.deepStrictEqual(node_fs_1.default.readdirSync(cdir).sort(), ['local.aontu', 'model-config.aon']);
        node_assert_1.default.strictEqual(await (0, promises_1.readFile)(cdir + '/model-config.aon', 'utf8'), FLAG_CONFIG(1));
        const model = new model_1.Model({
            path: dir + '/model/model.aontu', base: dir + '/model', debug: 'silent',
        });
        const br = await model.run();
        node_assert_1.default.ok(br.ok, errtext(br.errs));
        node_assert_1.default.strictEqual(configFlag(model), 1);
        node_assert_1.default.deepStrictEqual(node_fs_1.default.readdirSync(cdir).sort(), ['local.aontu', 'model-config.aontu', 'model-config.json']);
    });
});
//# sourceMappingURL=extra.test.js.map