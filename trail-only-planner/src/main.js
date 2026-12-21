/** Entry point: styles, the built-in Dec 02 sample report, then the app (after the shared plan when hosted). */
import './styles/tokens.css';
import './styles/app.css';
import './styles/accountability.css';
import './ui/offlineCopy.js';   // first: keeps the page as served, before the app draws
import sample from '../data/sample-2026-12-02.json';
import { startApp } from './ui/app.js';
import { fetchSharedState } from './ui/sharedState.js';
import { startUpdateCheck } from './ui/updateCheck.js';

fetchSharedState().then((server) => startApp({ sample, server })).then(startUpdateCheck);
