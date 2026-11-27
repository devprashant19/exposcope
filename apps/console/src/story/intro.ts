/**
 * @module console/story/intro
 * What: The intro state shared by the loader and the hero: 'pending' (loader showing), 'play' (loader finished, hero
 *       reveals), 'static' (reduced motion: everything already visible).
 * Why: The hero's entrance plays in real time once, after loading; scroll scrubbing takes over afterwards.
 * Data source: none.
 */
import { createContext, useContext } from 'react';

export type IntroState = 'pending' | 'play' | 'static';
export const IntroContext = createContext<IntroState>('static');
export const useIntro = () => useContext(IntroContext);
