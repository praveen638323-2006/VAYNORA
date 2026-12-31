
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyDMgcy9vY3qPOHew0H3VKCrYcZJNt5hgLM",
  authDomain: "vaynora-b4eb5.firebaseapp.com",
  projectId: "vaynora-b4eb5",
  storageBucket: "vaynora-b4eb5.firebasestorage.app",
  messagingSenderId: "688896765644",
  appId: "1:688896765644:web:1aa58e7403b7fdac4c1c69",
};

const app = initializeApp(firebaseConfig);

export const firebaseAuth = getAuth(app);
