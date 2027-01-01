const { default: CssProcessor } = require('./test-css-processor');

const seenOutputMetadata = [];

class OutputMetadataProcessor extends CssProcessor {
  doEvaltimeReplacement() {
    seenOutputMetadata.push(['preeval', this.options.outputMetadata]);
    super.doEvaltimeReplacement();
  }

  doRuntimeReplacement() {
    seenOutputMetadata.push(['collect', this.options.outputMetadata]);
    super.doRuntimeReplacement();
  }
}

module.exports = { default: OutputMetadataProcessor, seenOutputMetadata };
