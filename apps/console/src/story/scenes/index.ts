/**
 * @module console/story/scenes
 * What: The story, in order. Each entry is one chapter module (see docs/design/story-redesign.md).
 * Why: One registry the engine, menu and reduced-motion fallback all read.
 * Data source: none.
 */
import type { StoryScene } from '../engine/types';
import {
  auditPageScene,
  auditsPageScene,
  howPageScene,
  labPageScene,
  livePageScene,
} from './pages';
import { heroScene } from './s01-hero';
import { wordsScene } from './s02-words';
import { liesScene } from './s03-lies';
import { stepsScene } from './s05-steps';
import { flagsmithScene } from './s07-flagsmith';
import { videoScene } from './s11-video';
import { startScene } from './s13-start';
import { newScene } from './s14-new';
import { faqScene } from './s16-faq';

/** One story chapter (hero to the Flagsmith spine), then the real pages in scroll order, then video, start, what's new, FAQ. */
export const SCENES: StoryScene[] = [
  heroScene,
  wordsScene,
  liesScene,
  stepsScene,
  flagsmithScene,
  auditsPageScene,
  auditPageScene,
  livePageScene,
  labPageScene,
  howPageScene,
  videoScene,
  startScene,
  newScene,
  faqScene,
];
