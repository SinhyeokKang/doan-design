// Stands in for elkjs (EPL-2.0 or GPL-3.0) in both document bundles, so mermaid's ELK layout fails in the diagram's block.
export const ELK_UNSUPPORTED = "ELK layout isn’t supported. Remove layout: elk to use the default layout.";

export default class ELK {
  constructor() {
    throw new Error(ELK_UNSUPPORTED);
  }
}
