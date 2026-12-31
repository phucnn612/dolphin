import { createContext } from 'react';

// Only a live, monitored exam supplies a writer ID. Review and teacher views do not.
export const ExamImageAccess = createContext(null);
