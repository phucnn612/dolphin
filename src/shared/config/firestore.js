import { getFirestore } from "firebase/firestore";
import { app } from "./firebase";

// Kept out of firebase.js: Firestore is the largest Firebase module, and only signed-in pages need it.
export const db = getFirestore(app);
