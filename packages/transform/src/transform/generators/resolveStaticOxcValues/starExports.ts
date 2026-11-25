/* eslint-disable no-restricted-syntax,no-continue */

import {
  getOxcExportTable,
  type OxcExportTable,
} from '../../../utils/oxcExportTable';
import type { ITransformAction, SyncScenarioFor } from '../../types';
import { getStaticFileAnalysis } from './cache';
import { resolveDependency } from './dependencies';
import type { StaticExportMemo } from './types';

export type StarExportRefusalReason =
  | 'ambiguous-star-export'
  | 'no-export-target'
  | 'opaque-star-source';

export type StarExportOutcome = {
  /** The resolved files of the star sources the search read. */
  checked: string[];
} & (
  | { origin: string; reason?: undefined }
  | { origin?: undefined; reason: StarExportRefusalReason }
);

/**
 * Finds the module whose explicit export `exportedName` reaches `filename`
 * through `export *`. Explicit exports of a module shadow the names of its
 * star sources, and a module reached twice is read once.
 *
 * The name is unknown when no star source exports it, when two different
 * modules export it explicitly, or when a star source cannot be read
 * statically: one that does not resolve, is ignored, is not handled by the
 * Oxc shaker, or is a CommonJS program. The names of such a source are not
 * known, so it could make the name ambiguous.
 *
 * `default` is never exported through `export *`; the caller does not ask.
 *
 * `resolutions` holds the resolved star sources of one resolution, so that
 * looking up another name does not resolve the same source again.
 */
export function* resolveStarExport(
  action: ITransformAction,
  filename: string,
  table: OxcExportTable,
  exportedName: string,
  resolutions: StaticExportMemo['starSources']
): SyncScenarioFor<StarExportOutcome> {
  const checked: string[] = [];
  const visited = new Set<string>([filename]);
  const origins = new Set<string>();
  const pending: { importer: string; table: OxcExportTable }[] = [
    { importer: filename, table },
  ];

  for (let next = pending.shift(); next; next = pending.shift()) {
    for (const source of next.table.starSources) {
      const key = `${next.importer}\0${source}`;
      let resolved = resolutions.get(key);
      if (resolved === undefined) {
        const dependency = yield* resolveDependency(
          action,
          next.importer,
          source,
          exportedName
        );
        resolved = dependency?.resolved || null;
        resolutions.set(key, resolved);
      }

      if (!resolved) {
        return { checked, reason: 'opaque-star-source' };
      }

      if (visited.has(resolved)) {
        continue;
      }

      visited.add(resolved);
      checked.push(resolved);

      const analysis = getStaticFileAnalysis(action, resolved);
      const sourceTable = analysis ? getOxcExportTable(analysis.program) : null;
      if (!sourceTable || sourceTable.sourceType === 'script') {
        return { checked, reason: 'opaque-star-source' };
      }

      if (sourceTable.exports.has(exportedName)) {
        origins.add(resolved);
        continue;
      }

      pending.push({ importer: resolved, table: sourceTable });
    }
  }

  const [origin, ...others] = origins;
  if (origin === undefined) {
    return { checked, reason: 'no-export-target' };
  }

  return others.length > 0
    ? { checked, reason: 'ambiguous-star-export' }
    : { checked, origin };
}
