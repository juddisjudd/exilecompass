// Vendor (stash) query. Item/character level are structural AND terms; the
// rest of the selection is grouped (OR within a group, AND across groups).
import { formatExcludes, groupsToTerms, type Settings } from '../settings';
import { selectedOptionRegex } from '../affix';

export function generateVendorRegex(settings: Settings): string {
  const v = settings.vendor;
  const terms = [
    itemLevel(v.itemLevel),
    characterLevel(v.characterLevel),
    ...groupsToTerms(v.groups, (o) => selectedOptionRegex(o, false)),
    v.resultSettings.customText || null,
    formatExcludes(v.resultSettings.excludeKeywords) || null,
  ].filter((e) => e !== null && e !== '');

  return terms.join(' ').trim();
}

function itemLevel(settings: Settings['vendor']['itemLevel']): string | null {
  return createLevelRangeRegex(settings.min, settings.max, 'm level: ');
}

function characterLevel(settings: Settings['vendor']['characterLevel']): string | null {
  return createLevelRangeRegex(settings.min, settings.max, 's: level ');
}

function createLevelRangeRegex(rawMin: number, rawMax: number, prefix: string): string | null {
  const min = Number.isFinite(rawMin) ? Math.max(0, Math.floor(rawMin)) : 0;
  const max = Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : 0;
  if (min === 0 && max === 0) return null;
  if (max > 0 && min > max) return null;
  const include100 = (max === 0 && min <= 100) || max >= 100;
  const cappedMax = max === 0 ? 100 : Math.min(100, max);

  let body: string;
  if (min >= 100) {
    body = `${prefix}(100)\\b`;
  } else if (min === 0 && cappedMax === 100) {
    body = `${prefix}(\\d{1,2}|100)\\b`;
  } else if (min > 0 && min === cappedMax) {
    body = `${prefix}(${min})\\b`;
  } else {
    const twoDigitMax = Math.min(99, cappedMax);
    const patterns: string[] = [];
    if (min <= 9) {
      const single = rangePattern(min, Math.min(9, twoDigitMax));
      if (single) patterns.push(single);
    }
    if (twoDigitMax >= 10) {
      const twoDigitMin = Math.max(min, 10);
      const tens = Math.floor(twoDigitMin / 10);
      const maxTens = Math.floor(twoDigitMax / 10);
      if (tens === maxTens) {
        const minOnes = twoDigitMin % 10;
        const maxOnes = twoDigitMax % 10;
        patterns.push(minOnes === maxOnes ? `${tens}${minOnes}` : `${tens}[${minOnes}-${maxOnes}]`);
      } else {
        if (twoDigitMin % 10 > 0) patterns.push(`${tens}[${twoDigitMin % 10}-9]`);
        else patterns.push(`${tens}\\d`);
        if (maxTens > tens + 1) patterns.push(`[${tens + 1}-${maxTens - 1}]\\d`);
        if (twoDigitMax % 10 > 0) patterns.push(`${maxTens}[0-${twoDigitMax % 10}]`);
        else patterns.push(`${maxTens}0`);
      }
    }
    if (include100) patterns.push('100');
    body = `${prefix}(${patterns.join('|')})\\b`;
  }
  // Quoted so the spaces in the prefix don't split it into separate AND tokens.
  return `"${body}"`;
}

function rangePattern(start: number, end: number): string {
  if (start > end) return '';
  if (start === end) return start.toString();
  if (start === 0 && end === 9) return '\\d';
  return `[${start}-${end}]`;
}
