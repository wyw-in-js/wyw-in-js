import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { getWywConfigDependencies, loadWywOptions } from '../index';

// The documented order of the config file search, in each directory.
const searchOrder = [
  '.wyw-in-jsrc',
  '.wyw-in-jsrc.json',
  '.wyw-in-jsrc.yaml',
  '.wyw-in-jsrc.yml',
  '.wyw-in-jsrc.mjs',
  '.wyw-in-jsrc.js',
  '.wyw-in-jsrc.cjs',
  '.config/wyw-in-jsrc',
  '.config/wyw-in-jsrc.json',
  '.config/wyw-in-jsrc.yaml',
  '.config/wyw-in-jsrc.yml',
  '.config/wyw-in-jsrc.mjs',
  '.config/wyw-in-jsrc.js',
  '.config/wyw-in-jsrc.cjs',
  'wyw-in-js.config.mjs',
  'wyw-in-js.config.js',
  'wyw-in-js.config.cjs',
];

const namesBefore = (name: string): string[] =>
  searchOrder.slice(0, searchOrder.indexOf(name));

const inDirectory = (directory: string, names: string[]): string[] =>
  names.map((name) => path.join(directory, name));

describe('getWywConfigDependencies', () => {
  const initialCwd = process.cwd();
  let root: string;

  beforeEach(() => {
    // process.cwd() reports the real path after chdir.
    root = fs.realpathSync(
      mkdtempSync(path.join(tmpdir(), 'wyw-config-deps-'))
    );
  });

  afterEach(() => {
    process.chdir(initialCwd);
    rmSync(root, { recursive: true, force: true });
  });

  it('lists the search places checked before the config file in use', () => {
    const configFile = path.join(root, 'wyw-in-js.config.js');
    writeFileSync(configFile, 'module.exports = {};\n');
    process.chdir(root);

    const dependencies = getWywConfigDependencies({});

    expect(dependencies.configFile).toBe(configFile);
    expect(dependencies.missing).toHaveLength(15);
    expect(dependencies.missing).toEqual(
      inDirectory(root, namesBefore('wyw-in-js.config.js'))
    );
    expect(dependencies.missing).toContain(path.join(root, '.wyw-in-jsrc'));
    expect(dependencies.missing).toContain(path.join(root, '.wyw-in-jsrc.js'));
    expect(dependencies.missing).toContain(
      path.join(root, '.config/wyw-in-jsrc.cjs')
    );
    expect(dependencies.missing).toContain(
      path.join(root, 'wyw-in-js.config.mjs')
    );
    expect(dependencies.missing).not.toContain(
      path.join(root, 'wyw-in-js.config.cjs')
    );
    expect(dependencies.missing).not.toContain(configFile);
  });

  it('lists every search place of the directories closer to the working directory', () => {
    const configFile = path.join(root, 'wyw-in-js.config.js');
    writeFileSync(configFile, 'module.exports = {};\n');
    const sub = path.join(root, 'sub');
    mkdirSync(sub);
    process.chdir(sub);

    const dependencies = getWywConfigDependencies({});

    expect(dependencies.configFile).toBe(configFile);
    expect(dependencies.missing).toHaveLength(17 + 15);
    expect(dependencies.missing).toEqual([
      ...inDirectory(sub, searchOrder),
      ...inDirectory(root, namesBefore('wyw-in-js.config.js')),
    ]);
  });

  it('stops at the first search place that exists', () => {
    const configFile = path.join(root, '.wyw-in-jsrc.yaml');
    writeFileSync(configFile, 'classNameSlug: yaml_[hash]\n');
    process.chdir(root);

    expect(getWywConfigDependencies({})).toEqual({
      configFile,
      missing: [
        path.join(root, '.wyw-in-jsrc'),
        path.join(root, '.wyw-in-jsrc.json'),
      ],
    });
  });

  it('reports no file and no search places when the config file is disabled', () => {
    writeFileSync(
      path.join(root, 'wyw-in-js.config.js'),
      'module.exports = {};\n'
    );
    process.chdir(root);

    expect(getWywConfigDependencies({ configFile: false })).toEqual({
      configFile: null,
      missing: [],
    });
  });

  it('reports an explicit config file from the working directory and no search places', () => {
    mkdirSync(path.join(root, 'config'));
    process.chdir(root);

    expect(
      getWywConfigDependencies({ configFile: './config/wyw.config.json' })
    ).toEqual({
      configFile: path.join(root, 'config', 'wyw.config.json'),
      missing: [],
    });
  });

  it('names the file that loadWywOptions reads', () => {
    writeFileSync(
      path.join(root, 'wyw-in-js.config.js'),
      "module.exports = { classNameSlug: 'outer_[hash]' };\n"
    );
    writeFileSync(
      path.join(root, '.wyw-in-jsrc.json'),
      JSON.stringify({ classNameSlug: 'inner_[hash]' })
    );
    process.chdir(root);

    const { configFile } = getWywConfigDependencies({});

    expect(configFile).toBe(path.join(root, '.wyw-in-jsrc.json'));
    expect(loadWywOptions({}).classNameSlug).toBe('inner_[hash]');
  });
});
