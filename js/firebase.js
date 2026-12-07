// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBcKSkuXP-9QfML0sG3SMRrpoOiDvj4iYQ",
  authDomain: "air-hoc.firebaseapp.com",
  databaseURL: "https://air-hoc-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "air-hoc",
  storageBucket: "air-hoc.firebasestorage.app",
  messagingSenderId: "564459751234",
  appId: "1:564459751234:web:a9a70a6017cb73bf42eadb",
  measurementId: "G-T8V5TSBB3F"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);