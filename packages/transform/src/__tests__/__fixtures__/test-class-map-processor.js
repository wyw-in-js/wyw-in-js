const { TaggedTemplateProcessor } = require('@wyw-in-js/processor-utils');

// Leaves an object of class names in the code, at build time and at run time.
class ClassMapProcessor extends TaggedTemplateProcessor {
  get asSelector() {
    return `.${this.className}`;
  }

  get value() {
    return this.astService.objectExpression([
      this.astService.objectProperty(
        this.astService.identifier('root'),
        this.astService.stringLiteral(this.className)
      ),
    ]);
  }

  addInterpolation(_node, _precedingCss, source) {
    throw new Error(
      `css tag cannot handle '${source}' as an interpolated value`
    );
  }

  doEvaltimeReplacement() {
    this.replacer(this.value, false);
  }

  doRuntimeReplacement() {
    this.replacer(this.value, false);
  }

  extractRules(_valueCache, cssText, loc) {
    return {
      [this.asSelector]: {
        className: this.className,
        cssText,
        displayName: this.displayName,
        start: loc?.start ?? null,
      },
    };
  }
}

module.exports = { default: ClassMapProcessor };
