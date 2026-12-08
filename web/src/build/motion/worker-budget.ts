// Estimated resident memory in MiB. Indexed searches reuse the parser allowance after file reads stop.
const ASSEMBLY_LANE_MIB = 352;
const ASSEMBLY_POOL_MIB = 1760;
const PARSE_POOL_MIB = 1280;
const PARSE_LANE_MIB = 128;
const SEARCH_LANE_MIB = 112;
const SEARCH_POOL_MIB = 448;
const DRAIN_POOL_MIB = 784;
const EDIT_POOL_MIB = 2272;

export function workerBudget(cores: number, batches: number) {
  const coresForWorkers = cores - 1; // Reserve one core for the page.
  const parseLimit = Math.min(batches, Math.floor(PARSE_POOL_MIB / PARSE_LANE_MIB));
  const focus = Math.min(coresForWorkers, parseLimit);
  // Parsing and assembly each start at the core allowance within their byte budgets.
  const parse = coresForWorkers < 2 ? 0 : focus;
  const assembly = Math.min(coresForWorkers, Math.floor(ASSEMBLY_POOL_MIB / ASSEMBLY_LANE_MIB));
  const search = Math.min(focus, Math.floor(SEARCH_POOL_MIB / SEARCH_LANE_MIB));
  // During the drain, use spare parser budget for indexed work alongside the assembly lanes.
  const drainMiB = Math.min(DRAIN_POOL_MIB, SEARCH_POOL_MIB + PARSE_POOL_MIB - PARSE_LANE_MIB * parse);
  const drainLimit = Math.floor(drainMiB / SEARCH_LANE_MIB);
  const drain = Math.min(coresForWorkers, drainLimit);
  const replacement = Math.min(
    coresForWorkers,
    batches,
    Math.floor((EDIT_POOL_MIB - search * SEARCH_LANE_MIB) / ASSEMBLY_LANE_MIB),
  );
  return { parse, parseLimit, assembly, search, drain, drainLimit, replacement, focus };
}
