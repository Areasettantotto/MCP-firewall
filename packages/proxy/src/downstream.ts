import { createAdapter } from "./adapters/registry.js";
import { downstreamId, downstreamTimeout } from "./config.js";

export const downstream = createAdapter(downstreamId, downstreamTimeout);
