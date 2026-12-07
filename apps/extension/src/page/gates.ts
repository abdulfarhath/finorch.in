// B5.5 gate detector (R1). The rules live in @orchesh/snapshot (`scanGates`), shared with the resolver's act
// vetting so the detector, the executor guard and the server cannot drift. Pure TS: no DOM, no chrome.*.
export { gateOfControl, gateOfFacts, scanGates, type DetectedGate, type GateScan } from "@orchesh/snapshot";
