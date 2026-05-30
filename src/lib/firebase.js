import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyA64l6GS-TlDp5IZ6eSHCoaIWodla9fmKw",
  authDomain: "vicmarhomes-f4036.firebaseapp.com",
  projectId: "vicmarhomes-f4036",
  storageBucket: "vicmarhomes-f4036.firebasestorage.app",
  messagingSenderId: "731762168364",
  appId: "1:731762168364:web:d65cb2a4cca7a1b8417789",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export { app, auth, db };