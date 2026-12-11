import { getExpectation, toComparable } from './expectation';
import { runWithTransform } from './transformAdapter';
import { isObservingStep, type FreshnessScenario } from './types';

/**
 * Runs a freshness scenario through `transform()` and a shared cache, and
 * checks every observing step against its expectation.
 */
export const expectScenario = async (
  scenario: FreshnessScenario
): Promise<void> => {
  const observations = await runWithTransform(scenario);
  const steps = scenario.steps.filter(isObservingStep);
  expect(observations).toHaveLength(steps.length);

  steps.forEach((step, index) => {
    const expectation = getExpectation(step, 'current');
    const actual = toComparable(observations[index], expectation);
    // The step number and note make a failing diff point at the step.
    expect({ step: index, note: step.note, ...actual }).toEqual({
      step: index,
      note: step.note,
      ...expectation,
    });
  });
};
