'use client';

import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import firebaseConfig from '../../../../../firebase-applet-config.json';

let cachedAuth: Auth | null = null;
const googleProvider = new GoogleAuthProvider();

export function getFirebaseClientAuth(): Auth {
  if (cachedAuth) {
    return cachedAuth;
  }
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export async function signInWithGoogle() {
  return signInWithPopup(getFirebaseClientAuth(), googleProvider);
}

export async function signOutClient() {
  return signOut(getFirebaseClientAuth());
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const auth = getFirebaseClientAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in to continue.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
