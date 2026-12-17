/** M3 DefectClassifier: FRA / non-FRA overdue, inspection due, 6 work categories, -MORE quarantine. */
import { HEAVY_PATTERNS, INSP_PATTERNS, CS_PATTERNS, WINTER_CAB_PATTERNS, AMENITY_PATTERNS } from './constants.js';

export const DefectClassifier = {
  classify(unit, override) {
    const combinedText = (unit.notification + ' ' + unit.comments).toUpperCase(), normCombined = combinedText.replace(/\s+/g, ' ').trim();
    const nonFraExplicit = /\bNON[\s-]+FRA\s+(PAST\s+DUE|OVERDUE)\b/.test(combinedText);
    const isFraOverdue = /\bFRA\s+(PAST\s+DUE|OVERDUE)\b/.test(combinedText.replace(/\bNON[\s-]+FRA\b/g, 'NONFRA_TOKEN'));
    const isNonFraOverdue = nonFraExplicit || (/\bAFM\s+INSPECTION\b/.test(combinedText) && !isFraOverdue);
    let inspType = null, inspDaysRemaining = null;
    const im = combinedText.match(/\b(YLY|SYR|STD)\s*\(\+?(\d+)\)/); if (im) { inspType = im[1]; inspDaysRemaining = parseInt(im[2], 10); }
    let repairCategory = 'GENERAL_MECH';
    if (HEAVY_PATTERNS.some(p => normCombined.includes(p))) repairCategory = 'HEAVY_SHOP_BAY';
    else if (INSP_PATTERNS.some(p => normCombined.includes(p))) repairCategory = 'SCHEDULED_INSPECTION';
    else if (CS_PATTERNS.some(p => normCombined.includes(p))) repairCategory = 'AVIONICS_CS';
    else if (WINTER_CAB_PATTERNS.some(p => normCombined.includes(p))) repairCategory = 'SAFETY_WINTER_CAB';
    else if (AMENITY_PATTERNS.some(p => normCombined.includes(p))) repairCategory = 'CAB_AMENITY_LIGHT';
    const endsWithMore = (s) => /(?:(-|\s)MOR(E)?|-MO|-M)\s*$/i.test(s.trim());
    const hasTruncatedText = unit.notification.split(' // ').some(endsWithMore) || (unit.comments ? unit.comments.split(' // ').some(endsWithMore) : false) || /\b\d+\s+TRAIL\s+ONLY\s+NOTES\b/i.test(combinedText);
    const isLight = repairCategory === 'SAFETY_WINTER_CAB' || repairCategory === 'CAB_AMENITY_LIGHT' || repairCategory === 'GENERAL_MECH';
    const needsSapLongText = Boolean(hasTruncatedText && isLight && !(override && override.verifiedQuickFix === true));
    return { combinedText, isFraOverdue, isNonFraOverdue, inspType, inspDaysRemaining, repairCategory, isLvvrDefect: /\bLVVR\b/.test(combinedText), hasTruncatedText, needsSapLongText };
  }
};
