"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.snapshot_producer = exports.model_producer = void 0;
const path_1 = __importDefault(require("path"));
function jsonify(value, indent) {
    if (Array.isArray(value)) {
        if (0 === value.length) {
            return '[]';
        }
        const inner = indent + '  ';
        // Array.from visits holes (as undefined); map/join would skip them.
        return '[\n' +
            Array.from(value, (item) => inner + jsonify(item, inner)).join(',\n') +
            '\n' + indent + ']';
    }
    if (null != value && 'object' === typeof value) {
        if ('function' === typeof value.toJSON) {
            return jsonify(value.toJSON(), indent);
        }
        const keys = Object.keys(value)
            .filter((key) => {
            const item = value[key];
            return undefined !== item &&
                'function' !== typeof item && 'symbol' !== typeof item;
        })
            .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
        if (0 === keys.length) {
            return '{}';
        }
        const inner = indent + '  ';
        return '{\n' +
            keys.map((key) => inner + jstr(key) + ': ' + jsonify(value[key], inner))
                .join(',\n') +
            '\n' + indent + '}';
    }
    const scalar = jstr(value);
    return undefined === scalar ? 'null' : scalar;
}
function jstr(value) {
    const out = JSON.stringify(value);
    return undefined === out ? undefined :
        out.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
// Keyed by the run's context, not kept in ctx.state: an action is handed
// that state and could replace the text.
const SNAPSHOT = new WeakMap();
// Serializes the model before an action of the post phase can change the
// object it is handed. The model producer writes this text.
const snapshot_producer = async (build, ctx) => {
    if ('post' === ctx.step) {
        SNAPSHOT.set(ctx, jsonify(build.model, ''));
    }
    return {
        ok: true,
        name: 'snapshot',
        reload: false,
        step: ctx.step,
        active: true,
        errs: [],
        runlog: []
    };
};
exports.snapshot_producer = snapshot_producer;
// Builds the main model file, after unification.
const model_producer = async (build, ctx) => {
    let pr = {
        ok: true,
        name: 'model',
        reload: false,
        step: ctx.step,
        active: true,
        errs: [],
        runlog: []
    };
    if ('post' !== ctx.step) {
        return pr;
    }
    const held = SNAPSHOT.get(ctx);
    let json = null == held ? jsonify(build.model, '') : held;
    let filename = path_1.default.basename(build.path);
    let filenameparts = filename.match(/^(.*)\.[^.]+$/);
    if (filenameparts) {
        filename = filenameparts[1];
    }
    let file = build.opts.base + '/' + filename + '.json';
    // Skip write when output is unchanged — avoids mtime churn that would
    // invalidate caches (here and in downstream watchers).
    let existing;
    try {
        existing = build.fs.readFileSync(file, 'utf8');
    }
    catch { }
    if (existing === json) {
        build.log.debug({
            point: 'write-model-skip',
            path: file,
            note: file.replace(process.cwd(), '.') + ' (unchanged)'
        });
        return pr;
    }
    build.log.info({
        point: 'write-model',
        path: file,
        note: file.replace(process.cwd(), '.')
    });
    build.fs.mkdirSync(path_1.default.dirname(file), { recursive: true });
    build.fs.writeFileSync(file, json);
    return pr;
};
exports.model_producer = model_producer;
//# sourceMappingURL=model.js.map