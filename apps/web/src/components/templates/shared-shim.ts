// Re-exports from @orchesh/shared for the template registry (FX4.1 shim, swapped in the FX3.1/3.2/4.1 integration).
// `OfficerPalette` is not exported by the shared package, so it is derived here from ENUMS.officerPalette.
import { ENUMS } from "@orchesh/shared";

export {
  ENUMS,
  TERMS,
  type StepMethod,
  type StepBy,
  type RunMode,
  type RunStatus,
  type RuleVerdict,
  type Template,
  type AvatarRole,
  type AvatarState,
} from "@orchesh/shared";

export type OfficerPalette = (typeof ENUMS.officerPalette)[number];
