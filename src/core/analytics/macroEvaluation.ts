import {
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorEvaluationSchema,
  MacroPulseSummarySchema,
  type MacroAssetPillar,
  type MacroDirection,
  type MacroImpactStance,
  type MacroIndicatorDefinition,
  type MacroIndicatorEvaluation,
  type MacroIndicatorId,
  type MacroPillarPulse,
  type MacroPulseStanceLabel,
  type MacroPulseSummary,
  type MacroPulseWeight,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import { formatMacroDelta, formatMacroValue } from './macroMetrics';

const DEADBAND_BY_ID: Record<MacroIndicatorId, number> = {
  CPI_YOY: 0.1,
  CORE_PCE_YOY: 0.1,
  PPI_YOY: 0.1,
  UNEMPLOYMENT_RATE: 0.1,
  NONFARM_PAYROLLS_MOM: 20,
  INITIAL_JOBLESS_CLAIMS: 8,
  FED_FUNDS_RATE: 0.05,
  TREASURY_10Y: 0.05,
  YIELD_SPREAD_10Y2Y: 0.05,
  REAL_GDP_GROWTH: 0.2,
  RETAIL_SALES_MOM: 0.15,
  CONSUMER_SENTIMENT: 1.5,
};

interface RuleOutcome {
  regimeLabel: string;
  levelNote: string;
  impacts: {
    stocks: MacroImpactStance;
    usd: MacroImpactStance;
    bonds: MacroImpactStance;
  };
  takeaway: string;
}

function classifyDirection(
  delta: number | null,
  deadband: number
): MacroDirection {
  // Small epsilon prevents IEEE-754 subtraction artifacts (e.g. 4.55 - 4.5 = 0.0499999999999998)
  // from misclassifying an exact deadband boundary move as 'flat'.
  if (delta === null || Math.abs(delta) < deadband - 1e-9) {
    return 'flat';
  }
  return delta > 0 ? 'rising' : 'falling';
}

function formatDeadbandThreshold(
  definition: MacroIndicatorDefinition,
  deadband: number
): string {
  switch (definition.unit) {
    case 'percent':
    case 'percentage_points':
      return `${deadband} pp`;
    case 'thousands':
    case 'thousands_count':
      return `${deadband}K`;
    case 'index':
      return `${deadband} pts`;
    case 'millions':
      return `${deadband}M`;
  }
}

function formatDeltaClause(
  delta: number | null,
  definition: MacroIndicatorDefinition,
  deadband: number,
  direction: MacroDirection
): string {
  if (delta === null) {
    return 'no prior reading';
  }
  const deltaText = formatMacroDelta(delta, definition.unit, definition.decimals);
  const deadbandText = formatDeadbandThreshold(definition, deadband);

  if (direction === 'flat') {
    return `Δ ${deltaText} (|Δ| < ${deadbandText} deadband)`;
  }
  if (direction === 'rising') {
    return `Δ ${deltaText} (≥ +${deadbandText} deadband)`;
  }
  return `Δ ${deltaText} (≤ -${deadbandText} deadband)`;
}

function evaluateInflationRule(
  actual: number,
  dir: MacroDirection
): RuleOutcome {
  if (actual > 2.2 && dir === 'rising') {
    return {
      regimeLabel: 'Re-accelerating',
      levelNote: '> 2.2% target',
      impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'headwind' },
      takeaway:
        'Hotter inflation keeps Fed hawkish — pressures stocks & bonds, lifts USD.',
    };
  }
  if (actual > 2.2 && dir === 'falling') {
    return {
      regimeLabel: 'Disinflation',
      levelNote: '> 2.2% target',
      impacts: { stocks: 'tailwind', usd: 'headwind', bonds: 'tailwind' },
      takeaway:
        'Cooling inflation opens room for rate cuts — tailwind for stocks & bonds.',
    };
  }
  if (actual > 2.2 && dir === 'flat') {
    return {
      regimeLabel: 'Sticky Above 2%',
      levelNote: '> 2.2% target',
      impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'headwind' },
      takeaway:
        'Inflation stuck above 2% target — limits Fed easing and supports USD.',
    };
  }
  if (actual < 1.0 && dir !== 'rising') {
    return {
      regimeLabel: 'Deflation Risk',
      levelNote: '< 1.0% floor',
      impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
      takeaway:
        'Very low inflation flags weak demand — safe-haven tailwind for bonds.',
    };
  }
  if (actual > 1.8 && dir === 'rising') {
    return {
      regimeLabel: 'Ticking Up',
      levelNote: '> 1.8% near target',
      impacts: { stocks: 'neutral', usd: 'tailwind', bonds: 'headwind' },
      takeaway:
        'Inflation edging up near 2% target — mild lift to yields and USD.',
    };
  }
  return {
    regimeLabel: 'Near Target',
    levelNote: '1.0%–2.2% target zone',
    impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'tailwind' },
    takeaway:
      'Inflation aligned with 2% goal — constructive backdrop for risk assets.',
  };
}

function evaluateRuleByIndicator(
  indicatorId: MacroIndicatorId,
  actual: number,
  previous: number | null,
  dir: MacroDirection
): RuleOutcome {
  switch (indicatorId) {
    case 'CPI_YOY':
    case 'CORE_PCE_YOY':
    case 'PPI_YOY':
      return evaluateInflationRule(actual, dir);

    case 'UNEMPLOYMENT_RATE':
      if (actual >= 4.8 || (actual >= 4.3 && dir === 'rising')) {
        return {
          regimeLabel: 'Labor Softening',
          levelNote: actual >= 4.8 ? '≥ 4.8% threshold' : '≥ 4.3% & rising',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Rising joblessness signals downturn risk — hurts stocks & USD, bids bonds.',
        };
      }
      if (dir === 'falling' && actual < 4.8) {
        return {
          regimeLabel: 'Tightening Labor',
          levelNote: '< 4.8% threshold',
          impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Falling unemployment shows resilient hiring — supports stocks & USD.',
        };
      }
      if (dir === 'rising' && actual < 4.3) {
        return {
          regimeLabel: 'Mild Cooling',
          levelNote: '< 4.3% tight labor',
          impacts: { stocks: 'neutral', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Slight uptick from tight labor eases wage heat — mild bond tailwind.',
        };
      }
      return {
        regimeLabel: 'Steady Labor',
        levelNote: '< 4.8% steady',
        impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Stable unemployment supports household income without overheating.',
      };

    case 'NONFARM_PAYROLLS_MOM':
      if (actual < 0) {
        return {
          regimeLabel: 'Job Losses',
          levelNote: '< 0K contraction',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Net job contraction flags recession risk — bearish stocks & USD, bids bonds.',
        };
      }
      if (actual < 100) {
        return {
          regimeLabel: 'Slow Hiring',
          levelNote: '< 100K threshold',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Sub-100K job gains signal cooling economy — favors bonds over USD.',
        };
      }
      if (actual > 250 && dir === 'rising') {
        return {
          regimeLabel: 'Hot Hiring',
          levelNote: '> 250K & rising',
          impacts: { stocks: 'neutral', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Surging payrolls lift USD & yields, but risk keeping Fed hawkish.',
        };
      }
      if (dir === 'falling') {
        return {
          regimeLabel: 'Moderating Jobs',
          levelNote: '≥ 100K cooling',
          impacts: { stocks: 'tailwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Healthy but cooling job growth — Goldilocks balance for stocks & bonds.',
        };
      }
      return {
        regimeLabel: 'Solid Hiring',
        levelNote: '≥ 100K firm',
        impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
        takeaway:
          'Solid job creation backs earnings & USD while lifting Treasury yields.',
      };

    case 'INITIAL_JOBLESS_CLAIMS':
      if (actual >= 300 || (actual >= 250 && dir === 'rising')) {
        return {
          regimeLabel: 'Layoff Spike',
          levelNote: actual >= 300 ? '≥ 300K threshold' : '≥ 250K & rising',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Elevated jobless claims warn of rising layoffs — safe-haven bid for bonds.',
        };
      }
      if (actual < 250 && dir === 'falling') {
        return {
          regimeLabel: 'Low Layoffs',
          levelNote: '< 250K watch',
          impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Declining weekly claims confirm firm labor demand — supports stocks & USD.',
        };
      }
      if (actual < 250 && dir === 'rising') {
        return {
          regimeLabel: 'Claims Edging Up',
          levelNote: '< 250K watch',
          impacts: { stocks: 'neutral', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Claims rising within healthy range — eases wage heat, supports bonds.',
        };
      }
      return {
        regimeLabel: 'Steady Claims',
        levelNote: '< 300K contained',
        impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Contained weekly layoffs keep consumer income momentum steady.',
      };

    case 'FED_FUNDS_RATE':
      if (dir === 'rising') {
        return {
          regimeLabel: 'Rate Hike',
          levelNote: 'policy tightening',
          impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Higher Fed policy rate tightens liquidity — lifts USD, pressures stocks & bonds.',
        };
      }
      if (dir === 'falling') {
        return {
          regimeLabel: 'Rate Cut',
          levelNote: 'policy easing',
          impacts: { stocks: 'tailwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Fed easing lowers borrowing costs — tailwind for stocks & bonds, softer USD.',
        };
      }
      if (actual >= 4.0) {
        return {
          regimeLabel: 'Restrictive Hold',
          levelNote: '≥ 4.0% restrictive',
          impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'neutral' },
          takeaway:
            'Rate held in restrictive territory — sustains USD yield advantage.',
        };
      }
      if (actual < 2.0) {
        return {
          regimeLabel: 'Accommodative Hold',
          levelNote: '< 2.0% accommodative',
          impacts: { stocks: 'tailwind', usd: 'headwind', bonds: 'neutral' },
          takeaway:
            'Low policy rate keeps financial conditions loose — supports equities.',
        };
      }
      return {
        regimeLabel: 'Neutral Hold',
        levelNote: '2.0%–4.0% neutral',
        impacts: { stocks: 'neutral', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Fed on hold near neutral — minimal policy surprise across markets.',
      };

    case 'TREASURY_10Y':
      if (dir === 'rising') {
        return {
          regimeLabel: 'Yields Rising',
          levelNote: 'discount rate rising',
          impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Rising 10Y yield lifts discount rates & USD while pressuring bond prices.',
        };
      }
      if (dir === 'falling') {
        return {
          regimeLabel: 'Yields Easing',
          levelNote: 'discount rate easing',
          impacts: { stocks: 'tailwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Falling 10Y yield eases equity valuation pressure & boosts bond prices.',
        };
      }
      if (actual >= 4.5) {
        return {
          regimeLabel: 'Elevated Yield',
          levelNote: '≥ 4.5% elevated',
          impacts: { stocks: 'headwind', usd: 'tailwind', bonds: 'neutral' },
          takeaway:
            '10Y yield stuck above 4.5% — ongoing valuation headwind for stocks.',
        };
      }
      return {
        regimeLabel: 'Stable Yield',
        levelNote: '< 4.5% contained',
        impacts: { stocks: 'neutral', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Contained 10Y yield keeps cross-asset discount rates steady.',
      };

    case 'YIELD_SPREAD_10Y2Y':
      if (actual < 0 && dir === 'falling') {
        return {
          regimeLabel: 'Deepening Inversion',
          levelNote: '< 0% inverted',
          impacts: { stocks: 'headwind', usd: 'neutral', bonds: 'tailwind' },
          takeaway:
            'Deepening curve inversion flashes recession warning — favors long Treasuries.',
        };
      }
      if (actual < 0) {
        return {
          regimeLabel: 'Inverted Curve',
          levelNote: '< 0% inverted',
          impacts: { stocks: 'headwind', usd: 'neutral', bonds: 'tailwind' },
          takeaway:
            'Inverted 10Y–2Y curve signals tight policy & late-cycle caution for stocks.',
        };
      }
      if (previous !== null && previous < 0) {
        return {
          regimeLabel: 'Un-inverting',
          levelNote: 'prior < 0% → ≥ 0%',
          impacts: { stocks: 'neutral', usd: 'neutral', bonds: 'neutral' },
          takeaway:
            'Curve crossing back above 0% — watch labor data closely for cycle turn.',
        };
      }
      if (dir === 'rising') {
        return {
          regimeLabel: 'Steepening Curve',
          levelNote: '≥ 0% steepening',
          impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Positive steepening curve reflects expansion — favors stocks over bonds.',
        };
      }
      return {
        regimeLabel: 'Positive Curve',
        levelNote: '≥ 0% normal slope',
        impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Normal upward-sloping yield curve supports credit creation & equities.',
      };

    case 'REAL_GDP_GROWTH':
      if (actual < 0) {
        return {
          regimeLabel: 'Contraction',
          levelNote: '< 0% contraction',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Negative real GDP signals economic contraction — hurts stocks & USD, bids bonds.',
        };
      }
      if (actual < 1.5) {
        return {
          regimeLabel: 'Sluggish Growth',
          levelNote: '< 1.5% stall zone',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Sub-1.5% growth signals stall-speed risk — favors defensive bonds.',
        };
      }
      if (dir === 'falling') {
        return {
          regimeLabel: 'Moderating Growth',
          levelNote: '≥ 1.5% moderating',
          impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'tailwind' },
          takeaway:
            'Solid expansion cooling gently — constructive soft-landing backdrop.',
        };
      }
      return {
        regimeLabel: 'Expansion',
        levelNote: '≥ 1.5% expansion',
        impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
        takeaway:
          'Healthy GDP growth backs corporate earnings & USD while pressuring bonds.',
      };

    case 'RETAIL_SALES_MOM':
      if (actual < -0.15) {
        return {
          regimeLabel: 'Spending Drop',
          levelNote: '< -0.15% contraction',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Contracting retail sales signal weak demand — bids bonds, pressures USD.',
        };
      }
      if (actual >= 0.3 && dir !== 'falling') {
        return {
          regimeLabel: 'Strong Consumer',
          levelNote: '≥ +0.3% brisk',
          impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Brisk retail spending powers GDP — bullish stocks & USD, lifts yields.',
        };
      }
      if (actual >= 0 && dir === 'falling') {
        return {
          regimeLabel: 'Cooling Spending',
          levelNote: '≥ 0% slowing',
          impacts: { stocks: 'neutral', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Positive but slower spending eases inflation heat — supportive for bonds.',
        };
      }
      return {
        regimeLabel: 'Steady Consumer',
        levelNote: 'steady spending',
        impacts: { stocks: 'tailwind', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Modest retail growth keeps consumption steady without overheating.',
      };

    case 'CONSUMER_SENTIMENT':
      if (actual < 65 && dir !== 'rising') {
        return {
          regimeLabel: 'Weak Confidence',
          levelNote: '< 65 depressed',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Depressed consumer mood clouds spending outlook — defensive bid for bonds.',
        };
      }
      if (dir === 'rising') {
        return {
          regimeLabel: 'Improving Mood',
          levelNote: 'improving sentiment',
          impacts: { stocks: 'tailwind', usd: 'tailwind', bonds: 'headwind' },
          takeaway:
            'Rising household optimism supports discretionary spending & risk appetite.',
        };
      }
      if (dir === 'falling') {
        return {
          regimeLabel: 'Fading Mood',
          levelNote: 'cooling sentiment',
          impacts: { stocks: 'headwind', usd: 'headwind', bonds: 'tailwind' },
          takeaway:
            'Slipping consumer sentiment signals cautious spending — mild bond tailwind.',
        };
      }
      return {
        regimeLabel: 'Steady Mood',
        levelNote: '≥ 65 steady',
        impacts: { stocks: 'neutral', usd: 'neutral', bonds: 'neutral' },
        takeaway:
          'Stable household sentiment implies unchanged consumption momentum.',
      };
  }
}

/**
 * Deterministically evaluates a macro indicator snapshot into regime,
 * asset-class impacts (Stocks / USD / Bonds), takeaway, and ruleTrace.
 */
export function evaluateMacroIndicator(
  definition: MacroIndicatorDefinition,
  snapshot: MacroSeriesSnapshot
): MacroIndicatorEvaluation {
  const deadband = DEADBAND_BY_ID[definition.id];
  const direction = classifyDirection(snapshot.delta, deadband);
  const actual = snapshot.latest.value;
  const previous = snapshot.previous?.value ?? null;

  const outcome = evaluateRuleByIndicator(
    definition.id,
    actual,
    previous,
    direction
  );

  const actualFormatted = formatMacroValue(
    actual,
    definition.unit,
    definition.decimals
  );
  const deltaClause = formatDeltaClause(
    snapshot.delta,
    definition,
    deadband,
    direction
  );
  const ruleTrace = `${definition.shortName} ${actualFormatted} (${outcome.levelNote}) · ${deltaClause} → ${outcome.regimeLabel}`;

  return MacroIndicatorEvaluationSchema.parse({
    indicatorId: definition.id,
    weight: definition.pulseWeight,
    direction,
    regimeLabel: outcome.regimeLabel,
    impacts: outcome.impacts,
    takeaway: outcome.takeaway,
    ruleTrace,
  });
}

const PILLAR_LABELS: Record<MacroAssetPillar, string> = {
  stocks: 'Equities (Stocks)',
  usd: 'USD',
  bonds: 'Bonds',
};

function classifyPulseStance(ratio: number): {
  stance: MacroPulseStanceLabel;
  tone: 'bullish' | 'neutral' | 'bearish';
} {
  if (ratio >= 0.35) {
    return { stance: 'Tailwind', tone: 'bullish' };
  }
  if (ratio >= 0.12) {
    return { stance: 'Mild Tailwind', tone: 'bullish' };
  }
  if (ratio <= -0.35) {
    return { stance: 'Headwind', tone: 'bearish' };
  }
  if (ratio <= -0.12) {
    return { stance: 'Mild Headwind', tone: 'bearish' };
  }
  return { stance: 'Mixed', tone: 'neutral' };
}

function joinDriverNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  return `${names[0]} & ${names[1]}`;
}

interface EvaluatedEntry {
  shortName: string;
  weight: MacroPulseWeight;
  evaluation: MacroIndicatorEvaluation;
  catalogOrder: number;
}

function buildPillarPulse(
  pillar: MacroAssetPillar,
  entries: readonly EvaluatedEntry[]
): MacroPillarPulse {
  if (entries.length === 0) {
    return {
      pillar,
      label: PILLAR_LABELS[pillar],
      stance: 'Mixed',
      tone: 'neutral',
      weightedScore: 0,
      maxWeight: 0,
      tailwindCount: 0,
      neutralCount: 0,
      headwindCount: 0,
      driverSummary: 'Awaiting macro releases',
    };
  }

  let weightedScore = 0;
  let maxWeight = 0;
  let tailwindCount = 0;
  let neutralCount = 0;
  let headwindCount = 0;

  const tailwindDrivers: EvaluatedEntry[] = [];
  const headwindDrivers: EvaluatedEntry[] = [];

  for (const entry of entries) {
    const impact = entry.evaluation.impacts[pillar];
    maxWeight += entry.weight;

    if (impact === 'tailwind') {
      weightedScore += entry.weight;
      tailwindCount += 1;
      tailwindDrivers.push(entry);
    } else if (impact === 'headwind') {
      weightedScore -= entry.weight;
      headwindCount += 1;
      headwindDrivers.push(entry);
    } else {
      neutralCount += 1;
    }
  }

  const byWeightDesc = (a: EvaluatedEntry, b: EvaluatedEntry) =>
    b.weight - a.weight || a.catalogOrder - b.catalogOrder;

  tailwindDrivers.sort(byWeightDesc);
  headwindDrivers.sort(byWeightDesc);

  const ratio = maxWeight > 0 ? weightedScore / maxWeight : 0;
  const { stance, tone } = classifyPulseStance(ratio);

  const topTailwinds = tailwindDrivers.slice(0, 2).map((e) => e.shortName);
  const topHeadwinds = headwindDrivers.slice(0, 2).map((e) => e.shortName);

  let driverSummary: string;
  if (tone === 'bullish' && topTailwinds.length > 0) {
    const offset = topHeadwinds[0];
    driverSummary = offset
      ? `Led by ${joinDriverNames(topTailwinds)}; offset by ${offset}`
      : `Led by ${joinDriverNames(topTailwinds)}`;
  } else if (tone === 'bearish' && topHeadwinds.length > 0) {
    const offset = topTailwinds[0];
    driverSummary = offset
      ? `Led by ${joinDriverNames(topHeadwinds)}; offset by ${offset}`
      : `Led by ${joinDriverNames(topHeadwinds)}`;
  } else if (topTailwinds.length > 0 && topHeadwinds.length > 0) {
    driverSummary = `Tailwinds (${topTailwinds[0]}) balanced by headwinds (${topHeadwinds[0]})`;
  } else if (topTailwinds.length > 0) {
    driverSummary = `Mild tailwinds (${joinDriverNames(topTailwinds)})`;
  } else if (topHeadwinds.length > 0) {
    driverSummary = `Mild headwinds (${joinDriverNames(topHeadwinds)})`;
  } else {
    driverSummary = 'Balanced neutral macro signals';
  }

  return {
    pillar,
    label: PILLAR_LABELS[pillar],
    stance,
    tone,
    weightedScore,
    maxWeight,
    tailwindCount,
    neutralCount,
    headwindCount,
    driverSummary,
  };
}

/**
 * Aggregates weighted Stocks, USD, and Bonds macro stance roll-ups across
 * all currently loaded indicator snapshots.
 */
export function computeMacroPulseSummary(
  seriesById: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>>
): MacroPulseSummary {
  const entries: EvaluatedEntry[] = [];
  let totalWeight = 0;

  MACRO_INDICATOR_CATALOG.forEach((def, idx) => {
    const snapshot = seriesById[def.id];
    if (!snapshot) return;
    const evaluation = evaluateMacroIndicator(def, snapshot);
    totalWeight += def.pulseWeight;
    entries.push({
      shortName: def.shortName,
      weight: def.pulseWeight,
      evaluation,
      catalogOrder: idx,
    });
  });

  return MacroPulseSummarySchema.parse({
    evaluatedCount: entries.length,
    totalWeight,
    pillars: {
      stocks: buildPillarPulse('stocks', entries),
      usd: buildPillarPulse('usd', entries),
      bonds: buildPillarPulse('bonds', entries),
    },
  });
}
