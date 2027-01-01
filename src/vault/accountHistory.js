// The earlier versions of accounts that were changed or deleted. Pure functions: what is recorded,
// what is dropped when the history is full, and what the History screen is told.
export const HISTORY_LIMIT_BYTES = 8 * 1024 * 1024;
export const VERSIONS_PER_ACCOUNT = 5;
const FIELDS = ['site', 'username', 'password', 'notes'];
const GCM_TAG_BYTES = 16;
const WRAPPER_BYTES = '{"items":[]}'.length;
const encoder = new TextEncoder();

export const changedFields = (a, b) => FIELDS.filter(field => (a[field] || '') !== (b[field] || ''));
const same = (a, b) => !changedFields(a, b).length;

// The previous contents of every account that `after` changed or no longer has.
export function replacedVersions(before, after, at) {
  const next = new Map(after.map(entry => [entry.id, entry]));
  return before.filter(entry => !next.has(entry.id) || !same(entry, next.get(entry.id)))
    .map(entry => ({ id: crypto.randomUUID(), at, entry: structuredClone(entry) }));
}

const itemBytes = item => encoder.encode(JSON.stringify(item)).length + 1;
// The size of the encrypted history, as it is stored.
export const storedBytes = items => items.reduce((sum, item) => sum + itemBytes(item), WRAPPER_BYTES + GCM_TAG_BYTES);

// `items` is ordered from oldest to newest. `live` is the vault after the change.
export function appendVersions(items, added, live, { maxBytes = HISTORY_LIMIT_BYTES, perAccount = VERSIONS_PER_ACCOUNT } = {}) {
  const current = new Map(live.map(entry => [entry.id, entry]));
  const all = [...items, ...added];
  const excess = new Set();
  for (const [accountId, group] of byAccount(all)) {
    if (group.length <= perAccount) continue;
    // A copy of what the account is now is never shown, so it gives up its place first.
    const now = current.get(accountId);
    const shown = item => !now || !same(item.entry, now);
    for (const item of [...group.filter(item => !shown(item)), ...group.filter(shown)].slice(0, group.length - perAccount)) excess.add(item);
  }
  const kept = all.filter(item => !excess.has(item));
  let size = storedBytes(kept);
  if (size <= maxBytes) return kept;
  // Older versions go first; the last version of a deleted account goes last.
  const liveIds = new Set(live.map(entry => entry.id));
  const last = new Map(kept.map(item => [item.entry.id, item]));
  const isDeletion = item => !liveIds.has(item.entry.id) && last.get(item.entry.id) === item;
  const dropped = new Set();
  for (const item of [...kept.filter(item => !isDeletion(item)), ...kept.filter(isDeletion)]) {
    if (size <= maxBytes) break;
    dropped.add(item);
    size -= itemBytes(item);
  }
  return kept.filter(item => !dropped.has(item));
}

const identity = entry => JSON.stringify([entry.site, entry.username || '']);
// Which accounts have each website and username.
function identities(entries) {
  const owners = new Map();
  for (const entry of entries) owners.set(identity(entry), [...owners.get(identity(entry)) || [], entry.id]);
  return owners;
}
// Whether restoring `version` would give this account a website and username another one already has.
function duplicates(owners, accountId, version, current) {
  if (current && identity(current) === identity(version)) return false;
  return Boolean(owners.get(identity(version))?.some(id => id !== accountId));
}
export const wouldDuplicate = (entries, accountId, version) =>
  duplicates(identities(entries), accountId, version, entries.find(entry => entry.id === accountId));

// Newest first. Each version says which fields the change that replaced it had touched.
function accountVersions(items, current) {
  const versions = [];
  let after = current;
  for (let index = items.length - 1; index >= 0; index--) {
    const { id, at, entry } = items[index];
    const fields = after ? changedFields(entry, after) : [];
    after = entry;
    if (current && same(entry, current)) continue;
    versions.push({ versionId: id, at, fields, entry });
  }
  return versions;
}

function byAccount(items) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.entry.id)) groups.set(item.entry.id, []);
    groups.get(item.entry.id).push(item);
  }
  return groups;
}

// One row per account. Never carries passwords or notes.
export function summarize(items, entries) {
  const live = new Map(entries.map(entry => [entry.id, entry]));
  const owners = identities(entries);
  const rows = [];
  for (const [accountId, group] of byAccount(items)) {
    const current = live.get(accountId);
    const versions = accountVersions(group, current);
    if (!versions.length) continue;
    const { site, username = '' } = current || versions[0].entry;
    rows.push({
      accountId, site, username, deleted: !current, at: versions[0].at, fields: versions[0].fields,
      versions: versions.length, latestVersionId: versions[0].versionId,
      duplicate: duplicates(owners, accountId, versions[0].entry, current)
    });
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at) || a.site.localeCompare(b.site) || a.username.localeCompare(b.username));
}

// `fields` is what the change that replaced a version touched; `differs` is what restoring it would change now.
export function versionsOf(items, entries, accountId) {
  const group = items.filter(item => item.entry.id === accountId);
  const current = entries.find(entry => entry.id === accountId);
  const owners = identities(entries);
  return accountVersions(group, current).map(({ versionId, at, fields, entry }) => ({
    versionId, at, fields, differs: current ? changedFields(entry, current) : [],
    site: entry.site, username: entry.username || '', hasNotes: Boolean(entry.notes), duplicate: duplicates(owners, accountId, entry, current)
  }));
}
