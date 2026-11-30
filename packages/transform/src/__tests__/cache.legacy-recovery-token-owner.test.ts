import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

const FILE = '/p/root.ts';
const DEPENDENCY = '/p/dependency.ts';
const SOURCE = 'export const value = 1;\n';

const createCache = () =>
  new TransformCacheCollection({
    fileSystem: new MemoryFileSystem({ [FILE]: SOURCE, [DEPENDENCY]: SOURCE }),
  });

describe('deprecated unknown-graph recovery with a token of another cache', () => {
  const caches: TransformCacheCollection[] = [];
  const track = (cache: TransformCacheCollection) => {
    caches.push(cache);
    return cache;
  };

  afterEach(() => {
    caches.splice(0).forEach((cache) => disposeEvalBroker(cache));
  });

  const cases: [
    title: string,
    token: (owner: TransformCacheCollection) => object,
  ][] = [
    ['a plain object', () => ({})],
    [
      'an object whose getter and traps must not run',
      () =>
        new Proxy(
          {
            get tokens(): never {
              throw new Error('a getter of the caller ran');
            },
          },
          {
            get: () => {
              throw new Error('a get trap of the caller ran');
            },
            has: () => {
              throw new Error('a has trap of the caller ran');
            },
            getOwnPropertyDescriptor: () => {
              throw new Error('a descriptor trap of the caller ran');
            },
            getPrototypeOf: () => {
              throw new Error('a prototype trap of the caller ran');
            },
          }
        ),
    ],
    [
      'a token minted by the owner',
      (owner) => owner.createGraphTraversalToken(),
    ],
  ];

  cases.forEach(([title, createToken]) => {
    describe(`with ${title}`, () => {
      let owner: TransformCacheCollection;
      let other: TransformCacheCollection;
      let token: object;

      beforeEach(() => {
        owner = track(createCache());
        other = track(createCache());
        token = createToken(owner);
        owner.beginUnknownGraphRecovery(
          FILE,
          new Set([DEPENDENCY]),
          SOURCE,
          token
        );
      });

      it('refuses to start a recovery of another cache', () => {
        expect(() =>
          other.startUnknownGraphRecovery(
            FILE,
            new Set([DEPENDENCY]),
            SOURCE,
            token
          )
        ).toThrow(/wrong owner/);
        expect(other.getLifecycleVersion()).toBe(0);
      });

      it('reports the error of its owner on another cache', () => {
        owner.beginSupersedeStormRecovery(new Error('later recovery'));

        const error = owner.getGraphTraversalTokenError(token);

        expect(error?.message).toBe('later recovery');
        expect(other.getGraphTraversalTokenError(token)).toBe(error);
      });
    });
  });
});
