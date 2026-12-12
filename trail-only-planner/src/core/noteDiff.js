/** M8 NoteDiffEngine: compare two LMS reports note by note, keyed on LOCOMOTIVE || NOTIFICATION. */
import { Canonicalizer } from './canonicalize.js';

export const NoteDiffEngine = {
  extractNotes(rawRows) {
    const map = new Map(), unitIds = new Set(); if (!Array.isArray(rawRows)) return { map, unitIds };
    for (const r of rawRows) {
      if (!r) continue; const id = String(r[0] || '').trim().toUpperCase(); if (!id) continue; unitIds.add(id);
      const notification = Canonicalizer.cleanText(r[3]), normNotif = notification.toUpperCase().replace(/\s+/g, ' ').trim(), noteKey = `${id}||${normNotif}`;
      const th = parseInt(String(r[5] || '0').trim(), 10) || 0, comments = Canonicalizer.cleanText(r[16]), notifDate = String(r[4] || '').trim();
      const train = String(r[12] || '').trim().toUpperCase() || null;
      const existing = map.get(noteKey);
      if (!existing) map.set(noteKey, { noteKey, id, locoType: String(r[1] || '').trim().toUpperCase(), notification, normNotif, notifDate, trailOnlyHours: th, status: String(r[6] || '').trim().toUpperCase(), region: String(r[7] || '').trim(), subregion: String(r[8] || '').trim(), presentLocation: Canonicalizer.normStation(r[11]), train, trainDest: train ? Canonicalizer.normStation(r[13]) : null, shop: String(r[14] || '').trim().toUpperCase() || null, comments });
      else { if (th > existing.trailOnlyHours) existing.trailOnlyHours = th; if (!existing.notifDate && notifDate) existing.notifDate = notifDate; if (comments && !existing.comments.includes(comments)) existing.comments = existing.comments ? `${existing.comments} // ${comments}` : comments; }
    }
    return { map, unitIds };
  },
  compareReports(rowsA, rowsB, metaA, metaB) {
    const { map: mapA, unitIds: unitsA } = this.extractNotes(rowsA), { map: mapB, unitIds: unitsB } = this.extractNotes(rowsB);
    const records = []; let newCount = 0, closedCount = 0, persistentCount = 0;
    for (const [key, nB] of mapB.entries()) {
      const nA = mapA.get(key);
      if (!nA) { newCount++; records.push({ noteKey: key, diffStatus: 'NEW', subType: unitsA.has(nB.id) ? 'ADDED_TO_EXISTING_UNIT' : 'NEW_UNIT_ON_REPORT', id: nB.id, locoType: nB.locoType, notification: nB.notification, normNotif: nB.normNotif, notifDate: nB.notifDate, trailOnlyHours: nB.trailOnlyHours, hoursDelta: null, region: nB.region, subregion: nB.subregion, prevLocation: null, currLocation: nB.presentLocation, train: nB.train, trainDest: nB.trainDest, shop: nB.shop, comments: nB.comments }); }
      else { persistentCount++; records.push({ noteKey: key, diffStatus: 'PERSISTENT', subType: 'OPEN_IN_BOTH', id: nB.id, locoType: nB.locoType, notification: nB.notification, normNotif: nB.normNotif, notifDate: nB.notifDate || nA.notifDate, trailOnlyHours: nB.trailOnlyHours, hoursDelta: nB.trailOnlyHours - nA.trailOnlyHours, region: nB.region || nA.region, subregion: nB.subregion || nA.subregion, prevLocation: nA.presentLocation, currLocation: nB.presentLocation, train: nB.train, trainDest: nB.trainDest, shop: nB.shop || nA.shop, comments: nB.comments || nA.comments }); }
    }
    for (const [key, nA] of mapA.entries()) {
      if (!mapB.has(key)) { closedCount++; records.push({ noteKey: key, diffStatus: 'CLOSED', subType: unitsB.has(nA.id) ? 'NOTE_CLOSED_UNIT_STILL_TRAIL' : 'UNIT_CLEARED_REPORT', id: nA.id, locoType: nA.locoType, notification: nA.notification, normNotif: nA.normNotif, notifDate: nA.notifDate, trailOnlyHours: nA.trailOnlyHours, hoursDelta: null, region: nA.region, subregion: nA.subregion, prevLocation: nA.presentLocation, currLocation: null, train: nA.train, trainDest: nA.trainDest, shop: nA.shop, comments: nA.comments }); }
    }
    const ord = { NEW: 1, CLOSED: 2, PERSISTENT: 3 };
    records.sort((a, b) => (ord[a.diffStatus] - ord[b.diffStatus]) || (a.id < b.id ? -1 : (a.id > b.id ? 1 : (a.normNotif < b.normNotif ? -1 : 1))));
    let newUnitsCount = 0, clearedUnitsCount = 0;
    for (const uid of unitsB) if (!unitsA.has(uid)) newUnitsCount++;
    for (const uid of unitsA) if (!unitsB.has(uid)) clearedUnitsCount++;
    // added by the rebuild: unique locomotives behind the new and the closed notes
    const newLocoCount = new Set(records.filter((r) => r.diffStatus === 'NEW').map((r) => r.id)).size;
    const closedLocoCount = new Set(records.filter((r) => r.diffStatus === 'CLOSED').map((r) => r.id)).size;
    return { fileAName: metaA?.fileName || 'File A', fileBName: metaB?.fileName || 'File B', totalA: mapA.size, totalB: mapB.size, unitsACount: unitsA.size, unitsBCount: unitsB.size, newCount, closedCount, persistentCount, netDelta: newCount - closedCount, newUnitsCount, clearedUnitsCount, newLocoCount, closedLocoCount, records };
  }
};
