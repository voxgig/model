"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.local_producer = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const path_1 = __importDefault(require("path"));
const ORDERING_SPLIT_RE = /\s*,+\s*/;
// Go sorts strings by byte; Object.keys puts integer-like keys first.
function byteOrder(a, b) {
    return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
// Modification time of each action file when it was last required.
const LOADED = new Map();
// Without this, the require cache serves an edited action unchanged for the
// life of the process.
function loadAction(actionpath) {
    const file = require.resolve(actionpath);
    const stamp = node_fs_1.default.statSync(file).mtimeMs;
    if (LOADED.has(file) && LOADED.get(file) !== stamp) {
        delete require.cache[file];
    }
    LOADED.set(file, stamp);
    return { file, action: require(file) };
}
// Runs any producers local to the repo.
const local_producer = async (build, ctx) => {
    ctx.state.local = (ctx.state.local || {});
    let actionDefs = ctx.state.local.actionDefs;
    if (null == actionDefs) {
        actionDefs = ctx.state.local.actionDefs = [];
        const files = ctx.state.local.files = [];
        let root = path_1.default.resolve(build.path, '..', '..');
        let configBuildResult = build.use.config?.watch?.last;
        let configBuild = configBuildResult?.build();
        let config = configBuild?.model || {};
        let actions = config.sys?.model?.action ||
            // NOTE: backwards compat
            config.sys?.model?.builders ||
            {};
        // The package's base config defaults order.action to '', which means
        // no order was given.
        let ordering = (config.sys?.model?.order?.action || '')
            .split(ORDERING_SPLIT_RE).filter((n) => '' != n);
        if (0 === ordering.length) {
            ordering = Object.keys(actions).sort(byteOrder);
        }
        // load actions
        for (let name of ordering) {
            let actiondef = actions[name];
            if (null == actiondef) {
                throw new Error('Unknown model action "' + name +
                    '" referenced in sys.model.order.action');
            }
            if (null == actiondef.load) {
                throw new Error('Model action "' + name + '" is missing a "load" path');
            }
            let actionpath = path_1.default.join(root, actiondef.load);
            let { file, action } = loadAction(actionpath);
            files.push(file);
            if (action instanceof Promise) {
                action = await action;
            }
            const step = action.step || 'post';
            actionDefs.push({ name, actiondef, action, step });
        }
    }
    const runActionDefs = actionDefs.filter((ad) => ctx.step === ad.step || 'all' === ad.step);
    build.log.info({
        point: ctx.step + '-actions', step: ctx.step, actions: runActionDefs,
        note: runActionDefs.map((ad) => ad.name).join(';')
    });
    let ok = true;
    let areslog = [];
    let reload = false;
    const errs = [];
    for (let actionDef of runActionDefs) {
        try {
            let ares = await actionDef.action(build.model, build, ctx);
            ok = ok && (null == ares || !!ares.ok);
            reload = reload || ares?.reload;
            areslog.push(ares);
            if (!ok) {
                errs.push(actionFailure(actionDef.name, ares));
                build.errs.push(...errs);
                break;
            }
        }
        catch (err) {
            if (!err.__logged__) {
                build.log.error({
                    point: ctx.step + '-action', step: ctx.step, action: actionDef,
                    note: actionDef.name,
                    err
                });
                err.__logged__ = true;
            }
            throw err;
        }
    }
    let pr = {
        ok,
        reload,
        name: 'local',
        step: ctx.step,
        active: true,
        errs,
        runlog: []
    };
    return pr;
};
exports.local_producer = local_producer;
function actionFailure(name, ares) {
    const why = null == ares.why ? undefined : String(ares.why);
    const cause = ares.err;
    const detail = [why, null == cause ? undefined : String(cause?.message ?? cause)]
        .filter(part => null != part && '' !== part);
    const err = new Error('Model action "' + name + '" returned ok: false' +
        (0 < detail.length ? ': ' + detail.join(': ') : ''));
    err.action = name;
    if (null != why) {
        err.why = why;
    }
    if (null != cause) {
        err.cause = cause;
    }
    return err;
}
//# sourceMappingURL=local.js.map