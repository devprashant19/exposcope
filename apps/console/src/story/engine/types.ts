/**
 * @module console/story/engine/types
 * What: The contract every story scene implements, and the shared GL state the timeline drives.
 * Why: One master GSAP timeline (scrubbed by scroll) owns all motion. Scenes add their own tweens at their position
 *      on it, and 3D motion is expressed as plain numbers in `GLState` that the timeline tweens and the WebGL render
 *      loop reads every frame, so DOM and 3D stay frame-locked to the scroll.
 * Data source: none.
 */
import type { ComponentType } from 'react';

/** Numbers the timeline (scroll) tweens and the WebGL stage reads each frame. */
export interface GLState {
  /** particle morph sphere -> lens (driven by the loader intro, 0..1) */
  assemble: number;
  /** lens solid dissolve-in (intro, 0..1) */
  solidify: number;
  /** scroll gate on the solid lens (1 in the hero, 0 once it bursts) */
  solidScroll: number;
  /** particles lens -> scatter (0..1) */
  burst: number;
  /** particles scatter -> vortex (finale, 0..1) */
  vortex: number;
  /** particle opacity multiplier */
  particles: number;
  lensX: number;
  lensY: number;
  lensScale: number;
  camZ: number;
  /** amber "counted" + green "seen" beams through the lens */
  beam: number;
  tunnel: number;
  dust: number;
  horizon: number;
  warp: number;
  bloom: number;
}

export const GL_DEFAULTS: GLState = {
  assemble: 0,
  solidify: 0,
  solidScroll: 1,
  burst: 0,
  vortex: 0,
  particles: 1,
  lensX: 0,
  lensY: -2.5,
  lensScale: 1.5,
  camZ: 9,
  beam: 1,
  tunnel: 1,
  dust: 0,
  horizon: 0,
  warp: 0,
  bloom: 0.62,
};

export interface BuildCtx {
  /** the master timeline; 1 time unit = 1 viewport height of scroll */
  tl: gsap.core.Timeline;
  /** where this scene starts on the timeline */
  at: number;
  /** this scene's length in units */
  len: number;
  /** this scene's DOM layer */
  el: HTMLElement;
  /** query inside the scene layer */
  q: (selector: string) => HTMLElement[];
  /** shared GL state object to tween */
  gl: GLState;
}

export interface StoryScene {
  id: string;
  /** chapter name for the menu */
  title: string;
  /** scroll length in viewport heights */
  length: number;
  /** snap points inside the scene, as fractions 0..1 of its length */
  rests: number[];
  /** the DOM layer; its default markup must already be the finished, readable state (used for reduced motion) */
  Layer: ComponentType;
  /** add enter / hold / leave tweens; "from" states are set here so the static fallback stays readable */
  build: (ctx: BuildCtx) => void;
  /** dark scenes hide the 3D layer behind a solid panel? (default false) */
  opaque?: boolean;
}
