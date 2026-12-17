import { useAuth } from '@/features/auth/hooks/useAuth';
import { useState, useEffect } from 'react';
import { signInWithPopup, GoogleAuthProvider } from 'firebase/auth';
import { auth } from '@/shared/config/firebase';
import { useNavigate, useLocation } from 'react-router-dom';
import useDocumentTitle from '@/shared/hooks/useDocumentTitle';

export default function Login() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useDocumentTitle('Dolphin | Đăng nhập');
  useEffect(() => { if (currentUser) navigate(location.state?.from || '/', { replace: true }); }, [currentUser, navigate, location.state]);
  const handleGoogleLogin = async () => {
    setError(''); setLoading(true);
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());

    } catch (err) {
      const messages = { 'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ đăng nhập. Nhấn bên dưới để thử lại.', 'auth/popup-blocked': 'Trình duyệt đã chặn cửa sổ đăng nhập. Hãy cho phép cửa sổ bật lên và thử lại.', 'auth/network-request-failed': 'Không thể kết nối. Kiểm tra mạng và thử lại.' };
      setError(messages[err.code] || 'Chưa thể đăng nhập bằng Google. Vui lòng thử lại sau.');
    } finally { setLoading(false); }
  };
  return (
    <section className="login-page page-width" aria-labelledby="login-title">
      <h1 id="login-title">Đăng nhập</h1>
      <button className="button-primary" onClick={handleGoogleLogin} disabled={loading} aria-busy={loading}>
        {loading ? 'Đang đăng nhập…' : 'Tiếp tục với Google'}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}