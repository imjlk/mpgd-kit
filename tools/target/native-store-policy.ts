// The inspection lives with the CLI so that `mpgd target shell doctor` reads a
// shell exactly as a native build does.
export {
  inspectNativeStorePolicy,
  reportNativeStorePolicy,
  shellInstallsCrashlytics,
  shellInstallsFirebaseMessaging,
} from '../../packages/cli/src/native-store-policy-inspection.js';
