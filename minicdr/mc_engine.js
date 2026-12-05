/**
 * ============================================================================
 * FILE: mc_engine.js
 * MODULE: Modular Stochastic Monte Carlo Simulation Engine
 * ============================================================================
 * 
 * OVERVIEW:
 * A zero-dependency, deterministic Monte Carlo simulation engine designed for
 * sustainability systems modelling labs. Built to attach directly to `window`
 * so students can run local `file://` HTML/D3.js dashboards without CORS errors
 * or server setup.
 * 
 * QUICK START:
 * 1. Include in HTML: <script src="mc_engine.js"></script>
 * 2. Instantiate:     const mc = new MonteCarloEngine(42); // fixed seed
 * 3. Run generic sim: const res = mc.run(1000, paramSpecs, modelFn);
 *    OR built-in LCA: const lca = mc.runRecupStochasticLCA(2000, overrides);
 * 
 * API REFERENCE:
 * - new MonteCarloEngine(seed = 42)
 *   Creates a reproducible engine using a Mulberry32 PRNG.
 * 
 * - mc.resetSeed(seed)
 *   Resets the random number generator state for repeatable classroom grading.
 * 
 * - Probability Samplers:
 *   • mc.uniform(min, max)                  -> Float in [min, max]
 *   • mc.triangular(min, mode, max)         -> Float (best for literature ranges)
 *   • mc.normal(mean, stdDev, min, max)     -> Clamped Gaussian float
 * 
 * - mc.run(iterations, paramSpecs, modelFn, seed = null)
 *   • iterations: Number of runs (e.g., 1000)
 *   • paramSpecs: Object mapping variable names to sampler functions:
 *                 { lossRate: (mc) => mc.uniform(0.01, 0.15) }
 *   • modelFn:    Function taking sampled `inputs` and returning an object of
 *                 numeric outputs: (inputs) => ({ metricA: ..., metricB: ... })
 *   • Returns:    { iterations, summary, rawOutputs, samples }
 *                 Each key in `summary` contains:
 *                 { count, mean, stdDev, min, p5, p50, p95, max, bins[] }
 * 
 * - mc.runRecupStochasticLCA(iterations = 2000, overrides = {})
 *   Pre-calibrated Life Cycle Assessment (LCA) payback model for reusable cups.
 *   Returns standard `mc.run` output plus `failureProbability` (% of runs that
 *   never break even environmentally).
 * ============================================================================
 */

(function (global) {
  "use strict";

  class MonteCarloEngine {
    constructor(seed = 42) {
      this.initialSeed = seed;
      this.seed = seed;
    }

    resetSeed(seed = this.initialSeed) {
      this.seed = seed;
    }

    // Deterministic Mulberry32 PRNG (returns float in [0, 1))
    random() {
      let t = (this.seed += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    uniform(min, max) {
      return min + this.random() * (max - min);
    }

    triangular(min, mode, max) {
      if (min === max) return min;
      const u = this.random();
      const f = (mode - min) / (max - min);
      if (u < f) {
        return min + Math.sqrt(u * (max - min) * (mode - min));
      } else {
        return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
      }
    }

    normal(mean, stdDev, min = -Infinity, max = Infinity) {
      let u1 = 0, u2 = 0;
      while (u1 === 0) u1 = this.random();
      while (u2 === 0) u2 = this.random();
      const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
      const val = mean + z * stdDev;
      return Math.min(max, Math.max(min, val));
    }

    summarize(values, binCount = 20) {
      const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
      const n = valid.length;
      if (n === 0) {
        return { count: 0, mean: 0, stdDev: 0, p5: 0, p50: 0, p95: 0, min: 0, max: 0, bins: [] };
      }

      const sum = valid.reduce((acc, v) => acc + v, 0);
      const mean = sum / n;
      const variance = valid.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / n;
      const stdDev = Math.sqrt(variance);

      const percentile = (p) => {
        const idx = Math.min(n - 1, Math.max(0, Math.floor(p * n)));
        return valid[idx];
      };

      const min = valid[0];
      const max = valid[n - 1];
      const step = max > min ? (max - min) / binCount : 1;
      const bins = Array.from({ length: binCount }, (_, i) => ({
        x0: min + i * step,
        x1: min + (i + 1) * step,
        count: 0
      }));

      for (const v of valid) {
        const binIdx = max > min ? Math.min(binCount - 1, Math.floor((v - min) / step)) : 0;
        bins[binIdx].count += 1;
      }

      return {
        count: n,
        mean,
        stdDev,
        min,
        p5: percentile(0.05),
        p50: percentile(0.50),
        p95: percentile(0.95),
        max,
        bins
      };
    }

    run(iterations, paramSpecs, modelFn, seed = null) {
      if (seed !== null) this.resetSeed(seed);
      const rawOutputs = {};
      const samples = [];

      for (let i = 0; i < iterations; i++) {
        const inputs = {};
        for (const [key, sampler] of Object.entries(paramSpecs)) {
          inputs[key] = typeof sampler === "function" ? sampler(this) : sampler;
        }
        const result = modelFn(inputs);
        samples.push({ inputs, outputs: result });

        for (const [outKey, outVal] of Object.entries(result)) {
          if (!rawOutputs[outKey]) rawOutputs[outKey] = [];
          rawOutputs[outKey].push(outVal);
        }
      }

      const summary = {};
      for (const [outKey, arr] of Object.entries(rawOutputs)) {
        summary[outKey] = this.summarize(arr);
      }

      return { iterations, summary, rawOutputs, samples };
    }

    runRecupStochasticLCA(iterations = 2000, overrides = {}) {
      const defaults = {
        eMfg: (mc) => mc.triangular(830, 1070, 1250),
        eDisp: (mc) => mc.triangular(140, 153, 180),
        eWash: (mc) => mc.triangular(15, 35, 50),
        eTrans: (mc) => mc.triangular(0, 15, 25),
        attritionRate: (mc) => mc.normal(0.05, 0.03, 0, 0.25)
      };

      const specs = { ...defaults, ...overrides };
      let neverBreaksEvenCount = 0;

      const results = this.run(iterations, specs, (p) => {
        const netSavedPerCycle = p.eDisp - p.eWash - p.eTrans - p.attritionRate * p.eMfg;
        const breaksEven = netSavedPerCycle > 0;
        if (!breaksEven) neverBreaksEvenCount += 1;

        const paybackUses = breaksEven ? Math.min(500, p.eMfg / netSavedPerCycle) : 500;
        const expectedLifespan = p.attritionRate > 0 ? 1 / p.attritionRate : 1000;

        return {
          netSavedPerCycle,
          paybackUses,
          expectedLifespan,
          breaksEven: breaksEven ? 1 : 0
        };
      });

      results.failureProbability = (neverBreaksEvenCount / iterations) * 100;
      return results;
    }
  }

  global.MonteCarloEngine = MonteCarloEngine;
})(window);
