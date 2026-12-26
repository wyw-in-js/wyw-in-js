import type { OxcNodeEnvFallback } from '../../../utils/collectOxcTemplateDependencies';
import { createOxcLocationLookup } from '../../../utils/oxc/sourceLocations';

/**
 * Fallbacks found in the code that processors made of a file have a place in
 * that code. Adds them to `target` with the place of the same expression in
 * the file, or with none when the file does not have it exactly once.
 */
export const addGeneratedNodeEnvFallbacks = (
  generated: ReadonlySet<OxcNodeEnvFallback>,
  filename: string,
  code: string,
  target: Set<OxcNodeEnvFallback>
): void => {
  const loc = createOxcLocationLookup(code);
  generated.forEach((fallback) => {
    const { source } = fallback;
    if (fallback.filename !== filename) {
      target.add(fallback);
      return;
    }

    const start = code.indexOf(source);
    if (start !== -1 && start === code.lastIndexOf(source)) {
      target.add({ filename, place: loc(start), source });
    } else if (
      ![...target].some(
        (item) => item.filename === filename && item.source === source
      )
    ) {
      target.add({ filename, source });
    }
  });
};
