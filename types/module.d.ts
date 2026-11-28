import type { ApplicationPort } from "@plurnk/plurnk-contracts/port";
import type { DaemonModule } from "@plurnk/plurnk-modules";

export interface XrCredentialFace {
    face(): unknown;
}

export interface XrModulePort {
    readonly registerHttpRoute: ApplicationPort["registerHttpRoute"];
    readonly credentials?: XrCredentialFace | null;
}

export default function createModule(): DaemonModule<unknown, XrModulePort>;
