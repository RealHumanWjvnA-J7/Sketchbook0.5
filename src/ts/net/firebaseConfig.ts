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
	apiKey: 'REPLACE_WITH_WEB_API_KEY',
	authDomain: 'multiplayer-626a6.firebaseapp.com',
	databaseURL: 'https://multiplayer-626a6-default-rtdb.firebaseio.com',
	projectId: 'multiplayer-626a6',
	storageBucket: 'multiplayer-626a6.appspot.com',
	messagingSenderId: 'REPLACE_WITH_SENDER_ID',
	appId: 'REPLACE_WITH_APP_ID',
};

const runtime = (typeof window !== 'undefined') ? (window as any).SKETCHBOOK_FIREBASE_CONFIG : undefined;

export const firebaseConfig: FirebaseConfigShape = Object.assign({}, defaults, runtime || {});

export function firebaseConfigured(): boolean
{
	return firebaseConfig.apiKey.indexOf('REPLACE_') === -1 && firebaseConfig.appId.indexOf('REPLACE_') === -1;
}
