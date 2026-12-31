// Runs the estimator away from the interface. It stores and logs nothing.
import { estimate } from './estimator.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, result: estimate(data.password) });
  } catch {
    // The error could quote the password, so only the failure itself is reported.
    self.postMessage({ id: data.id, failed: true });
  }
};
