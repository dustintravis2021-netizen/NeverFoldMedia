/**
 * Shared charge taxonomy & disposition classifier.
 * Implements PR #6 Bug Fixes:
 *   1. Stops broad "possession" matching from dumping firearm/weapon or stolen-property
 *      charges into DRUG_OFFENSE.
 *   2. Strictly separates ACQUITTED / NOT GUILTY dispositions from DISMISSED.
 *   3. Enforces SEX_OFFENSE_POLICY_MODE=QUARANTINE (ZERO ASSISTANCE).
 */

export const CHARGE_CATEGORIES = {
  SEX_OFFENSE: 'SEX_OFFENSE',
  WEAPONS_FIREARM: 'WEAPONS_FIREARM',
  PROPERTY_THEFT: 'PROPERTY_THEFT',
  VIOLENT_HOMICIDE: 'VIOLENT_HOMICIDE',
  FRAUD_MISCONDUCT: 'FRAUD_MISCONDUCT',
  DRUG_OFFENSE: 'DRUG_OFFENSE',
  OTHER_FELONY: 'OTHER_FELONY'
};

export const DISPOSITIONS = {
  ACQUITTED: 'ACQUITTED',
  DISMISSED: 'DISMISSED',
  CONVICTED: 'CONVICTED',
  DEFERRED: 'DEFERRED',
  PENDING: 'PENDING'
};

const SEX_OFFENSE_RE = /\b(sexual assault|aggravated sexual|indecency with a child|continuous sexual abuse|possession of child porn|child pornography|sexual performance by a child|online solicitation|failure to register as sex offender|penal code ch\.?\s*2[12])\b/i;

const WEAPONS_RE = /\b(unlawful possession of firearm|felon in possession|possession of firearm|possession of weapon|prohibited weapon|unlawful carrying|ucw|deadly weapon|firearm|handgun|shotgun|rifle|weapon)\b/i;

const PROPERTY_THEFT_RE = /\b(possession of stolen|stolen property|stolen vehicle|receiving stolen|theft|burglary|unauthorized use of motor vehicle|uumv|robbery|criminal mischief|arson|shoplifting)\b/i;

const VIOLENT_RE = /\b(murder|capital murder|manslaughter|aggravated assault|assault family violence|strangulation|kidnapping|injury to a child|elderly|disabled|deadly conduct)\b/i;

const FRAUD_RE = /\b(fraud|forgery|credit card abuse|debit card abuse|identity theft|identifying info|bribery|official misconduct|tampering with government record|money laundering|embezzlement|barratry)\b/i;

// Drug-specific patterns — deliberately NEVER matches bare "possession" alone!
const DRUG_RE = /\b(controlled substance|cs pg|pg\s*1|pg\s*1-?b|pg\s*2|pg\s*3|pg\s*4|methamphetamine|meth|cocaine|heroin|fentanyl|marijuana|marihuana|thc|cannabis|man\/del|manufacture\/deliver|delivery of cs|poss cs|poss marijuana|481\.115|481\.116|481\.112|481\.121|narcotic|oxycodone|xanax|alprazolam)\b/i;

export function classifyCharge(rawCharge = '') {
  const text = String(rawCharge).trim();
  if (!text) return CHARGE_CATEGORIES.OTHER_FELONY;

  // Order matters: check Sex Offense, Weapons, and Stolen Property BEFORE Drugs
  if (SEX_OFFENSE_RE.test(text)) return CHARGE_CATEGORIES.SEX_OFFENSE;
  if (WEAPONS_RE.test(text)) return CHARGE_CATEGORIES.WEAPONS_FIREARM;
  if (PROPERTY_THEFT_RE.test(text)) return CHARGE_CATEGORIES.PROPERTY_THEFT;
  if (FRAUD_RE.test(text)) return CHARGE_CATEGORIES.FRAUD_MISCONDUCT;
  if (VIOLENT_RE.test(text)) return CHARGE_CATEGORIES.VIOLENT_HOMICIDE;
  if (DRUG_RE.test(text)) return CHARGE_CATEGORIES.DRUG_OFFENSE;

  return CHARGE_CATEGORIES.OTHER_FELONY;
}

export function classifyDisposition(rawDisposition = '') {
  const text = String(rawDisposition).trim();
  if (!text) return DISPOSITIONS.PENDING;

  // Check ACQUITTED / NOT GUILTY BEFORE DISMISSED so they never collide
  if (/\b(acquitted|acquittal|not guilty|verdict:\s*not guilty|directed verdict)\b/i.test(text)) {
    return DISPOSITIONS.ACQUITTED;
  }
  if (/\b(dismissed|dismissal|nolle prosequi|no-billed|no bill|motion to dismiss granted)\b/i.test(text)) {
    return DISPOSITIONS.DISMISSED;
  }
  if (/\b(deferred adjudication|deferred)\b/i.test(text)) {
    return DISPOSITIONS.DEFERRED;
  }
  if (/\b(convicted|guilty|sentenced|plea guilty|tdcj|probation|community supervision|judgment of conviction)\b/i.test(text)) {
    return DISPOSITIONS.CONVICTED;
  }
  return DISPOSITIONS.PENDING;
}

/**
 * Quarantine sanitizer: sex-offense rows stay visible as bare public record
 * with ZERO ASSISTANCE badge and zero defense/toolkit/commissary/sponsor links.
 */
export function applySexOffenseQuarantine(record = {}) {
  const category = record.charge_category || classifyCharge(record.charge || '');
  const isQuarantined = category === CHARGE_CATEGORIES.SEX_OFFENSE;

  if (isQuarantined) {
    return {
      case_number: record.case_number || '',
      county: record.county || 'Ector County',
      court: record.court || '',
      charge: record.charge || '',
      charge_category: CHARGE_CATEGORIES.SEX_OFFENSE,
      disposition: record.disposition || classifyDisposition(record.disposition_text || ''),
      sentence_years: typeof record.sentence_years === 'number' ? record.sentence_years : null,
      filed_date: record.filed_date || '',
      quarantined: true,
      policy_badge: 'ZERO ASSISTANCE',
      assistance_allowed: false,
      playbook_sku: null,
      toolkit_links: [],
      commissary_links: [],
      sponsor_allowed: false
    };
  }

  return {
    ...record,
    charge_category: category,
    disposition: record.disposition || classifyDisposition(record.disposition_text || ''),
    quarantined: false,
    policy_badge: null,
    assistance_allowed: true,
    sponsor_allowed: true
  };
}
