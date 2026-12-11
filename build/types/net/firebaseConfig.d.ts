export interface FirebaseConfigShape {
    apiKey: string;
    authDomain: string;
    databaseURL: string;
    projectId: string;
    storageBucket: string;
    messagingSenderId: string;
    appId: string;
}
export declare const FIREBASE_CONFIG_STORAGE_KEY = "sketchbook.firebase.config";
export declare const firebaseConfig: FirebaseConfigShape;
export declare function saveFirebaseConfig(config: FirebaseConfigShape): void;
export declare function clearFirebaseConfig(): void;
export declare function firebaseConfigured(): boolean;
