/**
 * Adaptive concurrency controller for TVBox.
 * No hardcoded fixed worker count as "safe"; decisions based on measured resources.
 */
export function evaluateTvboxConcurrency({ baseline, current, runningCount, config }) {
  const cfg = {
    minAvailableMB: 300,
    maxLoadPerCpu: 1.0,
    maxSwapUsedMB: 64,
    minDiskFreeMB: 512,
    maxRunning: 4, // absolute ceiling, still resource-gated
    ...config
  };
  const reasons = [];
  const avail = current.availableMB ?? 0;
  const load1 = current.load1 ?? 999;
  const cpus = current.cpus ?? 1;
  const swapUsed = current.swapUsedMB ?? 0;
  const diskFree = current.diskFreeMB ?? 0;

  if (avail < cfg.minAvailableMB) reasons.push(`LOW_RAM:${avail}MB<${cfg.minAvailableMB}MB`);
  if (load1 > cpus * cfg.maxLoadPerCpu) reasons.push(`HIGH_LOAD:${load1}>${cpus * cfg.maxLoadPerCpu}`);
  if (swapUsed > cfg.maxSwapUsedMB) reasons.push(`SWAP_PRESSURE:${swapUsed}MB>${cfg.maxSwapUsedMB}MB`);
  if (diskFree < cfg.minDiskFreeMB) reasons.push(`LOW_DISK:${diskFree}MB<${cfg.minDiskFreeMB}MB`);

  const stable = reasons.length === 0;
  let recommended = runningCount;
  if (!stable) {
    recommended = Math.max(0, runningCount - 1); // reduce/pause intake
  } else if (runningCount < cfg.maxRunning) {
    // increase cautiously by 1 only when stable and no pressure signals
    const pressureMargin = avail >= cfg.minAvailableMB * 1.5 && load1 < cpus * 0.7;
    recommended = pressureMargin ? runningCount + 1 : runningCount;
  }
  recommended = Math.max(0, Math.min(recommended, cfg.maxRunning));
  if (!stable) recommended = Math.min(recommended, runningCount); // never increase when unstable
  return { stable, reasons, recommended, ceiling: cfg.maxRunning };
}
