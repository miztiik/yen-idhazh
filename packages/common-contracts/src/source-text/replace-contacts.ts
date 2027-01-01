/** Which runs of text are an email address or a phone number a reader could act on? */
import { findPhoneNumbersInText, type CountryCode } from "libphonenumber-js/max";

// Whose national formats are read; a number written with + is found whatever its country.
const NATIONAL_PLANS: readonly CountryCode[] = ["US", "GB", "IN"];
const EMAIL_ADDRESS = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
// Text without seven close digits holds no phone number, so the library is not asked.
const SEVEN_DIGITS = /\d(?:\D{0,3}\d){6}/u;
// A bare run of digits is a phone number only after a word that says so; otherwise it is a count or an id.
const CALL_WORD = /\b(?:call|dial|ring|phone|telephone|tel|text|sms|whatsapp|helpline|hotline|contact)\b\D{0,30}$/iu;

/** Is this match written the way people write a phone number, not an id, a range or a rate? */
function isWrittenAsPhone(text: string, start: number, number: string): boolean {
  // Glued to a letter, digit, dot, dash or slash, it is part of an id: a CVE, a DOI or a file name.
  if (/[\p{L}\p{N}./-]/u.test(text.charAt(start - 1))) return false;
  // En and em dashes join year ranges, slashes and brackets mark rates and defanged addresses, dots with dashes prices.
  if (/[\u2013\u2014/[]/u.test(number) || (number.includes(".") && number.includes("-"))) return false;
  // A lone first digit other than 1, without +, opens a case or file number.
  if (/^[02-9](?!\d)/u.test(number)) return false;
  return !/^\d+$/u.test(number) || CALL_WORD.test(text.slice(Math.max(0, start - 40), start));
}

export function replaceContacts(text: string, placeholder: string): string {
  const withoutEmails = text.replace(EMAIL_ADDRESS, placeholder);
  if (!SEVEN_DIGITS.test(withoutEmails)) return withoutEmails;
  const spans: [number, number][] = [];
  for (const country of NATIONAL_PLANS) {
    for (const { number, startsAt, endsAt } of findPhoneNumbersInText(withoutEmails, country)) {
      if (number.isValid() && isWrittenAsPhone(withoutEmails, startsAt, withoutEmails.slice(startsAt, endsAt))) {
        spans.push([startsAt, endsAt]);
      }
    }
  }
  // Each country finds the same number, sometimes with other edges, so overlapping spans become one.
  const merged: [number, number][] = [];
  for (const [start, end] of spans.sort((left, right) => left[0] - right[0])) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged.reduceRight((out, [start, end]) => out.slice(0, start) + placeholder + out.slice(end), withoutEmails);
}
