export const HISTORY_UNREADABLE = 'History can’t be read. Use Clear history to start again.';
// What a person is told when a change was saved without its earlier version.
const WARNINGS = {
  'not-recorded': 'Your change was saved, but the previous version could not be kept in History: there is not enough storage space.',
  cleared: 'Your change was saved. To make room for it, History and all saved checkpoints were deleted.',
  unreadable: 'Your change was saved, but History can’t be read, so the previous version was not kept. Use Clear history in Backups & recovery to start again.'
};
export const historyWarningText = code => code ? WARNINGS[code] || WARNINGS['not-recorded'] : '';
