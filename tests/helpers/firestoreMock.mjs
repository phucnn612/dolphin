// Firestore stand-in for UI tests that mount real pages without a backend: every name the app
// imports from 'firebase/firestore' (and the config modules' db/auth/app/appCheck), returning
// empty data. tests/firestore-mock.test.mjs fails when the app starts using a name missing here.
export const FIRESTORE_MOCK = `
export const db = {}, auth = {}, app = {}, appCheck = null;
const ref = () => ({});
const stamp = ms => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000), nanoseconds: 0 });
const empty = { docs: [], size: 0, empty: true, forEach() {} };
const missing = { exists: () => false, data: () => undefined };
export const getFirestore = () => db;
export const collection = ref, query = ref, where = ref, orderBy = ref, limit = ref, doc = ref;
export const getDocs = async () => empty, getDocsFromServer = async () => empty;
export const getDoc = async () => missing, getDocFromServer = async () => missing;
export const getCountFromServer = async () => ({ data: () => ({ count: 0 }) });
export const onSnapshot = () => () => {};
export const addDoc = async () => ({ id: 'mock' }), setDoc = async () => {}, updateDoc = async () => {}, deleteDoc = async () => {};
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: async () => {} });
export const serverTimestamp = () => new Date();
export const Timestamp = { now: () => stamp(Date.now()), fromMillis: stamp, fromDate: date => stamp(date.getTime()) };
`;
