// Helpers shared by the catalog router parts. Split out of src/routes/catalog.ts;
// every part registers its routes on the same Router instance so the mounted
// path and the route table are unchanged.
import { type Request } from 'express';
import { hasAdminAccess } from '../../core/session';
import { getSession } from '../../core/session';
import { minutesFromTime, roundMoney } from '../../core/values';
import {
  publicCatalogAddonDto,
  publicCatalogServiceDto,
  publicQuoteDto,
} from '../../lib/publicCatalog';

export const DEFAULT_MARKUP_PCT = 30;

export function markupPct(override: number | null | undefined) {
  return (override ?? DEFAULT_MARKUP_PCT) / 100;
}



/** Crew size: a positive whole number, or null when it is not specified. */
export function workerCount(value: any) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function rateType(value: any) {
  const s = typeof value === 'string' ? value.trim() : '';
  return s || null;
}

export async function isAdminRequest(req: Request) {
  const session = req.session || await getSession(req);
  return hasAdminAccess(session?.role);
}



/** Resolve the customer price before constructing a public catalogue DTO. */
export function sellPrice(service: any): number | null {
  if (service.pricing_strategy === 'flat') {
    const amount = Number(service.pricing_params?.amount);
    if (Number.isFinite(amount) && amount > 0) return amount;
  }
  if (service.pricing_strategy === 'custom_quote') return null;

  const cost = service.default_partner_cost !== null ? Number(service.default_partner_cost) : null;
  if (cost === null || Number.isNaN(cost)) return null;
  return Math.round(cost * (1 + markupPct(service.markup_pct_override)));
}

export function resolveHourlyRate(params: any, startTime: string) {
  const schedule = Array.isArray(params?.rate_schedule) ? params.rate_schedule : null;
  if (!schedule) {
    if (typeof params?.rate === 'number') return Number(params.rate);
    return null;
  }

  const startMin = minutesFromTime(startTime);
  if (startMin === null) return null;

  for (const window of schedule) {
    const s = minutesFromTime(window.start);
    const e = minutesFromTime(window.end);
    if (s === null || e === null) continue;
    if (startMin >= s && startMin < e) return Number(window.rate);
  }

  return null;
}

export function computeBaseCost(rule: any, durationHours: number, partySize: number, startTime: string) {
  const { strategy, params } = rule;
  let rate = 0;
  let cost = 0;

  switch (strategy) {
    case 'hourly': {
      rate = resolveHourlyRate(params, startTime) ?? 0;
      cost = roundMoney(rate * durationHours);
      break;
    }
    case 'per_unit': {
      rate = Number(params?.rate ?? 0);
      cost = roundMoney(rate * partySize);
      break;
    }
    case 'flat': {
      cost = roundMoney(Number(params?.amount ?? 0));
      break;
    }
    case 'tiered': {
      const tiers = Array.isArray(params?.tiers) ? params.tiers : [];
      const sorted = [...tiers]
        .filter((t: any) => typeof t.up_to === 'number' && !Number.isNaN(t.up_to))
        .sort((a: any, b: any) => a.up_to - b.up_to);
      const tier = sorted.find((t: any) => partySize <= t.up_to) || sorted[sorted.length - 1];
      if (tier && typeof tier.amount === 'number') {
        cost = roundMoney(tier.amount);
        rate = partySize > 0 ? roundMoney(cost / partySize) : 0;
      } else {
        cost = 0;
      }
      break;
    }
    case 'custom_quote': {
      return { cost: null as number | null, rate: null as number | null };
    }
    default:
      cost = 0;
  }

  return { cost, rate };
}



// null/empty clears the override (storefront falls back to its built-in
// Studio/1BR/2BR/3BR/4BR+ defaults); anything else must be a non-empty array.
export function homeSizesJson(value: any): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  return JSON.stringify(value);
}

export const officeNum = (v: any): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};



// Same contract as home_sizes: NULL clears the override (the storefront
// falls back to its built-in office pricing tables). Anything stored must
// be a plain object, and only the fields ServiceDetail.jsx reads are kept —
// an empty/fully-invalid blob stores NULL rather than wedging the picker.
export function officePricingJson(value: any): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const sizes = (Array.isArray(value.sizes) ? value.sizes : [])
    .filter((s: any) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim())
    .map((s: any, i: number) => ({
      id: typeof s.id === 'string' && s.id ? s.id : `s${i}`,
      label: s.label.trim(),
      threeWeek: officeNum(s.threeWeek),
      daily: officeNum(s.daily),
    }));
  const hours = (Array.isArray(value.hours) ? value.hours : [])
    .map(Number)
    .filter((n: number) => Number.isFinite(n) && n > 0);
  const dedicated = (Array.isArray(value.dedicated) ? value.dedicated : [])
    .filter((d: any) => d && typeof d === 'object' && typeof d.title === 'string' && d.title.trim())
    .map((d: any, i: number) => ({
      id: typeof d.id === 'string' && d.id ? d.id : `d${i}`,
      title: d.title.trim(),
      subtitle: typeof d.subtitle === 'string' ? d.subtitle : '',
      range: typeof d.range === 'string' ? d.range : '',
    }));
  const hourlyRate = officeNum(value.hourlyRate);
  if (!sizes.length && !dedicated.length && !hours.length && hourlyRate === null) return null;
  return JSON.stringify({ hourlyRate, hours, sizes, dedicated });
}



// The pickers ServiceDetail.jsx can be forced into via this column. Anything
// else (including 'auto') stores NULL, which means "infer from names", the
// legacy behaviour — so an unrecognised value can't wedge the storefront.
export const BOOKING_BEHAVIORS = new Set([
  'simple_list',
  'duration_list',
  'multi_select',
  'room_type',
  'house_cleaning',
  'office_cleaning',
  'wellness_session',
]);

export function bookingBehavior(value: any): string | null {
  return typeof value === 'string' && BOOKING_BEHAVIORS.has(value) ? value : null;
}



// CSS object-position keyword pairs for the hero image's focal point (see
// migrations/017-subcategory-hero-focus.sql). Anything else stores NULL,
// which ServiceHero treats as "center center".
export const HERO_IMAGE_FOCUS_VALUES = new Set([
  'left top', 'center top', 'right top',
  'left center', 'center', 'right center',
  'left bottom', 'center bottom', 'right bottom',
]);

export function heroImageFocus(value: any): string | null {
  return typeof value === 'string' && HERO_IMAGE_FOCUS_VALUES.has(value) ? value : null;
}
