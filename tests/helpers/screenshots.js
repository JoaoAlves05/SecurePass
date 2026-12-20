import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Browser scenarios write captures to the ignored test-results/ directory by
// default. Set UPDATE_SCREENSHOTS=1 to refresh the documented fixtures under
// docs/screenshots/ instead.
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export const SCREENSHOT_ROOT = process.env.UPDATE_SCREENSHOTS === '1'
  ? join(projectRoot, 'docs/screenshots')
  : join(projectRoot, 'test-results/screenshots');

export function screenshotPath(...parts) {
  return join(SCREENSHOT_ROOT, ...parts);
}
