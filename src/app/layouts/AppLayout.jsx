import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Navigation from './Navigation';
import DolphinAssistant from '@/features/assistant/components/DolphinAssistant';
import { AssistantContext } from '@/features/assistant/AssistantContext';

export default function AppLayout({ children }) {
  const { pathname } = useLocation();
  const hasSidebar = pathname.startsWith('/teacher') && pathname !== '/teacher/recalculate';
  const isTakeExamPage = pathname.startsWith('/student/exam/');
  const [assistantOpen, setAssistantOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);

  return (
    <AssistantContext.Provider value={setAssistantOpen}>
      <div className="app-shell min-h-screen flex flex-col" data-exam-active={isTakeExamPage}>
        {!hasSidebar && !isTakeExamPage && <Navigation />}
        <main id="main-content" className="app-page-content flex-1" tabIndex={-1}>
          {children}
        </main>
        {!isTakeExamPage && <DolphinAssistant isOpen={assistantOpen} onClose={() => setAssistantOpen(false)} />}
      </div>
    </AssistantContext.Provider>
  );
}
