export interface FirebaseConfigShape {
    apiKey: string;
    authDomain: string;
    databaseURL: string;
    projectId: string;
    storageBucket: string;
    messagingSenderId: string;
    appId: string;
}
export declare const firebaseConfig: FirebaseConfigShape;
export declare function firebaseConfigured(): boolean;
