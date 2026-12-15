"use strict";
/* Copyright © 2021-2025 Voxgig Ltd, MIT License. */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Watch = void 0;
const node_path_1 = __importDefault(require("node:path"));
const build_1 = require("./build");
const chokidar_1 = require("chokidar");
const node_fs_1 = require("node:fs");
const promises_1 = require("fs/promises");
class Watch {
    constructor(bspec, log) {
        // Actions such as apidef's validate build.spec against a closed shape.
        const { idle, ...wspec } = bspec;
        this.wspec = wspec;
        this.log = log;
        this.name = bspec.name || 'model';
        this.lastChangeTime = 0;
        this.runq = [];
        this.doneq = [];
        this.canons = [];
        this.canonPaths = new Set();
        this.intervalId = undefined;
        this.startTime = 0;
        this.lastChange = { path: '', when: 0 };
        this.lastTrigger = { path: '', when: 0 };
        this.running = false;
        this.lastrun = undefined;
        this.stopped = false;
        this.idle = idle || 111;
        this.mode = {
            mod: null == bspec.watch?.mod ? true : true == bspec.watch?.mod,
            add: true === bspec.watch?.add,
            rem: true === bspec.watch?.rem,
        };
    }
    ensureFSW() {
        if (!this.fsw) {
            // Starting to watch a file is not a change to it.
            this.fsw = new chokidar_1.FSWatcher({ ignoreInitial: true });
            const handleChange = this.handleChange.bind(this);
            if (this.mode.mod) {
                this.fsw.on('change', handleChange);
            }
            if (this.mode.add) {
                this.fsw.on('add', handleChange);
            }
            if (this.mode.rem) {
                this.fsw.on('unlink', handleChange);
            }
        }
        return this.fsw;
    }
    // Runs the initial build unless initial is false, then resolves once the
    // file watcher is listening, so a change made after that is seen.
    async start(initial = true) {
        this.stopped = false;
        this.startTime = Date.now();
        const br = initial ? await this.run(this.name, true, '<start>') : undefined;
        // A failed first build records no dependencies, so fixing the root file
        // must still rebuild.
        if (initial && 'string' === typeof this.wspec.path && (0, node_fs_1.existsSync)(this.wspec.path)) {
            await this.add(this.wspec.path);
        }
        if (this.stopped) {
            return br;
        }
        // The known paths are added in one call, so chokidar's single ready
        // event covers all of them. A closed watcher cannot be reopened, so a
        // restart gets a new one.
        const fresh = !this.fsw && 0 < this.canons.length;
        const fsw = this.ensureFSW();
        const ready = fresh ? this.listening(fsw) : undefined;
        if (fresh) {
            fsw.add(this.canons.map(canon => canon.path));
        }
        // Check if there have been no recent changes, if so, run build.
        this.intervalId = setInterval(() => {
            const now = Date.now();
            const idleDuration = now - this.lastChange.when;
            // Only trigger a build if there was an actual change
            const trigger = this.lastChange.when !== this.lastTrigger.when; // &&
            // this.lastChange.path !== this.lastTrigger.path
            if (trigger) {
                if (this.idle < idleDuration) {
                    this.lastTrigger.path = this.lastChange.path;
                    this.lastTrigger.when = this.lastChange.when;
                    const path = this.lastChange.path;
                    const canon = this.canon(path);
                    const entry = {
                        canon,
                        path,
                        start: now,
                        end: -1,
                    };
                    this.runq.push(entry);
                    // Defer builds to the event loop to keep idle checking separate.
                    setImmediate(this.drain.bind(this));
                }
            }
        }, (this.idle * 1.1 / 2) | 0);
        await ready;
        return br;
    }
    // Settles on chokidar's ready event, or when the watch stops first.
    listening(fsw) {
        return new Promise(resolve => {
            this.unready = resolve;
            fsw.once('ready', () => resolve());
        });
    }
    // If path is inside a watched folder, return folder as canonical reference.
    canon(path) {
        for (const canon of this.canons) {
            if (canon.isFolder && path.startsWith(canon.path)) {
                return canon.path;
            }
        }
        return path;
    }
    handleChange(path) {
        // Record most recent (last) changed path and time
        this.lastChange.path = path;
        this.lastChange.when = Date.now();
    }
    async drain() {
        // If already running, all items in queue will be drained from this.runq in the while loop
        if (this.running) {
            return;
        }
        this.running = true;
        let r;
        // While there are queued runs, run them sequentially
        while (r = this.runq.shift()) {
            let br = await this.run(this.name, true, r.canon);
            r.result = br;
            r.end = Date.now();
            this.doneq.push(r);
            this.lastrun = r;
        }
        this.running = false;
    }
    async add(path) {
        if (!node_path_1.default.isAbsolute(path)) {
            path = node_path_1.default.join(this.wspec.require || process.cwd(), path);
        }
        // Ignore if already added
        if (this.canonPaths.has(path)) {
            return;
        }
        const fileStat = await (0, promises_1.stat)(path);
        const canon = {
            path: path,
            isFolder: fileStat.isDirectory(),
            when: Date.now()
        };
        this.canons.push(canon);
        this.canonPaths.add(path);
        if (this.fsw && !this.stopped) {
            this.fsw.add(path);
        }
    }
    async update(br) {
        let build = br.build ? br.build() : undefined;
        if (build?.deps) {
            let files = [build.path, ...(build.ctx.state.local?.files || [])];
            for (const target of Object.keys(build.deps)) {
                files.push(...Object.keys(build.deps[target]));
            }
            for (const file of files) {
                // A dry run's in-memory config is not on disk to be watched.
                if ('string' === typeof file && '' !== file && build.opts.base !== file &&
                    (0, node_fs_1.existsSync)(file)) {
                    await this.add(file);
                }
            }
        }
    }
    async run(name, watch, trigger) {
        try {
            this.lastChangeTime = Date.now();
            this.log.info({
                point: 'build-start', last: this.lastChangeTime, watch: name,
                note: 'watch:' + name + ' last:' + new Date(this.lastChangeTime).toISOString()
            });
            this.log.info({
                point: 'build-trigger', trigger,
                note: 'watch:' + name + ' trigger:' + ('' + trigger).replace(process.cwd() + '/', '')
            });
            this.build = this.build || (0, build_1.makeBuild)(this.wspec, this.log);
            let rspec = { watch: true === watch };
            let br = await this.build.run(rspec);
            if (br.ok) {
                const deps = this.descDeps(br.build ? br.build().deps : undefined);
                this.log.debug({
                    point: 'deps', deps,
                    note: 'watch:' + name + ' deps:\n' + deps
                });
                const rootkeys = Object.keys(this.build.model).join(';');
                this.log.info({
                    point: 'root-keys', keys: rootkeys,
                    note: 'watch:' + name + ' keys: ' + rootkeys
                });
                if (watch) {
                    // There may be new files.
                    await this.update(br);
                }
                this.log.info({
                    point: 'build-end', watch: name,
                    note: 'watch:' + name + '\n',
                });
            }
            else {
                let errs = br.errs || [new Error('Unknown build error')];
                errs.filter(err => !err.__logged__).forEach((err) => {
                    this.log.error({
                        fail: 'build', point: 'run-build', build: this, err
                    });
                    err.__logged__ = true;
                });
            }
            this.last = br;
            return br;
        }
        catch (err) {
            if (!err.__logged__) {
                this.log.error({
                    fail: 'build', point: 'run-build', build: this, err
                });
                err.__logged__ = true;
            }
            let br = {
                ok: false,
                errs: [err],
                runlog: []
            };
            return br;
        }
    }
    async stop() {
        this.stopped = true;
        this.unready?.();
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = undefined;
        }
        if (this.fsw) {
            const fsw = this.fsw;
            this.fsw = undefined;
            await fsw.close();
        }
    }
    descDeps(deps) {
        if (null == deps) {
            return '';
        }
        let cwd = process.cwd();
        let desc = [];
        for (let entryPath of Object.keys(deps)) {
            desc.push('  ' + entryPath);
            for (let depPath of Object.keys(deps[entryPath])) {
                depPath = depPath.replace(cwd, '.');
                desc.push('    ' + depPath);
            }
        }
        return desc.join('\n');
    }
}
exports.Watch = Watch;
//# sourceMappingURL=watch.js.map