/**
 * The 10-shop network, satellite metro hubs, LMS schema and the fixed vocabularies of the planner
 * (PROJECT.md v1.4, section 3). Values are unchanged from the original single-file planner.
 */

export const CANONICAL_HEADERS = ['LOCOMOTIVE', 'LOCO TYPE', 'TAG', 'NOTIFICATION', 'NOTIF DATE', 'TRAIL ONLY HOURS', 'STATUS', 'REGION', 'SUBREGION', 'DATE AT PRESENT LOCATION', 'HOURS AT PRESENT LOCATION', 'PRESENT LOCATION', 'TRAIN', 'TRAIN DESTINATION', 'SHOP', 'TRAIN ETA', 'COMMENTS'];
/**
 * Rebuild additions to the network: the Waterloo shop (WRL), units with no shop mapped to the nearest
 * repair location, and WCT + KIR grouped as one Chicago LRC email. The e2e parity script sets
 * globalThis.__TRAIL_LEGACY_NETWORK__ to compare against the original 10-shop planner.
 */
export const LEGACY_NETWORK = typeof globalThis !== 'undefined' && globalThis.__TRAIL_LEGACY_NETWORK__ === true;
export const SHOP_CODES = ['SYM', 'MAC', 'EDM', 'THO', 'TAS', 'WCT', 'PRO', 'MEM', 'KIR', 'PRG', ...(LEGACY_NETWORK ? [] : ['WRL'])];
/** LRC email groups: shops that get one combined email (tab key -> member shops). */
export const LRC_GROUPS = LEGACY_NETWORK ? {} : { CHI: { label: 'WCT + KIR', name: 'Chicago (Woodcrest + Kirk Yard)', shops: ['WCT', 'KIR'] } };
export const SHOP_SET = new Set(SHOP_CODES);
/** Shop regions in Shop Breakdown call order (Tim: South, then West, then East). Same grouping as the dispatch console's hubs. */
export const CALL_REGIONS = [
  { key: 'SOUTH', label: 'South', shops: ['WCT', 'KIR', 'PRO', 'MEM', 'WRL'] },
  { key: 'WEST', label: 'West', shops: ['SYM', 'EDM', 'THO', 'PRG'] },
  { key: 'EAST', label: 'East', shops: ['MAC', 'TAS'] }
];
export const DAY_BUCKET_KEYS = ['DAY_0', 'DAY_1', 'DAY_2', 'DAY_3', 'EXT_4P'];
export const LRC_POOL_KEYS = ['SEC_A', 'SEC_B', 'SEC_C'];
export const ETA_WINDOW_KEYS = ['AT_SHOP_NOW', 'IN_YARD_NON_SHOP', 'STALE_ETA', 'DAY_0', 'DAY_1', 'DAY_2', 'DAY_3', 'EXT_4P', 'NO_ETA'];
export const DAY_SHORT_LABELS = { DAY_0: 'Today (0d)', DAY_1: 'Tomorrow (+1d)', DAY_2: 'Day +2', DAY_3: 'Day +3', EXT_4P: '4d+ Watch' };
export const SECTION_SHORT_NAMES = { SEC_A: 'Section A (Service-Track)', SEC_B: 'Section B (Heavy Bay)', SEC_C: 'Section C (Exceptions)' };
export const EXCEPTION_ACTIONS = new Set(['DEFER_EXCEEDS_SLOT_CAP', 'VERIFY_SAP_LONG_TEXT_HOLD', 'PROTECTED_ROUTE_HOLD', 'DEFER_CAPABILITY_MISMATCH', 'FLAG_FRA_COMPLIANCE_INTERCEPT', 'REFER_TO_MOTIVE_POWER']);
/** rebuild: manual shop override values that are not a shop: NONE = not assigned (no shop, no nearest), MP = Motive Power handles it (NOC / MP exceptions email). */
export const NON_SHOP_OVERRIDES = LEGACY_NETWORK ? [] : ['NONE', 'MP'];
export const isValidShopOverride = (v) => SHOP_SET.has(v) || NON_SHOP_OVERRIDES.includes(v);
export const FACTORY_SHOPS = {
  SYM: { code: 'SYM', name: 'Winnipeg Symington', lrcMailbox: 'SYM-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  MAC: { code: 'MAC', name: 'Toronto MacMillan', lrcMailbox: 'MACLRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  EDM: { code: 'EDM', name: 'Edmonton Walker', lrcMailbox: 'WALKER-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  THO: { code: 'THO', name: 'Vancouver Thornton', lrcMailbox: 'THO-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  TAS: { code: 'TAS', name: 'Montreal Taschereau', lrcMailbox: 'TASCHSHOP', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  WCT: { code: 'WCT', name: 'Woodcrest (Markham)', lrcMailbox: 'WoodcrestLRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: true },
  PRO: { code: 'PRO', name: 'Proctor', lrcMailbox: 'PRO-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: false },
  MEM: { code: 'MEM', name: 'Memphis Johnston', lrcMailbox: 'MEM-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: false, metroTransferEnabled: true },
  KIR: { code: 'KIR', name: 'Gary Kirk Yard', lrcMailbox: 'Kirk_Yard_Service_pit', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: false, metroTransferEnabled: false },
  PRG: { code: 'PRG', name: 'Prince George', lrcMailbox: 'PRG-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: true, metroTransferEnabled: false }
};
// rebuild: Waterloo IA (Bryant shop). Mailbox, caps and capabilities are placeholders until confirmed.
if (!LEGACY_NETWORK) FACTORY_SHOPS.WRL = { code: 'WRL', name: 'Waterloo (Bryant)', lrcMailbox: 'WATERLOO-LRC', dailyServiceCap: 50, carryoverOccupied: 0, dailyHeavyBayCap: 50, heavyCarryoverOccupied: 0, lvvrCertified: false, metroTransferEnabled: false };
export const ALIAS_MAP = { 'PRIRUPTERBC': 'PRIRUPERTBC' };
export const DIRECT_SHOP_MAP = { 'WINSYMYARMB': 'SYM', 'TORMACYARON': 'MAC', 'EDMONTON AB': 'EDM', 'VANTHOYARBC': 'THO', 'MONTASYARQC': 'TAS', 'MARKHAM IL': 'WCT', 'PROCTOR MN': 'PRO', 'MEMPHIS TN': 'MEM', 'KIRYARD IN': 'KIR', 'PRIGEORGEBC': 'PRG' };
if (!LEGACY_NETWORK) DIRECT_SHOP_MAP['WATERLOO IA'] = 'WRL';
export const METRO_HUB_MAP = {
  'BRAINTTERON': { baseShop: 'MAC', hubLabel: 'Brampton Intermodal (BIT)', hasHeavyPit: false },
  'MALPORT ON':  { baseShop: 'MAC', hubLabel: 'Malport Yard', hasHeavyPit: false },
  'CHIINTTERIL': { baseShop: 'WCT', hubLabel: 'Chicago Intermodal (Harvey)', hasHeavyPit: false },
  'MEMINTTERTN': { baseShop: 'MEM', hubLabel: 'Memphis Intermodal', hasHeavyPit: false },
  'NVANCOUVEBC': { baseShop: 'THO', hubLabel: 'North Vancouver', hasHeavyPit: false },
  'VANCOUVERBC': { baseShop: 'THO', hubLabel: 'Vancouver', hasHeavyPit: false },
  'COQUITLAMBC': { baseShop: 'THO', hubLabel: 'Coquitlam', hasHeavyPit: false },
  'NEWWESTMIBC': { baseShop: 'THO', hubLabel: 'New Westminster', hasHeavyPit: false },
  'STLAMBERTQC': { baseShop: 'TAS', hubLabel: 'St-Lambert', hasHeavyPit: false },
  'SCOTFORD AB': { baseShop: 'EDM', hubLabel: 'Scotford Yard', hasHeavyPit: false }
};
export const MONTH_INDEX = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

// Defect classifier keyword lists (M3)
export const HEAVY_PATTERNS = ['TRUCK HUNTING', 'SHUT DOWN LOW WATER', 'OIL SYSTEM PRESSURE', 'THROTTLE', 'LOADING IN IDLE', 'DYN BRK', 'BRK CYL', 'BAILING OFF', 'AIR COMPRESSOR', 'PCS @ AIR LEAK', 'STANCHION', 'HANDRAILS BENT', 'STEP BENT', 'FLOOR TORN', 'HOLES IN CAB FLOOR', 'AIR FLOW METER LEAKING'];
export const INSP_PATTERNS = ['PAST DUE', 'FAST DUE', 'OVERDUE', 'INSPECTION'];
export const CS_PATTERNS = ['LVVR', 'POWERVIEW', 'EAB', 'DMR', 'RADIO', 'IDU', 'HOTD', 'ALERTER', 'SPEEDO', 'AMP METER', 'COMM LOSS', 'PRESSURE MAINTAIN', 'B-ER NOT REPORTING'];
export const WINTER_CAB_PATTERNS = ['HEATER', 'HORN', 'WINDSHIELD', 'WINDSHIED', 'WINDOW', 'WIPER', 'DITCH LIGHT', 'RAIN WATER'];
export const AMENITY_PATTERNS = ['MICROWAVE', 'FRIDGE', 'REFRIDGERATOR', 'SEAT', 'TOILET', 'DOOR', 'NOISY', 'ODOR', 'RAILING'];

// Slot priority by work category, winter cab priority on / off
export const WINTER_RANK = { SAFETY_WINTER_CAB: 1, AVIONICS_CS: 2, HEAVY_SHOP_BAY: 3, SCHEDULED_INSPECTION: 4, GENERAL_MECH: 5, CAB_AMENITY_LIGHT: 6 };
export const STANDARD_RANK = { AVIONICS_CS: 1, HEAVY_SHOP_BAY: 2, SCHEDULED_INSPECTION: 3, SAFETY_WINTER_CAB: 4, GENERAL_MECH: 5, CAB_AMENITY_LIGHT: 6 };

// EmailScope audit-stamp tokens
export const EMAIL_SCOPE_DAY_TOKEN = { DAY_0: '0d', DAY_1: '+1d', DAY_2: '+2d', DAY_3: '+3d', EXT_4P: '4d+' };
export const EMAIL_SCOPE_SEC_TOKEN = { SEC_A: 'Sec A', SEC_B: 'Sec B', SEC_C: 'Sec C' };

// The 7 multi-select filters of the triage workbench (view-only; never part of the config hash)
export const MULTI_FILTER_KEYS = ['etaFilter', 'tierFilter', 'shopFilter', 'locoTypeFilter', 'categoryFilter', 'actionFilter', 'confirmFilter'];
export const MULTI_FILTER_DEFS = {
  etaFilter: { label: 'ETA Window', allLabel: 'All ETA Windows', options: [
    { value: 'AT_SHOP_NOW', label: 'At Shop Now (0d)' }, { value: 'DAY_0', label: 'Arrives Today (0d)' }, { value: 'DAY_1', label: 'Tomorrow (+1d)' },
    { value: 'DAY_2', label: 'Day +2' }, { value: 'DAY_3', label: 'Day +3' }, { value: 'EXT_4P', label: '4d+ Watch' },
    { value: 'STALE_ETA', label: 'Past / Stale ETA (<0d)' }, { value: 'IN_YARD_NON_SHOP', label: 'In Yard (Non-Shop Stationary)' }, { value: 'NO_ETA', label: 'No ETA Reported' }
  ]},
  tierFilter: { label: 'Situation', allLabel: 'All Situations (T1–T6)', options: [
    { value: 'T1_AT_SHOP_STATIONARY', label: 'T1 — Sitting in Shop Yard' }, { value: 'T2_AT_SHOP_OUTBOUND', label: 'T2 — At Shop, Outbound' },
    { value: 'T3_GROUP', label: 'T3 (All) — Inbound to Shop' }, { value: 'T3A_INBOUND_SHOP_MATCHED', label: 'T3A — Inbound (Matched Tag)' },
    { value: 'T3B_INBOUND_SHOP_MISMATCH', label: 'T3B — Inbound (Wrong Tag)' }, { value: 'T3C_INBOUND_SHOP_UNTAGGED', label: 'T3C — Inbound (Untagged)' },
    { value: 'T4_GROUP', label: 'T4 (All) — Metro Hub' }, { value: 'T4A_INBOUND_METRO_TAGGED', label: 'T4A — Inbound Metro (Tagged)' },
    { value: 'T4B_INBOUND_METRO_UNTAGGED', label: 'T4B — Inbound Metro (Untagged)' }, { value: 'T4C_AT_METRO_STATIONARY', label: 'T4C — Sitting at Metro Hub' },
    { value: 'T5_ON_TRAIN_NON_SHOP', label: 'T5 — Road Train (Non-Shop)' }, { value: 'T6_YARD_STATIONARY_NON_SHOP', label: 'T6 — Non-Shop Yard' },
    { value: 'LINEPOINT_SHOP_TRUCK', label: 'Linepoints — Shop Truck OK' }
  ]},
  shopFilter: { label: 'Target Shop', allLabel: 'All Target Shops', options: [
    { value: 'SYM', label: 'SYM — Winnipeg Symington' }, { value: 'MAC', label: 'MAC — Toronto MacMillan' }, { value: 'EDM', label: 'EDM — Edmonton Walker' },
    { value: 'THO', label: 'THO — Vancouver Thornton' }, { value: 'TAS', label: 'TAS — Montreal Taschereau' }, { value: 'WCT', label: 'WCT — Woodcrest (Markham)' },
    { value: 'PRO', label: 'PRO — Proctor' }, { value: 'MEM', label: 'MEM — Memphis Johnston' }, { value: 'KIR', label: 'KIR — Gary Kirk Yard' },
    { value: 'PRG', label: 'PRG — Prince George' }, ...(LEGACY_NETWORK ? [] : [{ value: 'WRL', label: 'WRL — Waterloo (Bryant)' }]), { value: 'NONE', label: 'No Shop Assigned (Road / Local)' }
  ]},
  locoTypeFilter: { label: 'Fleet Type', allLabel: 'All Fleet Types', options: [{ value: 'HHP', label: 'HHP — High HP Road' }, { value: 'MHP', label: 'MHP — Medium HP Local' }, { value: 'LHP', label: 'LHP — Low HP Switcher' }] },
  categoryFilter: { label: 'Work Type', allLabel: 'All Work Types', options: [
    { value: 'HEAVY_SHOP_BAY', label: 'Heavy Bay / Set-Out' }, { value: 'SCHEDULED_INSPECTION', label: 'Scheduled / Overdue Inspection' },
    { value: 'AVIONICS_CS', label: 'Communications & Signals / LVVR' }, { value: 'SAFETY_WINTER_CAB', label: 'Winter Cab & Safety' },
    { value: 'CAB_AMENITY_LIGHT', label: 'Cab Amenity (Light)' }, { value: 'GENERAL_MECH', label: 'General Mechanical' }
  ]},
  actionFilter: { label: 'Decision', allLabel: 'All Planner Decisions', options: [
    { value: 'SHOP_NOW_IN_YARD', label: 'Shop Now in Yard' }, { value: 'INTERCEPT_BEFORE_DEPARTURE', label: 'Intercept Outbound' },
    { value: 'RETARGET_TO_DEST_SHOP', label: 'Work at Dest Shop' }, { value: 'STAGE_SERVICE_TRACK', label: 'Stage on Service Track' },
    { value: 'STAGE_SHOP_BAY', label: 'Stage in Heavy Bay' }, { value: 'REALIGN_SHOP_TAG_AND_STAGE', label: 'Update Stale Tag & Stage' },
    { value: 'AUTO_TAG_AND_STAGE', label: 'Auto-Tag & Stage' }, { value: 'METRO_MOBILE_OR_TRANSFER', label: 'Metro Mobile / Transfer' },
    { value: 'PROTECTED_ROUTE_HOLD', label: 'Protected DH / RTE Order' }, { value: 'VERIFY_SAP_LONG_TEXT_HOLD', label: 'Hold — Check SAP -MORE' },
    { value: 'DEFER_EXCEEDS_SLOT_CAP', label: 'Deferred — Pit Full' }, { value: 'DEFER_CAPABILITY_MISMATCH', label: 'Deferred — Not Certified' },
    { value: 'FLAG_FRA_COMPLIANCE_INTERCEPT', label: 'FRA Overdue — Intercept' }, { value: 'MONITOR_NEXT_CYCLE', label: 'Leave on Train (Next Cycle)' },
    { value: 'HOLD_FOR_CONSIST_OR_MOBILE', label: 'Wait Consist / Mobile Tech' }
  ]},
  confirmFilter: { label: 'Commitment', allLabel: 'All Commitment States', options: [{ value: 'CONFIRMED', label: 'Committed to Address' }, { value: 'UNCONFIRMED', label: 'Not Yet Committed' }] }
};

// Display labels
export const HUMAN_ACTION_LABELS = { PLANNER_NOT_ASSIGNED: 'Not Assigned (Planner)', REFER_TO_MOTIVE_POWER: 'Motive Power to Handle', SHOP_NOW_IN_YARD: 'Shop Now in Yard', INTERCEPT_BEFORE_DEPARTURE: 'Intercept Outbound', RETARGET_TO_DEST_SHOP: 'Work at Dest Shop', PROTECTED_ROUTE_HOLD: 'Protected DH / RTE Order', STAGE_SERVICE_TRACK: 'Stage on Service Track', STAGE_SHOP_BAY: 'Stage in Heavy Bay', REALIGN_SHOP_TAG_AND_STAGE: 'Update Stale Tag & Stage', AUTO_TAG_AND_STAGE: 'Auto-Tag & Stage', METRO_MOBILE_OR_TRANSFER: 'Metro Mobile / Transfer', VERIFY_SAP_LONG_TEXT_HOLD: 'Hold: Check SAP -MORE', DEFER_EXCEEDS_SLOT_CAP: 'Deferred: Pit Full', DEFER_CAPABILITY_MISMATCH: 'Deferred: Not Certified', MONITOR_NEXT_CYCLE: 'Leave on Train (Next Cycle)', FLAG_FRA_COMPLIANCE_INTERCEPT: 'FRA Overdue — Intercept', HOLD_FOR_CONSIST_OR_MOBILE: 'Wait Consist / Mobile Tech' };
export const HUMAN_CATEGORY_LABELS = { HEAVY_SHOP_BAY: 'Heavy Bay / Set-Out', SCHEDULED_INSPECTION: 'Scheduled Inspection', AVIONICS_CS: 'Communications & Signals', SAFETY_WINTER_CAB: 'Winter Cab & Safety', CAB_AMENITY_LIGHT: 'Cab Amenity (Light)', GENERAL_MECH: 'General Mechanical' };
export const FRIENDLY_STATION_NAMES = { 'WINSYMYARMB': 'Winnipeg Symington', 'TORMACYARON': 'Toronto MacMillan', 'EDMONTON AB': 'Edmonton Walker', 'VANTHOYARBC': 'Vancouver Thornton', 'MONTASYARQC': 'Montreal Taschereau', 'MARKHAM IL': 'Woodcrest / Markham', 'PROCTOR MN': 'Proctor Yard', 'MEMPHIS TN': 'Memphis Johnston', 'KIRYARD IN': 'Gary Kirk Yard', 'PRIGEORGEBC': 'Prince George', 'BRAINTTERON': 'Brampton BIT', 'MALPORT ON': 'Malport Yard', 'CHIINTTERIL': 'Chicago Harvey IT', 'MEMINTTERTN': 'Memphis Intermodal', 'NVANCOUVEBC': 'North Vancouver', 'VANCOUVERBC': 'Vancouver', 'COQUITLAMBC': 'Coquitlam', 'NEWWESTMIBC': 'New Westminster', 'STLAMBERTQC': 'St-Lambert', 'SCOTFORD AB': 'Scotford Yard', 'PRIRUPERTBC': 'Prince Rupert', 'CALLOGPARAB': 'Calgary Logistics', 'SASKATOONSK': 'Saskatoon' };
export const WEEKDAYS_UTC = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], MONTHS_UTC = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const POOL_BADGE_LABELS = { SEC_A: 'Sec A', SEC_B: 'Sec B', SEC_C: 'Sec C' };

/** Rebuild: the planner can set a unit's ETA window by hand (Inspector). The value replaces the report's day offset. */
export const ETA_OVERRIDE_KEYS = ['DAY_0', 'DAY_1', 'DAY_2', 'DAY_3', 'EXT_4P'];
export const ETA_OVERRIDE_OFFSET = { DAY_0: 0, DAY_1: 1, DAY_2: 2, DAY_3: 3, EXT_4P: 4 };
export const isValidEtaOverride = (v) => ETA_OVERRIDE_KEYS.includes(v);

/** Rebuild: the planner can put a unit in the Service Pit or Heavy Bay plan by hand (Inspector). */
export const POOL_OVERRIDE_LABELS = { SERVICE: 'Service Pit', HEAVY: 'Heavy Bay' };
export const isValidPoolOverride = (v) => Object.prototype.hasOwnProperty.call(POOL_OVERRIDE_LABELS, v);
