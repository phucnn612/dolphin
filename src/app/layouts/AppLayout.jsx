import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Navigation from './Navigation';
import DolphinAssistant from '@/features/assistant/components/DolphinAssistant';
import { AssistantContext, ASSISTANT_ENABLED } from '@/features/assistant/AssistantContext';

export default function AppLayout({ children }) {
  const { pathname } = useLocation();
  const isTakeExamPage = pathname.startsWith('/student/exam/');
  const [assistantOpen, setAssistantOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);

  return (
    <AssistantContext.Provider value={ASSISTANT_ENABLED ? setAssistantOpen : null}>
      <div className="app-shell min-h-screen flex flex-col" data-exam-active={isTakeExamPage}>
        {!isTakeExamPage && <Navigation />}
        <main id="main-content" className="app-page-content flex-1" tabIndex={-1}>
          {children}
        </main>
        {ASSISTANT_ENABLED && !isTakeExamPage && <DolphinAssistant isOpen={assistantOpen} onClose={() => setAssistantOpen(false)} />}
      </div>
    </AssistantContext.Provider>
  );
}
