import React, { useState } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { SandboxProvider } from './context/SandboxContext';
import { FinalLabView } from './components/finallab/FinalLabView';
import { SandboxView } from './components/sandbox/SandboxView';

type AppMode = 'lab' | 'sandbox';

function getInitialMode(): AppMode {
  if (typeof window !== 'undefined' && window.location.hash.includes('exam=')) {
    return 'sandbox';
  }
  return 'lab';
}

export const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>(getInitialMode);

  return (
    <ThemeProvider>
      <SandboxProvider>
        {mode === 'sandbox' ? (
          <SandboxView onSwitchToLab={() => setMode('lab')} />
        ) : (
          <FinalLabView onSwitchToSandbox={() => setMode('sandbox')} />
        )}
      </SandboxProvider>
    </ThemeProvider>
  );
};

export default App;
