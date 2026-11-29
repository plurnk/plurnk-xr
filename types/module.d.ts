import type { ApplicationPort } from "@plurnk/plurnk-contracts/port";
import type { DaemonModule } from "@plurnk/plurnk-modules";

export interface XrCredentialFace {
    face(): unknown;
}

export interface XrModulePort {
    readonly registerHttpRoute: ApplicationPort["registerHttpRoute"];
    readonly credentials?: XrCredentialFace | null;
}

export interface XrHttpModuleSurface {
    readonly id: string;
    readonly path: string;
    readonly label: string;
    readonly glyph?: string;
}

export default function createModule(): DaemonModule<unknown, XrModulePort> & {
    readonly surfaces: readonly XrHttpModuleSurface[];
};
