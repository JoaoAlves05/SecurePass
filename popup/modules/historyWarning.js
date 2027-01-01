import { requestOperation } from './operationDialog.js';
import { historyWarningText } from '../../src/historyWarnings.js';

// Stays on screen until dismissed. Returns whether there was anything to say.
export async function reportHistoryWarning(result) {
  if (!result?.historyWarning) return false;
  await requestOperation({ title: result.historyWarning.includes('undo') ? 'Saved without Undo' : 'Saved without History', description: historyWarningText(result.historyWarning), confirmLabel: 'OK', acknowledge: true, worksLocked: true });
  return true;
}
