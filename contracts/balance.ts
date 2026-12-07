// Shape of content/balance.json. All tunable numbers live there, never in code.

import type { Cloud, FactorySize, Profile, Wind } from './state';

export interface TierSpec {
  /** Peak / rated / max output in MW (battery: power in MW). */
  mw: number;
  /** Cost of reaching this tier: tier 1 = build price, tier 2/3 = upgrade price. */
  cost: number;
  buildHours: number;
}

export interface Balance {
  time: {
    ticksPerDay: 96;
    /** Real milliseconds per game day at 1x. */
    msPerDayAt1x: number;
  };
  towers: {
    tiers: [TierSpec & { reach: number }, TierSpec & { reach: number }, TierSpec & { reach: number }];
    mwPerWire: number;
    /** Max number of tower-to-tower links created on placement. */
    maxAutoLinks: number;
  };
  sources: {
    solar: { tiers: [TierSpec, TierSpec, TierSpec] };
    wind: { tiers: [TierSpec, TierSpec, TierSpec] };
    gas: { tiers: [TierSpec, TierSpec, TierSpec]; fuelEurPerMWh: number; co2tPerMWh: number };
    battery: { tiers: [TierSpec & { mwh: number }, TierSpec & { mwh: number }, TierSpec & { mwh: number }]; roundTrip: number };
  };
  factories: {
    peakMW: Record<FactorySize, number>;
    /** 24 values, fraction of peak demand for each hour 0..23. */
    profiles: Record<Profile, number[]>;
  };
  economy: {
    /** 24 values, EUR per MWh for each hour 0..23. */
    priceByHour: number[];
    /** Share of the price charged as penalty per undelivered MWh. */
    penaltyShare: number;
    demolishRefund: number;
    /** "Cash low" event fires when cash < this. */
    cashLowBelow: number;
  };
  weather: {
    cloudFactor: Record<Cloud, number>;
    windFactor: Record<Wind, number>;
    sunrise: number; // hour
    sunset: number;  // hour
  };
  cells: {
    coastWind: number;
    hillWind: number;
    hillSolar: number;
    nearForestWind: number;
    coastDistance: number;
    forestDistance: number;
  };
  thresholds: {
    /** A factory counts as unpowered when delivered < this share of demand. */
    poweredShare: number;
    /** An edge counts as saturated at load >= this. */
    saturatedLoad: number;
  };
}
