import { analyzeProgram, createSpanLookup, parseOxc } from '../scopeAnalysis';

describe('target expressions', () => {
  it('takes the outermost of the nodes with the asked span', () => {
    const code = 'const value = a?.b;';
    const start = code.indexOf('a?.b');
    const { targetExpressions } = analyzeProgram(
      parseOxc(code, '/scope-analysis-targets.ts'),
      {
        collectTargetExpressions: true,
        expressionSpanLookup: createSpanLookup([
          { end: start + 'a?.b'.length, start },
        ]),
      }
    );

    expect(targetExpressions.map((node) => node.type)).toEqual([
      'ChainExpression',
    ]);
  });
});
