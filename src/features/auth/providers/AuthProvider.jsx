import { useEffect, useMemo, useState } from "react";
import { AuthContext } from '../context/AuthContext';
import { auth } from "@/shared/config/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { examImages } from "@/shared/utils/examImages";
import { storageOperation, withTimeout } from '@/shared/utils/runtimeSafety';
import { forgetProfile, savedProfile, saveProfile } from '../services/savedProfile';

// Firestore is fetched only once someone is signed in: visitors on the landing and login
// pages never download it. Both modules are cached after the first call.
const loadFirestore = () => Promise.all([import("firebase/firestore"), import("@/shared/config/firestore")]);
// A returning signed-in user starts the download at once, in parallel with Firebase restoring the session.
const SIGNED_IN_HINT = 'dolphin:signed-in';
if (storageOperation('getItem', SIGNED_IN_HINT).value) loadFirestore().catch(() => {});

export const AuthProvider = ({ children }) => {
    const [currentUser, setCurrentUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let generation = 0;
        let active = true;
        // Lắng nghe sự thay đổi trạng thái đăng nhập từ Firebase
        const unsubscribe = onAuthStateChanged(auth, async (user) => {
            examImages.forget(); // pictures belong to the account that read them
            const request = ++generation;
            setLoading(true);
            setError('');
            setCurrentUser(null);
            storageOperation(user ? 'setItem' : 'removeItem', SIGNED_IN_HINT, '1');
            if (!user) forgetProfile();
            // Known from last time: open the page now and check the profile behind it.
            const saved = user && savedProfile(user.uid);
            if (saved) {
                setCurrentUser({ uid: user.uid, email: user.email, displayName: user.displayName, ...saved });
                setLoading(false);
            }
            try {
            if (user) {
                const [{ doc, setDoc, getDoc }, { db }] = await withTimeout(loadFirestore());
                // Tham chiếu đến document của user trong collection 'users'
                const userRef = doc(db, "users", user.uid);
                const userSnap = await withTimeout(getDoc(userRef));

                let userData = {
                    uid: user.uid,
                    email: user.email,
                    displayName: user.displayName,
                };

                // Nếu user chưa tồn tại trong Database, tiến hành tạo mới
                if (!userSnap.exists()) {
                    userData.shortId = Math.floor(1000 + Math.random() * 9000).toString();
                    userData.role = "student"; // Mặc định gán quyền là học sinh
                    userData.createdAt = new Date();
                    await withTimeout(setDoc(userRef, userData));
                } else {
                    const data = userSnap.data();
                    // Nếu đã có, lấy thông tin hiện tại từ Database
                    userData.role = data.role;
                    if (data.shortId) {
                        userData.shortId = data.shortId;
                    } else {
                        userData.shortId = Math.floor(1000 + Math.random() * 9000).toString();
                        await withTimeout(setDoc(userRef, { shortId: userData.shortId }, { merge: true }));
                    }
                }

                if (active && request === generation) {
                    saveProfile(userData);
                    // The same profile again would restart every page that depends on it, an exam included.
                    if (saved?.role !== userData.role || saved?.shortId !== userData.shortId) setCurrentUser(userData);
                }
            } else {
                if (active && request === generation) setCurrentUser(null);
            }
            } catch (err) {
                console.error('Không tải được hồ sơ đăng nhập:', err);
                if (active && request === generation && !saved) setError('Không tải được hồ sơ đăng nhập. Kiểm tra kết nối rồi thử lại.');
            } finally {
                if (active && request === generation) setLoading(false);
            }
        }, () => {
            if (active) { setError('Không xác định được trạng thái đăng nhập. Vui lòng thử lại.'); setLoading(false); }
        });

        return () => { active = false; generation++; unsubscribe(); };
    }, [retry]);

    const value = useMemo(() => ({ currentUser }), [currentUser]);
    return (
        <AuthContext.Provider value={value}>
            {loading ? <div className="min-h-screen flex items-center justify-center text-gray-500" role="status"><span>Đang mở không gian Dolphin…</span></div> : error ? <div className="min-h-screen flex flex-col gap-4 items-center justify-center p-6"><p role="alert">{error}</p><button className="px-4 py-2 rounded-xl bg-blue-600 text-white" onClick={() => setRetry(v => v + 1)}>Thử lại</button></div> : children}
        </AuthContext.Provider>
    );
};
