import { Entrypoint } from '../Entrypoint';
import type { ITransformAction, Services, SyncScenarioFor } from '../types';
import { IgnoredModuleExportsError } from './getExports';

export type DirectExports = {
  /** False when an ignored module in its `export *` chain hides some names. */
  complete: boolean;
  names: string[];
};

/**
 * The export names of `filename`, its `export *` sources included. When a
 * module of that chain is ignored, its names are unknown and the result is
 * incomplete instead of an error.
 */
export function* getDirectExportsForFile(
  this: ITransformAction,
  services: Services,
  filename: string
): SyncScenarioFor<DirectExports> {
  const entrypoint = Entrypoint.createRoot(
    services,
    filename,
    ['*'],
    undefined,
    {
      graphTraversalToken:
        this.entrypoint.getGraphTraversalTokenForServices(services),
    }
  );

  try {
    const names: string[] = yield* this.getNext(
      'getExports',
      entrypoint,
      undefined,
      null,
      services
    );
    return { complete: true, names };
  } catch (error) {
    if (error instanceof IgnoredModuleExportsError) {
      return { complete: false, names: [] };
    }

    throw error;
  }
}
