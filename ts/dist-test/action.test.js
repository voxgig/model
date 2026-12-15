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
// A project with model/model.aontu, its config, and one module per action
// under build/. Each action records its name in RUNS.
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
});
//# sourceMappingURL=action.test.js.map