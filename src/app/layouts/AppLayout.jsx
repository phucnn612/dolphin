import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Navigation from './Navigation';
import TeacherNav from './TeacherNav';
import { useAuth } from '@/features/auth/hooks/useAuth';
import DolphinAssistant from '@/features/assistant/components/DolphinAssistant';
import { AssistantContext, ASSISTANT_ENABLED } from '@/features/assistant/AssistantContext';

export default function AppLayout({ children }) {
  const { pathname } = useLocation();
  const isTakeExamPage = pathname.startsWith('/student/exam/');
  const { currentUser } = useAuth();
  const teacherPage = Boolean(currentUser) && pathname.startsWith('/teacher');
  const [assistantOpen, setAssistantOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);

  return (
    <AssistantContext.Provider value={ASSISTANT_ENABLED ? setAssistantOpen : null}>
      <div className="app-shell min-h-screen flex flex-col" data-exam-active={isTakeExamPage}>
        {!isTakeExamPage && <Navigation />}
        <div className={teacherPage ? 'teacher-shell flex-1' : 'flex-1 flex flex-col'}>
          {teacherPage && <TeacherNav />}
          <main id="main-content" className="app-page-content flex-1 min-w-0" tabIndex={-1}>
            {children}
          </main>
        </div>
        {ASSISTANT_ENABLED && !isTakeExamPage && <DolphinAssistant isOpen={assistantOpen} onClose={() => setAssistantOpen(false)} />}
      </div>
    </AssistantContext.Provider>
  );
}
