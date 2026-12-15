"use strict";
/* Copyright © 2021-2024 Voxgig Ltd, MIT License. */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeBuild = makeBuild;
const node_fs_1 = __importDefault(require("node:fs"));
const aontu_1 = require("aontu");
class BuildImpl {
    constructor(spec, log) {
        this.use = {};
        this.errs = [];
        // Signature of the last successful generate: path -> mtimeMs (-1 = missing).
        // When every tracked file still matches, resolveModel() reuses this.model.
        this.cacheSig = null;
        this.id = String(Math.random()).substring(3, 9);
        this.log = log;
        this.spec = spec;
        this.dryrun = !!spec.dryrun;
        this.args = spec.buildargs;
        this.fs = spec.fs;
        this.base = null == spec.base ? '' : spec.base;
        this.path = null == spec.path ? '' : spec.path;
        this.opts = {};
        this.ctx = { step: 'pre', watch: false, state: {} };
        if (null != spec.base) {
            this.opts.base = spec.base;
            this.opts.path = spec.path;
        }
        if (null != spec.require) {
            this.opts.require = spec.require;
        }
        this.pdef = spec.res || [];
        Object.assign(this.use, spec.use || {});
        this.deps = {};
        this.aontu = new aontu_1.Aontu();
        // Aontu comments are `#` only. The npm engine's jsonic parser also
        // enables `//` and `/* */` by default, which the Go engine does not
        // support — disable them so both implementations reject the same sources.
        this.aontu.lang.jsonic.options({
            comment: { def: { slash: null, multi: null } }
        });
    }
    async run(rspec) {
        let hasErr = false;
        let runlog = [];
        this.errs = [];
        this.ctx = { step: 'pre', state: {}, watch: rspec.watch };
        const plog = [];
        if (!hasErr) {
            runlog.push('model:initial');
            hasErr = await this.resolveModel();
        }
        let forceReload = false;
        if (!hasErr) {
            for (let producer of this.pdef) {
                try {
                    runlog.push('producer:pre:' + producer.build.name);
                    let pr = await producer.build(this, this.ctx);
                    forceReload = forceReload || pr.reload;
                    plog.push(pr);
                    if (!pr.ok) {
                        hasErr = true;
                        break;
                    }
                }
                catch (err) {
                    hasErr = true;
                    this.errs.push(err);
                    break;
                }
            }
        }
        const reload = forceReload && !hasErr;
        if (reload) {
            runlog.push('model:full');
            hasErr = await this.resolveModel();
        }
        if (!hasErr) {
            this.ctx.step = 'post';
            for (let producer of this.pdef) {
                try {
                    runlog.push('producer:post:' + producer.build.name);
                    let pr = await producer.build(this, this.ctx);
                    plog.push(pr);
                    if (!pr.ok) {
                        hasErr = true;
                        break;
                    }
                }
                catch (err) {
                    hasErr = true;
                    this.errs.push(err);
                    break;
                }
            }
        }
        const br = {
            build: () => this,
            ok: !hasErr,
            producers: plog,
            errs: this.errs,
            runlog
        };
        return br;
    }
    async resolveModel() {
        if (this.model && this.cacheSig && this.cacheHit()) {
            return false;
        }
        let hasErr = false;
        let src = '';
        if (!hasErr) {
            try {
                src = this.fs.readFileSync(this.path, 'utf8');
            }
            catch (err) {
                hasErr = true;
                this.errs.push(err);
            }
        }
        if (!hasErr) {
            // Collect this generation's errors into a fresh array. The option key
            // is `err` (not `errs`) — that is what aontu reads, and providing it
            // puts aontu in collect mode so model errors are gathered rather than
            // thrown. A per-call array avoids leaking errors into later builds.
            const modelErrs = [];
            this.opts.err = modelErrs;
            this.opts.deps = this.deps;
            // aontu reads an fs it is handed with POSIX paths, which a native
            // Windows path does not survive; error excerpts read through errfs.
            this.opts.fs = readsDisk(this.fs) ? undefined : this.fs;
            this.opts.errfs = this.fs;
            try {
                this.model = this.aontu.generate(src, this.opts);
            }
            catch (err) {
                // collect mode normally prevents throws, but guard the rare cases
                // (e.g. unresolved imports) so they surface as build errors.
                modelErrs.push(err);
            }
            if (0 < modelErrs.length) {
                hasErr = true;
                this.errs.push(...modelErrs.map(withMessage));
            }
        }
        this.cacheSig = hasErr ? null : this.snapshotSig();
        return hasErr;
    }
    // Collect mtimeMs for the root file and every file aontu recorded as a dep.
    snapshotSig() {
        const sig = new Map();
        sig.set(this.path, mtime(this.fs, this.path));
        for (const parent of Object.keys(this.deps)) {
            for (const child of Object.keys(this.deps[parent])) {
                if (!sig.has(child))
                    sig.set(child, mtime(this.fs, child));
            }
        }
        return sig;
    }
    cacheHit() {
        if (!this.cacheSig)
            return false;
        for (const [path, prev] of this.cacheSig) {
            if (mtime(this.fs, path) !== prev)
                return false;
        }
        return true;
    }
}
// aontu reports a model error as a NilVal, whose text is in msg.
function withMessage(err) {
    if (null != err && 'object' === typeof err &&
        'string' !== typeof err.message && 'string' === typeof err.msg) {
        Object.defineProperty(err, 'message', {
            value: err.msg, enumerable: false, configurable: true, writable: true,
        });
    }
    return err;
}
function mtime(fs, path) {
    try {
        return fs.statSync(path).mtimeMs;
    }
    catch {
        return -1;
    }
}
function readsDisk(fs) {
    return node_fs_1.default.readFileSync === fs.readFileSync &&
        node_fs_1.default.statSync === fs.statSync &&
        node_fs_1.default.existsSync === fs.existsSync;
}
function makeBuild(spec, log) {
    return new BuildImpl(spec, log);
}
//# sourceMappingURL=build.js.map