// Generates a "minimum value" regex from a number, with optional rounding to
// the nearest 10 to keep the assembled query short. Ported verbatim from
// poe.re (shared/core/regex/GenerateNumberRegex.ts).

export function generateNumberRegex(number: string, round10: boolean): string {
  const numbers = number.match(/\d/g);
  if (numbers === null) {
    return "";
  }
  const quant = round10
    ? Math.floor(Number(numbers.join("")) / 10) * 10
    : Number(numbers.join(""));
  if (isNaN(quant) || quant === 0) {
    if (round10 && numbers.length === 1) {
      return ".";
    }
    return "";
  }
  if (quant >= 1000) {
    return multiDigitMin(quant);
  }
  if (quant >= 100) {
    return threeDigitMin(quant);
  }
  if (quant > 9) {
    const str = quant.toString();
    const d0 = str[0];
    const d1 = str[1];
    if (str[1] === "0") {
      return `([${d0}-9].|\\d..)`;
    } else if (str[0] === "9") {
      return `(${d0}[${d1}-9]|\\d..)`;
    } else {
      return `(${d0}[${d1}-9]|[${Number(d0) + 1}-9].|\\d..)`;
    }
  }
  if (quant <= 9) {
    return `([${quant}-9]|\\d..?)`;
  }
  return number;
}

function threeDigitMin(n: number): string {
  const str = n.toString();
  const d0 = str[0];
  const d1 = str[1];
  const d2 = str[2];
  const D0 = Number(d0);
  const D1 = Number(d1);
  if (d1 === "0" && d2 === "0") {
    return D0 === 9 ? `(${d0}..|\\d...)` : `([${d0}-9]..|\\d...)`;
  }
  let head: string;
  if (d2 === "0") {
    head = d1 === "9" ? `${d0}9.` : `${d0}[${d1}-9].`;
  } else if (d1 === "0") {
    head = `${d0}(0[${d2}-9]|[1-9].)`;
  } else if (d1 === "9" && d2 === "9") {
    head = `${d0}99`;
  } else if (d1 === "9") {
    head = `${d0}9[${d2}-9]`;
  } else {
    head = `${d0}(${d1}[${d2}-9]|[${D1 + 1}-9].)`;
  }
  return D0 === 9 ? `(${head}|\\d...)` : `(${head}|[${D0 + 1}-9]..|\\d...)`;
}

function multiDigitMin(n: number): string {
  const s = Math.floor(n).toString();
  const len = s.length;
  const parts: string[] = [];
  for (let i = 0; i < len; i++) {
    const d = Number(s[i]);
    if (i === len - 1) {
      parts.push(d === 9 ? s : `${s.slice(0, i)}[${d}-9]`);
    } else if (d < 9) {
      const next = d + 1;
      const tail = '.'.repeat(len - i - 1);
      parts.push(`${s.slice(0, i)}${next === 9 ? '9' : `[${next}-9]`}${tail}`);
    }
  }
  parts.push(`\\d${'.'.repeat(len)}`);
  return `(${parts.join('|')})`;
}
// Matches an affix's actual rolled value bounded to "(min-max)", anchored on
// the "(". Falls back to an open-ended ">= min" match when the bounds don't
// fit a 2-digit range. Ported from the same poe.re module.
export function generateBoundedValueRegex(min: string, max: string, round10: boolean): string {
  const ranged = generateNumberRangeRegex(min, max, round10);
  const number = ranged !== "" ? ranged : generateNumberRegex(min, round10);
  if (!number) return "";
  return `${number.replace(/\./g, "\\d")}\\(`;
}

// Shortest regex matching an inclusive [min, max] integer range. Only 1- and
// 2-digit numbers (0-99) are handled; anything else returns "".
export function generateNumberRangeRegex(min: string, max: string, round10: boolean): string {
  const minDigits = min.match(/\d/g);
  const maxDigits = max.match(/\d/g);
  if (minDigits === null || maxDigits === null) return "";
  if (minDigits.length > 2 || maxDigits.length > 2) return "";
  let lo = Number(minDigits.join(""));
  let hi = Number(maxDigits.join(""));
  if (round10) {
    lo = Math.floor(lo / 10) * 10;
    hi = Math.floor(hi / 10) * 10;
  }
  if (isNaN(lo) || isNaN(hi) || lo < 0 || hi > 99 || hi < lo) return "";

  const parts: string[] = [];
  if (lo <= 9) parts.push(singleDigitPart(lo, Math.min(hi, 9)));
  if (hi >= 10) parts.push(...twoDigitParts(Math.max(lo, 10), hi));
  return parts.length > 1 ? `(${parts.join("|")})` : parts[0];
}

function singleDigitPart(lo: number, hi: number): string {
  if (lo === hi) return `${lo}`;
  return lo === 0 && hi === 9 ? "." : `[${lo}-${hi}]`;
}

function twoDigitParts(lo: number, hi: number): string[] {
  const a = Math.floor(lo / 10);
  const b = lo % 10;
  const c = Math.floor(hi / 10);
  const d = hi % 10;

  if (a === c) {
    if (b === d) return [`${a}${b}`];
    return [b === 0 && d === 9 ? `${a}.` : `${a}[${b}-${d}]`];
  }

  const parts: string[] = [];
  if (b !== 0) parts.push(b === 9 ? `${a}9` : `${a}[${b}-9]`);
  const fullLo = b === 0 ? a : a + 1;
  const fullHi = d === 9 ? c : c - 1;
  if (fullLo <= fullHi) parts.push(fullLo === fullHi ? `${fullLo}.` : `[${fullLo}-${fullHi}].`);
  if (d !== 9) parts.push(d === 0 ? `${c}0` : `${c}[0-${d}]`);
  return parts;
}
