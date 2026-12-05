/**
 * ============================================================================
 * FILE: lars_weather.js
 * MODULE: LARS-WG Style Stochastic Daily Weather & Climate Scenario Generator
 * ============================================================================
 * 
 * OVERVIEW:
 * A lightweight, zero-dependency stochastic weather generator inspired by the
 * Long Ashton Research Station Weather Generator (LARS-WG). Simulates daily
 * precipitation (Markov wet/dry spell persistence + heavy-tailed rainfall) and
 * serially correlated daily Tmax/Tmin conditioned on wet/dry days.
 * 
 * QUICK START:
 * 1. Include in HTML: <script src="lars_weather.js"></script>
 * 2. Instantiate:     const wg = new LARSWeatherGenerator(101);
 * 3. Simulate:        const climate = wg.simulate("singapore", 20, {
 *                       tempDeltaC: 2.5,
 *                       drySpellMultiplier: 1.2,
 *                       heatThresholdC: 35.0
 *                     });
 * 
 * API REFERENCE:
 * - new LARSWeatherGenerator(seed = 101)
 *   Creates a seeded weather generator with built-in monthly climate baselines.
 * 
 * - Built-in Region Presets (`wg.presets`):
 *   • "singapore"      : Changi/Tampines tropical urban baseline (default heat >= 35°C)
 *   • "arabica_brazil" : Minas Gerais coffee-belt baseline (default heat >= 30°C)
 * 
 * - wg.simulate(regionKey = "singapore", years = 10, deltas = {})
 *   • regionKey: "singapore" | "arabica_brazil"
 *   • years:     Integer number of synthetic years to generate (365 days/yr)
 *   • deltas:    Optional IPCC scenario perturbations:
 *                - tempDeltaC (number): Mean warming in °C (e.g., 1.5 or 3.2)
 *                - drySpellMultiplier (number): Scales dry persistence (e.g., 1.25)
 *                - rainIntensityMultiplier (number): Scales wet-day rainfall (e.g., 1.15)
 *                - heatThresholdC (number): Cutoff for counting extreme heat days
 *   • Returns:   {
 *                  region, years, deltas,
 *                  summary: {
 *                    avgAnnualHotDays,
 *                    maxConsecutiveDryDays,
 *                    avgAnnualRainMm,
 *                    avgAnnualHeavyStormDays
 *                  },
 *                  dailySeries: [ { year, month, dayOfYear, isWet, rainMm, tMax, tMin }, ... ]
 *                }
 * ============================================================================
 */

(function (global) {
  "use strict";

  class LARSWeatherGenerator {
    constructor(seed = 101) {
      this.initialSeed = seed;
      this.seed = seed;

      this.presets = {
        singapore: {
          name: "Singapore (Tropical Urban)",
          pWetGivenDry: [0.35, 0.28, 0.36, 0.45, 0.44, 0.40, 0.41, 0.42, 0.43, 0.48, 0.58, 0.55],
          pWetGivenWet: [0.58, 0.48, 0.54, 0.56, 0.54, 0.52, 0.53, 0.54, 0.55, 0.60, 0.68, 0.66],
          meanWetRainMm: [14.5, 11.2, 13.8, 13.5, 13.0, 11.8, 12.1, 12.5, 12.8, 14.0, 16.5, 18.2],
          tMaxDry: [31.2, 32.0, 32.5, 32.6, 32.4, 32.1, 31.8, 31.8, 31.9, 32.1, 31.4, 30.8],
          tMaxWet: [29.4, 30.1, 30.5, 30.6, 30.5, 30.3, 30.0, 30.0, 30.1, 30.2, 29.6, 29.0],
          tMinBase: [24.2, 24.5, 24.8, 25.2, 25.4, 25.3, 25.0, 24.9, 24.8, 24.7, 24.3, 24.0],
          tempStdDev: 0.9
        },
        arabica_brazil: {
          name: "Minas Gerais, Brazil (Arabica Belt)",
          pWetGivenDry: [0.48, 0.42, 0.36, 0.18, 0.10, 0.05, 0.04, 0.06, 0.16, 0.32, 0.45, 0.52],
          pWetGivenWet: [0.66, 0.60, 0.55, 0.38, 0.28, 0.20, 0.18, 0.22, 0.38, 0.52, 0.64, 0.68],
          meanWetRainMm: [16.0, 14.5, 12.8, 8.5, 6.2, 4.5, 4.0, 5.0, 8.8, 11.5, 14.2, 16.8],
          tMaxDry: [29.2, 29.6, 29.1, 27.8, 25.8, 24.8, 25.1, 27.2, 28.6, 29.0, 28.7, 28.8],
          tMaxWet: [26.5, 26.8, 26.4, 25.1, 23.2, 22.1, 22.4, 24.3, 25.6, 26.1, 26.0, 26.2],
          tMinBase: [18.5, 18.6, 18.0, 16.1, 13.4, 11.8, 11.6, 13.0, 15.2, 16.9, 17.7, 18.2],
          tempStdDev: 1.4
        }
      };
    }

    resetSeed(seed = this.initialSeed) {
      this.seed = seed;
    }

    random() {
      let t = (this.seed += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    normal(mean = 0, stdDev = 1) {
      let u1 = 0, u2 = 0;
      while (u1 === 0) u1 = this.random();
      while (u2 === 0) u2 = this.random();
      const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
      return mean + z * stdDev;
    }

    sampleRainfall(meanWetRain) {
      const u1 = Math.max(1e-6, this.random());
      const u2 = Math.max(1e-6, this.random());
      const scale = meanWetRain / 0.886;
      return scale * Math.pow(-Math.log(u1), 1.15) * (0.5 + u2);
    }

    simulate(regionKey = "singapore", years = 10, deltas = {}) {
      const base = this.presets[regionKey] || this.presets.singapore;
      const tempDeltaC = deltas.tempDeltaC ?? 0;
      const drySpellMult = deltas.drySpellMultiplier ?? 1.0;
      const rainIntMult = deltas.rainIntensityMultiplier ?? 1.0;
      const heatThresholdC = deltas.heatThresholdC ?? (regionKey === "arabica_brazil" ? 30.0 : 35.0);

      const daysPerMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
      const dailySeries = [];
      let isWet = false;
      let prevZMax = 0;
      let prevZMin = 0;

      let totalHotDays = 0;
      let maxConsecutiveDryDays = 0;
      let currentDrySpell = 0;
      let totalRainMm = 0;
      let heavyRainDays = 0;

      for (let y = 0; y < years; y++) {
        let dayOfYear = 0;
        for (let m = 0; m < 12; m++) {
          const pWD = Math.min(0.95, Math.max(0.01, base.pWetGivenDry[m] / drySpellMult));
          const pWW = Math.min(0.95, Math.max(0.05, base.pWetGivenWet[m]));

          for (let d = 0; d < daysPerMonth[m]; d++) {
            dayOfYear++;
            const pWet = isWet ? pWW : pWD;
            isWet = this.random() < pWet;

            let rainMm = 0;
            if (isWet) {
              rainMm = this.sampleRainfall(base.meanWetRainMm[m] * rainIntMult);
              totalRainMm += rainMm;
              if (rainMm > 50) heavyRainDays++;
              currentDrySpell = 0;
            } else {
              currentDrySpell++;
              if (currentDrySpell > maxConsecutiveDryDays) {
                maxConsecutiveDryDays = currentDrySpell;
              }
            }

            const zMax = 0.65 * prevZMax + Math.sqrt(1 - 0.65 * 0.65) * this.normal(0, 1);
            const zMin = 0.65 * prevZMin + Math.sqrt(1 - 0.65 * 0.65) * this.normal(0, 1);
            prevZMax = zMax;
            prevZMin = zMin;

            const meanTMax = (isWet ? base.tMaxWet[m] : base.tMaxDry[m]) + tempDeltaC;
            const meanTMin = base.tMinBase[m] + tempDeltaC * 0.9;

            const tMax = Number((meanTMax + zMax * base.tempStdDev).toFixed(1));
            const tMin = Number((Math.min(tMax - 1.5, meanTMin + zMin * (base.tempStdDev * 0.8))).toFixed(1));

            if (tMax >= heatThresholdC) totalHotDays++;

            dailySeries.push({
              year: y + 1,
              month: m + 1,
              dayOfYear,
              isWet,
              rainMm: Number(rainMm.toFixed(1)),
              tMax,
              tMin
            });
          }
        }
      }

      return {
        region: base.name,
        years,
        deltas: { tempDeltaC, drySpellMult, rainIntMult, heatThresholdC },
        summary: {
          avgAnnualHotDays: Number((totalHotDays / years).toFixed(1)),
          maxConsecutiveDryDays,
          avgAnnualRainMm: Math.round(totalRainMm / years),
          avgAnnualHeavyStormDays: Number((heavyRainDays / years).toFixed(1))
        },
        dailySeries
      };
    }
  }

  global.LARSWeatherGenerator = LARSWeatherGenerator;
})(window);
