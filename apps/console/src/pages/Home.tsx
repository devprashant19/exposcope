/**
 * @module console/pages/Home
 * What: The landing route (`/`): the Exposcope scroll story (see docs/design/story-redesign.md).
 * Why: One continuous, chaptered story about why Flagsmith exposures need checking, for first-time visitors and judges.
 * Data source: /api/lab (via the story's hero).
 */
import { StoryPage } from '../story/StoryPage';

export function HomePage() {
  return <StoryPage />;
}
