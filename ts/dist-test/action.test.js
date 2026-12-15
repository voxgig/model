"use strict";
/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_test_1 = require("node:test");
const node_assert_1 = __importDefault(require("node:assert"));
const model_1 = require("../dist/model");
const GEN = node_path_1.default.join(__dirname, '..', 'test', '_gen');
const RUNS = (globalThis.__actionRuns = []);
// A project with a model, its config, and one module per action under
// build/. Each action records its name in RUNS.
function project(name, config, actions, model = 'a: 1\n') {
    const dir = node_path_1.default.join(GEN, 'action-' + name);
    node_fs_1.default.rmSync(dir, { recursive: true, force: true });
    node_fs_1.default.mkdirSync(node_path_1.default.join(dir, 'model', '.model-config'), { recursive: true });
    node_fs_1.default.mkdirSync(node_path_1.default.join(dir, 'build'), { recursive: true });
    node_fs_1.default.writeFileSync(node_path_1.default.join(dir, 'model', 'model.aontu'), model);
    node_fs_1.default.writeFileSync(node_path_1.default.join(dir, 'model', '.model-config', 'model-config.aontu'), config);
    for (const [action, body] of Object.entries(actions)) {
        node_fs_1.default.writeFileSync(node_path_1.default.join(dir, 'build', action + '.js'), "const Path = require('node:path')\n" +
            'module.exports = async function (model, build, ctx) {\n' +
            '  globalThis.__actionRuns.push(' + JSON.stringify(action) + ')\n' +
            body + '\n' +
            '}\n');
    }
    return {
        dir,
        path: node_path_1.default.join(dir, 'model', 'model.aontu'),
        json: node_path_1.default.join(dir, 'model', 'model.json'),
    };
}
function declare(names) {
    return 'sys: model: action: {\n' +
        names.map(n => "  '" + n + "': load: 'build/" + n + "'\n").join('') + '}\n';
}
(0, node_test_1.describe)('action', () => {
    // aontu sorts map keys, so declaration order never reaches the producer.
    // Byte order is what Go's sort.Strings gives, and the package's base
    // config defaults order.action to '', which counts as no order.
    (0, node_test_1.test)('no-order-runs-in-name-order', async () => {
        const names = ['zeta', 'alpha', '10', '9'];
        const p = project('name-order', declare(names) + "sys: model: order: action: *''\n", Object.fromEntries(names.map(n => [n, 'return { ok: true }'])));
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['10', '9', 'alpha', 'zeta']);
    });
    (0, node_test_1.test)('order-action-sets-the-order', async () => {
        const names = ['zeta', 'alpha', 'mid'];
        const p = project('given-order', declare(names) +
            "sys: model: order: action: 'zeta, alpha,mid'\n", Object.fromEntries(names.map(n => [n, 'return { ok: true }'])));
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['zeta', 'alpha', 'mid']);
    });
    // A failed action names itself and its reason in errs, and stops the
    // actions after it.
    (0, node_test_1.test)('failed-action-is-recorded', async () => {
        const p = project('failed', declare(['first', 'gen', 'last']) +
            "sys: model: order: action: 'first,gen,last'\n", {
            first: 'return { ok: true }',
            gen: "return { ok: false, why: 'no definition', err: new Error('boom') }",
            last: 'return { ok: true }',
        });
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.strictEqual(br.ok, false);
        node_assert_1.default.deepStrictEqual(RUNS, ['first', 'gen']);
        node_assert_1.default.strictEqual(br.errs.length, 1);
        const err = br.errs[0];
        node_assert_1.default.strictEqual(err.message, 'Model action "gen" returned ok: false: no definition: boom');
        node_assert_1.default.strictEqual(err.action, 'gen');
        node_assert_1.default.strictEqual(err.why, 'no definition');
        node_assert_1.default.strictEqual(err.cause.message, 'boom');
        const producers = br.producers || [];
        node_assert_1.default.deepStrictEqual(producers[producers.length - 1].errs, [err]);
    });
    (0, node_test_1.test)('failed-action-without-a-reason-is-recorded', async () => {
        const p = project('failed-bare', declare(['gen']), { gen: 'return { ok: false }' });
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.strictEqual(br.ok, false);
        node_assert_1.default.deepStrictEqual(br.errs.map((e) => e.message), ['Model action "gen" returned ok: false']);
        node_assert_1.default.strictEqual(br.errs[0].why, undefined);
        node_assert_1.default.strictEqual(br.errs[0].cause, undefined);
    });
    (0, node_test_1.test)('failed-action-err-may-be-text', async () => {
        const p = project('failed-text', declare(['gen']), { gen: "return { ok: false, err: 'bad input', why: '' }" });
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.deepStrictEqual(br.errs.map((e) => e.message), ['Model action "gen" returned ok: false: bad input']);
    });
    // aontu reports a model error as a NilVal with its text in msg; the text
    // is also its message, which serialization does not see.
    (0, node_test_1.test)('model-error-text-is-its-message', async () => {
        const p = project('model-error', declare([]), {}, 'a: 1\na: 2\n');
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.strictEqual(br.ok, false);
        const err = br.errs[0];
        node_assert_1.default.strictEqual(typeof err.msg, 'string');
        node_assert_1.default.strictEqual(err.message, err.msg);
        node_assert_1.default.match(err.message, /scalar_value/);
        node_assert_1.default.ok(!Object.keys(err).includes('message'));
    });
    // The model file is written after the actions, so a failed action leaves
    // the previous model file in place, with or without a pre reload.
    (0, node_test_1.test)('failed-build-keeps-the-previous-model-file', async () => {
        const p = project('keep-model', declare(['pre', 'gen']), {
            pre: 'return { ok: true, reload: true }',
            gen: 'return { ok: 2 !== model.a, why: model.a === 2 ? "a is 2" : undefined }',
        });
        node_fs_1.default.appendFileSync(node_path_1.default.join(p.dir, 'build', 'pre.js'), "module.exports.step = 'pre'\n");
        let br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        const before = node_fs_1.default.readFileSync(p.json, 'utf8');
        node_assert_1.default.strictEqual(JSON.parse(before).a, 1);
        node_fs_1.default.writeFileSync(p.path, 'a: 2\n');
        br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.strictEqual(br.ok, false);
        node_assert_1.default.match(br.errs[0].message, /"gen" returned ok: false: a is 2/);
        node_assert_1.default.strictEqual(node_fs_1.default.readFileSync(p.json, 'utf8'), before);
        node_fs_1.default.writeFileSync(p.path, 'a: 3\n');
        br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.strictEqual(JSON.parse(node_fs_1.default.readFileSync(p.json, 'utf8')).a, 3);
    });
    // An action may change the model it is handed, and a later action sees
    // the change. The model file holds the model as resolved.
    (0, node_test_1.test)('model-file-holds-the-model-as-resolved', async () => {
        const p = project('as-resolved', declare(['mark', 'read']) +
            "sys: model: order: action: 'mark,read'\n", {
            mark: '  model.added = 1\n  delete model.a\n  model.b.c = 9\n  return { ok: true }',
            read: '  globalThis.__actionRuns.push(JSON.stringify(model))\n  return { ok: true }',
        }, 'a: 1\nb: c: 2\n');
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['mark', 'read', '{"b":{"c":9},"added":1}']);
        node_assert_1.default.strictEqual(node_fs_1.default.readFileSync(p.json, 'utf8'), '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}');
    });
    // The state actions share is not where the build keeps the model's text.
    (0, node_test_1.test)('build-state-cannot-replace-the-model-file', async () => {
        const p = project('state-snapshot', declare(['claim']), {
            claim: "  ctx.state.snapshot = 'not json'\n  return { ok: true }",
        });
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent' }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['claim']);
        node_assert_1.default.strictEqual(node_fs_1.default.readFileSync(p.json, 'utf8'), '{\n  "a": 1\n}');
    });
    // A dry run redirects build.fs to memory and nothing else: node:fs, held
    // by the action itself, still writes to disk.
    (0, node_test_1.test)('dryrun-redirects-build-fs-only', async () => {
        const writeFileSync = node_fs_1.default.writeFileSync;
        const p = project('dryrun-boundary', declare(['gen']), {
            gen: "const NodeFs = require('node:fs')\n" +
                "  const dir = Path.resolve(build.path, '..', '..')\n" +
                "  build.fs.writeFileSync(Path.join(dir, 'via-build-fs.txt'), 'x')\n" +
                "  NodeFs.writeFileSync(Path.join(dir, 'via-node-fs.txt'), 'x')\n" +
                "  globalThis.__actionRuns.push(build.dryrun)\n" +
                '  return { ok: true }',
        });
        RUNS.length = 0;
        const br = await new model_1.Model({ path: p.path, debug: 'silent', dryrun: true }).run();
        node_assert_1.default.ok(br.ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['gen', true]);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(node_path_1.default.join(p.dir, 'via-build-fs.txt')), false);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(node_path_1.default.join(p.dir, 'via-node-fs.txt')), true);
        node_assert_1.default.strictEqual(node_fs_1.default.existsSync(p.json), false);
        node_assert_1.default.strictEqual(node_fs_1.default.writeFileSync, writeFileSync);
    });
    // idle belongs to the watcher; actions validate build.spec against a
    // closed shape that has no such key.
    (0, node_test_1.test)('build-spec-carries-no-idle', async () => {
        const p = project('spec-keys', declare(['gen']), {
            gen: "globalThis.__actionRuns.push('idle' in build.spec)\n  return { ok: true }",
        });
        RUNS.length = 0;
        node_assert_1.default.ok((await new model_1.Model({ path: p.path, debug: 'silent' }).run()).ok);
        node_assert_1.default.ok((await new model_1.Model({ path: p.path, debug: 'silent', idle: 50 }).run()).ok);
        node_assert_1.default.deepStrictEqual(RUNS, ['gen', false, 'gen', false]);
    });
});
//# sourceMappingURL=action.test.js.map