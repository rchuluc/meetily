import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Progress } from '../../src/components/ui/progress';

test('progress exposes the playback value to assistive technology', () => {
  const markup = renderToStaticMarkup(<Progress value={40} aria-label="Playback progress" />);

  expect(markup).toContain('aria-valuenow="40"');
  expect(markup).toContain('translateX(-60%)');
});
