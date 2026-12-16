// Backwards-compatible entry point. The engine lives in server/conversion/.
export {
  getCapabilities,
  convertFile,
  getPlan,
  getCapabilitiesMeta,
  getGraphInfo,
  getSupportedTargets,
  supportsConversion,
  validateOutput,
} from './conversion/index.mjs';
