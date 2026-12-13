import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Fade out the start-up screen from index.html once the app has drawn, shown for at least ~1.2 s in all.
const splash = document.getElementById('splash');
if (splash) {
  const wait = Math.max(0, 1200 - performance.now());
  setTimeout(() => requestAnimationFrame(() => {
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 450);
  }), wait);
}
