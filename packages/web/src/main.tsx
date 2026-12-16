// First: work out whether this is a first start before anything writes app data.
import './setup/firstRun';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { installErrorLogging } from './log/setup';
import { installTheme } from './ui/themes';
import { installInAppLinks } from './ui/inAppLinks';

installErrorLogging();
installTheme();
installInAppLinks();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Fade out the start-up screen from index.html once the app has drawn, shown for 5 s in all.
const splash = document.getElementById('splash');
if (splash) {
  const wait = Math.max(0, 5000 - performance.now());
  setTimeout(() => requestAnimationFrame(() => {
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 450);
  }), wait);
}
