// Firebase web config. Fill these in from Firebase console → Project settings.
// The values below are public identifiers, not secrets, but they must be real.
// You can also set window.SKETCHBOOK_FIREBASE_CONFIG before the bundle loads.

export interface FirebaseConfigShape
{
	apiKey: string;
	authDomain: string;
	databaseURL: string;
	projectId: string;
	storageBucket: string;
	messagingSenderId: string;
	appId: string;
}

const defaults: FirebaseConfigShape = {
	apiKey: 'AIzaSyAKfEXrtBMxy6ffxUhNR1tUMp_utlyv4BI',
	authDomain: 'multiplayer-626a6.firebaseapp.com',
	databaseURL: 'https://multiplayer-626a6-default-rtdb.firebaseio.com',
	projectId: 'multiplayer-626a6',
	storageBucket: 'multiplayer-626a6.firebasestorage.app',
	messagingSenderId: '341279589362',
	appId: '1:341279589362:web:c8c792f5f0f263c858616b',
};

export const FIREBASE_CONFIG_STORAGE_KEY = 'sketchbook.firebase.config';

function readSavedConfig(): any
{
	try
	{
		const raw = window.localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	}
	catch (e) { return {}; }
}

const runtime = (typeof window !== 'undefined') ? (window as any).SKETCHBOOK_FIREBASE_CONFIG : undefined;
const saved = (typeof window !== 'undefined') ? readSavedConfig() : {};

export const firebaseConfig: FirebaseConfigShape = Object.assign({}, defaults, saved, runtime || {});

export function saveFirebaseConfig(config: FirebaseConfigShape): void
{
	try { window.localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(config)); }
	catch (e) { /* ignore */ }
}

export function clearFirebaseConfig(): void
{
	try { window.localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY); }
	catch (e) { /* ignore */ }
}

export function firebaseConfigured(): boolean
{
	return firebaseConfig.apiKey.indexOf('REPLACE_') === -1 && firebaseConfig.appId.indexOf('REPLACE_') === -1;
}
