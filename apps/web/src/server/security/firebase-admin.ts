import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../../../../firebase-applet-config.json';

let cachedAuth: Auth | null = null;

/**
 * Lazy Firebase Admin Auth accessor.
 * Resolves project ID from environment or public `firebase-applet-config.json`
 * without failing during Next.js static build analysis.
 */
export function getFirebaseAdminAuth(): Auth {
  if (cachedAuth) {
    return cachedAuth;
  }

  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['GOOGLE_CLOUD_PROJECT']?.trim() ||
    process.env['GCLOUD_PROJECT']?.trim() ||
    firebaseConfig.projectId;

  const app = getApps().length
    ? getApp()
    : initializeApp({
        projectId,
      });

  cachedAuth = getAuth(app);
  return cachedAuth;
}
