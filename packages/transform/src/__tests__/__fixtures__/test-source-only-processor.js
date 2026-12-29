const { BaseProcessor } = require('@wyw-in-js/processor-utils');

const reported = new WeakSet();

class SourceOnlyProcessor extends BaseProcessor {
  static sourceOnly = true;

  constructor(params, ...rest) {
    super(params, ...rest);
    if (params.length !== 1 || !this.astService.usage) {
      throw new Error('Expected the callee and the original source.');
    }
  }

  get asSelector() {
    throw new Error('This processor has no selector.');
  }

  get value() {
    return this.astService.nullLiteral();
  }

  build() {}

  doEvaltimeReplacement() {
    this.replacer(this.value, false);
  }

  doRuntimeReplacement() {
    const { usage } = this.astService;
    const call = usage.source.slice(usage.start, usage.end);
    if (this.tagSource.imported === 'report' && !reported.has(this.context)) {
      reported.add(this.context);
      this.addDiagnostic({
        category: 'author/first',
        message: call,
        severity: 'warning',
      });
    }

    if (this.tagSource.imported === 'emit') {
      const text = JSON.parse(call.slice('emit('.length, -1));
      this.replacer(usage.expression(text), false);
      return;
    }

    if (this.tagSource.imported === 'run') {
      const run = this.astService.addNamedImport('run', 'runtime', '_exp');
      this.replacer(this.astService.callExpression(run, []), false);
      return;
    }

    if (
      this.tagSource.imported === 'wrap' ||
      this.tagSource.imported === 'bind'
    ) {
      const { imported } = this.tagSource;
      const runtime =
        imported === 'wrap'
          ? this.astService.addNamedImport('wrap', 'runtime', 'helper')
          : this.astService.addDefaultImport('runtime/bind', 'helper');
      const input = call.slice(imported.length + 1, -1);
      this.replacer(
        this.astService.callExpression(runtime, [usage.expression(input)]),
        false
      );
      return;
    }

    this.replacer(this.astService.stringLiteral(call), false);
  }
}

module.exports = { default: SourceOnlyProcessor };
