import React, { useState } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { LabProvider, useLab } from './context/LabContext';
import { SandboxProvider } from './context/SandboxContext';
import { CablingView } from './components/cabling/CablingView';
import { ConfigView } from './components/config/ConfigView';
import { SandboxView } from './components/sandbox/SandboxView';
import { ToastContainer } from './components/ToastContainer';

type AppMode = 'lab' | 'sandbox';

const LabShell: React.FC<{ onSwitchToSandbox: () => void }> = ({ onSwitchToSandbox }) => {
  const { view, toasts, dismissToast } = useLab();

  return (
    <>
      {view === 'cabling' ? (
        <CablingView onSwitchToSandbox={onSwitchToSandbox} />
      ) : (
        <ConfigView onSwitchToSandbox={onSwitchToSandbox} />
      )}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
};

export const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>('sandbox');

  return (
    <ThemeProvider>
      <LabProvider>
        <SandboxProvider>
          {mode === 'sandbox' ? (
            <SandboxView onSwitchToLab={() => setMode('lab')} />
          ) : (
            <LabShell onSwitchToSandbox={() => setMode('sandbox')} />
          )}
        </SandboxProvider>
      </LabProvider>
    </ThemeProvider>
  );
};

export default App;
