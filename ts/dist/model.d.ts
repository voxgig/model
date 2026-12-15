import type { BuildResult, BuildSpec, ModelSpec, Log } from './types';
import { Config } from './config';
import { Watch } from './watch';
import { initModel } from './init';
declare class Model {
    config?: Config;
    build: BuildSpec;
    watch: Watch;
    trigger_model: boolean;
    log: Log;
    fs: any;
    constructor(mspec: ModelSpec);
    run(): Promise<BuildResult>;
    start(): Promise<BuildResult | undefined>;
    stop(): Promise<void>;
}
export { Model, BuildSpec, initModel, };
